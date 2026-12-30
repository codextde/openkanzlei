import { type CrisisInput, emptyCrisis } from '../../../core/advisory/crisis.ts'
import type { AssetLine } from '../../../core/advisory/valuation.ts'
import { addMonths, diffDays, today } from '../../../core/dates.ts'
import { round, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { type Client, corporations } from '../../module.ts'
import { fiscalYearAt, fiscalYears } from '../clients/index.ts'
import { cashKinds, type CashItem, liquidityPreview } from '../costing/liquidity.ts'
import { openItems } from '../opos/service.ts'
import { hgbStatement, position } from '../reports/service.ts'

/** First input of the crisis check from bookings, open items and the liquidity plan. Liquidation values and the going concern stay open. */
export function suggestCrisis(db: Db, client: Client, books: AssetLine[]): CrisisInput {
  const date = today()
  const form = client.legalForm === 'gmbh' || client.legalForm === 'ug' || client.legalForm === 'ag' ? client.legalForm : 'other'
  const empty = { ...emptyCrisis(date), limited: (corporations.includes(client.legalForm) && client.legalForm !== 'verein' && client.legalForm !== 'stiftung') || client.legalForm === 'gmbh_co_kg', form } as const
  if (client.legalForm === 'privat' || !fiscalYears(db, client.id).length) return empty
  const plan = liquidityPreview(db, client, date)
  const items = plan.items.filter((i) => !i.hidden && i.amount !== 0)
  const drawn = -sum(plan.accounts.filter((a) => a.balance < 0).map((a) => a.balance))
  const overdue = openItems(db, client.id, { asOf: date }).filter((o) => o.kind === 'supplier' && o.dueDate <= date && o.open > 0)
  const isDue = new Set(overdue.map((o) => `opos:${o.entryId}`))
  const rest = items.filter((i) => !isDue.has(i.ref))
  const within = (from: number, to: number) => rest.filter((i) => diffDays(date, i.date) > from && diffDays(date, i.date) <= to)
  const flow = (list: CashItem[]) => ({ in: sum(list.filter((i) => i.amount > 0).map((i) => i.amount)), out: -sum(list.filter((i) => i.amount < 0).map((i) => i.amount)) })
  const grouped = (list: CashItem[]) => [...Map.groupBy(list, (i) => i.kind)].map(([kind, l]) => ({ label: cashKinds[kind], amount: Math.abs(sum(l.map((i) => i.amount))) }))
  const overdueSum = sum(overdue.map((o) => o.open))

  const start = `${date.slice(0, 7)}-01`
  const monthly = (n: number) => flow(rest.filter((i) => (n === 0 ? i.date < addMonths(start, 2) : i.date >= addMonths(start, n + 1) && i.date < addMonths(start, n + 2))))
  const known = [monthly(0), monthly(1)]
  // Beyond the plan of 13 weeks its average goes on.
  const all = flow(rest)
  const usual = { in: round(all.in / 3), out: round(all.out / 3) }
  const months = Array.from({ length: 24 }, (_, n) => ({ ...(known[n] ?? usual), financing: 0 }))
  months[0]!.out += overdueSum

  const statement = hgbStatement(db, client.id, fiscalYearAt(db, client.id, date) ?? fiscalYears(db, client.id)[0]!)
  const cashLike = position(statement, 'aktiva.B.IV')?.label
  const [assets, debts] = [books.filter((l) => l.side === 'asset'), books.filter((l) => l.side === 'debt')]
  return {
    ...empty,
    funds: plan.accounts.filter((a) => a.balance > 0).map((a) => ({ label: `${a.nr} ${a.name}`, amount: a.balance })), creditFree: Math.max(0, plan.settings.creditLine - drawn),
    due: [...[...Map.groupBy(overdue, (o) => o.name)].map(([label, list]) => ({ label, amount: sum(list.map((o) => o.open)) })), ...(drawn > plan.settings.creditLine ? [{ label: 'Überzogene Konten über der Kreditlinie', amount: drawn - plan.settings.creditLine }] : [])],
    soonIn: grouped(within(0, 21).filter((i) => i.amount > 0)), soonOut: grouped(within(0, 21).filter((i) => i.amount < 0)),
    weeks: Array.from({ length: 13 }, (_, n) => { const w = flow(within(n === 0 ? -1 : n * 7, (n + 1) * 7)); return n === 0 ? { in: w.in, out: w.out + overdueSum } : w }), months,
    assets: assets.map((a) => ({ label: a.label, book: a.book, liquidation: a.label === cashLike ? a.book : null })), debts: debts.map((d) => ({ label: d.label, amount: Math.max(0, d.book), subordinated: false })),
    capital: Math.max(0, position(statement, 'passiva.A.I')?.amount ?? 0), equity: sum(assets.map((a) => a.book)) - sum(debts.map((d) => d.book)),
  }
}
