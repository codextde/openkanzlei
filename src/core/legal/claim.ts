import { addDays, diffDays, type IsoDate, makeDate, year } from '../dates.ts'
import { type Cents, round, sum } from '../money.ts'
import { defaultInterest } from '../opos/interest.ts'

export const claimKinds = { principal: 'Hauptforderung', cost: 'Kosten', interest: 'Festgesetzte Zinsen', payment: 'Zahlung' } as const
export type ClaimKind = keyof typeof claimKinds
export const interestModes = { none: 'ohne Zinsen', consumer: '5 Punkte über Basiszinssatz', business: '9 Punkte über Basiszinssatz', fixed: 'fester Zinssatz' } as const
export type InterestMode = keyof typeof interestModes

/** order: in the Vollstreckungsbescheid. pre: before the lawsuit, in the title. assessed: fixed by a cost order. enforcement: § 788 ZPO. */
export const costKinds = { order: 'Mahnverfahren, im Vollstreckungsbescheid', pre: 'Vorgerichtlich, im Titel', assessed: 'Festgesetzt', enforcement: 'Zwangsvollstreckung (§ 788 ZPO)' } as const
export type CostKind = keyof typeof costKinds

export interface ClaimEntry {
  id: number
  date: IsoDate
  kind: ClaimKind
  text: string
  amount: Cents
  interest: InterestMode
  /** Percent, for mode fixed. */
  rate: number | null
  interestFrom: IsoDate | null
  /** Payments: law follows § 367 BGB, principal credits the debt first (agreed or chosen by the debtor and accepted). */
  credit: 'law' | 'principal'
  costKind?: CostKind | null
}
/** law: § 367 BGB. loan: § 497 Abs. 3 BGB for consumer loans: costs, debt, interest. */
export type CreditOrder = 'law' | 'loan'

export interface ClaimLine {
  date: IsoDate
  text: string
  kind: ClaimKind | 'accrued'
  /** Added to the claim, payments negative. */
  amount: Cents
  costs: Cents
  interest: Cents
  principal: Cents
  /** Balance after the line. */
  balance: Cents
}
export interface OpenDebt {
  entry: ClaimEntry
  open: Cents
  /** First day whose interest is not in `unpaid` as a closed period. */
  runsFrom: IsoDate
}
/** Interest that is still owed, oldest first. */
export interface OpenInterest {
  entry: ClaimEntry
  /** Amount it was counted on; null for interest that came as a sum with the title. */
  base: Cents | null
  from: IsoDate
  to: IsoDate
  open: Cents
  /** Counted since the last payment only, up to the day of the statement. */
  running: boolean
}
export interface ClaimStatement {
  lines: ClaimLine[]
  costs: Cents
  interest: Cents
  principal: Cents
  total: Cents
  paid: Cents
  /** Interest of one more day. */
  perDay: number
  /** More was paid than owed. */
  surplus: Cents
  debts: OpenDebt[]
  unpaid: OpenInterest[]
}

interface Debt {
  entry: ClaimEntry
  kind: 'principal' | 'cost'
  open: Cents
  mode: InterestMode
  rate: number
  from: IsoDate
  /** Last day interest was counted for. */
  until: IsoDate
}

const fixedInterest = (amount: Cents, rate: number, from: IsoDate, to: IsoDate): number => {
  let total = 0
  for (let start = from; start <= to; ) {
    const y = year(start)
    const end = to < makeDate(y, 12, 31) ? to : makeDate(y, 12, 31)
    total += (amount * rate * (diffDays(start, end) + 1)) / 100 / diffDays(makeDate(y, 1, 1), makeDate(y + 1, 1, 1))
    start = addDays(end, 1)
  }
  return total
}
function interestOf(d: Debt, to: IsoDate): number {
  const from = d.until >= d.from ? addDays(d.until, 1) : d.from
  if (d.mode === 'none' || d.open <= 0 || to < from) return 0
  if (d.mode === 'fixed') return fixedInterest(d.open, d.rate, from, to)
  return sum(defaultInterest([{ from, amount: d.open }], from, to, d.mode === 'consumer' ? 5 : 9).steps.map((s) => s.interest))
}

/** Claim account up to a day. Interest runs up to and including the day of a payment and is rounded there. */
export function claimStatement(entries: ClaimEntry[], until: IsoDate, order: CreditOrder = 'law'): ClaimStatement {
  const debts: Debt[] = []
  const lines: ClaimLine[] = []
  let unpaid: OpenInterest[] = []
  let paid = 0
  let surplus = 0
  const open = (kind: Debt['kind']) => sum(debts.filter((d) => d.kind === kind).map((d) => d.open))
  const accrued = () => sum(unpaid.map((u) => u.open))
  const balance = () => open('cost') + open('principal') + accrued()
  const add = (line: Omit<ClaimLine, 'balance'>) => void lines.push({ ...line, balance: balance() })
  const runsFrom = (d: Debt) => (d.until >= d.from ? addDays(d.until, 1) : d.from)
  const accrue = (to: IsoDate, running = false) => {
    const parts = debts.map((d) => ({ d, interest: interestOf(d, to) })).filter((p) => p.interest > 0)
    const part = round(sum(parts.map((p) => p.interest)))
    // The sum is rounded once; the last part takes the difference.
    parts.forEach(({ d, interest }, n) => unpaid.push({ entry: d.entry, base: d.open, from: runsFrom(d), to, open: n < parts.length - 1 ? round(interest) : part - sum(parts.slice(0, -1).map((p) => round(p.interest))), running }))
    for (const d of debts) if (to > d.until) d.until = to
    return part
  }
  const settleInterest = (amount: Cents) => {
    let left = amount
    for (const u of unpaid) {
      const part = Math.min(left, u.open)
      u.open -= part
      left -= part
    }
    unpaid = unpaid.filter((u) => u.open > 0)
    return amount - left
  }
  /** Oldest debt first (§ 366 Abs. 2 BGB). */
  const settle = (kind: Debt['kind'], amount: Cents) => {
    let left = amount
    for (const d of debts.filter((x) => x.kind === kind)) {
      const part = Math.min(left, d.open)
      d.open -= part
      left -= part
    }
    return amount - left
  }
  const rank: Record<ClaimKind, number> = { principal: 0, cost: 1, interest: 2, payment: 3 }
  for (const e of [...entries].filter((x) => x.date <= until).sort((a, b) => a.date.localeCompare(b.date) || rank[a.kind] - rank[b.kind] || a.id - b.id)) {
    if (e.kind === 'principal' || e.kind === 'cost') {
      const from = e.interestFrom ?? e.date
      debts.push({ entry: e, kind: e.kind, open: e.amount, mode: e.interest, rate: e.rate ?? 0, from, until: addDays(from, -1) })
      add({ date: e.date, text: e.text, kind: e.kind, amount: e.amount, costs: e.kind === 'cost' ? e.amount : 0, interest: 0, principal: e.kind === 'principal' ? e.amount : 0 })
    } else if (e.kind === 'interest') {
      unpaid.push({ entry: e, base: null, from: e.date, to: e.date, open: e.amount, running: false })
      add({ date: e.date, text: e.text, kind: 'interest', amount: e.amount, costs: 0, interest: e.amount, principal: 0 })
    } else {
      const part = accrue(e.date)
      if (part) add({ date: e.date, text: 'Zinsen bis zur Zahlung', kind: 'accrued', amount: part, costs: 0, interest: part, principal: 0 })
      let left = e.amount
      const take = (amount: Cents) => ((left -= amount), amount)
      const used = { costs: 0, interest: 0, principal: 0 }
      const steps: (keyof typeof used)[] = e.credit === 'principal' ? ['principal', 'costs', 'interest'] : order === 'loan' ? ['costs', 'principal', 'interest'] : ['costs', 'interest', 'principal']
      for (const step of steps) {
        if (step === 'costs') used.costs = take(settle('cost', left))
        else if (step === 'principal') used.principal = take(settle('principal', left))
        else used.interest = take(settleInterest(left))
      }
      paid += e.amount
      surplus += left
      add({ date: e.date, text: e.text, kind: 'payment', amount: -e.amount, costs: 0 - used.costs, interest: 0 - used.interest, principal: 0 - used.principal })
    }
  }
  const owed = debts.map((d) => ({ entry: d.entry, open: d.open, runsFrom: runsFrom(d) }))
  const part = accrue(until, true)
  if (part) add({ date: until, text: 'Zinsen bis zum Stichtag', kind: 'accrued', amount: part, costs: 0, interest: part, principal: 0 })
  const next = addDays(until, 1)
  return { lines, costs: open('cost'), interest: accrued(), principal: open('principal'), total: balance(), paid, perDay: round(sum(debts.map((d) => interestOf(d, next)))), surplus, debts: owed, unpaid }
}

export interface PlanRate {
  no: number
  date: IsoDate
  amount: Cents
  rest: Cents
}
const nthMonth = (first: IsoDate, n: number): IsoDate => {
  const index = year(first) * 12 + Number(first.slice(5, 7)) - 1 + n
  const [y, m] = [Math.floor(index / 12), (index % 12) + 1]
  return makeDate(y, m, Math.min(Number(first.slice(8)), new Date(Date.UTC(y, m, 0)).getUTCDate()))
}
/** Next instalment after a day. */
export function nextInstalment(first: IsoDate, after: IsoDate): IsoDate {
  for (let n = 0; ; n++) if (nthMonth(first, n) > after) return nthMonth(first, n)
}
/** Instalments still to come after a day until nothing is left; at most ten years. */
export function paymentPlan(entries: ClaimEntry[], first: IsoDate, monthly: Cents, after: IsoDate, order: CreditOrder = 'law'): { rates: PlanRate[]; interest: Cents; endless: boolean } {
  const rates: PlanRate[] = []
  const all = [...entries]
  const next = nextInstalment(first, after)
  let previous = Infinity
  for (let n = 0; n < 120; n++) {
    const date = nthMonth(next, n)
    const owed = claimStatement(all, date, order).total
    if (owed <= 0) break
    if (owed >= previous) return { rates, interest: 0, endless: true }
    previous = owed
    const amount = Math.min(monthly, owed)
    all.push({ id: 1_000_000 + n, date, kind: 'payment', text: `Rate ${n + 1}`, amount, interest: 'none', rate: null, interestFrom: null, credit: 'law' })
    rates.push({ no: n + 1, date, amount, rest: owed - amount })
    if (owed === amount) break
  }
  const rest = rates.at(-1)?.rest ?? 0
  return { rates, interest: rates.length ? sum(rates.map((r) => r.amount)) + rest - claimStatement(entries, after, order).total : 0, endless: rest > 0 }
}
