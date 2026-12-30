import { z } from 'zod'
import { endOfMonth, formatMonth } from '../../../../core/dates.ts'
import { healthNr } from '../../../../core/industry/health/accounts.ts'
import { type Prescriptions, prescriptionClaim } from '../../../../core/industry/health/pharmacy.ts'
import { health as pack } from '../../../../core/industry/packs/health.ts'
import { rateAt } from '../../../../core/industry/rates.ts'
import type { EntryInput } from '../../../../core/ledger/types.ts'
import { round } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { json } from '../../../db.ts'
import { AppError, type Client, client, zCents, zId, zMonth } from '../../../module.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { getChart } from '../../ledger/chart.ts'
import { monthsOf } from '../../reports/data.ts'
import { deleteEntry, getEntry, post, reverseEntry } from '../../ledger/service.ts'
import { requirePack } from '../store.ts'
import { zRange } from './income.ts'

/** Sales and purchases that belong together; offsets of our own accounts. */
const assortments = [
  { id: 'rx', label: 'Verschreibungspflichtig', sales: [110, 111, 118], goods: [120] }, { id: 'otc', label: 'Rezeptfrei', sales: [112], goods: [121] },
  { id: 'free', label: 'Freiwahl, Kosmetik und Nahrungsmittel', sales: [114, 115], goods: [122, 123] }, { id: 'other', label: 'Rezepturen, Hilfsmittel und Heime', sales: [113, 116], goods: [] },
]

export function pharmacyView(db: Db, c: Client, from: string, to: string) {
  const chart = getChart(db, c)
  const used = new Set<string>()
  const booked = new Map(
    db.all<{ account: string; amount: number }>("SELECT account, SUM(credit - debit) AS amount FROM postings WHERE clientId = ? AND date BETWEEN ? AND ? AND phase <> 'open' AND book IN ('all', 'hgb') GROUP BY account", [c.id, from, to]).map((r) => [r.account, r.amount]),
  )
  const on = (list: number[]) => list.reduce((n, x) => {
    const nr = chart.std(healthNr(c.chart, x))
    used.add(nr)
    return n + (booked.get(nr) ?? 0)
  }, 0)
  const rows = assortments.map((a) => ({ id: a.id, label: a.label, sales: on(a.sales), goods: -on(a.goods) }))
  const discount = -on([118])
  const bonus = on([124])
  const rest = { id: 'rest', label: 'Ohne Sortiment', sales: 0, goods: -bonus }
  for (const [nr, amount] of booked) {
    const account = chart.get(nr)
    if (used.has(nr) || !account) continue
    if (account.kind === 'revenue' && account.bwa === 'umsatz') rest.sales += amount
    else if (account.kind === 'expense' && account.bwa === 'material') rest.goods -= amount
  }
  const all = [...rows, rest].filter((r) => r.sales !== 0 || r.goods !== 0)
  const sales = all.reduce((n, r) => n + r.sales, 0)
  const margin = sales - all.reduce((n, r) => n + r.goods, 0)
  const figures = (s: number, m: number) => (s > 0 ? round((m / s) * 100, 1) : null)
  return { rows: all.map((r) => ({ ...r, margin: r.sales - r.goods, rate: figures(r.sales, r.sales - r.goods), share: figures(sales, r.sales) })), total: { sales, goods: sales - margin, margin, rate: figures(sales, margin) }, discount, bonus }
}

interface Row extends Prescriptions {
  id: number
  month: string
  received: number | null
  entryIds: string
}
const ratesAt = (month: string) => {
  const day = endOfMonth(`${month}-01`)
  return { pack: rateAt(pack.rates!, 'packDiscount', day), other: rateAt(pack.rates!, 'otherDiscount', day), vat: 19 }
}

export const prescriptions = (db: Db, clientId: number, from: string, to: string) =>
  db.all<Row>('SELECT id, month, packs, rx, other, copay, fee, received, entryIds FROM healthPrescriptions WHERE clientId = ? AND month BETWEEN ? AND ? ORDER BY month DESC', [clientId, from.slice(0, 7), to.slice(0, 7)]).map(({ entryIds, ...r }) => {
    const claim = prescriptionClaim(r, ratesAt(r.month))
    return { ...r, ...claim, booked: json<number[]>(entryIds, []), difference: r.received === null ? null : r.received - claim.payout }
  })

const find = (db: Db, clientId: number, id: number): Row => {
  const row = db.one<Row>('SELECT * FROM healthPrescriptions WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Abrechnung gibt es nicht.', undefined, 404)
  return row
}

/** Discount and fee against the claim on the clearing centre; the sales themselves come from the till. */
export function bookPrescriptions(db: Db, c: Client, id: number, userId: number | null): number[] {
  const row = find(db, c.id, id)
  if (json<number[]>(row.entryIds, []).length) throw new AppError('Diese Abrechnung ist schon gebucht.')
  const chart = getChart(db, c)
  const nr = (n: number) => chart.std(healthNr(c.chart, n))
  const { discount } = prescriptionClaim(row, ratesAt(row.month))
  const base = { date: endOfMonth(`${row.month}-01`), side: 'S' as const, contra: nr(130), doc1: `RZ ${row.month}` }
  const entries: EntryInput[] = [
    { ...base, amount: discount, account: nr(118), text: `Kassenabschlag ${formatMonth(row.month)}` },
    { ...base, amount: row.fee, account: nr(126), taxKey: '9', text: `Rezeptabrechnung ${formatMonth(row.month)}` },
  ].filter((e) => e.amount > 0)
  if (!entries.length) throw new AppError('Es gibt keinen Abschlag und keine Gebühr zu buchen.')
  const ids = post(db, c.id, entries, { userId, origin: 'manual' })
  db.update('healthPrescriptions', id, { entryIds: JSON.stringify(ids) })
  return ids
}

export function unbookPrescriptions(db: Db, c: Client, id: number, userId: number | null): void {
  for (const entryId of json<number[]>(find(db, c.id, id).entryIds, [])) {
    if (!db.value('SELECT 1 FROM entries WHERE id = ? AND clientId = ?', [entryId, c.id])) continue
    if (getEntry(db, c.id, entryId).journalNo === null) deleteEntry(db, c.id, entryId, userId)
    else if (!db.value('SELECT 1 FROM entries WHERE reversalOf = ?', [entryId])) reverseEntry(db, c.id, entryId, { userId })
  }
  db.update('healthPrescriptions', id, { entryIds: '[]' })
}

export const pharmacyOverview = (db: Db, c: Client, fy: FiscalYear, from: string, to: string) => ({ ...pharmacyView(db, c, from, to), prescriptions: prescriptions(db, c.id, fy.start, fy.end), rates: Object.fromEntries(monthsOf(fy).map((m) => [m, ratesAt(m)])) })

const amount = zCents.nonnegative()
export const pharmacyApi = {
  healthPharmacy: client('rewe:read', zRange, (c, i) => {
    requirePack(c.db, c.clientId, 'health')
    return pharmacyOverview(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), i.from, i.to)
  }),
  healthSavePrescriptions: client('rewe:write', { id: zId.optional(), month: zMonth, packs: z.number().int().min(0).max(1_000_000), rx: amount, other: amount, copay: amount, fee: amount, received: amount.nullable() }, (c, i) => {
    requirePack(c.db, c.clientId, 'health')
    const { clientId: _, id, ...row } = i as typeof i & { clientId?: number }
    const same = c.db.value<number>('SELECT id FROM healthPrescriptions WHERE clientId = ? AND month = ?', [c.clientId, i.month])
    if (same && same !== id) throw new AppError(`Für ${formatMonth(i.month)} gibt es schon eine Abrechnung.`, 'month')
    if (id) {
      const before = find(c.db, c.clientId, id)
      const changed = (['month', 'packs', 'rx', 'other', 'fee'] as const).some((k) => before[k] !== row[k])
      if (changed && json<number[]>(before.entryIds, []).length) throw new AppError('Diese Abrechnung ist gebucht. Bitte zuerst die Buchung zurücknehmen.')
      c.db.update('healthPrescriptions', id, row)
    }
    const saved = id ?? c.db.insert('healthPrescriptions', { clientId: c.clientId, ...row })
    c.audit(id ? 'update' : 'create', 'healthPrescriptions', saved, row)
    return { id: saved }
  }),
  healthBookPrescriptions: client('rewe:write', { id: zId }, (c, i) => {
    const entryIds = bookPrescriptions(c.db, c.client, i.id, c.user.id)
    c.audit('book', 'healthPrescriptions', i.id, { entryIds })
    return { entryIds }
  }),
  healthUnbookPrescriptions: client('rewe:write', { id: zId }, (c, i) => {
    unbookPrescriptions(c.db, c.client, i.id, c.user.id)
    c.audit('undo', 'healthPrescriptions', i.id)
    return true
  }),
  healthRemovePrescriptions: client('rewe:write', { id: zId }, (c, i) => {
    if (json<number[]>(find(c.db, c.clientId, i.id).entryIds, []).length) throw new AppError('Diese Abrechnung ist gebucht. Bitte zuerst die Buchung zurücknehmen.')
    c.db.remove('healthPrescriptions', i.id)
    c.audit('delete', 'healthPrescriptions', i.id)
    return true
  }),
}
