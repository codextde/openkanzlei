import { closingKey, localTime, type TillExport, type TillReceipt } from '../../../core/cash/export.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'

export interface Stored {
  documentId: number
  userId: number | null
}
/** Exports write the time of a closing with and without a zone. */
const madeAt = (createdAt: string) => localTime(createdAt) || createdAt

function registerIds(db: Db, clientId: number, e: TillExport): Map<string, number> {
  const known = new Map(e.registers.map((r) => [r.id, r]))
  return new Map([...new Set(e.closings.map((c) => c.register))].map((name) => {
    const { serial = '', brand = '', model = '', software = '' } = known.get(name) ?? {}
    // An export without the master data does not empty what an earlier one said.
    db.run(`INSERT INTO tillRegisters (clientId, name, serial, brand, model, software) VALUES ($clientId, $name, $serial, $brand, $model, $software) ON CONFLICT (clientId, name) DO UPDATE SET serial = $serial, brand = $brand, model = $model, software = $software WHERE $serial <> ''`, { clientId, name, serial, brand, model, software })
    return [name, db.value<number>('SELECT id FROM tillRegisters WHERE clientId = ? AND name = ?', [clientId, name])!]
  }))
}
export function unitId(db: Db, clientId: number, serial: string, algorithm: string): number {
  db.run("INSERT INTO tillUnits (clientId, serial, algorithm) VALUES (?, ?, ?) ON CONFLICT (clientId, serial) DO UPDATE SET algorithm = excluded.algorithm WHERE excluded.algorithm <> ''", [clientId, serial, algorithm])
  return db.value<number>('SELECT id FROM tillUnits WHERE clientId = ? AND serial = ?', [clientId, serial])!
}

interface Kept {
  id: number
  receipts: number
}
const keptClosing = (db: Db, clientId: number, c: { register: string; number: string; createdAt: string }): Kept | null =>
  db.one<Kept>('SELECT c.id, c.receipts FROM tillClosings c JOIN tillRegisters r ON r.id = c.registerId WHERE r.clientId = ? AND r.name = ? AND c.number = ? AND c.createdAt = ?', [clientId, c.register, c.number, madeAt(c.createdAt)])
export const missingClosings = (db: Db, clientId: number, exports: TillExport[]): number => exports.flatMap((e) => e.closings).filter((c) => !keptClosing(db, clientId, c)).length

const nullable = (text: string) => text || null
/** The receipt this one takes back, named by a reference (DSFinV-K 2.4 section 4.2.2). */
const voided = (r: TillReceipt) => (r.void || r.gross < 0 ? nullable(r.references.find((x) => /^(Transaktion|Transaction)$/i.test(x.type))?.uid ?? r.references[0]?.uid ?? '') : null)

/** Files closings with their receipts. What the archive has already stays as it is. */
export function archiveExport(db: Db, client: Client, e: TillExport, name: string, file: Stored, hold: boolean): { closings: number; receipts: number } {
  return db.tx(() => {
    const fresh = new Map<string, number>()
    const found = e.closings.filter((c) => !keptClosing(db, client.id, c)?.receipts)
    if (!found.length) return { closings: 0, receipts: 0 }
    const registers = registerIds(db, client.id, e)
    const units = new Map(e.units.filter((u) => u.serial).map((u) => [u.serial, unitId(db, client.id, u.serial, u.algorithm)]))
    const fileId = db.insert('tillFiles', { clientId: client.id, documentId: file.documentId, format: e.format, name, createdAt: new Date().toISOString(), createdBy: file.userId })
    let closings = 0
    for (const c of found) {
      const kept = keptClosing(db, client.id, c)
      if (!kept) closings++
      fresh.set(closingKey(c), kept?.id ?? db.insert('tillClosings', { clientId: client.id, registerId: registers.get(c.register)!, fileId, number: c.number, createdAt: madeAt(c.createdAt), date: c.date, total: c.total, cash: c.cash, cases: JSON.stringify(c.cases), payments: JSON.stringify(c.payments), problems: JSON.stringify(c.problems) }))
    }
    const receipts = saveReceipts(db, client.id, e.receipts(hold), fresh, units)
    if (!closings && !receipts) {
      db.remove('tillFiles', fileId)
      return { closings: 0, receipts: 0 }
    }
    const dates = found.map((c) => c.date).sort()
    db.update('tillFiles', fileId, { start: dates[0], end: dates.at(-1), closings: found.length, receipts, problems: JSON.stringify([...new Set(found.flatMap((c) => c.problems.map((p) => `Abschluss ${c.number}: ${p}`)))].slice(0, 50)) })
    return { closings, receipts }
  })
}

function saveReceipts(db: Db, clientId: number, blocks: ReturnType<TillExport['receipts']>, closings: Map<string, number>, units: Map<string, number>): number {
  const [receipt, line] = [
    'INSERT INTO tillReceipts (clientId, closingId, uid, number, type, name, void, voids, start, "end", operator, gross, cash, discount, taxes, payments, place, note, unitId, tseNumber, tseCounter, tseError) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    'INSERT INTO tillLines VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ].map((sql) => db.raw.prepare(sql))
  let count = 0
  let swept = 0
  for (const { closing, receipts } of blocks) {
    // The garbage of a whole year would otherwise pile up: 1.4 GB instead of 0.4 GB.
    if (count > swept + 20_000) (Bun.gc(true), (swept = count))
    const closingId = closings.get(closing)
    if (!closingId) continue
    const seen = new Set<string>()
    for (const r of receipts) {
      // A transaction paid in several steps repeats its head in some exports.
      if (seen.has(r.uid)) continue
      seen.add(r.uid)
      const cash = r.payments.reduce((n, p) => (p.type === 'Bar' ? n + p.amount : n), 0)
      const { lastInsertRowid: id } = receipt!.run(clientId, closingId, r.uid, r.number, r.type, r.name, Number(r.void), voided(r), r.start, r.end, r.operator, r.gross, cash, r.discount, JSON.stringify(r.taxes), JSON.stringify(r.payments), r.group, r.note, units.get(r.tse?.unit ?? '') ?? null, r.tse?.transaction ?? null, r.tse?.counter ?? null, r.tse?.error ?? '')
      r.lines.forEach((l, position) => line!.run(id, position, l.text, l.type, l.quantity, l.price, l.rate, l.gross, l.discount, Number(l.void)))
      count++
    }
    db.run('UPDATE tillClosings SET receipts = ? WHERE id = ?', [seen.size, closingId])
  }
  receipt!.finalize()
  line!.finalize()
  return count
}

export interface TillFile {
  id: number
  documentId: number
  format: 'dsfinvk' | 'dfka' | 'tse'
  name: string
  start: string | null
  end: string | null
  closings: number
  /** Log messages for a TSE. */
  receipts: number
  problems: string
  unitId: number | null
  device: string | null
  signatures: string | null
  /** What the revocation lists said, as JSON. */
  revocation: string | null
  pending: number
  createdAt: string
}
export function getFile(db: Db, clientId: number, id: number): TillFile {
  const row = db.one<TillFile>('SELECT * FROM tillFiles WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Datei gibt es im Kassenarchiv nicht.', undefined, 404)
  return row
}

/** For a file loaded for the wrong client. The original stays with the documents. */
export function removeFile(db: Db, clientId: number, id: number): TillFile {
  const file = getFile(db, clientId, id)
  if (db.value('SELECT 1 FROM cashReports WHERE clientId = ? AND documentId = ? AND cancelled = 0', [clientId, file.documentId])) throw new AppError('Aus dieser Datei sind Abschlüsse im Kassenbuch. Bitte zuerst dort löschen oder stornieren.')
  db.remove('tillFiles', id)
  return file
}
