import { addMonths, formatDate, type IsoDate, year } from '../dates.ts'
import { type Cents, formatEuro } from '../money.ts'
import type { State } from '../tax/est.ts'
import { states } from './calc/types.ts'

export const subsidyKinds = { grant: 'Zuschuss', loan: 'Förderkredit', guarantee: 'Bürgschaft', equity: 'Beteiligung', tax: 'Steuervorteil' } as const
export type SubsidyKind = keyof typeof subsidyKinds
export const sectors = { craft: 'Handwerk', construction: 'Bau', industry: 'Industrie', trade: 'Handel', hospitality: 'Gastgewerbe', it: 'IT und Medien', services: 'Dienstleistung', professions: 'Freie Berufe', health: 'Gesundheit und Soziales', farming: 'Land- und Forstwirtschaft', transport: 'Verkehr und Logistik', nonprofit: 'Gemeinnützig' } as const
export type Sector = keyof typeof sectors

/** A programme as the firm noted it from the page of the body that gives the money. */
export interface Programme {
  name: string
  provider: string
  link: string
  kind: SubsidyKind
  amount: string
  conditions: string
  /** Empty: every industry, every state. */
  sectors: Sector[]
  states: State[]
  /** Highest numbers that still fit; null without a limit. Either turnover or balance sheet is enough, as in the EU definition of small firms. */
  maxEmployees: number | null
  maxTurnover: Cents | null
  maxBalance: Cents | null
  maxAge: number | null
  deadline: IsoDate | null
  /** The application has to be there before the project starts. */
  beforeStart: boolean
  checkedOn: IsoDate
}
export const emptyProgramme = (day: IsoDate): Programme => ({ name: '', provider: '', link: '', kind: 'grant', amount: '', conditions: '', sectors: [], states: [], maxEmployees: null, maxTurnover: null, maxBalance: null, maxAge: null, deadline: null, beforeStart: true, checkedOn: day })

export interface SubsidyProfile {
  state: State
  sectors: Sector[]
  employees: number | null
  turnover: Cents | null
  balance: Cents | null
  founded: number | null
}
export interface Match {
  fit: 'yes' | 'open' | 'no'
  /** What speaks against it (false) or has to be asked (null). */
  reasons: { ok: false | null; text: string }[]
  /** Nobody looked at the conditions for half a year. */
  stale: boolean
}

export function matchProgramme(p: Programme, f: SubsidyProfile, day: IsoDate): Match {
  const reasons: Match['reasons'] = []
  const need = (ok: boolean | null, no: string, ask: string) => void (ok !== true && reasons.push({ ok, text: ok === false ? no : ask }))
  if (p.states.length) need(p.states.includes(f.state), `nur in ${p.states.map((s) => states[s]).join(', ')}`, '')
  if (p.sectors.length) need(f.sectors.length ? p.sectors.some((s) => f.sectors.includes(s)) : null, `nur für ${p.sectors.map((s) => sectors[s]).join(', ')}`, 'Branche fehlt')
  if (p.maxEmployees !== null) need(f.employees === null ? null : f.employees <= p.maxEmployees, `höchstens ${p.maxEmployees} Beschäftigte`, 'Zahl der Beschäftigten fehlt')
  const limits = [[p.maxTurnover, f.turnover, 'Umsatz'], [p.maxBalance, f.balance, 'Bilanzsumme']] as const
  const set = limits.filter(([max]) => max !== null)
  if (set.length) {
    const fits = set.map(([max, value]) => (value === null ? null : value <= max!))
    need(fits.includes(true) ? true : fits.includes(null) ? null : false, `höchstens ${set.map(([max, , name]) => `${formatEuro(max!)} ${name}`).join(' oder ')}`, `${set.filter(([, value]) => value === null).map(([, , name]) => name).join(' oder ')} fehlt`)
  }
  if (p.maxAge !== null) need(f.founded === null ? null : year(day) - f.founded <= p.maxAge, `höchstens ${p.maxAge} Jahre alt`, 'Gründungsjahr fehlt')
  if (p.deadline) need(p.deadline >= day, `Frist war am ${formatDate(p.deadline)}`, '')
  return { fit: reasons.some((r) => r.ok === false) ? 'no' : reasons.length ? 'open' : 'yes', reasons, stale: p.checkedOn < addMonths(day, -6) }
}
