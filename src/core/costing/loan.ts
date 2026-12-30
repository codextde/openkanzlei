import { type Cents, round } from '../money.ts'

export interface Loan {
  name: string
  amount: Cents
  /** Nominal interest per year in percent. */
  rate: number
  /** annuity: equal instalments. linear: equal repayment. bullet: repaid at the end. */
  kind: 'annuity' | 'linear' | 'bullet'
  /** Term in months, including the months without repayment. */
  months: number
  /** Months at the start with interest only. */
  grace: number
}
export interface Instalment {
  interest: Cents
  repayment: Cents
  /** Debt after the payment. */
  rest: Cents
}

/** Monthly schedule, payments at the end of each month, interest on the debt before (30/360). */
export function loanSchedule(loan: Loan): Instalment[] {
  const monthly = loan.rate / 1200
  const repaying = Math.max(1, loan.months - loan.grace)
  const annuity = monthly === 0 ? loan.amount / repaying : (loan.amount * monthly) / (1 - (1 + monthly) ** -repaying)
  const lines: Instalment[] = []
  let rest = loan.amount
  for (let m = 0; m < loan.months; m++) {
    const interest = round(rest * monthly)
    const last = m === loan.months - 1
    const wanted = m < loan.grace ? 0 : loan.kind === 'bullet' ? 0 : loan.kind === 'linear' ? round(loan.amount / repaying) : round(annuity) - interest
    const repayment = last ? rest : Math.min(rest, wanted)
    rest -= repayment
    lines.push({ interest, repayment, rest })
  }
  return lines
}
