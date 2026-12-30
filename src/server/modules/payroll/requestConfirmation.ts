import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate, type IsoDate } from '../../../core/dates.ts'
import { rows } from '../../../core/payroll/a1Kinds.ts'
import { a1Office, a1Offices, dvkaReceiver } from '../../../core/payroll/a1Office.ts'
import { atDvka } from '../../../core/payroll/a1Records.ts'
import { abroadRecords, svaOffice } from '../../../core/payroll/svaRecords.ts'
import type { Answers, RequestKindName } from '../../../core/payroll/requestKinds.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { renderPdf } from '../../pdf.ts'
import { employee } from './service.ts'
import { receipts } from './svSent.ts'

/** Proof of an application for work abroad until the certificate is there. Form and words are the same for every program (Gemeinsame Grundsätze A1, 1.4 and Anlage 9; for §§ 106a and 106c Anlage 7). */

export interface Confirmation {
  sva: boolean
  name: string
  birthDate: string
  firm: string
  street: string
  city: string
  states: string
  period: string
  on: string
  office: string
}
const names = (['de', 'en'] as const).map((l) => new Intl.DisplayNames(l, { type: 'region' }))
/** Everywhere the work is done, also for other employers and in an own business. */
const states = (a: Answers): string[] => [...new Set([a.country, ...[a, ...rows(a, 'employers'), ...rows(a, 'own')].flatMap((x) => rows(x, 'places').map((p) => p.country))].filter((c) => typeof c === 'string' && c !== ''))] as string[]

export function confirmationOf(db: Db, client: Client, id: number): Confirmation {
  const row = db.one<{ employeeId: number; kind: RequestKindName; start: IsoDate; end: IsoDate; data: string; createdAt: string }>('SELECT employeeId, kind, start, "end", data, createdAt FROM payRequests WHERE id = ? AND clientId = ? AND cancels IS NULL', [id, client.id])
  if (!row || !(row.kind in abroadRecords)) throw new AppError('Diesen Antrag gibt es nicht.', undefined, 404)
  const e = employee(db, client.id, row.employeeId, row.start)
  const on = receipts(db, client.id).get(`${e.number}|${row.createdAt}`)
  if (!on) throw new AppError('Die Bestätigung gibt es, sobald der Kommunikationsserver den Antrag angenommen hat. Wer ihn anders abgibt, bekommt sie dort.')
  const answers = JSON.parse(row.data) as Answers
  const sva = row.kind === 'sva' || row.kind === 'svaException'
  return {
    sva, name: `${e.lastName}, ${e.firstName}`, birthDate: formatDate(e.birthDate), firm: client.name, street: client.street ?? '', city: [client.zip, client.city].filter(Boolean).join(' '),
    states: (row.kind === 'a1Border' || row.kind === 'a1Crew' ? ['DE'] : states(answers)).map((c) => names.map((n) => n.of(c)).join(' / ')).join(', '),
    period: `${formatDate(row.start)} bis / to ${formatDate(row.end)}`, on: formatDate(on.slice(0, 10)), office: atDvka(row.kind) ? a1Offices[dvkaReceiver]! : sva ? svaOffice(e, String(answers.country)).name : a1Office(e).name,
  }
}

const words = {
  a1: {
    title: ['Antrag auf Feststellung der anzuwendenden Rechtsvorschriften über soziale Sicherheit nach Artikel 11 Absatz 3 Buchst. a), Artikel 11 Absatz 3 Buchst. b), Artikel 11 Absatz 4, Artikel 11 Absatz 5, Artikel 12 Absatz 1, Artikel 12 Abs. 2, Artikel 13 bzw. Artikel 16 VO (EG) 883/2004', '– Bestätigung der elektronischen Antragstellung für eine A1-Bescheinigung –'],
    english: ['Request for assessment of applicable legislation on social security according to Article 11 (3a), 11 (3b), 11 (4), 11 (5), 12 (1), 12 (2), 13 or Article 16 of Regulation (EC) 883/04', '– Acknowledgement of electronic request for an A1 certificate –'],
    states: 'Erwerbstätigkeit wird ausgeübt in (Mitgliedstaat/en) / Activity is pursued in (member state/s)',
    proof: ['Diese Bescheinigung dient als Nachweis gegenüber ausländischen Stellen für den Fall, dass die A1-Bescheinigung nicht rechtzeitig vor Aufnahme der grenzüberschreitenden Erwerbstätigkeit ausgestellt wird.', 'This document serves as a proof to foreign authorities, if the certificate A1 is not issued in due time before taking up of a cross-border activity.'],
  },
  sva: {
    title: ['Antrag auf Feststellung der anzuwendenden Rechtsvorschriften über soziale Sicherheit bei Tätigkeit in einem Staat, mit dem Deutschland ein Sozialversicherungsabkommen geschlossen hat', '– Bestätigung der elektronischen Antragstellung für eine Bescheinigung über die anzuwendenden Rechtsvorschriften –'],
    english: ['Request for assessment of applicable legislation on social security when working in a country with which Germany has concluded a social security agreement', '– Acknowledgement of electronic request for a certificate of coverage –'],
    states: 'Erwerbstätigkeit wird ausgeübt in (Staat) / Activity is pursued in (country)',
    proof: ['Diese Bescheinigung kann ausländischen Stellen vorgelegt werden für den Fall, dass die Bescheinigung nicht rechtzeitig vor Aufnahme der grenzüberschreitenden Erwerbstätigkeit ausgestellt wird.', 'This document can be presented to foreign authorities, if the certificate of coverage is not issued in due time before taking up of a cross-border activity.'],
  },
}
const ending = [
  ['Dieses Schreiben wurde maschinell erstellt und ist ohne Unterschrift gültig.', 'This document has been generated automatically and is valid without a signature.'],
  ['Hinweis für den Arbeitgeber: Bitte stellen Sie diese Bestätigung der betreffenden Person zur Verfügung, damit sie bei Bedarf vorgezeigt werden kann.', 'Note for the employer: Please make this form available to the person concerned, so that it can be presented if necessary.'],
]
export function confirmationPdf(db: Db, client: Client, id: number): Promise<Uint8Array> {
  const c = confirmationOf(db, client, id)
  const w = words[c.sva ? 'sva' : 'a1']
  const lines: [string, string][] = [
    [`Name und Vorname der beschäftigten / selbstständigen Person / Name and given name of employee / self-employed person`, c.name], ['Geburtsdatum / Date of birth', c.birthDate], ['Name des Unternehmens / Company name', c.firm], ['Straße und Haus-Nr. / Street and number', c.street],
    ['Adresszusatz / Additional information', ''], ['PLZ und Ort / Postal code and town', c.city], ['Land / Country', 'Deutschland / Germany'], [w.states, c.states], ['Zeitraum / Period', c.period], ['Antragsdatum / Date of request', c.on], ['Zuständige Stelle / Competent authority', c.office],
  ]
  const both = ([german, english]: string[]): Content => ({ stack: [german!, { text: english!, italics: true }], margin: [0, 10, 0, 0] })
  return renderPdf({
    pageMargins: [56, 56, 56, 48], info: { title: `Antragsbestätigung ${c.name}` },
    content: [
      { text: w.title[0]!, bold: true }, { text: w.title[1]!, bold: true, margin: [0, 4, 0, 8] }, { text: w.english[0]!, italics: true }, { text: w.english[1]!, italics: true, margin: [0, 4, 0, 14] },
      { table: { widths: [210, '*'], body: lines.map(([label, value]): TableCell[] => [{ text: label, fontSize: 8.5 }, { text: value, bold: true }]) }, layout: { hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => '#8a8a8a', vLineColor: () => '#8a8a8a', paddingTop: () => 5, paddingBottom: () => 5 } },
      both(w.proof), ...ending.map(both),
    ],
  })
}
