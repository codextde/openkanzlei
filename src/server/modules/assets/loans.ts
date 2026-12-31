import { z } from 'zod'
import { accruedInterest, debtAt, disagioPlan, type LoanRow, loanPlan, type LoanTerms, type RemainingTerms, remainingTerms } from '../../../core/assets/loan.ts'
import { addDays, diffDays } from '../../../core/dates.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { type Cents, sum } from '../../../core/money.ts'
import { type Db, json } from '../../db.ts'
import { AppError, client, type Client, withOlderDays, zCents, zDate, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { type FiscalYear, fiscalYear, fiscalYearAt } from '../clients/index.ts'
import { requireLink } from '../documents/access.ts'
import { getChart } from '../ledger/chart.ts'
import { post } from '../ledger/service.ts'
import { standardAccount } from './accounts.ts'
import type { DueContext, DueItem } from './due.ts'
import { checkDocument } from './store.ts'
import { mainBook } from './types.ts'

export const zLoanTerms = z.object({
  amount: zCents.positive(),
  payout: zDate,
  disagio: zCents.nonnegative().default(0),
  kind: z.enum(['annuity', 'linear', 'bullet']),
  rate: z.number().min(0).max(30),
  rates: z.array(z.object({ from: zDate, rate: z.number().min(0).max(30) })).max(40).default([]),
  every: z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)]).default(1),
  first: zDate,
  end: zDate,
  repayFrom: zDate.nullable().default(null),
  instalment: zCents.positive().nullable().default(null),
  dayCount: z.enum(['30/360', 'act/360', 'act/365']).default('30/360'),
  fee: zCents.nonnegative().default(0),
  extras: z.array(z.object({ date: zDate, amount: zCents.positive() })).max(100).default([]),
  fixedUntil: zDate.nullable().default(null),
  opening: z.object({ date: zDate, rest: zCents.nonnegative() }).nullable().default(null),
})
const nr = z.string().regex(/^\d{4,9}$/, 'Konto fehlt')
const text = (max: number) => z.string().trim().max(max).nullable().default(null)
const zLoan = z.object({
  name: z.string().trim().min(2, 'Bezeichnung fehlt').max(120),
  lender: z.string().trim().min(2, 'Darlehensgeber fehlt').max(120),
  contractNo: text(40), purpose: text(200), documentId: zId.nullable().default(null),
  account: nr, interestAccount: nr, feeAccount: nr.nullable().default(null), moneyAccount: nr.nullable().default(null),
  terms: zLoanTerms, collateral: text(200), secured: zCents.nonnegative().default(0), notes: text(4000),
})
export type LoanInput = z.input<typeof zLoan>
export type Loan = z.output<typeof zLoan> & { id: number }

export const loadLoans = (db: Db, clientId: number): Loan[] =>
  readRows('Darlehen', db.all<Omit<Loan, 'terms'> & { terms: string }>('SELECT * FROM loans WHERE clientId = ? ORDER BY name', [clientId]), (r) => ({ ...r, terms: withOlderDays(() => zLoanTerms.parse(json(r.terms, {}))) }))
function getLoan(db: Db, clientId: number, id: number): Loan {
  const found = loadLoans(db, clientId).find((l) => l.id === id)
  if (!found) throw new AppError('Dieses Darlehen gibt es nicht.', undefined, 404)
  return found
}
function check(t: LoanTerms): void {
  if (t.first < t.payout) throw new AppError('Die erste Rate liegt vor der Auszahlung.', 'first')
  if (t.end < t.first) throw new AppError('Das Ende liegt vor der ersten Rate.', 'end')
  if (t.disagio >= t.amount) throw new AppError('Das Disagio ist so hoch wie das Darlehen.', 'disagio')
  const first = loanPlan(t).find((r) => !r.extra)
  if (t.kind === 'annuity' && t.instalment !== null && first && t.instalment <= first.interest && !t.repayFrom) throw new AppError('Die Rate deckt nicht einmal die Zinsen.', 'instalment')
}
export function saveLoan(db: Db, clientId: number, input: LoanInput, id?: number, userId: number | null = null): number {
  const i = zLoan.parse(input)
  check(i.terms)
  const row = { ...i, terms: JSON.stringify(i.terms) }
  checkDocument(db, clientId, i.documentId, id ? getLoan(db, clientId, id).documentId : null)
  if (!id) return db.insert('loans', { ...row, clientId, createdAt: new Date().toISOString(), createdBy: userId })
  db.update('loans', id, row)
  return id
}

export function disagioDue(c: DueContext): DueItem[] {
  if (mainBook(c.client) !== 'hgb') return []
  return loadLoans(c.db, c.client.id).filter((l) => l.terms.disagio).flatMap((l): DueItem[] => {
    const planned = sum([...disagioPlan(l.terms)].filter(([m]) => m >= c.fy.start.slice(0, 7) && m <= c.to.slice(0, 7)).map(([, a]) => a))
    const amount = planned - (c.booked.get(`loan:${l.id}:disagio:all`) ?? 0)
    return amount ? [{ source: 'loan', refId: l.id, number: '', name: l.name, kind: 'disagio', book: 'all', debit: standardAccount(c.chart, 'disagioCost'), credit: standardAccount(c.chart, 'disagio'), cost1: null, cost2: null, amount }] : []
  })
}

export interface LoanTermsRow extends RemainingTerms {
  loanId: number
  name: string
  lender: string
  account: string
  /** Amount secured by liens or similar rights and what secures it (§ 285 Nr. 1 Buchst. b HGB). */
  secured: Cents
  collateral: string | null
}
/** Loans on a day by remaining term, for the schedule of liabilities. */
export const loanTerms = (db: Db, clientId: number, date: string): LoanTermsRow[] =>
  loadLoans(db, clientId).map((l) => {
    const rows = loanPlan(l.terms)
    const rest = debtAt(l.terms, rows, date)
    return { loanId: l.id, name: l.name, lender: l.lender, account: l.account, ...(rest ? remainingTerms(rows, date) : { total: 0, upTo1: 0, from1To5: 0, over5: 0 }), secured: Math.min(l.secured, rest), collateral: l.collateral }
  }).filter((r) => r.total > 0)

interface Matched extends LoanRow {
  /** Entry on the loan account with this repayment. */
  booked: boolean
}
/** Which repayments are in the ledger: same amount on the account, at most 20 days apart, each entry once. */
function matched(db: Db, clientId: number, loan: Loan, rows: LoanRow[]): Matched[] {
  const entries = db.all<{ date: string; amount: number }>("SELECT date, debit AS amount FROM postings WHERE clientId = ? AND account = ? AND debit > 0 AND phase <> 'open' ORDER BY date", [clientId, loan.account])
  const interest = db.all<{ date: string; amount: number }>("SELECT date, debit AS amount FROM postings WHERE clientId = ? AND account = ? AND debit > 0 AND phase <> 'open' ORDER BY date", [clientId, loan.interestAccount])
  const take = (list: typeof entries, date: string, amounts: Cents[]) => {
    const at = list.findIndex((e) => amounts.includes(e.amount) && Math.abs(diffDays(e.date, date)) <= 20)
    if (at >= 0) list.splice(at, 1)
    return at >= 0
  }
  return rows.map((r) => ({ ...r, booked: r.repayment ? take(entries, r.date, [r.repayment, r.repayment + r.interest, r.repayment + r.interest + r.fee]) : take(interest, r.date, [r.interest, r.interest + r.fee]) }))
}

/** Turnover of the year and balance at its end; of the opening entries only the first year counts, the others repeat balances. */
function ledgerOf(db: Db, clientId: number, fy: FiscalYear): Map<string, { debit: Cents; credit: Cents; balance: Cents }> {
  const rows = db.all<{ account: string; debit: number; credit: number; balance: number }>(
    `SELECT account, SUM(debit - credit) AS balance, SUM(CASE WHEN phase <> 'open' AND date >= $from THEN debit ELSE 0 END) AS debit, SUM(CASE WHEN phase <> 'open' AND date >= $from THEN credit ELSE 0 END) AS credit
     FROM postings WHERE clientId = $clientId AND book IN ('all', 'hgb') AND date <= $to
       AND (phase <> 'open' OR fiscalYearId = (SELECT id FROM fiscalYears WHERE clientId = $clientId ORDER BY start LIMIT 1)) GROUP BY account`, { clientId, from: fy.start, to: fy.end })
  return new Map(rows.map((r) => [r.account, r]))
}

/** Plan, ledger and statement of the bank for a year, on the accounts of the loan. */
function comparison(db: Db, client: Client, loan: Loan, fy: FiscalYear) {
  const all = loadLoans(db, client.id)
  const inYear = (rows: LoanRow[]) => rows.filter((r) => r.date >= fy.start && r.date <= fy.end)
  const plan = loanPlan(loan.terms)
  const year = inYear(plan)
  const sameDebt = all.filter((l) => l.account === loan.account)
  const sameCost = all.filter((l) => l.interestAccount === loan.interestAccount)
  const ledger = ledgerOf(db, client.id, fy)
  const interestPlan = sum(sameCost.flatMap((l) => inYear(loanPlan(l.terms)).map((r) => r.interest + (l.feeAccount === loan.interestAccount ? r.fee : 0))))
  const statement = db.one<{ rest: number; interest: number; fees: number }>('SELECT rest, interest, fees FROM loanStatements WHERE loanId = ? AND clientId = ? AND fiscalYearId = ?', [loan.id, client.id, fy.id])
  return {
    plan: { interest: sum(year.map((r) => r.interest)), fees: sum(year.map((r) => r.fee)), repayment: sum(year.map((r) => r.repayment)), rest: debtAt(loan.terms, plan, fy.end) },
    ledger: { rest: -(ledger.get(loan.account)?.balance ?? 0), interest: (ledger.get(loan.interestAccount)?.debit ?? 0) - (ledger.get(loan.interestAccount)?.credit ?? 0) },
    /** Other loans on the same accounts count here too, so that both sides speak of the same thing. */
    planOnAccounts: { rest: sum(sameDebt.map((l) => debtAt(l.terms, loanPlan(l.terms), fy.end))), interest: interestPlan, others: sameDebt.length > 1 || sameCost.length > 1 },
    statement,
    accrued: accruedInterest(loan.terms, plan, fy.end),
  }
}

const loanOrigin = (id: number, date: string) => `asset:loan:${id}:${date}`

export const loansApi = {
  loans: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    return loadLoans(c.db, c.clientId).map((l) => {
      const rows = loanPlan(l.terms)
      const year = rows.filter((r) => r.date >= fy.start && r.date <= fy.end)
      return { ...l, interest: sum(year.map((r) => r.interest + r.fee)), repayment: sum(year.map((r) => r.repayment)), rest: debtAt(l.terms, rows, fy.end), remaining: remainingTerms(rows, fy.end), end: rows.at(-1)?.date ?? l.terms.end }
    })
  }),
  loan: client('rewe:read', { id: zId, fiscalYearId: zId }, (c, i) => {
    const loan = getLoan(c.db, c.clientId, i.id)
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    return { loan, rows: matched(c.db, c.clientId, loan, loanPlan(loan.terms)), comparison: comparison(c.db, c.client, loan, fy), disagio: sum([...disagioPlan(loan.terms)].filter(([m]) => m > fy.end.slice(0, 7)).map(([, a]) => a)) }
  }),
  /** The plan while the form is filled in. */
  loanPreview: client('rewe:read', { terms: zLoanTerms }, (_, i) => {
    check(i.terms)
    const rows = loanPlan(i.terms)
    return { instalment: (rows.find((r) => r.repayment && !r.extra) ?? rows[0])!, interest: sum(rows.map((r) => r.interest)), fees: sum(rows.map((r) => r.fee)), count: rows.length, end: rows.at(-1)!.date, last: rows.at(-1)! }
  }),
  saveLoan: client('rewe:write', { id: zId.optional(), loan: zLoan }, (c, i) => {
    const chart = getChart(c.db, c.client)
    for (const key of ['account', 'interestAccount', 'feeAccount', 'moneyAccount'] as const) if (i.loan[key] && !chart.get(i.loan[key])) throw new AppError(`Konto ${i.loan[key]} gibt es nicht.`, key)
    requireLink(c, c.clientId, i.loan.documentId, i.id ? getLoan(c.db, c.clientId, i.id).documentId : null)
    const id = saveLoan(c.db, c.clientId, i.loan, i.id, c.user.id)
    c.audit(i.id ? 'update' : 'create', 'loan', id, i.loan)
    return { id }
  }),
  removeLoan: client('rewe:write', { id: zId }, (c, i) => {
    const loan = getLoan(c.db, c.clientId, i.id)
    if (c.db.value("SELECT 1 FROM entries WHERE clientId = ? AND origin LIKE ? LIMIT 1", [c.clientId, `asset:loan:${loan.id}:%`])) throw new AppError('Zu diesem Darlehen sind Raten gebucht.')
    c.db.run('DELETE FROM loans WHERE id = ? AND clientId = ?', [loan.id, c.clientId])
    c.audit('delete', 'loan', loan.id, loan)
    return true
  }),
  /** Figures of the yearly statement the bank sends. */
  saveLoanStatement: client('rewe:write', { id: zId, fiscalYearId: zId, rest: zCents.nonnegative(), interest: zCents.nonnegative(), fees: zCents.nonnegative().default(0) }, (c, i) => {
    const loan = getLoan(c.db, c.clientId, i.id)
    fiscalYear(c.db, c.clientId, i.fiscalYearId)
    c.db.run('INSERT INTO loanStatements (loanId, clientId, fiscalYearId, rest, interest, fees, at, userId) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET rest = excluded.rest, interest = excluded.interest, fees = excluded.fees, at = excluded.at, userId = excluded.userId',
      [loan.id, c.clientId, i.fiscalYearId, i.rest, i.interest, i.fees, new Date().toISOString(), c.user.id])
    c.audit('statement', 'loan', loan.id, i)
    return true
  }),
  /** Books instalments split into interest, repayment and fee. */
  bookLoan: client('rewe:write', { id: zId, dates: z.array(zDate).min(1).max(60) }, (c, i) => {
    const loan = getLoan(c.db, c.clientId, i.id)
    const money = loan.moneyAccount ?? standardAccount(getChart(c.db, c.client), 'bank')
    const rows = matched(c.db, c.clientId, loan, loanPlan(loan.terms)).filter((r) => i.dates.includes(r.date))
    if (rows.some((r) => r.booked)) throw new AppError('Eine der Raten ist schon gebucht.')
    const entries = rows.flatMap((r): EntryInput[] => {
      const line = (amount: Cents, account: string, what: string): EntryInput[] => (amount ? [{ date: r.date, amount, side: 'S', account, contra: money, taxKey: null, text: `${what} ${loan.name}`.slice(0, 60), origin: loanOrigin(loan.id, r.date) }] : [])
      const same = !loan.feeAccount || loan.feeAccount === loan.interestAccount
      return [...line(r.interest + (same ? r.fee : 0), loan.interestAccount, 'Zinsen'), ...(same ? [] : line(r.fee, loan.feeAccount!, 'Gebühr')), ...line(r.repayment, loan.account, r.extra ? 'Sondertilgung' : 'Tilgung')]
    })
    const ids = post(c.db, c.clientId, entries, { origin: 'assets', batchName: 'Darlehen', userId: c.user.id })
    c.audit('book', 'loan', loan.id, { dates: i.dates, entries: ids.length })
    return { entries: ids.length }
  }),
  /** Interest since the last instalment at the end of the year, taken back on the first day of the next one. */
  accrueLoan: client('rewe:write', { id: zId, fiscalYearId: zId }, (c, i) => {
    const loan = getLoan(c.db, c.clientId, i.id)
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    const origin = loanOrigin(loan.id, `accrual:${fy.end}`)
    if (c.db.value('SELECT 1 FROM entries e WHERE clientId = ? AND origin = ? AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id)', [c.clientId, origin])) throw new AppError('Die Zinsen sind für dieses Jahr schon abgegrenzt.')
    const amount = accruedInterest(loan.terms, loanPlan(loan.terms), fy.end)
    if (!amount) throw new AppError('Zum Jahresende sind keine Zinsen aufgelaufen.')
    const chart = getChart(c.db, c.client)
    const line = { amount, account: loan.interestAccount, contra: chart.std(chart.name === 'skr03' ? '1700' : '3500'), taxKey: null, text: `Zinsabgrenzung ${loan.name}`.slice(0, 60), origin }
    const entries: EntryInput[] = [{ ...line, date: fy.end, side: 'S', phase: 'close' }]
    const next = fiscalYearAt(c.db, c.clientId, addDays(fy.end, 1))
    if (next?.status === 'open') entries.push({ ...line, date: next.start, side: 'H' })
    post(c.db, c.clientId, entries, { origin: 'assets', batchName: 'Darlehen', userId: c.user.id })
    c.audit('accrue', 'loan', loan.id, { amount, year: fy.name })
    return { amount, reversed: entries.length > 1 }
  }),
}
