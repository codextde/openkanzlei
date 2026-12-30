import { type Loan, loanSchedule } from '../costing/loan.ts'
import { type Cents, percentOf, round, sum } from '../money.ts'

/** Yearly rate (percent) at which the monthly flows are worth zero; the first flow is today. null without a sign change. */
export function irrMonthly(flows: Cents[]): number | null {
  const at = (yearly: number) => flows.reduce((n, f, m) => n + f / (1 + yearly) ** (m / 12), 0)
  return solveRate(at)
}
/** Same for yearly flows. */
export const irrYearly = (flows: Cents[]): number | null => solveRate((r) => flows.reduce((n, f, y) => n + f / (1 + r) ** y, 0))
function solveRate(at: (rate: number) => number): number | null {
  let low = -0.95
  let high = 1
  while (at(low) * at(high) > 0 && high < 1000) high *= 2
  if (at(low) * at(high) > 0) return null
  const rising = at(high) > at(low)
  for (let n = 0; n < 200; n++) {
    const middle = (low + high) / 2
    if (at(middle) > 0 === rising) high = middle
    else low = middle
  }
  return round(((low + high) / 2) * 100, 4)
}

export interface LoanOffer extends Loan {
  id: string
  /** Paid out, percent of the amount. */
  payout: number
  fees: Cents
  /** Grant that reduces the last payment, percent of the amount (KfW Tilgungszuschuss). */
  grant: number
  /** Months with fixed interest; 0: the whole term. */
  fixed: number
}
export interface LoanResult {
  offer: LoanOffer
  schedule: ReturnType<typeof loanSchedule>
  /** First payment with repayment. */
  payment: Cents
  /** Payments in the time without repayment. */
  gracePayment: Cents
  interest: Cents
  /** Interest, discount and fees, less the grant. */
  cost: Cents
  /** Effective yearly rate as in the PAngV (yearly compounding, equal months). */
  effective: number | null
  /** Debt when the fixed interest ends. */
  restAfterFixed: Cents
}
export function assessLoan(offer: LoanOffer): LoanResult {
  const schedule = loanSchedule(offer)
  const grant = Math.min(percentOf(offer.amount, offer.grant), schedule.at(-1)?.repayment ?? 0)
  const paid = percentOf(offer.amount, offer.payout) - offer.fees
  const interest = sum(schedule.map((s) => s.interest))
  const flows = [paid, ...schedule.map((s, n) => -(s.interest + s.repayment) + (n === schedule.length - 1 ? grant : 0))]
  const first = schedule[Math.min(offer.grace, schedule.length - 1)]
  return {
    offer, schedule, interest,
    payment: first ? first.interest + first.repayment : 0,
    gracePayment: offer.grace && schedule[0] ? schedule[0].interest : 0,
    cost: interest + offer.amount - paid - grant,
    effective: irrMonthly(flows),
    restAfterFixed: offer.fixed && offer.fixed < offer.months ? schedule[offer.fixed - 1]!.rest : 0,
  }
}

export interface InvestmentInput {
  amount: Cents
  /** Money in less money out per year, before tax. */
  flows: Cents[]
  /** Sale at the end. */
  residual: Cents
  /** Percent. */
  rate: number
  /** Percent; 0 leaves taxes out. */
  tax: number
  /** Useful life for straight-line depreciation in years. */
  life: number
}
export interface InvestmentResult {
  years: { year: number; flow: Cents; tax: Cents; net: Cents; present: Cents; balance: Cents; presentBalance: Cents }[]
  npv: Cents
  irr: number | null
  annuity: Cents
  /** Years until the money is back, null when it does not come back. */
  payback: number | null
  paybackDiscounted: number | null
}
export function assessInvestment(i: InvestmentInput): InvestmentResult {
  const n = i.flows.length
  const yearly = i.life > 0 ? round(i.amount / i.life) : 0
  let book = i.amount
  let balance = -i.amount
  let presentBalance = -i.amount
  const rate = i.tax ? i.rate * (1 - i.tax / 100) : i.rate
  const years = i.flows.map((flow, index) => {
    const last = index === n - 1
    const depreciation = Math.min(book, yearly)
    book -= depreciation
    const profit = flow - depreciation + (last ? i.residual - book : 0)
    const tax = percentOf(profit, i.tax)
    const net = flow - tax + (last ? i.residual : 0)
    const present = round(net / (1 + rate / 100) ** (index + 1))
    balance += net
    presentBalance += present
    return { year: index + 1, flow, tax, net, present, balance, presentBalance }
  })
  const npv = presentBalance
  const q = rate / 100
  const annuity = n === 0 ? 0 : q === 0 ? round(npv / n) : round((npv * q) / (1 - (1 + q) ** -n))
  const back = (key: 'balance' | 'presentBalance', step: 'net' | 'present') => {
    const at = years.findIndex((y) => y[key] >= 0)
    if (at < 0) return null
    const before = at === 0 ? -i.amount : years[at - 1]![key]
    return round(at + -before / years[at]![step], 1)
  }
  return { years, npv, irr: irrYearly([-i.amount, ...years.map((y) => y.net)]), annuity, payback: back('balance', 'net'), paybackDiscounted: back('presentBalance', 'present') }
}

export interface LeaseInput {
  /** Net price. */
  price: Cents
  /** Months compared. */
  months: number
  /** Useful life in years (AfA table). */
  life: number
  /** Declining balance in percent, 0: straight line. */
  declining: number
  /** Income and trade tax together, percent. */
  tax: number
  /** What own money earns or costs before tax, percent. */
  rate: number
  /** Expected sale value at the end. */
  residual: Cents
  lease: { special: Cents; monthly: Cents; months: number; /** Price when bought after the lease; null: give back. */ buyout: Cents | null }
  loan: { down: Cents; rate: number; months: number; final: Cents }
}
export interface LeaseWay {
  key: 'buy' | 'loan' | 'lease'
  label: string
  /** Money out before tax, less the sale. */
  outflow: Cents
  taxSaved: Cents
  /** Present value of the cost after tax. */
  present: Cents
  years: { year: number; paid: Cents; expense: Cents; taxSaved: Cents }[]
}

/** Depreciation per year of use, 12 months each. */
export function depreciationPlan(price: Cents, life: number, declining: number, years: number): Cents[] {
  let book = price
  return Array.from({ length: years }, (_, n) => {
    const left = life - n
    if (left <= 0) return 0
    const amount = Math.min(book, Math.max(round(book / left), declining ? percentOf(book, declining) : 0))
    book -= amount
    return amount
  })
}

/** Cash purchase, loan and lease side by side, taxes saved at the end of each year. */
export function compareLease(i: LeaseInput): LeaseWay[] {
  const count = Math.max(1, Math.ceil(i.months / 12))
  const monthly = (1 + (i.rate * (1 - i.tax / 100)) / 100) ** (1 / 12) - 1
  const present = (flows: Map<number, Cents>) => round([...flows].reduce((n, [m, f]) => n + f / (1 + monthly) ** m, 0))
  const plan = depreciationPlan(i.price, i.life, i.declining, count)
  const lastPart = i.months % 12 ? (i.months % 12) / 12 : 1
  const written = plan.map((a, n) => (n === count - 1 ? round(a * lastPart) : a))
  const way = (key: LeaseWay['key'], label: string, pay: (add: (month: number, amount: Cents) => void) => void, expenses: Cents[], sale: Cents, book: Cents): LeaseWay => {
    const flows = new Map<number, Cents>()
    const paid = Array.from({ length: count }, () => 0)
    const add = (m: number, amount: Cents) => {
      if (!amount) return
      flows.set(m, (flows.get(m) ?? 0) + amount)
      paid[Math.min(count - 1, m === 0 ? 0 : Math.ceil(m / 12) - 1)]! += amount
    }
    pay(add)
    const taxable = expenses.map((e, n) => (n === count - 1 ? e - (sale - book) : e))
    const saved = taxable.map((e) => percentOf(e, i.tax))
    saved.forEach((s, n) => s && flows.set(Math.min(i.months, (n + 1) * 12), (flows.get(Math.min(i.months, (n + 1) * 12)) ?? 0) - s))
    if (sale) flows.set(i.months, (flows.get(i.months) ?? 0) - sale)
    return { key, label, outflow: sum(paid) - sale, taxSaved: sum(saved), present: present(flows), years: paid.map((p, n) => ({ year: n + 1, paid: p - (n === count - 1 ? sale : 0), expense: taxable[n]!, taxSaved: saved[n]! })) }
  }
  const bookEnd = i.price - sum(written)

  const borrowed = i.price - i.loan.down
  const rate = i.loan.rate / 1200
  const discountedFinal = i.loan.final / (1 + rate) ** i.loan.months
  const instalment = i.loan.months ? (rate ? ((borrowed - discountedFinal) * rate) / (1 - (1 + rate) ** -i.loan.months) : (borrowed - i.loan.final) / i.loan.months) : 0
  const interest = Array.from({ length: count }, () => 0)
  let debt = borrowed
  const loanPayments: [number, Cents][] = []
  for (let m = 1; m <= i.loan.months; m++) {
    const part = round(debt * rate)
    const repaid = m === i.loan.months ? debt : round(instalment) - part
    interest[Math.min(count - 1, Math.ceil(m / 12) - 1)]! += part
    debt -= repaid
    loanPayments.push([m, part + repaid])
  }

  const leaseExpense = Array.from({ length: count }, () => 0)
  const leaseMonths = Math.min(i.months, i.lease.months)
  for (let m = 1; m <= leaseMonths; m++) leaseExpense[Math.ceil(m / 12) - 1]! += i.lease.monthly + round(i.lease.special / i.lease.months)
  const buyout = i.lease.buyout
  return [
    way('buy', 'Kauf aus eigenen Mitteln', (add) => add(0, i.price), written, i.residual, bookEnd),
    way('loan', 'Kauf mit Darlehen', (add) => (add(0, i.loan.down), loanPayments.forEach(([m, a]) => add(m, a))), written.map((w, n) => w + interest[n]!), i.residual, bookEnd),
    way('lease', buyout === null ? 'Leasing mit Rückgabe' : 'Leasing mit Kauf am Ende', (add) => {
      add(0, i.lease.special)
      for (let m = 1; m <= leaseMonths; m++) add(m, i.lease.monthly)
      if (buyout) add(i.lease.months, buyout)
    }, leaseExpense, buyout === null ? 0 : i.residual, buyout ?? 0),
  ]
}
