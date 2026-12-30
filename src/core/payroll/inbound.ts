import type { z } from 'zod'
import { addDays, addMonths, diffDays, endOfMonth, formatDate, type IsoDate } from '../dates.ts'
import { abroadLaw, countryName, hasTreaty, stateRules } from './abroadKinds.ts'
import type { zInbound } from './record.ts'

/** Staff of a foreign company working in Germany for a time. */
export type Inbound = z.output<typeof zInbound>
export const inboundBearers = { unknown: 'Noch offen', host: 'Das Unternehmen in Deutschland', home: 'Der Arbeitgeber im Ausland' } as const
export const inboundTaxes = { german: 'Steuer in Deutschland', treaty: 'Steuerfrei nach Doppelbesteuerungsabkommen' } as const
/** Pay from the employer abroad: it counts for tax and contributions, but is not paid by the client. */
export const PAID_ABROAD = ['1655', '2655']

export const newInbound = (country: string, start: IsoDate, end: IsoDate): Inbound => ({ country, start, end, employer: null, related: false, bears: 'unknown', establishment: 'unknown', away: 0, tax: 'german', certificate: { received: false, office: null, issued: null, from: null, until: null }, proof: false, note: null })

export interface InboundCheck {
  /** exempt: only the state of residence may tax the pay. open: facts are missing. */
  result: 'taxed' | 'exempt' | 'open'
  days: number
  reasons: string[]
}
const PRESUMED = 3

/** Most days of presence in one period of the treaty; the tax year of Germany is the calendar year. */
function mostDays(s: Inbound, period: string | null | undefined): number {
  if (period === 'kalenderjahr' || period === 'steuerjahr') {
    const years = Array.from({ length: Number(s.end.slice(0, 4)) - Number(s.start.slice(0, 4)) + 1 }, (_, i) => Number(s.start.slice(0, 4)) + i)
    return Math.max(...years.map((y) => diffDays(s.start > `${y}-01-01` ? s.start : `${y}-01-01`, s.end < `${y}-12-31` ? s.end : `${y}-12-31`) + 1))
  }
  const year = addDays(addMonths(s.start, 12), -1)
  return diffDays(s.start, s.end < year ? s.end : year) + 1
}

/** May Germany tax the pay? § 49 Abs. 1 Nr. 4 EStG and Art. 15 OECD-MA (BMF 12.12.2023, BStBl I S. 2179). */
export function inboundCheck(s: Inbound): InboundCheck {
  const land = countryName(s.country)
  const long = s.end > addDays(addMonths(s.start, 6), -1) ? ['Länger als sechs Monate in Deutschland: unbeschränkt steuerpflichtig (§ 1 EStG, § 9 AO), die Steuermerkmale kommen aus der ELStAM-Liste.'] : ['Ohne Wohnung in Deutschland beschränkt steuerpflichtig: Die Steuermerkmale bescheinigt das Betriebsstättenfinanzamt (§ 39 Abs. 3 EStG).']
  const withhold = s.bears === 'home' && s.establishment === 'no' ? ['Trägt der Arbeitgeber im Ausland den Lohn und hat er hier keine Betriebsstätte, behält niemand Lohnsteuer ein. Der Mitarbeiter gibt eine Steuererklärung ab (§ 38 Abs. 1 EStG).'] : []
  const taxed = (days: number, why: string[]): InboundCheck => ({ result: 'taxed', days, reasons: [...why, ...withhold, ...long] })
  if (!hasTreaty(s.country)) return taxed(mostDays(s, null) - s.away, [`Mit ${land} gibt es kein Abkommen über Arbeitslohn: Der Lohn ist ab dem ersten Tag steuerpflichtig (§ 49 Abs. 1 Nr. 4 EStG).`])
  const rule = stateRules(s.country)
  const limit = rule.tage ?? abroadLaw.grenzeTage
  const days = Math.max(0, mostDays(s, rule.frist) - s.away)
  const count = `${days} Tage in Deutschland, ${days > limit ? 'mehr als' : 'höchstens erlaubt sind'} ${limit} ${rule.frist === 'kalenderjahr' || rule.frist === 'steuerjahr' ? 'im Kalenderjahr' : 'in zwölf Monaten'}.`
  if (days > limit) return taxed(days, [count])
  if (s.establishment === 'yes') return taxed(days, [count, 'Eine Betriebsstätte in Deutschland trägt den Lohn: steuerpflichtig ab dem ersten Tag.'])
  if (s.bears === 'host') {
    // Rn. 158: a presumption that the facts can refute.
    const short = s.related && s.end <= addDays(addMonths(s.start, PRESUMED), -1)
    if (!short) return taxed(days, [count, 'Das Unternehmen in Deutschland trägt den Lohn und ist damit wirtschaftlicher Arbeitgeber: steuerpflichtig ab dem ersten Tag, es behält die Lohnsteuer ein (§ 38 Abs. 1 Satz 2 EStG).'])
    return { result: 'open', days, reasons: [count, 'Bis drei Monate zwischen verbundenen Unternehmen spricht eine widerlegbare Vermutung dafür, dass das aufnehmende nicht Arbeitgeber ist (BMF 12.12.2023, Rn. 158). Entscheidend ist, ob der Mitarbeiter eingegliedert ist.'] }
  }
  if (s.bears === 'unknown' || s.establishment === 'unknown' || !rule.frist) return { result: 'open', days, reasons: [count, ...(s.bears === 'unknown' ? ['Noch offen: Wer trägt den Lohn wirtschaftlich? Es zählt auch, wer ihn unter Fremden tragen müsste.'] : []), ...(s.establishment === 'unknown' ? ['Noch offen: Trägt ihn eine Betriebsstätte in Deutschland?'] : [])] }
  return { result: 'exempt', days, reasons: [count, `Nur ${land} darf den Lohn besteuern. Behält ein Unternehmen hier Lohnsteuer ein, braucht es die Freistellungsbescheinigung des Finanzamts (§ 39 Abs. 4 Nr. 5 EStG).`] }
}

export function inboundProof(country: string): { name: string | null; text: string } {
  const land = countryName(country)
  const { sv, svMonate } = stateRules(country)
  if (sv === 'a1') return { name: `A1-Bescheinigung aus ${land}`, text: 'Mit ihr gilt das Recht des Heimatstaats, in der Regel bis 24 Monate (Art. 12 VO (EG) 883/2004). In Deutschland fallen keine Beiträge an.' }
  if (sv === 'abkommen') return { name: `Entsendebescheinigung aus ${land}`, text: `Mit ihr bleibt es beim Recht des Heimatstaats${svMonate ? `, höchstens ${svMonate} Monate` : ''}. Das Abkommen umfasst nicht jeden Zweig der Versicherung.` }
  return { name: null, text: `Mit ${land} gibt es kein Abkommen. Bei einer im Voraus befristeten Entsendung gilt deutsches Recht nicht (Einstrahlung, § 5 SGB IV). Im Zweifel entscheidet die Krankenkasse.` }
}

const inTime = (s: Inbound, first: IsoDate, last: IsoDate) => s.start <= last && s.end >= first
/** All pay of the month is exempt: the paper of the Finanzamt covers it. */
export function inboundExempt(s: Inbound | null, month: string): boolean {
  if (!s || s.tax !== 'treaty' || !s.certificate.received) return false
  const [first, last] = [`${month}-01`, endOfMonth(`${month}-01`)]
  return inTime(s, first, last) && (!s.certificate.from || s.certificate.from <= last) && (!s.certificate.until || s.certificate.until >= first)
}

export function inboundProblems(s: Inbound | null, month: string): string[] {
  if (!s) return []
  const name = `Entsandt aus ${countryName(s.country)}`
  if (s.end < s.start) return [`${name}: Das Ende liegt vor dem Beginn.`]
  if (!inTime(s, `${month}-01`, endOfMonth(`${month}-01`))) return []
  const check = inboundCheck(s)
  const proof = inboundProof(s.country)
  return [
    ...(s.tax === 'treaty' && !s.certificate.received ? [`${name}: Die Freistellungsbescheinigung des Finanzamts fehlt. Bis dahin wird der Lohn voll versteuert.`] : []),
    ...(s.tax === 'treaty' && check.result === 'taxed' ? [`${name}: Nach den Angaben ist der Lohn in Deutschland steuerpflichtig. ${check.reasons[0]}`] : []),
    ...(s.tax === 'german' && check.result === 'exempt' ? [`${name}: Nach den Angaben darf nur der Heimatstaat besteuern. Eine Freistellungsbescheinigung ist möglich.`] : []),
    ...(s.proof ? [] : [`${name}: ${proof.name ? `Die ${proof.name} fehlt` : 'Die Einstrahlung ist nicht bestätigt'}. Bis dahin sind deutsche Beiträge gerechnet.`]),
    ...(s.proof && stateRules(s.country).sv === 'a1' && s.end > addDays(addMonths(s.start, abroadLaw.a1Monate), -1) ? [`${name}: Länger als ${abroadLaw.a1Monate} Monate gilt das Recht des Heimatstaats nur mit einer Ausnahmevereinbarung (Art. 16 VO (EG) 883/2004).`] : []),
  ]
}
export const inboundPeriod = (s: Inbound): string => `${formatDate(s.start)} bis ${formatDate(s.end)}`

export function inboundFrom(before: Inbound | null | undefined, after: Inbound | null | undefined, start: IsoDate): IsoDate {
  const first = [before?.start, after?.start].filter((d) => d !== undefined).sort()[0]
  return first && first > start ? first : start
}
