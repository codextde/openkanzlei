import type { AbroadFacts } from '../../../core/payroll/abroadDays.ts'
import { type Abroad, countryName, exemptIn, stateRules } from '../../../core/payroll/abroadKinds.ts'
import type { ForeignCover } from '../../../core/payroll/abroad.ts'
import { addDays, type IsoDate } from '../../../core/dates.ts'
import type { MonthDays } from '../../../core/payroll/month.ts'
import type { EmployeeRecord } from '../../../core/payroll/record.ts'
import type { CalcInput } from '../../../core/payroll/calculate.ts'
import { commuterFrom, commuterTax } from '../../../core/payroll/commuter.ts'
import { inboundExempt, inboundFrom } from '../../../core/payroll/inbound.ts'
import type { State } from '../../../core/tax/est.ts'

type Holder = Pick<EmployeeRecord, 'abroad' | 'inbound'>
const foreignStays = (e: Holder): { country: string; start: IsoDate; end: IsoDate }[] => [...(e.abroad?.stays.filter((s) => s.sv === 'foreign') ?? []), ...(e.inbound?.proof ? [e.inbound] : [])]

/** Times without German social security, one after another joined. */
export const foreignTimes = (e: Holder): { start: IsoDate; end: IsoDate }[] =>
  foreignStays(e).sort((a, b) => a.start.localeCompare(b.start)).reduce<{ start: IsoDate; end: IsoDate }[]>((list, { start, end }) => {
    const last = list.at(-1)
    if (last && start <= addDays(last.end, 1)) last.end = end > last.end ? end : last.end
    else list.push({ start, end })
    return list
  }, [])

/** Days without German social security; undefined when there are none. */
export function insuredHere(e: Holder): ((day: IsoDate) => boolean) | undefined {
  const list = foreignStays(e)
  return list.length ? (day) => !list.some((s) => s.start <= day && s.end >= day) : undefined
}
export function foreignCover(e: Holder, days: MonthDays): ForeignCover | null {
  const stay = foreignStays(e).find((s) => s.start <= days.to && s.end >= days.from)
  if (!stay) return null
  const here = insuredHere(e)!
  const paid = days.workDates.filter((d) => days.paidDates.has(d))
  return { insured: days.svDays ? paid.filter(here).length : 0, total: paid.length, pension: stateRules(stay.country).sv !== undefined }
}
/** The record for a whole month under the law of another state. */
export const uninsured = (e: EmployeeRecord): EmployeeRecord => ({ ...e, personGroup: '', contributionGroup: '0000' })

export const abroadFacts = (e: EmployeeRecord, o: { record: AbroadFacts['record']; state: string; absences: AbroadFacts['absences'] }): AbroadFacts | null =>
  e.abroad ? { abroad: e.abroad, record: o.record, place: (e.workState ?? o.state) as State, absences: o.absences } : null
export const exemptYear = (e: Holder, year: string): boolean => Boolean(e.abroad?.stays.some((s) => exemptIn(s, `${year}-01-01`, `${year}-12-31`)))

/** What the reader of a slip has to know about a stay in its month. */
export function abroadWarnings(e: Holder, days: MonthDays, once: boolean): string[] {
  const here = e.abroad?.stays.filter((s) => s.start <= days.to && s.end >= days.from) ?? []
  return [
    ...here.filter((s) => s.tax !== 'home' && !exemptIn(s, days.from, days.to)).map((s) => `Einsatz in ${countryName(s.country)}: Für diesen Monat liegt keine Freistellungsbescheinigung des Finanzamts vor. Der Lohn ist voll versteuert.`),
    ...(once && here.some((s) => s.sv === 'foreign') ? ['Einmalzahlung in einer Zeit ohne deutsche Sozialversicherung: Bitte prüfen, ob Beiträge anfallen (§ 23a SGB IV).'] : []),
  ]
}

/** First day a change of the stays touches; earlier months stay as they are. */
export function abroadFrom(before: Abroad | null | undefined, after: Abroad | null | undefined, start: IsoDate): IsoDate {
  const parts = (a: Abroad | null | undefined) => new Map([...(a?.stays ?? []).map((s) => [JSON.stringify(s), s.start] as const), ...(a?.days ?? []).map((d) => [JSON.stringify(d), `${d.month}-01`] as const)])
  const [old, now] = [parts(before), parts(after)]
  const changed = [...[...old].filter(([k]) => !now.has(k)), ...[...now].filter(([k]) => !old.has(k))].map(([, day]) => day)
  const rules = (a: Abroad | null | undefined) => JSON.stringify([a?.method ?? 'month', a?.direct ?? [], a?.periods ?? []])
  // Another way to split concerns every month of a year with a stay.
  if (rules(before) !== rules(after)) changed.push(...[...old.values(), ...now.values()].map((d) => `${d.slice(0, 4)}-01-01`))
  const first = changed.sort()[0]
  return first && first > start ? first : start
}

/** Who is not or hardly taxed here because of where they live or are employed. */
export function specialTax(e: EmployeeRecord, month: string): NonNullable<CalcInput['special']> | null {
  if (inboundExempt(e.inbound, month)) return { tax: 'exempt', reason: 'inbound', country: e.inbound!.country }
  const tax = commuterTax(e.commuter, e, month)
  return tax === 'exempt' ? { tax, reason: 'commuter', country: e.commuter!.country } : tax ? { tax } : null
}

/** First day whose number of children somebody else tells from now on. */
function childrenFrom(before: EmployeeRecord, next: EmployeeRecord): IsoDate {
  const [old, now] = [before, next].map((e) => (e.childCount ?? []).map((r) => JSON.stringify(r))) as [string[], string[]]
  const first = [...(before.childCount ?? []).filter((r) => !now.includes(JSON.stringify(r))), ...(next.childCount ?? []).filter((r) => !old.includes(JSON.stringify(r)))].map((r) => r.from).sort()[0]
  return first && first > next.start ? first : next.start
}

/** Fields with dates of their own: a change holds for the whole history and is calculated again from the first day it touches. */
export const datedFields = ['abroad', 'commuter', 'inbound', 'childCount'] as const
export function datedFrom(before: EmployeeRecord, next: EmployeeRecord): IsoDate {
  const { start } = next
  const changed = datedFields.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(next[k]))
  const from = { abroad: () => abroadFrom(before.abroad, next.abroad, start), commuter: () => commuterFrom(before.commuter, next.commuter, start), inbound: () => inboundFrom(before.inbound, next.inbound, start), childCount: () => childrenFrom(before, next) }
  return changed.map((k) => from[k]()).sort()[0] ?? start
}
