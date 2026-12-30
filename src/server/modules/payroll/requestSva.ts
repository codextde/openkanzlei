import { addMonths, formatDate } from '../../../core/dates.ts'
import { stateRules } from '../../../core/payroll/abroadKinds.ts'
import { a1Offices, dvkaReceiver } from '../../../core/payroll/a1Office.ts'
import { imoNumber } from '../../../core/payroll/a1Kinds.ts'
import { requestKind } from '../../../core/payroll/requestKinds.ts'
import { extending, inDetail, onFlagShip, treatyOf, treatyStates } from '../../../core/payroll/svaKinds.ts'
import { svaOffice } from '../../../core/payroll/svaRecords.ts'
import refusals from '../../../data/lohn/ablehnungen-ausland.json' with { type: 'json' }
import { covered } from './requestA1.ts'
import { answerSheet, type Part, type SheetInput } from './requestParts.ts'

/** Refusals that can be seen before the application is sent, by their number (Verfahrensbeschreibung SVA, 5.2). */
function foreseen(i: SheetInput): string[] {
  const { answers: a, start, end } = i
  const country = String(a.country ?? '')
  const most = stateRules(country).svMonate
  // Up to two months somebody may work for a partner company, except in India.
  const brief = country !== 'IN' && addMonths(start, 2) > end
  const detail = inDetail(a)
  const list: [string, unknown][] = [
    ['200', detail && most && addMonths(start, most) <= end], ['201', a.noReturn === true || (detail && a.limit === '3')], ['202', a.claim === '3'], ['203', a.included === false || (detail && a.local === true && (treatyOf(a)?.noVisa || a.localPay === true || a.visaOnly !== true))],
    ['205', a.leased === true && a.permit !== true], ['206', detail && a.group === true && a.value !== true && !brief], ['207', a.claim === '2' || (detail && a.group === true && a.charged === true && !brief)], ['209', a.insuredBefore === false || (detail && ((a.recent === true && a.work === '2' && a.goesOn !== true) || (a.before12 === '3' && a.lately !== true && country !== 'UY')))],
    ['210', onFlagShip(a) && a.harbour !== true && (a.shipHome !== true || (a.shipOwner === true && country !== 'CN'))], ['211', a.service === '3' && a.lived === true], ['212', country === 'CH' && a.carrier === true],
  ]
  return list.filter(([, on]) => on).map(([no]) => `Die Stelle lehnt das wahrscheinlich ab: ${(refusals.sva as Record<string, { text: string }>)[no]!.text}`)
}

export function svaSheet(i: SheetInput): Part {
  const e = i.person.record(i.start.slice(0, 7))
  const a = i.answers
  const country = String(a.country ?? '')
  const posting = i.kind === 'sva'
  const { fields, tables } = answerSheet(requestKind(i.kind).questions, a)
  const fresh = e.start > addMonths(i.start, -2)
  const asks = !posting || inDetail(a)
  return {
    until: posting ? 'Vor Beginn des Einsatzes' : 'Vor Beginn des Einsatzes, die Prüfung dauert mehrere Wochen',
    fields: [
      ['Zuständige Stelle', posting ? svaOffice(e, country).name : a1Offices[dvkaReceiver]], ['Staatsangehörigkeit', new Intl.DisplayNames('de', { type: 'region' }).of(e.nationality)], ['Anschrift', [e.street, [e.zip, e.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')],
      [requestKind(i.kind).label, formatDate(i.start)], [requestKind(i.kind).until!, formatDate(i.end)], ...fields,
    ],
    tables,
    gaps: [
      !(e.zip && e.city) && 'Anschrift', !posting && !e.activityKey && 'Tätigkeitsschlüssel', country === 'UY' && !e.birthPlace && 'Geburtsort',
      country === 'CH' && covered(e.nationality, 'CH') && 'Ein anderer Antrag: Für diese Staatsangehörigkeit gilt in der Schweiz das EU-Recht, also „A1“',
      asks && fresh !== (a.recent === true) && (fresh ? `Der Haken bei „noch keine zwei Monate im Betrieb“, die Beschäftigung begann am ${formatDate(e.start)}` : `Kein Haken bei „noch keine zwei Monate im Betrieb“, die Beschäftigung begann am ${formatDate(e.start)}`),
      a.onShip === true && !imoNumber(a) && 'IMO-Nummer mit sieben Ziffern', country === 'US' && a.foreignNumber && !/^\d{3}-\d{2}-\d{4}$/.test(String(a.foreignNumber)) && 'US-Sozialversicherungsnummer in der Form 123-45-6789',
      !posting && a.consent !== true && 'Bestätigung des Mitarbeiters',
    ].filter((x) => typeof x === 'string'),
    warnings: posting ? foreseen(i) : [
      a.duties !== true && !extending(a) && 'Ohne die Zusage, Meldungen und Beiträge weiter zu leisten, kommt keine Ausnahmevereinbarung zustande.',
      a.contract === '5' && 'Ohne Arbeitsvertrag mit dem deutschen Betrieb kommt eine Ausnahmevereinbarung in der Regel nicht zustande.',
      ['CL', 'CN', 'JP'].includes(country) || (country === 'CA' && a.quebec !== true) ? `Für ${treatyStates[country]} entscheidet die DVKA nur. Wie Sie danach zur Bescheinigung kommen, steht in ihrem Schreiben.` : false,
    ].filter((x) => typeof x === 'string'),
  }
}
