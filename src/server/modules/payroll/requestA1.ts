import { addDays, addMonths, diffDays, formatDate, type IsoDate } from '../../../core/dates.ts'
import type { EmployeeRecord } from '../../../core/payroll/record.ts'
import { a1Countries, type A1Kind, imoNumber, rows } from '../../../core/payroll/a1Kinds.ts'
import { a1Office, a1Offices, dvkaReceiver, ownInsurer } from '../../../core/payroll/a1Office.ts'
import { atDvka } from '../../../core/payroll/a1Records.ts'
import { type Answers, requestKind } from '../../../core/payroll/requestKinds.ts'
import { answerSheet, type Fields, type Part, type SheetInput, yes } from './requestParts.ts'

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
    e.kind === 'official' ? 'Für Beamte gilt Art. 11 Abs. 3 Buchst. b der Verordnung (EG) Nr. 883/2004. Bitte nehmen Sie „A1, öffentlicher Dienst“.' : e.personGroup === '' ? 'Wer als Selbstständiger gilt, stellt den Antrag selbst im SV-Meldeportal.' : '',
    a.legalForm === '2' ? 'Für öffentliche Arbeitgeber gibt es einen eigenen Antrag: „A1, öffentlicher Dienst“.' : '',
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
  return {
    until: 'Vor Beginn des Einsatzes',
    fields: [
      ['Zuständige Stelle', a1Office(e).name], ['Mitgliedsnummer Versorgungswerk', e.pensionFund > 0 && e.pensionFundNumber], ['Staatsangehörigkeit', new Intl.DisplayNames('de', { type: 'region' }).of(e.nationality)], ['Anschrift', [e.street, [e.zip, e.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')],
      ['Abhängig beschäftigt', yes(e.personGroup !== '')], ['Entsendung', `${formatDate(i.start)} bis ${formatDate(i.end)}`], ['Beschäftigungsstaat', option('country')], ['Tätigkeit', text('activity')],
      ...(a.onShip === true ? [['Schiff', [text('shipName'), imoNumber(a)].filter(Boolean).join(', ')] as [string, string]] : []), ['Beschäftigungsstelle', a.onShip === true ? null : a.noFixed === true ? 'J, keine feste Beschäftigungsstelle' : text('place')], ...(a.noFixed === true || a.onShip === true ? [] : ([['Straße', text('street')], ['Postleitzahl', text('zip')], ['Ort', text('city')]] as [string, string | null][])),
      ['Früherer Einsatz', a.earlier === true ? range('earlierFrom', 'earlierTo') : 'Nein'], ['Überlassung an ein anderes Unternehmen', yes(a.leased)], ['Ablösung einer entsandten Person', yes(a.replaces)],
      ...(a.replaces === true ? ([['Abgelöste Person', [text('replacedName'), a.replacedBirth && formatDate(String(a.replacedBirth))].filter(Boolean).join(', ')], ['Geplanter Einsatz', range('plannedFrom', 'plannedTo')], ['Tatsächlicher Einsatz', range('actualFrom', 'actualTo')], ['Grund der Ablösung', option('reason')]] as [string, string | null][]) : []),
      ['Geringfügige Beschäftigung', yes(small)], ['Deutsche Rechtsvorschriften mindestens einen Monat davor', yes(a.insuredBefore)], ['Entgeltanspruch gegen den deutschen Arbeitgeber', yes(a.bound)],
      ['Nur der Arbeitgeber entscheidet über Anwerbung, Vertrag, Entlassung und Aufgaben', yes(a.bound)], ['Rechtsform', option('legalForm')], ['E-Mail', text('email')], ['Mindestens 25 % des Umsatzes in Deutschland', yes(a.turnover)], ['Mindestens 25 % der Beschäftigten in Deutschland', yes(a.staff)], ['Wirtschaftssektor', option('sector')],
    ],
    gaps: [!e.street || !e.zip || !e.city ? 'Anschrift' : '', a.onShip === true && !imoNumber(a) ? 'IMO-Nummer mit sieben Ziffern' : ''].filter(Boolean),
    warnings: refusals(e, a, i.start, i.end),
  }
}

const months = (start: IsoDate, end: IsoDate, most: number) => end >= addMonths(start, most)
const reasons: Record<Exclude<A1Kind, 'a1'>, (e: EmployeeRecord, a: Answers, start: IsoDate, end: IsoDate) => (string | false)[]> = {
  a1Official: (_, a, start, end) => [
    a.otherWork === true && 'Wer daneben in einem anderen Staat arbeitet, bekommt diese Bescheinigung nicht. Dann passt „A1, mehrere Arbeitgeber“.',
    a.active !== true && 'Das Dienst- oder Arbeitsverhältnis muss während des Einsatzes uneingeschränkt fortbestehen.',
    a.status === 'official' && a.leave === '2' && 'Bei einer Beurlaubung ohne dienstliches Interesse wird der Antrag abgelehnt.',
    a.status === 'employee' && a.insuredBefore !== true && 'Unmittelbar vor dem Einsatz muss deutsches Recht gegolten haben, mindestens einen Tag.',
    months(start, end, 60) && 'Die Bescheinigung gibt es für höchstens fünf Jahre. Danach ist ein neuer Antrag möglich.',
    new Set(rows(a, 'places').map((p) => p.country)).size < rows(a, 'places').length && 'Je Staat ist nur ein Einsatzort möglich. Bei mehreren wählen Sie „Keine feste Einsatzstelle“.',
  ],
  a1Several: (e, a) => [
    e.country !== 'DE' && 'Wer im Ausland wohnt, stellt den Antrag bei der zuständigen Stelle seines Wohnstaats.',
    a.legalForm === '2' && 'Für öffentliche Arbeitgeber gibt es einen eigenen Antrag: „A1, öffentlicher Dienst“.',
    new Set(rows(a, 'places').map((p) => p.country)).size < 2 && 'Eine Tätigkeit in nur einem Staat ist kein Fall für diesen Antrag. Bei Einsätzen auf Zeit passt die Entsendung.',
  ],
  a1Global: (e, a) => [
    e.country !== 'DE' && 'Wer im Ausland wohnt, stellt den Antrag bei der zuständigen Stelle seines Wohnstaats.',
    !rows(a, 'employers').length && !rows(a, 'own').length && 'Ohne weitere Tätigkeit passt „A1, mehrere Staaten“.',
  ],
  a1Border: (e, a, start, end) => [
    e.country === 'DE' && 'Wohnung und Betrieb liegen in Deutschland. Dafür gibt es keine Bescheinigung.',
    a.worksAbroad === true && 'Wer auch im Ausland arbeitet, stellt den Antrag bei der zuständigen Stelle seines Wohnstaats.',
    a.legalForm === '2' && 'Für öffentliche Arbeitgeber gibt es einen eigenen Antrag: „A1, öffentlicher Dienst“.',
    months(start, end, 24) && 'Die Bescheinigung gibt es für höchstens 24 Monate. Danach ist ein neuer Antrag möglich.',
  ],
  a1Crew: (_, a, start) => [
    a.legalForm === '2' && 'Für öffentliche Arbeitgeber gibt es einen eigenen Antrag: „A1, öffentlicher Dienst“.',
    Boolean(a.assignedFrom) && start < String(a.assignedFrom) && 'Vor der Zuweisung zur Heimatbasis stellt die DVKA keine Bescheinigung aus.',
  ],
}
/** Public service, several states, several employers, living abroad: the answers as they stand in the form. */
export function a1OtherSheet(i: SheetInput): Part {
  const e = i.person.record(i.start.slice(0, 7))
  const a = i.answers
  const kind = i.kind as Exclude<A1Kind, 'a1'>
  const central = atDvka(kind)
  const { fields, tables } = answerSheet(requestKind(kind).questions, a)
  const states = kind === 'a1Border' ? [] : [...new Set(rows(a, 'places').map((p) => String(p.country ?? '')))].filter((c) => c && c !== 'DE' && !covered(e.nationality, c))
  const head: Fields = [
    ['Zuständige Stelle', central ? a1Offices[dvkaReceiver] : a1Office(e).name], ['Mitgliedsnummer Versorgungswerk', e.pensionFund > 0 && e.pensionFundNumber], ['Staatsangehörigkeit', new Intl.DisplayNames('de', { type: 'region' }).of(e.nationality)], ['Anschrift', [e.street, [e.zip, e.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')],
    [requestKind(kind).label, `${formatDate(i.start)} bis ${formatDate(i.end)}`],
  ]
  return {
    until: kind === 'a1Border' ? 'Sobald die Bescheinigung gebraucht wird' : 'Vor Beginn der Tätigkeit im Ausland',
    fields: [...head, ...fields], tables,
    gaps: [
      ...(e.zip && e.city ? [] : ['Anschrift']), ...(kind === 'a1Crew' && a.iata && !/^[a-z]{3}$/i.test(String(a.iata)) ? ['IATA-Code mit drei Buchstaben'] : []), ...(central && !ownInsurer(e) ? ['Krankenkasse, die bei deutschem Recht die Beiträge einzieht'] : []),
      ...(kind === 'a1Several' && a.usual !== true ? ['Gewöhnliche Tätigkeit in jedem der Staaten, sonst ist es eine Entsendung'] : []), ...(central && a.informed !== true ? ['Bestätigung, dass der Mitarbeiter den Antrag und die Angaben kennt'] : []),
    ],
    warnings: [...reasons[kind](e, a, i.start, i.end), ...states.map((c) => `Mit dieser Staatsangehörigkeit gilt das Recht der EU in ${a1Countries[c]} nicht.`)].filter((w) => typeof w === 'string'),
  }
}
