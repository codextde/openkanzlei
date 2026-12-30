import { addDays, addMonths, diffDays, formatDate, type IsoDate, weekday } from '../dates.ts'
import { type Abroad, abroadLaw, countryName, hasTreaty, stateRules, type StateRules, type Stay } from './abroadKinds.ts'
import type { Finding } from './checks.ts'
import type { EmployeeRecord } from './record.ts'

/** Advice only: the clerk decides, and the Finanzamt confirms the exemption. */
export interface TreatyCheck {
  /** home: Germany alone may tax the pay. abroad: the other state may too. open: facts are missing. */
  result: 'home' | 'abroad' | 'open'
  /** Most days in one period of the treaty. */
  days: number
  from: IsoDate
  to: IsoDate
  /** The foreign tax is credited; the pay is not exempt here. */
  credit: boolean
  reasons: string[]
}

/** Days of presence (Tz. 4.2): every day begun there; free days by the treaty. */
function presence(s: Stay, rule: StateRules): IsoDate[] {
  const days: IsoDate[] = []
  const weekends = rule.zaehlung === 'pausen' || (rule.zaehlung !== 'arbeitstage' && !s.weekendsHome)
  for (let d = s.start; d <= s.end; d = addDays(d, 1)) if (weekends || weekday(d) < 6) days.push(d)
  return days
}

/** Periods the days are counted in, those that touch the stay. */
function periods(s: Stay, days: IsoDate[], rule: StateRules): { from: IsoDate; to: IsoDate }[] {
  const year = (from: IsoDate) => ({ from, to: addDays(addMonths(from, 12), -1) })
  // Without a known period the strictest reading: any twelve months (Rn. 124).
  if (rule.frist === '12m' || !rule.frist) return days.map(year).filter((p) => p.from <= s.end && p.to >= s.start)
  const first = Number(s.start.slice(0, 4)) - 1
  return Array.from({ length: Number(s.end.slice(0, 4)) - first + 1 }, (_, i) => year(`${first + i}-${rule.steuerjahrAb ?? '01-01'}`)).filter((p) => p.from <= s.end && p.to >= s.start)
}

/** The 183-day rule of the treaty for one stay, together with the other stays in the same state. null: no treaty. */
export function treatyCheck(all: Stay[], s: Stay): TreatyCheck | null {
  if (!hasTreaty(s.country) || s.end < s.start) return null
  const rule = stateRules(s.country)
  const limit = rule.tage ?? abroadLaw.grenzeTage
  const same = all.filter((x) => x.country === s.country && x.end >= x.start)
  const days = [...new Set(same.flatMap((x) => presence(x, rule)))].sort()
  const count = (p: { from: IsoDate; to: IsoDate }) => days.filter((d) => d >= p.from && d <= p.to).length - same.reduce((n, x) => (x.start >= p.from && x.end <= p.to ? n + x.away : n), 0)
  const most = periods(s, days, rule).map((p) => ({ ...p, days: count(p) })).reduce((a, b) => (b.days > a.days ? b : a), { from: s.start, to: s.end, days: 0 })

  const land = countryName(s.country)
  const over = most.days > limit
  const reasons = [`${most.days} Tage in ${land} vom ${formatDate(most.from)} bis ${formatDate(most.to)}, ${over ? 'mehr als' : 'höchstens erlaubt sind'} ${limit}${rule.zaehlung === 'arbeitstage' ? '. Es zählen nur Arbeitstage' : ''}.`]
  if (!rule.frist) reasons.push('Welcher Zeitraum für die Frist gilt, ist hier nicht geprüft. Gerechnet ist mit zwölf Monaten, bitte im Abkommen nachsehen.')
  else if (rule.frist === 'steuerjahr' && !rule.steuerjahrAb) reasons.push('Es gilt das Steuerjahr des Einsatzlandes. Gerechnet ist mit dem Kalenderjahr, bitte prüfen.')
  if (s.bears === 'host') reasons.push(`Ein Unternehmen in ${land} trägt den Lohn: Dann darf ${land} ab dem ersten Tag besteuern.`)
  if (s.establishment === 'yes') reasons.push(`Eine Betriebsstätte in ${land} trägt den Lohn: Dann darf ${land} ab dem ersten Tag besteuern.`)
  const abroad = over || s.bears === 'host' || s.establishment === 'yes'
  if (!abroad && s.bears === 'unknown') reasons.push('Noch offen: Wer trägt den Lohn?')
  if (!abroad && s.establishment === 'unknown') reasons.push('Noch offen: Trägt eine Betriebsstätte im Einsatzland den Lohn?')
  if (abroad && rule.anrechnung) reasons.push('Das Abkommen rechnet die ausländische Steuer nur an: Der Lohn bleibt in Deutschland steuerpflichtig, ein Freibetrag beim Finanzamt ist möglich.')
  if (rule.hinweis) reasons.push(rule.hinweis)
  return { result: abroad ? 'abroad' : s.bears === 'unknown' || s.establishment === 'unknown' || !rule.frist ? 'open' : 'home', days: most.days, from: most.from, to: most.to, credit: Boolean(rule.anrechnung), reasons }
}

/** Auslandstätigkeitserlass: three months in states without a treaty, listed work, foreign tax of 10 percent. */
export function decreeCheck(all: Stay[], s: Stay): { result: 'yes' | 'no'; reasons: string[] } {
  const { monate, unterbrechungTage, steuerProzent } = abroadLaw.erlass
  if (hasTreaty(s.country)) return { result: 'no', reasons: [`Mit ${countryName(s.country)} besteht ein Doppelbesteuerungsabkommen. Der Erlass gilt nur ohne Abkommen.`] }
  // Stays one after another count together; up to ten days in between do no harm.
  const chain = all.filter((x) => !hasTreaty(x.country) && x.end >= x.start).sort((a, b) => a.start.localeCompare(b.start))
  let [from, to, free] = [s.start, s.end, unterbrechungTage]
  const gap = (a: IsoDate, b: IsoDate) => Math.max(0, diffDays(a, b) - 1)
  for (const x of chain.filter((x) => x.start > to)) {
    if (gap(to, x.start) > free) break
    free -= gap(to, x.start)
    to = x.end
  }
  for (const x of chain.filter((x) => x.end < from).reverse()) {
    if (gap(x.end, from) > free) break
    free -= gap(x.end, from)
    from = x.start
  }
  const reasons: string[] = []
  if (addDays(addMonths(from, monate), -1) > to) reasons.push(`Der Einsatz dauert keine ${monate} Monate ohne Unterbrechung.`)
  if (s.activity === 'none') reasons.push('Die Tätigkeit ist nicht begünstigt.')
  if (!s.foreignTax) reasons.push(`Im Einsatzland müssen im Schnitt mindestens ${steuerProzent} % Einkommensteuer anfallen.`)
  if (reasons.length) return { result: 'no', reasons }
  return { result: 'yes', reasons: ['Nach den Angaben sind die Voraussetzungen erfüllt.', ...(s.activity === 'goods' ? ['Die Wirtschaftsgüter muss ein Arbeitgeber in der EU oder dem EWR hergestellt haben.'] : [])] }
}

/** Which proof the employee needs, and whether German law can hold that long. */
export function socialCheck(s: Stay): { over: boolean; proof: string | null; text: string } {
  const land = countryName(s.country)
  const rule = stateRules(s.country)
  if (s.sv === 'foreign') return { over: false, proof: null, text: `Ab ${formatDate(s.start)} fallen keine deutschen Beiträge an. Die Abmeldung mit Grund 30 und die Anmeldung zur Rückkehr entstehen von selbst. Beiträge in ${land} rechnet dieses Programm nicht ab.` }
  const longer = (months: number) => s.end > addDays(addMonths(s.start, months), -1)
  if (rule.sv === 'a1') {
    const over = longer(abroadLaw.a1Monate)
    return { over, proof: 'A1-Bescheinigung', text: over ? `Länger als ${abroadLaw.a1Monate} Monate gilt deutsches Recht nur mit einer Ausnahmevereinbarung (Art. 12, 16 VO (EG) 883/2004).` : `Bis ${abroadLaw.a1Monate} Monate bleibt es beim deutschen Recht (Art. 12 VO (EG) 883/2004).` }
  }
  if (rule.sv === 'abkommen') {
    const over = rule.svMonate ? longer(rule.svMonate) : false
    return { over, proof: 'Entsendebescheinigung nach dem Abkommen', text: `${over ? `Das Abkommen lässt höchstens ${rule.svMonate} Monate zu.` : rule.svMonate ? `Bis ${rule.svMonate} Monate bleibt es beim deutschen Recht.` : 'Das Abkommen nennt keine feste Frist, der Einsatz muss aber im Voraus befristet sein.'} Es umfasst nicht jeden Zweig der Versicherung.` }
  }
  return { over: false, proof: null, text: `Mit ${land} gibt es kein Abkommen. Deutsches Recht gilt weiter, wenn der Einsatz im Voraus befristet ist (§ 4 SGB IV). In ${land} können zusätzlich Beiträge anfallen.` }
}

/** What is missing or does not fit in the stays of the year. */
export function abroadFindings(e: Pick<EmployeeRecord, 'taxMode'> & { abroad?: Abroad | null }, month: string): Finding[] {
  const stays = e.abroad?.stays ?? []
  const list: Finding[] = []
  const add = (level: Finding['level'], text: string) => void list.push({ level, field: 'abroad', text })
  for (const s of stays.filter((x) => x.end >= `${month.slice(0, 4)}-01-01` || x.end < x.start)) {
    const name = `Einsatz in ${countryName(s.country)} ab ${formatDate(s.start)}`
    if (s.end < s.start) {
      add('stop', `${name}: Das Ende liegt vor dem Beginn.`)
      continue
    }
    if (stays.some((x) => x !== s && x.start <= s.end && x.end >= s.start && (x.start < s.start || stays.indexOf(x) < stays.indexOf(s)))) add('stop', `${name}: Der Zeitraum überschneidet sich mit einem anderen Einsatz.`)
    const treaty = treatyCheck(stays, s)
    const { until } = s.certificate
    if (s.tax !== 'home' && e.taxMode !== 'elstam') add('hint', `${name}: Bei pauschaler Lohnsteuer rechnet das Programm nicht steuerfrei.`)
    if (s.tax === 'treaty' && (!treaty || treaty.credit)) add('stop', `${name}: ${treaty ? 'Das Abkommen stellt den Lohn nicht frei, es rechnet nur die ausländische Steuer an.' : 'Mit diesem Staat gibt es kein Abkommen über Arbeitslohn.'}`)
    else if (s.tax === 'treaty' && treaty!.result === 'home') add('hint', `${name}: Nach den Angaben bleibt der Lohn in Deutschland steuerpflichtig. ${treaty!.reasons[0]}`)
    else if (s.tax === 'decree' && decreeCheck(stays, s).result === 'no') add('hint', `${name}: ${decreeCheck(stays, s).reasons.join(' ')}`)
    if (s.tax !== 'home' && !s.certificate.received) add('hint', `${name}: Die Freistellungsbescheinigung des Finanzamts fehlt. Bis dahin wird der volle Lohn versteuert.`)
    else if (s.tax !== 'home' && until && until < s.end) add('hint', `${name}: Die Freistellungsbescheinigung gilt nur bis ${formatDate(until)}.`)
    if (s.tax === 'home' && treaty?.result === 'abroad' && !treaty.credit) add('hint', `${name}: ${countryName(s.country)} darf den Lohn besteuern. Bitte eine Freistellungsbescheinigung beantragen. ${treaty.reasons.filter((r) => !r.startsWith('Noch')).join(' ')}`)
    const social = socialCheck(s)
    if (social.over) add('hint', `${name}: ${social.text}`)
    if (social.proof && !s.proof) add('hint', `${name}: Die ${social.proof} fehlt.`)
    if (s.sv === 'german' && s.bears === 'host') add('hint', `${name}: Trägt ein verbundenes Unternehmen im Ausland den Lohn, endet die deutsche Sozialversicherung in der Regel. Bitte mit der Krankenkasse klären.`)
  }
  return list
}
