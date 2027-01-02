import { addMonths, localDay } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import { isA, under } from '../../../core/public/accounts.ts'
import { taxInPayment } from '../../../core/public/vat.ts'
import { periodRange } from '../../../core/vat/periods.ts'
import type { FiscalYear } from '../clients/index.ts'
import { annualOnly, filedReturn, returnsOf } from '../vat/service.ts'
import type { Books } from './base.ts'
import type { Activity } from './businesses.ts'
import { taxAccounts, vatPlaces } from './vatAccounts.ts'

/** A monthly sum between two accounts; positive: the first one is debited. */
export interface Move {
  month: string
  account: string
  contra: string
  amount: Cents
}
interface Line {
  id: number
  month: string
  origin: string | null
  account: string
  amount: Cents
}
/** An entry with tax has more than two lines; every debit finds a credit of the same size. */
function pairs(lines: Line[]): Move[] {
  const [debits, credits] = [lines.filter((l) => l.amount > 0).map((l) => ({ ...l })), lines.filter((l) => l.amount < 0).map((l) => ({ ...l }))]
  const list: Move[] = []
  for (const d of debits) for (const c of credits) {
    const amount = Math.min(d.amount, -c.amount)
    if (!amount) continue
    list.push({ month: d.month, account: d.account, contra: c.account, amount })
    d.amount -= amount
    c.amount += amount
  }
  return list
}
function entriesOf(b: Books, a: Activity, fy: FiscalYear): Line[][] {
  const lines = b.db.all<Line>(
    `SELECT e.id, substr(e.date, 1, 7) AS month, e.origin, p.account, p.debit - p.credit AS amount FROM postings p JOIN entries e ON e.id = p.entryId
     WHERE p.clientId = ? AND p.fiscalYearId = ? AND p.phase <> 'open' AND e.cost1 IN (SELECT value FROM json_each(?)) ORDER BY e.id, p.id`,
    [b.clientId, fy.id, JSON.stringify(a.products)],
  )
  return [...Map.groupBy(lines, (l) => l.id).values()]
}

/** What the products of a business have done in the books of the municipality. Payments among the accounts of the finance statement stay out. */
export const movesOf = (b: Books, a: Activity, fy: FiscalYear, cash: boolean): Move[] => (cash ? cashMoves(b, a, fy) : accrued(b, a, fy))
function accrued(b: Books, a: Activity, fy: FiscalYear): Move[] {
  const kept = (nr: string) => (['asset', 'liability', 'income', 'expense'] as const).some((side) => isA(b.profile, side, nr))
  return entriesOf(b, a, fy).flatMap((e) => pairs(e.filter((l) => l.amount && kept(l.account))))
}

/** Claims, debts and accruals do not count on the cash basis; the payments behind them do. */
const byClaim = /^public:(item|run|pay|clear|vatdue|vat):/
/** Income and expenses in the month they were received and paid (§ 4 Abs. 3 EStG), depreciation as in the asset register. */
function cashMoves(b: Books, a: Activity, fy: FiscalYear): Move[] {
  const places = vatPlaces(b)
  const counts = (nr: string) => isA(b.profile, 'income', nr) || isA(b.profile, 'expense', nr) || under(b.profile.register, nr) || under(b.profile.liquid, nr) || taxAccounts(b).includes(nr)
  const bank = b.profile.accounts.bank
  const direct = entriesOf(b, a, fy).filter((e) => !byClaim.test(e[0]!.origin ?? '')).flatMap((e) => pairs(e.filter((l) => l.amount))).filter((m) => counts(m.account) && counts(m.contra))
  const paid = b.db.all<{ itemId: number; month: string; paid: Cents; direction: 'in' | 'out'; account: string; amount: Cents; tax: Cents; before: Cents }>(
    `SELECT i.id AS itemId, substr(s.date, 1, 7) AS month, s.amount AS paid, i.direction, i.account, i.amount, i.tax,
       (SELECT COALESCE(SUM(x.amount), 0) FROM publicSettlements x WHERE x.itemId = i.id AND x.id < s.id AND x.reversed = 0) AS before
     FROM publicSettlements s JOIN publicItems i ON i.id = s.itemId
     WHERE s.clientId = ? AND s.reversed = 0 AND s.kind IN ('payment', 'clearing', 'offset') AND s.date BETWEEN ? AND ? AND i.product IN (SELECT value FROM json_each(?))`,
    [b.clientId, fy.start, fy.end, JSON.stringify(a.products)],
  ).filter((p) => counts(p.account)).flatMap((p) => {
    const tax = places ? taxInPayment(p, p.before, p.paid) : 0
    const move = (account: string, amount: Cents): Move => ({ month: p.month, account: bank, contra: account, amount: p.direction === 'in' ? amount : -amount })
    return [move(p.account, p.paid - tax), ...(tax ? [move(p.direction === 'in' ? places!.output : places!.input, tax)] : [])]
  })
  return [...direct, ...paid, ...(places ? taxPaid(b, a, fy) : [])]
}
/**
 * The part of the business in what the municipality pays to the tax office: an expense when it is paid. What is due by 10 January belongs
 * to the year before (§ 11 Abs. 2 Satz 2 EStG).
 */
function taxPaid(b: Books, a: Activity, fy: FiscalYear): Move[] {
  const { office } = vatPlaces(b)!
  const move = (month: string, amount: Cents): Move[] => (amount && month >= fy.start.slice(0, 7) && month <= fy.end.slice(0, 7) ? [{ month, account: office, contra: b.profile.accounts.bank, amount }] : [])
  const year = Number(fy.start.slice(0, 4))
  const periods = new Set([year - 1, year].flatMap((y) => returnsOf(b.db, b.clientId, 'ustva', `${y}-%`).filter((r) => r.status === 'filed').map((r) => r.period)))
  const advance = [...periods].flatMap((period) => {
    const { from, to } = periodRange(period)
    const due = addMonths(`${to.slice(0, 7)}-01`, b.client.vatExtension ? 2 : 1).slice(0, 7)
    return move(due.endsWith('-01') ? `${Number(due.slice(0, 4)) - 1}-12` : due, taxOf(b, a, from, to, false))
  })
  const annual = [year - 2, year - 1, year].flatMap((y) => {
    const row = filedReturn(b.db, b.clientId, 'ust', String(y))
    return row?.filedAt ? move(localDay(row.filedAt).slice(0, 7), taxOf(b, a, `${y}-01-01`, `${y}-12-31`, true)) : []
  })
  return [...advance, ...annual]
}
/** Tax the products of the business have caused: owed less deducted. `annual`: only what the annual return alone takes. */
const taxOf = (b: Books, a: Activity, from: string, to: string, annual: boolean): Cents => {
  const { input } = vatPlaces(b)!
  return b.db.value<number>(
    `SELECT SUM(p.credit - p.debit) FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND p.date BETWEEN ? AND ? AND e.cost1 IN (SELECT value FROM json_each(?))
       AND (${annual ? '0' : "p.vatRole IN ('in', 'out')"} OR (p.account = ? AND p.vatCode IS NULL AND COALESCE(e.origin, '') ${annual ? '' : 'NOT '}LIKE '${annualOnly}%' AND COALESCE(e.origin, '') NOT LIKE 'public:vat:%'))`,
    [b.clientId, from, to, JSON.stringify(a.products), input],
  ) ?? 0
}

/**
 * What a business settles with the municipality: money, and the tax the municipality owes for it. On the cash basis the tax it receives is
 * income and the tax it pays is an expense, so these accounts need a counterpart.
 */
export const isSettled = (b: Books, nr: string, cash: boolean): boolean => under(b.profile.liquid, nr) || (!cash && taxAccounts(b).includes(nr))
export const targetOf = (b: Books, a: Activity, nr: string, cash: boolean): string | null => (isSettled(b, nr, cash) ? a.settling : (a.mapping[nr] ?? null))
