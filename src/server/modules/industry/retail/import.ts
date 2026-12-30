import { decodeText } from '../../../../core/bank/csv.ts'
import { readSettlements } from '../../../../core/industry/retail/read.ts'
import { type Platform, platforms, type ReadResult, type Settlement, SettlementError } from '../../../../core/industry/retail/types.ts'
import { sum } from '../../../../core/money.ts'
import { type Db, json } from '../../../db.ts'
import { AppError, type Client } from '../../../module.ts'
import { saveDocument } from '../../files/service.ts'

export interface Imported {
  platform: Platform
  added: number
  /** Settlements, or lines of the PayPal account, that were here before. */
  known: number
  skipped: ReadResult['skipped']
  ids: number[]
}

/** PayPal files overlap: a payment that is here already is left out, and what is new in a month becomes a settlement of its own. */
function onlyNew(db: Db, clientId: number, s: Settlement): Settlement | null {
  const same = db.all<{ payoutId: string; rows: string; payouts: string }>("SELECT payoutId, rows, payouts FROM retailSettlements WHERE clientId = ? AND platform = ? AND (payoutId = ? OR payoutId LIKE ? || '/%')", [clientId, s.platform, s.payoutId, s.payoutId])
  if (same.length === 0) return s
  if (s.platform !== 'paypal') return null
  const refs = new Set(same.flatMap((r) => [...json<Settlement['rows']>(r.rows, []), ...json<Settlement['payouts']>(r.payouts, [])].map((x) => x.ref)))
  const rows = s.rows.filter((r) => !refs.has(r.ref))
  const payouts = s.payouts.filter((p) => !refs.has(p.ref ?? null))
  if (rows.length + payouts.length === 0) return null
  return { ...s, rows, payouts, total: sum(rows.map((r) => r.amount)), payoutId: `${s.payoutId}/${same.length + 1}` }
}

/** Reads a file and keeps each payout once. The file itself goes to the documents, as the voucher of the entries. */
export function importFile(db: Db, client: Client, file: { name: string; mime: string; bytes: Uint8Array }, userId: number | null): Imported {
  let result: ReadResult
  try {
    result = readSettlements(decodeText(file.bytes))
  } catch (error) {
    if (error instanceof SettlementError) throw new AppError(error.message, 'file')
    throw error
  }
  return db.tx(() => {
    const fresh = result.settlements.map((s) => onlyNew(db, client.id, s)).filter((s) => s !== null)
    const report = { platform: result.platform, added: fresh.length, known: result.settlements.length - fresh.length, skipped: result.skipped }
    if (fresh.length === 0) return { ...report, ids: [] }
    const last = fresh.map((s) => s.date).sort().at(-1)!
    const documentId = saveDocument(db, { clientId: client.id, name: file.name, mime: file.mime || 'text/csv', bytes: file.bytes, kind: 'bank', status: 'filed', title: `Abrechnung ${platforms[result.platform]}`, number: fresh.length === 1 ? fresh[0]!.payoutId : null, date: last, source: 'retail', userId })
    const ids = fresh.map((s) => db.insert('retailSettlements', {
      clientId: client.id, platform: s.platform, payoutId: s.payoutId, date: s.date, start: s.from, end: s.to, currency: s.currency, total: s.total, amount: sum(s.rows.map((r) => r.amount)),
      rows: JSON.stringify(s.rows), payouts: JSON.stringify(s.payouts), documentId, createdAt: new Date().toISOString(), createdBy: userId,
    }))
    return { ...report, ids }
  })
}
