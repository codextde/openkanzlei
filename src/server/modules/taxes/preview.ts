import { z } from 'zod'
import { addMonths, month as monthOf, year as yearOf } from '../../../core/dates.ts'
import { type Cents, sum } from '../../../core/money.ts'
import { type EstYear, mulDiv, oldAgeReliefStart, tariffTax } from '../../../core/tax/est.ts'
import type { Db } from '../../db.ts'
import { type Client, client } from '../../module.ts'
import { type EstOutcome, estOutcome, isEstYear, lastEstYear, lossAfter } from './est.ts'
import { estForm } from './forms/est.ts'
import { type Data, only, type Person, Reader, type Values } from './forms/types.ts'
import { limits } from './limits.ts'
import { type OneOff, oneOffsIn, withoutOneOffs } from './oneOffs.ts'
import { type Amounts, expectedReader } from './planning.ts'
import { buildingDepreciation } from './rental.ts'
import { prepaidFor } from './store.ts'

/** Growth in percent a year. `other`: rent, capital income, pensions. `keep`: one-off items that count in every year. */
interface Assumptions {
  wages: number
  profits: number
  other: number
  keep: string[]
}
export interface PreviewYear {
  year: number
  /** Year whose tariff and allowances are used; an earlier one when there is no law yet. */
  tariffYear: number
  taxableIncome: Cents
  tax: Amounts
  /** Trade tax of the person's own businesses, for information. */
  tradeTax: Cents
  /** Wage tax and capital gains tax. */
  withheld: Cents
  /** Left after what was withheld. */
  due: Cents
  prepaid: Cents
  /** From the tax account; otherwise as the office will set them after this year's assessment. */
  prepaidSet: boolean
  /** Closing payment or refund, in the year after. */
  rest: Cents
  /** Prepayments and the closing payment for the year before; unknown for the first year. */
  paidInYear: Cents | null
}
export interface Preview {
  years: PreviewYear[]
  oneOffs: OneOff[]
  notes: string[]
}

const people: Person[] = ['A', 'B']
const grow = (values: Values, names: string[], factor: number) => {
  for (const f of names) if (Number(values[f] ?? 0) > 0) values[f] = Math.round(Number(values[f]) * factor)
}
/** Tax withheld on a wage that has grown: it moves like the tariff on the wage less the usual fifth for insurance and lump sums. */
function growWithheld(values: Values, gross: string, factor: number, from: number, to: number): void {
  const wage = Number(values[gross] ?? 0)
  const [before, after] = [tariffTax(mulDiv(wage, 4, 5), from), tariffTax(mulDiv(Math.round(wage * factor), 4, 5), to)]
  for (const f of ['wageTax', 'soli', 'church']) if (values[f]) values[f] = before ? mulDiv(Number(values[f]), after, before) : Math.round(Number(values[f]) * factor)
}
/** § 7 Abs. 1, § 11 Abs. 2 GewStG: 3.5 % on what the profit grows by; the tax keeps its relation to the base. */
function growProfit(values: Values, factor: number): void {
  const [profit, base, paid] = [Number(values.profit ?? 0), Number(values.base ?? 0), Number(values.paid ?? 0)]
  if (profit <= 0) return
  values.profit = Math.round(profit * factor)
  if (!base) return
  values.base = Math.max(0, base + mulDiv(Number(values.profit) - profit, 35, 1_000))
  values.paid = mulDiv(paid, Number(values.base), base)
}
/** § 32 Abs. 3, 4 EStG: a child counts until 18, and until 25 while in training; that is assumed. */
function childMonths(values: Values, base: number, year: number): void {
  const birth = values.birthDate as string | undefined
  if (!birth || Number(values.degree ?? 0)) return
  if (year > yearOf(birth) + 25) values.months = 0
  else if (year === yearOf(birth) + 25) values.months = monthOf(birth)
  else if (yearOf(birth) + 18 > base) delete values.months
}

/** The entries of the base year as they look in a later one. */
function entriesIn(data: Data, base: number, year: number, tariff: EstYear, a: Assumptions): Data {
  const next: Data = structuredClone(data)
  const factor = (percent: number) => (1 + percent / 100) ** (year - base)
  const [wages, profits, other] = [factor(a.wages), factor(a.profits), factor(a.other)]
  const each = (key: string, change: (values: Values) => void) => next[key]?.forEach((i) => change(i.values))
  for (const p of people) {
    each(`job:${p}`, (v) => {
      growWithheld(v, 'gross', wages, base, tariff)
      grow(v, ['gross', 'benefits', 'travelFree', 'pensionEmployer', 'pensionOwn', 'health', 'care', 'unemployment'], wages)
    })
    each(`civil:${p}`, (v) => (growWithheld(v, 'amount', other, base, tariff), grow(v, ['amount'], other)))
    each(`business:${p}`, (v) => growProfit(v, profits))
    each(`partnership:${p}`, (v) => growProfit(v, profits))
    each(`farm:${p}`, (v) => grow(v, ['ending', 'endingShare', 'beginning', 'beginningShare'], profits))
    each(`bank:${p}`, (v) => grow(v, ['income', 'stocks', 'tax', 'soli', 'church', 'foreign'], other))
    each(`otherRental:${p}`, (v) => grow(v, ['income'], other))
    each(`pension:${p}`, (v) => {
      const before = Number(v.amount ?? 0)
      grow(v, ['amount'], other)
      // An increase is taxed in full, the tax-free part stays as it was (§ 22 Nr. 1 Satz 3 Buchst. a Doppelbuchst. aa Satz 7 EStG).
      if (v.taxFree) v.adjusted = Number(v.adjusted ?? 0) + Number(v.amount ?? 0) - before
    })
    // The engine works with the tables of the tariff year; who turns 64 after it is moved back by the same time.
    each(`person:${p}`, (v) => {
      const birth = v.birthDate as string | undefined
      if (birth && year > tariff && oldAgeReliefStart(birth) > tariff) v.birthDate = addMonths(birth, -12 * (year - tariff))
    })
  }
  each('rental', (v) => {
    grow(v, ['rent'], other)
    const own = v.cost && v.bought ? buildingDepreciation({ cost: Number(v.cost), bought: String(v.bought), built: (v.built as string) ?? undefined, method: String(v.method ?? 'auto'), rate: Number(v.rate ?? 0) }, year) : null
    if (own) v.depreciation = own.amount
  })
  each('child', (v) => childMonths(v, base, year))
  for (const key of ['energy', 'monument']) each(key, (v) => v.completed && (v.completed = Number(v.completed) - (year - tariff)))
  each('residence', (v) => (delete v.from, delete v.until))
  return next
}

/** § 37 Abs. 3, 5 EStG: as much as the last assessed year, in full euros a quarter, nothing below the limits. */
function setAfter(due: Amounts): Cents {
  const quarter = (n: Cents) => Math.floor(Math.max(0, n) / 400) * 100
  return due.main < limits.prepaymentYear || quarter(due.main) < limits.prepaymentQuarter ? 0 : 4 * (quarter(due.main) + quarter(due.soli) + quarter(due.church))
}

export function previewYears(db: Db, owner: Client, base: number, a: Assumptions): Preview | null {
  const first = isEstYear(base) ? expectedReader(db, owner, base, []) : null
  if (!first) return null
  const oneOffs = oneOffsIn(first.data)
  const data = withoutOneOffs(first.data, a.keep)
  const years: PreviewYear[] = []
  let [forward, before]: [Cents, Amounts] = [0, { main: 0, soli: 0, church: 0 }]
  for (let year = base; year <= base + 3; year++) {
    const tariffYear = (year === base ? base : Math.min(year, lastEstYear)) as EstYear
    const reader = year === base ? first : new Reader(estForm, { ...entriesIn(data, base, year, tariffYear, a), loss: [{ id: only, values: { forward } }] })
    const outcome: EstOutcome = estOutcome(reader, owner, tariffYear)
    forward = lossAfter(outcome, reader.one('loss').money('forward'))
    const all = (pick: (r: EstOutcome['results'][number]) => Cents) => sum(outcome.results.map(pick))
    const balance: Amounts = { main: all((r) => r.balance.incomeTax), soli: all((r) => r.balance.soli), church: all((r) => r.balance.churchTax) }
    const due = balance.main + balance.soli + balance.church
    const set = prepaidFor(db, owner.id, 'est', year)
    const prepaid = set ? set.main + set.soli + set.church : year === base ? 0 : setAfter(before)
    const last = years.at(-1)
    years.push({
      year, tariffYear, taxableIncome: all((r) => Math.max(0, r.taxableIncome)), tax: { main: all((r) => r.incomeTax), soli: all((r) => r.soli), church: all((r) => r.churchTax) },
      tradeTax: sum(people.flatMap((p) => reader.list('business', p).map((b) => b.money('paid')))), withheld: all((r) => r.withheld.incomeTax + r.withheld.soli + r.withheld.churchTax),
      due, prepaid, prepaidSet: set !== null, rest: due - prepaid, paidInYear: last ? prepaid + last.rest : null,
    })
    before = balance
  }
  const notes = [
    `${base + 3 > lastEstYear ? `Für die Jahre ab ${Math.max(base, lastEstYear) + 1} gibt es noch keine eigenen Werte. Gerechnet ist mit Tarif, Freibeträgen und Pauschalen von ${lastEstYear}.` : ''}`,
    'Ausgaben, Versicherungen und Spenden bleiben wie im Ausgangsjahr. Die einbehaltene Lohnsteuer wächst nach dem Tarif mit dem Lohn, das ist eine Näherung.',
    ...(first.list('child').some((c) => c.has('birthDate')) ? ['Kinder zählen bis zum 18. Geburtstag und danach bis zum 25., weil eine Ausbildung angenommen wird.'] : []),
    'Vorauszahlungen, die noch nicht festgesetzt sind, folgen der Steuer des Vorjahres. Die Abschlusszahlung ist im Folgejahr angesetzt.',
  ].filter(Boolean)
  return { years, oneOffs, notes }
}

const zPercent = z.number().min(-50, 'Bitte zwischen -50 und 100 %').max(100, 'Bitte zwischen -50 und 100 %')
export const previewApi = {
  /** Income tax of the next three years, from this year's entries and a few assumptions. null without a return. */
  preview: client('steuern:read', { year: z.number().int().min(2020).max(2100), wages: zPercent, profits: zPercent, other: zPercent, keep: z.array(z.string().max(100)).max(200) }, (c, { year, ...a }) => previewYears(c.db, c.client, year, a)),
}
