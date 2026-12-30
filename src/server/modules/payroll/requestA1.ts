import { addDays, addMonths, diffDays, formatDate, type IsoDate } from '../../../core/dates.ts'
import type { EmployeeRecord } from '../../../core/payroll/record.ts'
import { a1Countries, type Answers, requestKind } from '../../../core/payroll/requestKinds.ts'
import { type Part, type SheetInput, yes } from './requestParts.ts'

const efta = ['IS', 'LI', 'NO']
const inEu = (c: string) => c === 'DE' || (c in a1Countries && !efta.includes(c) && c !== 'CH' && c !== 'GB')
/** Persons the rules apply to, by nationality and country of work (Verfahrensbeschreibung A1, 5.2.5.2). */
export function covered(nationality: string, country: string): boolean {
  if (inEu(nationality)) return true
  if (efta.includes(nationality)) return country !== 'CH'
  if (nationality === 'CH') return !efta.includes(country)
  return country !== 'DK' && country !== 'CH' && !efta.includes(country)
}

/** Reasons for a refusal that can be seen before the application is sent. */
function refusals(e: EmployeeRecord, a: Answers, start: IsoDate, end: IsoDate): string[] {
  const country = String(a.country ?? '')
  const earlier = a.earlier === true && a.earlierFrom && a.earlierTo ? diffDays(String(a.earlierFrom), String(a.earlierTo)) + 1 : 0
  const planned = a.replaces === true && a.plannedTo ? String(a.plannedTo) : null
  return [
    addDays(end, earlier) >= addMonths(start, 24) ? 'Mit früheren Einsätzen dauert die Entsendung länger als 24 Monate. Möglich ist dann nur eine Ausnahmevereinbarung bei der DVKA.' : '',
    country && !covered(e.nationality, country) ? `Mit dieser Staatsangehörigkeit gilt das Recht der EU in ${a1Countries[country]} nicht.` : '',
    a.leased === true ? 'Wer im Ausland weiter überlassen wird, gilt nicht als entsandt.' : '',
    a.insuredBefore === false ? 'Vor dem Einsatz muss mindestens einen Monat deutsches Recht gegolten haben. Sonst prüft die Stelle den Einzelfall.' : '',
    a.bound === false ? 'Die Bindung an den deutschen Betrieb reicht nicht aus.' : '',
    a.turnover === false && a.staff === false ? 'Der Betrieb muss mindestens 25 % seines Umsatzes oder seiner Beschäftigten in Deutschland haben.' : '',
    planned && ((start < planned && end > planned) || start === addDays(planned, 1)) ? 'Eine Ablösung geht nur für die restliche geplante Zeit der abgelösten Person.' : '',
    e.kind === 'official' ? 'Für Beamte gilt Art. 11 Abs. 3 Buchst. b der Verordnung (EG) Nr. 883/2004. Diesen Antrag füllt das Programm nicht aus, bitte stellen Sie ihn im SV-Meldeportal.' : e.personGroup === '' ? 'Wer als Selbstständiger gilt, stellt den Antrag selbst im SV-Meldeportal.' : '',
    a.legalForm === '2' ? 'Für den öffentlichen Dienst gibt es einen eigenen Antrag.' : '',
  ].filter(Boolean)
}

export function a1Sheet(i: SheetInput): Part {
  const e = i.person.record(i.start.slice(0, 7))
  const a = i.answers
  const option = (key: string) => {
    const v = a[key]
    return typeof v === 'string' && v ? `${key === 'country' ? '' : `${v} `}${requestKind('a1').questions.find((q) => q.key === key)!.options![v]}` : null
  }
  const text = (key: string) => (a[key] ? String(a[key]) : null)
  const range = (from: string, to: string) => (a[from] && a[to] ? `${formatDate(String(a[from]))} bis ${formatDate(String(a[to]))}` : null)
  const small = e.personGroup === '109' || e.personGroup === '110'
  const office = e.pensionFund > 0 ? 'Arbeitsgemeinschaft berufsständischer Versorgungseinrichtungen' : e.privateHealth || e.contributionGroup[0] === '0' ? 'Deutsche Rentenversicherung' : 'Krankenkasse'
  return {
    until: 'Vor Beginn des Einsatzes',
    fields: [
      ['Zuständige Stelle', office], ['Mitgliedsnummer Versorgungswerk', e.pensionFund > 0 && e.pensionFundNumber], ['Staatsangehörigkeit', new Intl.DisplayNames('de', { type: 'region' }).of(e.nationality)], ['Anschrift', [e.street, [e.zip, e.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')],
      ['Abhängig beschäftigt', yes(e.personGroup !== '')], ['Entsendung', `${formatDate(i.start)} bis ${formatDate(i.end)}`], ['Beschäftigungsstaat', option('country')], ['Tätigkeit', text('activity')],
      ['Beschäftigungsstelle', a.noFixed === true ? 'J, keine feste Beschäftigungsstelle' : text('place')], ...(a.noFixed === true ? [] : ([['Straße', text('street')], ['Postleitzahl', text('zip')], ['Ort', text('city')]] as [string, string | null][])),
      ['Früherer Einsatz', a.earlier === true ? range('earlierFrom', 'earlierTo') : 'Nein'], ['Überlassung an ein anderes Unternehmen', yes(a.leased)], ['Ablösung einer entsandten Person', yes(a.replaces)],
      ...(a.replaces === true ? ([['Abgelöste Person', [text('replacedName'), a.replacedBirth && formatDate(String(a.replacedBirth))].filter(Boolean).join(', ')], ['Geplanter Einsatz', range('plannedFrom', 'plannedTo')], ['Tatsächlicher Einsatz', range('actualFrom', 'actualTo')], ['Grund der Ablösung', option('reason')]] as [string, string | null][]) : []),
      ['Geringfügige Beschäftigung', yes(small)], ['Deutsche Rechtsvorschriften mindestens einen Monat davor', yes(a.insuredBefore)], ['Entgeltanspruch gegen den deutschen Arbeitgeber', yes(a.bound)],
      ['Nur der Arbeitgeber entscheidet über Anwerbung, Vertrag, Entlassung und Aufgaben', yes(a.bound)], ['Rechtsform', option('legalForm')], ['E-Mail', text('email')], ['Mindestens 25 % des Umsatzes in Deutschland', yes(a.turnover)], ['Mindestens 25 % der Beschäftigten in Deutschland', yes(a.staff)], ['Wirtschaftssektor', option('sector')],
    ],
    gaps: [!e.street || !e.zip || !e.city ? 'Anschrift' : ''].filter(Boolean),
    warnings: refusals(e, a, i.start, i.end),
  }
}
