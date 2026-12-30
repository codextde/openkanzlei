import raw from '../../data/lohn/ausland.json' with { type: 'json' }
import type { z } from 'zod'
import type { IsoDate } from '../dates.ts'
import type { zAbroad } from './record.ts'

/** Work abroad for the German employer. */
export type Abroad = z.output<typeof zAbroad>
export type Stay = Abroad['stays'][number]

export interface StateRules {
  /** Present: a tax treaty for wages. null: its period for the 183 days is not verified. */
  frist?: '12m' | 'kalenderjahr' | 'steuerjahr' | null
  /** Days allowed when not 183. */
  tage?: number
  /** First day of the tax year there, "04-01"; missing: not verified. */
  steuerjahrAb?: string
  /** arbeitstage: only days of work count. pausen: also free days spent elsewhere. */
  zaehlung?: 'arbeitstage' | 'pausen'
  /** The treaty credits the foreign tax instead of exempting the pay; the second one for hired-out workers only. */
  anrechnung?: true
  leiharbeitAnrechnung?: true
  hinweis?: string
  sv?: 'a1' | 'abkommen'
  /** Longest stay under German social security; null: no fixed limit in the agreement. */
  svMonate?: number | null
}
export const abroadLaw = { ...raw, staaten: raw.staaten as Record<string, StateRules> }
export const stateRules = (country: string): StateRules => abroadLaw.staaten[country] ?? {}
export const hasTreaty = (country: string): boolean => stateRules(country).frist !== undefined

const names = new Intl.DisplayNames('de', { type: 'region' })
export const countryName = (code: string): string => names.of(code) ?? code

export const stayTaxes = { home: 'Steuer in Deutschland', treaty: 'Steuerfrei nach Doppelbesteuerungsabkommen', decree: 'Steuerfrei nach Auslandstätigkeitserlass' } as const
export type ExemptKind = 'treaty' | 'decree'
export const splitMethods = { month: 'Tage des einzelnen Monats', year: 'Voraussichtliche Tage des Jahres' } as const
export const payBearers = { unknown: 'Noch offen', home: 'Arbeitgeber in Deutschland', host: 'Unternehmen im Einsatzland' } as const
export const establishments = { unknown: 'Noch offen', no: 'Nein', yes: 'Ja' } as const
export const decreeActivities = {
  none: 'Keine davon',
  plant: 'Planung, Bau, Inbetriebnahme oder Wartung von Fabriken, Bauwerken und großen ortsgebundenen Anlagen',
  goods: 'Einbau, Aufstellung oder Reparatur sonstiger Wirtschaftsgüter',
  resources: 'Aufsuchen oder Gewinnen von Bodenschätzen',
  advice: 'Beratung ausländischer Auftraggeber zu solchen Vorhaben',
  aid: 'Öffentliche Entwicklungszusammenarbeit',
} as const
export const directTargets = { abroad: 'Nur für die Arbeit im Ausland', home: 'Nur für die Arbeit im Inland', lastYear: 'Im Vorjahr verdient' } as const
export const splitBases = { month: 'Arbeitstage des Monats', year: 'voraussichtliche Arbeitstage des Jahres', final: 'tatsächliche Arbeitstage des Jahres' } as const

/** Wage types that are paid for the stay alone (BMF 08.10.2024, Rn. 2 and 15). */
export const stayPay = ['1650', '1651']

export const newStay = (start: IsoDate, end: IsoDate): Stay => ({ country: 'AT', start, end, tax: 'home', certificate: { received: false, office: null, issued: null, from: null, until: null }, bears: 'unknown', establishment: 'unknown', weekendsHome: false, away: 0, activity: 'none', foreignTax: false, sv: 'german', proof: false, hypoTax: false, note: null })
export const newAbroad = (stays: Stay[] = []): Abroad => ({ method: 'month', stays, days: [], direct: [], periods: [] })

/** The pay is exempt on some day of a time: a certificate of the Finanzamt covers it (§ 39b Abs. 6 EStG in the version of 2010, R 39.5 LStR). */
export function exemptIn(s: Stay, first: IsoDate, last: IsoDate): ExemptKind | null {
  const { received, from, until } = s.certificate
  if (s.tax === 'home' || !received) return null
  const start = [first, s.start, from ?? ''].sort().at(-1)!
  const end = [last, s.end, until ?? '9999-12-31'].sort()[0]!
  return start <= end ? s.tax : null
}
