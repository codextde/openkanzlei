import { allocate, type Cents, round, sum } from '../../money.ts'

export interface DoctorInput {
  id: number
  name: string
  /** Cost centre (KOST1) the doctor's income and own costs carry. */
  cost1: string
  /** Share of the common costs in percent, used with `by: 'percent'`. */
  percent: number
  hours: number
  cases: number
}
export interface DoctorRow extends Omit<DoctorInput, 'percent'> {
  income: Cents
  own: Cents
  common: Cents
  result: Cents
  perHour: Cents | null
  perCase: Cents | null
  resultPerHour: Cents | null
}
export interface DoctorTable {
  rows: DoctorRow[]
  /** Income that carries no doctor's cost centre. */
  openIncome: Cents
  common: Cents
}

/** Income and own costs come from the cost centres; costs on no doctor are shared by income or by fixed percentages. */
export function doctorTable(doctors: DoctorInput[], lines: { cost1: string | null; income: boolean; amount: Cents }[], by: 'income' | 'percent'): DoctorTable {
  const on = (nr: string, income: boolean) => sum(lines.filter((l) => l.cost1 === nr && l.income === income).map((l) => l.amount))
  const known = new Set(doctors.map((d) => d.cost1))
  const rest = lines.filter((l) => !l.cost1 || !known.has(l.cost1))
  const common = sum(rest.filter((l) => !l.income).map((l) => l.amount))
  const weights = doctors.map((d) => Math.max(0, by === 'income' ? on(d.cost1, true) : d.percent))
  const shares = sum(weights) > 0 ? allocate(common, weights) : doctors.length ? allocate(common, doctors.map(() => 1)) : []
  const per = (amount: Cents, n: number) => (n > 0 ? round(amount / n) : null)
  return {
    common, openIncome: sum(rest.filter((l) => l.income).map((l) => l.amount)),
    rows: doctors.map(({ percent: _, ...d }, i) => {
      const income = on(d.cost1, true)
      const own = on(d.cost1, false)
      const result = income - own - shares[i]!
      return { ...d, income, own, common: shares[i]!, result, perHour: per(income, d.hours), perCase: per(income, d.cases), resultPerHour: per(result, d.hours) }
    }),
  }
}
