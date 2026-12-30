import { checkSignatures, readTse, type SignatureState, type TseArchive } from '../../../core/cash/tse/archive.ts'
import { rateSlot, readProcessData } from '../../../core/cash/tse/check.ts'
import { type ReceiptTax, localTime } from '../../../core/cash/export.ts'
import { listed, logWords, type Remark, signatureWords } from '../../../core/cash/tse/words.ts'
import { formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import type { Client } from '../../module.ts'
import { readBytes } from '../files/service.ts'
import { type Stored, type TillFile, unitId } from './archive.ts'
import { readable, readUpload, type Upload } from './upload.ts'

export const readDevice = (d: Upload['devices'][number]): { name: string; archive: TseArchive } => ({ name: d.name, archive: readable(() => readTse(d.bytes())) })
export const knowsDevice = (db: Db, clientId: number, archive: TseArchive): boolean => db.value('SELECT id FROM tillFiles WHERE clientId = ? AND fingerprint = ?', [clientId, archive.fingerprint]) !== null

/** Files the export of a TSE. Archives may overlap: a transaction begun in one can end in the next. */
export function archiveDevice(db: Db, client: Client, { name, archive }: ReturnType<typeof readDevice>, file: Stored): boolean {
  if (knowsDevice(db, client.id, archive)) return false
  const { transactions, ...device } = archive
  const unit = unitId(db, client.id, device.serial, device.algorithm)
  const signatures: SignatureState = { checked: 0, total: device.log.messages + device.unreadable.length, good: 0, wrong: [], unknown: 0 }
  const fileId = db.insert('tillFiles', {
    clientId: client.id, documentId: file.documentId, format: 'tse', name, start: device.log.from?.slice(0, 10), end: device.log.to?.slice(0, 10), receipts: device.log.messages,
    unitId: unit, fingerprint: device.fingerprint, device: JSON.stringify(device), signatures: JSON.stringify(signatures), pending: 1, createdAt: new Date().toISOString(), createdBy: file.userId,
  })
  const insert = db.raw.prepare(`INSERT INTO tillTransactions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (unitId, number) DO UPDATE SET start = COALESCE(start, excluded.start), startCounter = COALESCE(startCounter, excluded.startCounter),
    "end" = COALESCE("end", excluded."end"), endCounter = COALESCE(endCounter, excluded.endCounter), processType = CASE WHEN "end" IS NULL THEN excluded.processType ELSE processType END, data = CASE WHEN "end" IS NULL THEN excluded.data ELSE data END`)
  for (const t of transactions) insert.run(unit, t.number, fileId, t.clientId, t.start, t.end, t.startCounter, t.endCounter, t.processType, t.processData)
  insert.finalize()
  return true
}

const running = new WeakSet<Db>()
const slice = 30
/** Checks signatures in slices of some milliseconds, so that others can work meanwhile. State is kept: after a restart it goes on where it was. */
export async function checkPending(db: Db, milliseconds = Number.POSITIVE_INFINITY): Promise<void> {
  if (running.has(db)) return
  running.add(db)
  const stop = performance.now() + milliseconds
  try {
    for (;;) {
      const file = db.one<TillFile & { fingerprint: string; sha: string | null }>('SELECT f.*, d.sha, d.name FROM tillFiles f LEFT JOIN documents d ON d.id = f.documentId WHERE f.pending = 1 ORDER BY f.id LIMIT 1')
      if (!file) return
      const state = json<SignatureState>(file.signatures, { checked: 0, total: 0, good: 0, wrong: [], unknown: 0 })
      const save = (pending: boolean) => db.update('tillFiles', file.id, { signatures: JSON.stringify(state), pending })
      const tars = file.sha ? readUpload([{ name: file.name, bytes: readBytes(db, file.sha) }]).devices : []
      const tar = (tars.length === 1 ? tars[0] : tars.find((d) => readTse(d.bytes()).fingerprint === file.fingerprint))?.bytes()
      if (!tar) {
        save(false)
        continue
      }
      let [pause, saved] = [performance.now() + slice, performance.now()]
      for (const _ of checkSignatures(tar, state)) {
        const now = performance.now()
        if (now < pause) continue
        if (now > saved + 1000) (save(true), (saved = now))
        if (now > stop) return void save(true)
        await Bun.sleep(1)
        pause = performance.now() + slice
      }
      save(false)
    }
  } finally {
    running.delete(db)
  }
}

export interface Comparison {
  finished: number
  matched: number
  /** Transactions of the TSE without a receipt, in the time the loaded closings cover. */
  noReceipt: { count: number; rows: { number: number; end: string; gross: number | null }[] }
  /** Receipts that name a transaction the TSE does not have. */
  noTransaction: { count: number; rows: { receiptId: number; number: string; tseNumber: number }[] }
  different: { count: number; rows: { receiptId: number; number: string; tseNumber: number; what: string }[] }
  /** Tills that use this TSE too, without receipts here. */
  others: { name: string; count: number }[]
}
const most = 1000
const push = <T>(list: { count: number; rows: T[] }, row: T) => void (++list.count <= most && list.rows.push(row))
const total = (gross: number[]) => gross.reduce((sum, g) => sum + g, 0)

/** Every finished transaction has its receipt and the other way round, with the same type, counter and amounts per rate. */
function compareUnit(db: Db, unit: number): Comparison {
  const span = db.one<{ low: number; high: number; finished: number }>('SELECT MIN(number) AS low, MAX(number) AS high, COUNT("end") AS finished FROM tillTransactions WHERE unitId = ?', [unit])!
  const result: Comparison = { finished: span.finished, matched: 0, noReceipt: { count: 0, rows: [] }, noTransaction: { count: 0, rows: [] }, different: { count: 0, rows: [] }, others: [] }
  type Pair = { receiptId: number; number: string; type: string; taxes: string; gross: number; tseCounter: number | null; tseNumber: number; endCounter: number | null; processType: string; data: string; clientName: string; registerId: number }
  const registers = new Map<string, Set<number>>()
  const pairs = db.raw.query(`SELECT r.id AS receiptId, r.number, r.type, r.taxes, r.gross, r.tseCounter, r.tseNumber, t.endCounter, t.processType, t.data, t.clientName, c.registerId
    FROM tillTransactions t JOIN tillReceipts r ON r.unitId = t.unitId AND r.tseNumber = t.number JOIN tillClosings c ON c.id = r.closingId WHERE t.unitId = ? AND t."end" IS NOT NULL ORDER BY t.number`)
  for (const p of pairs.iterate(unit) as Iterable<Pair>) {
    result.matched++
    registers.set(p.clientName, (registers.get(p.clientName) ?? new Set()).add(p.registerId))
    const what = differenceOf(p)
    if (what) push(result.different, { receiptId: p.receiptId, number: p.number, tseNumber: p.tseNumber, what })
  }
  for (const r of db.all<Comparison['noTransaction']['rows'][number]>('SELECT id AS receiptId, number, tseNumber FROM tillReceipts r WHERE unitId = ? AND tseNumber BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM tillTransactions t WHERE t.unitId = r.unitId AND t.number = r.tseNumber) ORDER BY tseNumber', [unit, span.low, span.high])) push(result.noTransaction, r)

  const covered = new Map([...registers].map(([name, ids]) => [name, coverage(db, [...ids])]))
  const others = new Map<string, number>()
  for (const t of db.all<{ number: number; end: string; data: string; clientName: string }>('SELECT number, "end", data, clientName FROM tillTransactions t WHERE unitId = ? AND "end" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM tillReceipts r WHERE r.unitId = t.unitId AND r.tseNumber = t.number) ORDER BY number', [unit])) {
    const spans = covered.get(t.clientName)
    if (!spans) others.set(t.clientName, (others.get(t.clientName) ?? 0) + 1)
    const end = localTime(`${t.end}Z`)
    const data = readProcessData(t.data)
    if (spans?.some((s) => end >= s.from && end <= s.to)) push(result.noReceipt, { number: t.number, end, gross: data && total(data.gross) })
  }
  result.others = [...others].map(([name, count]) => ({ name, count }))
  return result
}

function differenceOf(p: { type: string; taxes: string; gross: number; tseCounter: number | null; endCounter: number | null; processType: string; data: string }): string | null {
  if (p.tseCounter !== null && p.endCounter !== null && p.tseCounter !== p.endCounter) return `Signaturzähler ${p.tseCounter} statt ${p.endCounter}`
  const data = p.processType.startsWith('Kassenbeleg') ? readProcessData(p.data) : null
  if (!data) return null
  if (data.type !== p.type) return `Kasse „${p.type}“, TSE „${data.type}“`
  const gross = [0, 0, 0, 0, 0]
  for (const t of json<ReceiptTax[]>(p.taxes, [])) gross[rateSlot(t.key)]! += t.gross
  return gross.some((g, i) => Math.abs(g - data.gross[i]!) > 1) ? `Kasse ${formatEuro(total(gross))}, TSE ${formatEuro(total(data.gross))}${total(gross) === total(data.gross) ? ' mit anderen Steuersätzen' : ''}` : null
}

/** From closing to closing where the numbers follow each other, otherwise from the first receipt on. */
function coverage(db: Db, registers: number[]): { from: string; to: string }[] {
  const rows = db.all<{ registerId: number; number: string; createdAt: string; first: string; last: string }>('SELECT c.registerId, c.number, c.createdAt, MIN(r.start) AS first, MAX(r."end") AS last FROM tillClosings c JOIN tillReceipts r ON r.closingId = c.id WHERE c.registerId IN (SELECT value FROM json_each(?)) GROUP BY c.id ORDER BY c.registerId, c.createdAt', [JSON.stringify(registers)])
  return rows.map((row, i) => {
    const before = rows[i - 1]
    const follows = before?.registerId === row.registerId && Number(row.number) === Number(before.number) + 1
    return { from: follows ? before.createdAt : row.first, to: row.createdAt > row.last ? row.createdAt : row.last }
  })
}

/** Keeps the comparison: over a year it takes too long for every look at the page. */
export function refreshComparisons(db: Db, clientId: number): void {
  for (const { id } of db.all<{ id: number }>('SELECT id FROM tillUnits WHERE clientId = ?', [clientId])) {
    const compared = db.value('SELECT 1 FROM tillTransactions WHERE unitId = ? LIMIT 1', [id]) ? JSON.stringify(compareUnit(db, id)) : null
    db.run('UPDATE tillUnits SET compared = ? WHERE id = ?', [compared, id])
  }
}

const n = (value: number) => value.toLocaleString('de-DE')
function comparisonWords(c: Comparison): Remark[] {
  if (!c.matched && !c.noTransaction.count) return [{ tone: 'plain', text: 'Zu dieser TSE sind keine Belege geladen. Lesen Sie den DSFinV-K-Export desselben Zeitraums ein, dann wird beides verglichen.' }]
  const remarks: Remark[] = []
  if (c.noReceipt.count) remarks.push({ tone: 'bad', text: `${c.noReceipt.count === 1 ? 'Zu einem Vorgang' : `Zu ${n(c.noReceipt.count)} Vorgängen`} der TSE fehlt der Beleg: Transaktion ${listed(c.noReceipt.rows.map((r) => r.number))}.` })
  if (c.noTransaction.count) remarks.push({ tone: 'bad', text: `${c.noTransaction.count === 1 ? 'Ein Beleg nennt eine Transaktion, die in der TSE fehlt' : `${n(c.noTransaction.count)} Belege nennen Transaktionen, die in der TSE fehlen`}: ${listed(c.noTransaction.rows.map((r) => r.tseNumber))}.` })
  if (c.different.count) remarks.push({ tone: 'bad', text: `${c.different.count === 1 ? 'Ein Beleg weicht' : `${n(c.different.count)} Belege weichen`} von der TSE ab: ${c.different.rows.slice(0, 3).map((r) => `Beleg ${r.number} (${r.what})`).join(', ')}.` })
  if (!remarks.length) remarks.push({ tone: 'good', text: `Belege und TSE stimmen überein: ${n(c.matched)} Vorgänge mit gleicher Art und gleichem Betrag.` })
  if (c.others.length) remarks.push({ tone: 'plain', text: `Die TSE hat auch für andere Kassen signiert, von denen keine Belege geladen sind: ${c.others.map((o) => `${o.name} (${n(o.count)})`).join(', ')}.` })
  return remarks
}

export interface DeviceReport {
  serial: string
  curve: string | null
  algorithm: string
  components: TseArchive['components']
  certificate: TseArchive['certificate']
  log: Remark[]
  comparison: Remark[]
}
export function deviceReport(db: Db, file: TillFile): DeviceReport | null {
  const device = json<Omit<TseArchive, 'transactions'> | null>(file.device, null)
  if (!device) return null
  // A later export may hold the end of a transaction that was still open in this one.
  const open = db.all<{ number: number }>('SELECT number FROM tillTransactions WHERE unitId = ? AND "end" IS NULL AND number IN (SELECT value FROM json_each(?)) ORDER BY number', [file.unitId, JSON.stringify(device.log.open)]).map((t) => t.number)
  const signatures = json<SignatureState>(file.signatures, { checked: 0, total: 0, good: 0, wrong: [], unknown: 0 })
  const compared = json<Comparison | null>(db.value<string>('SELECT compared FROM tillUnits WHERE id = ?', [file.unitId]), null)
  return { serial: device.serial, curve: device.curve, algorithm: device.algorithm, components: device.components, certificate: device.certificate, log: [...signatureWords(signatures, Boolean(file.pending)), ...logWords({ ...device, log: { ...device.log, open } })], comparison: compared ? comparisonWords(compared) : [] }
}
