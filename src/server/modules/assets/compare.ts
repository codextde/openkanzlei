import { type BookPlan, decliningMaximum, lowValueOptions, type Method, schedule, smeSpecialMaximum } from '../../../core/assets/depreciation.ts'
import type { FiscalCalendar } from '../../../core/assets/years.ts'
import { type Cents, percentOf, round, sum } from '../../../core/money.ts'

export interface CompareInput {
  acquired: string
  cost: Cents
  /** Useful life by the table. */
  months: number
  calendar: FiscalCalendar
  movable: boolean
  /** Can be used on its own, a condition for low-value assets and pools. */
  independent: boolean
  digital: boolean
  electricCar: boolean
  /** § 7g Abs. 5, 6 EStG: profit up to 200,000 euro, at least 90 % business use. */
  small: boolean
  /** Assumed tax burden and interest in percent. */
  taxRate: number
  interest: number
}
export interface Choice {
  key: string
  label: string
  law: string
  plan: BookPlan
  years: { name: string; amount: Cents }[]
  firstYear: Cents
  firstTax: Cents
  /** Value today of the tax saved over the years. */
  presentValue: Cents
}

/** Every way tax law allows for a purchase, with the deduction per year and what it saves. */
export function compareMethods(i: CompareInput): Choice[] {
  const first = i.calendar.at(i.acquired).year
  const linear: Method = { kind: 'linear', months: i.months }
  const list: Pick<Choice, 'key' | 'label' | 'law' | 'plan'>[] = [{ key: 'linear', label: 'Linear', law: '§ 7 Abs. 1 EStG', plan: { method: linear } }]
  const declining: Method = { kind: 'declining', months: i.months }
  const rate = i.movable ? decliningMaximum(i.acquired, i.months) : null
  if (rate) list.push({ key: 'declining', label: `Degressiv ${round((rate.num * 100) / rate.den, 2).toLocaleString('de-DE')} %`, law: '§ 7 Abs. 2 EStG', plan: { method: declining } })
  if (i.small && i.movable) {
    const special: BookPlan['special'] = { kind: 'sme', shares: { [first]: smeSpecialMaximum(i.acquired) } }
    const percent = smeSpecialMaximum(i.acquired) / 100
    list.push({ key: 'special', label: `Linear und ${percent} % Sonderabschreibung`, law: '§ 7g Abs. 5 EStG', plan: { method: linear, special } })
    if (rate) list.push({ key: 'both', label: `Degressiv und ${percent} % Sonderabschreibung`, law: '§ 7 Abs. 2, § 7g Abs. 5 EStG', plan: { method: declining, special } })
  }
  if (i.electricCar && i.movable) list.push({ key: 'electricCar', label: 'E-Fahrzeug, 75 % im ersten Jahr', law: '§ 7 Abs. 2a EStG', plan: { method: { kind: 'electricCar' } } })
  if (i.digital) list.push({ key: 'digital', label: 'Digitales Wirtschaftsgut, sofort', law: 'BMF 22.02.2022', plan: { method: { kind: 'digital' } } })
  if (i.movable && i.independent) {
    const low = lowValueOptions(i.cost)
    if (low.includes('immediate') || low.includes('expense')) list.push({ key: 'immediate', label: 'Geringwertig, sofort', law: '§ 6 Abs. 2 EStG', plan: { method: { kind: 'immediate' } } })
    if (low.includes('pool')) list.push({ key: 'pool', label: 'Sammelposten, fünf Jahre', law: '§ 6 Abs. 2a EStG', plan: { method: { kind: 'pool' } } })
  }
  return list.flatMap((choice): Choice[] => {
    try {
      const rows = schedule({ acquired: i.acquired, cost: i.cost, type: i.movable ? 'movable' : 'intangible', books: { tax: choice.plan } }, 'tax', { calendar: i.calendar }).years
      const years = rows.map((r) => ({ name: r.name, amount: r.depreciation + r.special }))
      const saved = years.map((y) => percentOf(y.amount, i.taxRate))
      return [{ ...choice, years, firstYear: years[0]!.amount, firstTax: saved[0]!, presentValue: round(sum(saved.map((s, n) => s / (1 + i.interest / 100) ** n))) }]
    } catch (error) {
      if (error instanceof RangeError) return [] // not allowed for this day of purchase
      throw error
    }
  })
}

/** What fits without further thought: low-value at once, digital assets at once, otherwise linear. */
export function suggestPlan(i: Pick<CompareInput, 'cost' | 'months' | 'movable' | 'digital'>): BookPlan {
  if (i.digital) return { method: { kind: 'digital' } }
  if (i.movable && lowValueOptions(i.cost).includes('immediate')) return { method: { kind: 'immediate' } }
  if (i.movable && lowValueOptions(i.cost).includes('expense')) return { method: { kind: 'immediate' } }
  return { method: { kind: 'linear', months: i.months } }
}
