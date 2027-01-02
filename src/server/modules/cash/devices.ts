import { checkSignatures, readTse, type SignatureState, type TseArchive } from '../../../core/cash/tse/archive.ts'
import { itemsOf, rateSlot, readProcessData } from '../../../core/cash/tse/check.ts'
import { signedDay } from '../../../core/cash/tse/der.ts'
import { type ReceiptTax, localTime } from '../../../core/cash/export.ts'
import { trustOf } from '../../../core/cash/tse/trust.ts'
import { certificationWords, listed, logWords, type Remark, revocationWords, signatureWords, trustWords } from '../../../core/cash/tse/words.ts'
import { formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import type { Client } from '../../module.ts'
import { readBytes } from '../files/service.ts'
import { type Stored, type TillFile, unitId } from './archive.ts'
import type { Revocation } from './revocation.ts'
import { rootsOf } from './roots.ts'
import { readable, readUpload, type Upload } from './upload.ts'

export const readDevice = (d: Upload['devices'][number]): { name: string; archive: TseArchive } => ({ name: d.name, archive: readable(() => readTse(d.bytes())) })
export const knowsDevice = (db: Db, clientId: number, archive: TseArchive): boolean => db.value('SELECT id FROM tillFiles WHERE clientId = ? AND fingerprint = ?', [clientId, archive.fingerprint]) !== null

/** Files the export of a TSE. Archives may overlap: a transaction begun in one can end in the next. */
export function archiveDevice(db: Db, client: Client, { name, archive }: ReturnType<typeof readDevice>, file: Stored): boolean {
  if (knowsDevice(db, client.id, archive)) return false
  const fileId = db.insert('tillFiles', { clientId: client.id, documentId: file.documentId, format: 'tse', name, createdAt: new Date().toISOString(), createdBy: file.userId })
  keepFindings(db, client.id, fileId, archive)
  return true
}

/** What the archive itself says, with its transactions. The signatures are checked afterwards. */
function keepFindings(db: Db, clientId: number, fileId: number, { transactions, ...device }: TseArchive): void {
  const unit = unitId(db, clientId, device.serial, device.algorithm)
  const signatures: SignatureState = { checked: 0, total: device.log.messages + device.unreadable.length, good: 0, wrong: [], unknown: 0 }
  // Transactions of files nobody has read here give way to those of an original.
  if (db.value("SELECT 1 FROM tillFiles WHERE clientId = ? AND format = 'tse' AND device IS NULL AND id <> ?", [clientId, fileId]))
    db.run('DELETE FROM tillTransactions WHERE unitId = ? AND number IN (SELECT value FROM json_each(?)) AND fileId IN (SELECT id FROM tillFiles WHERE device IS NULL)', [unit, JSON.stringify(transactions.map((t) => t.number))])
  db.update('tillFiles', fileId, { start: signedDay(device.log.from), end: signedDay(device.log.to), receipts: device.log.messages, unitId: unit, fingerprint: device.fingerprint, device: JSON.stringify(device), signatures: JSON.stringify(signatures), pending: 1 })
  const insert = db.raw.prepare(`INSERT INTO tillTransactions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (unitId, number) DO UPDATE SET start = COALESCE(start, excluded.start), startCounter = COALESCE(startCounter, excluded.startCounter),
    "end" = COALESCE("end", excluded."end"), endCounter = COALESCE(endCounter, excluded.endCounter), processType = CASE WHEN "end" IS NULL THEN excluded.processType ELSE processType END, data = CASE WHEN "end" IS NULL THEN excluded.data ELSE data END`)
  for (const t of transactions) insert.run(unit, t.number, fileId, t.clientId, t.start, t.end, t.startCounter, t.endCounter, t.processType, t.processData)
  insert.finalize()
}

/** A file that came from another installation brings only its name: anybody can write findings into an extract. They are made again from the original. False: that cannot be read. */
function readAgain(db: Db, file: TillFile & { clientId: number }, tar: Uint8Array): boolean {
  let archive: TseArchive
  try {
    archive = readTse(tar)
  } catch {
    return false
  }
  if (db.value('SELECT 1 FROM tillFiles WHERE clientId = ? AND fingerprint = ? AND id <> ?', [file.clientId, archive.fingerprint, file.id])) return false
  db.tx(() => {
    db.run('DELETE FROM tillTransactions WHERE fileId = ?', [file.id])
    keepFindings(db, file.clientId, file.id, archive)
    refreshComparisons(db, file.clientId)
  })
  return true
}

/** The archive as it came, out of the stored original. Null when that is gone. */
export function deviceBytes(db: Db, file: Pick<TillFile, 'documentId'> & { fingerprint: string }): Uint8Array | null {
  const original = db.one<{ sha: string; name: string }>('SELECT sha, name FROM documents WHERE id = ?', [file.documentId])
  if (!original) return null
  const tars = readUpload([{ name: original.name, bytes: readBytes(db, original.sha) }]).devices
  return (tars.length === 1 ? tars[0] : tars.find((d) => readTse(d.bytes()).fingerprint === file.fingerprint))?.bytes() ?? null
}

/** The same for the check in the background: one original that cannot be read must not keep the others waiting. */
function originalTar(db: Db, file: Parameters<typeof deviceBytes>[1]): Uint8Array | null {
  try {
    return deviceBytes(db, file)
  } catch {
    return null
  }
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
      const file = db.one<TillFile & { fingerprint: string; clientId: number }>('SELECT * FROM tillFiles WHERE pending = 1 ORDER BY id LIMIT 1')
      if (!file) return
      if (file.device === null) {
        const original = originalTar(db, file)
        // Without its fingerprint the export can be loaded once more.
        if (!original || !readAgain(db, file, original)) db.update('tillFiles', file.id, { pending: 0, fingerprint: null })
        await Bun.sleep(1)
        continue
      }
      const state = json<SignatureState>(file.signatures, { checked: 0, total: 0, good: 0, wrong: [], unknown: 0 })
      const save = (pending: boolean) => db.update('tillFiles', file.id, { signatures: JSON.stringify(state), pending })
      const tar = originalTar(db, file)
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
  const receipt = db.raw.query('SELECT 1 FROM tillReceipts WHERE unitId = ? AND uid = ?')
  for (const t of db.all<{ number: number; end: string; processType: string; data: string; clientName: string }>('SELECT number, "end", processType, data, clientName FROM tillTransactions t WHERE unitId = ? AND "end" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM tillReceipts r WHERE r.unitId = t.unitId AND r.tseNumber = t.number) ORDER BY number', [unit])) {
    // Since version 3.0 items are signed on their own; the receipt names only the transaction that closes it.
    const items = itemsOf(t.processType, t.data)
    if (items && receipt.get(unit, items)) continue
    const spans = covered.get(t.clientName)
    if (!spans) others.set(t.clientName, (others.get(t.clientName) ?? 0) + 1)
    const end = localTime(`${t.end}Z`)
    const data = readProcessData(t.data, t.processType)
    if (spans?.some((s) => end >= s.from && end <= s.to)) push(result.noReceipt, { number: t.number, end, gross: data && total(data.gross) })
  }
  result.others = [...others].map(([name, count]) => ({ name, count }))
  return result
}

function differenceOf(p: { type: string; taxes: string; gross: number; tseCounter: number | null; endCounter: number | null; processType: string; data: string }): string | null {
  if (p.tseCounter !== null && p.endCounter !== null && p.tseCounter !== p.endCounter) return `Signaturzähler ${p.tseCounter} statt ${p.endCounter}`
  const data = /^Kassenbeleg|-V[2-9]$/.test(p.processType) ? readProcessData(p.data, p.processType) : null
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
  /** Certificates: root, revocation, BSI. */
  trust: Remark[]
  /** Top of the chain with its fingerprint; `ask`: somebody should compare it. */
  root: { name: string; fingerprint: string; ask: boolean; complete: boolean } | null
  revocation: Pick<Revocation, 'checkedAt' | 'how'> | null
  comparison: Remark[]
}
export function deviceReport(db: Db, file: TillFile): DeviceReport | null {
  if (file.format !== 'tse') return null
  const device = json<Omit<TseArchive, 'transactions'> | null>(file.device, null)
  if (!device) {
    const text = file.pending ? 'Diese Datei kam mit einem Umzug. Das Programm liest das Original neu ein und prüft es selbst.' : 'Nicht prüfbar: Die Originaldatei fehlt bei den Belegen oder ist nicht lesbar. Was die Prüfung vor dem Umzug ergab, zählt hier nicht.'
    const { serial = '', algorithm = '' } = db.one<{ serial: string; algorithm: string }>('SELECT serial, algorithm FROM tillUnits WHERE id = ?', [file.unitId]) ?? {}
    return { serial, algorithm, curve: null, components: [], certificate: null, log: [{ tone: file.pending ? 'plain' : 'warn', text }], trust: [], root: null, revocation: null, comparison: [] }
  }
  // A later export may hold the end of a transaction that was still open in this one.
  const open = db.all<{ number: number }>('SELECT number FROM tillTransactions WHERE unitId = ? AND "end" IS NULL AND number IN (SELECT value FROM json_each(?)) ORDER BY number', [file.unitId, JSON.stringify(device.log.open)]).map((t) => t.number)
  const signatures = json<SignatureState>(file.signatures, { checked: 0, total: 0, good: 0, wrong: [], unknown: 0 })
  const compared = json<Comparison | null>(db.value<string>('SELECT compared FROM tillUnits WHERE id = ?', [file.unitId]), null)
  const trust = device.chain && trustOf(device.chain, rootsOf(db))
  const revocation = json<Revocation | null>(file.revocation, null)
  const top = trust?.chain.certificates.at(-1)
  return {
    root: trust && top ? { name: trust.state === 'open' ? top.issuer : top.subject, fingerprint: trust.state === 'open' ? '' : top.fingerprint, ask: trust.state === 'open' || trust.state === 'unknown', complete: device.chain!.complete } : null,
    trust: trust ? [...trustWords(trust), ...(trust.state === 'broken' ? [] : revocationWords(revocation?.results ?? null)), ...certificationWords(device, trust.state === 'genuine')] : [], revocation: revocation && { checkedAt: revocation.checkedAt, how: revocation.how },
    serial: device.serial, curve: device.curve, algorithm: device.algorithm, components: device.components, certificate: device.certificate, log: [...signatureWords(signatures, Boolean(file.pending)), ...logWords({ ...device, log: { ...device.log, open } })], comparison: compared ? comparisonWords(compared) : [],
  }
}
