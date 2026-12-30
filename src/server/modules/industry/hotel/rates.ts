import { findWrongRates, type RevenueLine, taxDifference, type WrongRate } from '../../../../core/industry/hotel/rateCheck.ts'
import { sum } from '../../../../core/money.ts'
import { isVatCode, vatRules } from '../../../../core/vat/codes.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { getChart } from '../../ledger/chart.ts'
import { getEntry, post, reverseEntry, updateEntry } from '../../ledger/service.ts'
import { hotelOf, rolesOf } from './settings.ts'

export interface RateRow extends WrongRate {
  name: string
  /** Account with the right rate. */
  target: string
  /** Tax to pay more (or less) when the price stays. */
  difference: number
  locked: boolean
  doc1: string | null
}

export function wrongRates(db: Db, client: Client, fy: FiscalYear): RateRow[] {
  if (client.vatMethod === 'none') return []
  const chart = getChart(db, client)
  const h = hotelOf(db, client)
  const rows = db.all<{ entryId: number; date: string; text: string | null; doc1: string | null; journalNo: number | null; account: string; code: string; gross: number }>(
    `SELECT p.entryId, e.date, e.text, e.doc1, e.journalNo, MAX(CASE WHEN p.vatRole = 'base' THEN p.account END) AS account, p.vatCode AS code, SUM(p.credit - p.debit) AS gross
     FROM postings p JOIN entries e ON e.id = p.entryId
     WHERE p.clientId = ? AND p.fiscalYearId = ? AND p.phase = 'run' AND p.vatRole IN ('base','out','pending') AND e.reversal = 0 AND e.reversalOf IS NULL AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id)
     GROUP BY p.entryId, p.vatCode HAVING MAX(p.vatRole = 'base') ORDER BY e.date, e.id`, [client.id, fy.id])
  const info = new Map(rows.map((r) => [r.entryId, r]))
  const lines = rows.flatMap((r): RevenueLine[] => {
    if (chart.get(r.account)?.bwa !== 'umsatz' || !isVatCode(r.code) || vatRules[r.code].direction !== 'out') return []
    const used = rolesOf(h, r.account)
    // Food to take away always had the reduced rate: on a shared account only the text can tell.
    const role = used.includes('away') ? null : (used[0] ?? null)
    return [{ entryId: r.entryId, date: r.date, account: r.account, role, rate: vatRules[r.code].rate, gross: r.gross, text: r.text ?? '' }]
  })
  return findWrongRates(lines).map((f) => {
    const { journalNo, doc1 } = info.get(f.entryId)!
    const target = h.accounts[f.reason === 'drinks' ? 'drinks' : f.reason === 'food' ? 'food7' : 'food19']
    return { ...f, name: chart.get(f.account)?.name ?? f.account, target, difference: taxDifference(f.gross, f.rate, f.should), locked: journalNo !== null, doc1 }
  })
}

/** Moves sales to the account with the right rate: open entries are changed, locked ones reversed and booked again. */
export function fixRates(db: Db, client: Client, entryIds: number[], userId: number | null): { fixed: number; difference: number } {
  return db.tx(() => {
    const chart = getChart(db, client)
    const wanted = entryIds.map((id) => getEntry(db, client.id, id))
    const years = [...new Set(wanted.map((e) => e.fiscalYearId))].map((id) => db.one<FiscalYear>('SELECT * FROM fiscalYears WHERE id = ? AND clientId = ?', [id, client.id])!)
    const found = new Map(years.flatMap((fy) => wrongRates(db, client, fy)).map((r) => [r.entryId, r]))
    for (const entry of wanted) {
      const row = found.get(entry.id)
      if (!row) throw new AppError('Bei einer dieser Buchungen stimmt der Steuersatz schon. Bitte die Seite neu laden.')
      const target = chart.get(row.target)
      if (!target) throw new AppError(`Das Konto ${row.target} fehlt.`)
      const side = entry.account === row.account ? 'account' : 'contra'
      const next = { ...entry, [side]: target.nr, taxKey: target.auto ? null : row.should === 7 ? '2' : '3', reversal: false }
      if (entry.journalNo === null) updateEntry(db, client.id, entry.id, next, userId)
      else {
        reverseEntry(db, client.id, entry.id, { userId })
        post(db, client.id, [{ ...next, origin: `hotel:rate:${entry.id}` }], { userId, origin: 'manual' })
      }
    }
    return { fixed: wanted.length, difference: sum(wanted.map((e) => found.get(e.id)!.difference)) }
  })
}
