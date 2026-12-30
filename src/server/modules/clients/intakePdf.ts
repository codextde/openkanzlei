import type { Content } from 'pdfmake/interfaces'
import { formatDate } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { legalForms } from '../../module.ts'
import { firmPaper } from '../practice/pdf.ts'
import { idKinds, type IntakeForm, type IntakePerson, personRoles } from './intakeForm.ts'

type Rows = [label: string, value: string | number | null | undefined][]
const money = (cents: number | null) => (cents === null ? null : formatEuro(cents))
const yes = (on: boolean) => (on ? 'ja' : 'nein')
const wishes = { yes: 'ja', no: 'nein', unsure: 'noch offen' } as const
const foundings = { new: 'Neugründung', takeover: 'Übernahme eines Betriebs', running: 'Betrieb läuft schon' } as const

/** `gaps`: also shows what is missing, for a sheet somebody copies from. */
const section = (title: string, rows: Rows, gaps = false): Content[] => {
  const shown = rows.filter(([, v]) => gaps || (v !== null && v !== undefined && v !== ''))
  return shown.length ? [{ text: title, style: 'h2' }, { layout: 'noBorders', table: { widths: [170, '*'], body: shown.map(([label, v]) => [{ text: label, style: 'muted' }, v === null || v === undefined || v === '' ? { text: 'fehlt noch', style: 'muted' } : String(v)]) } }] : []
}
const address = (p: { street: string | null; zip: string | null; city: string | null }) => [p.street, [p.zip, p.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
const country = (code: string) => new Intl.DisplayNames('de', { type: 'region' }).of(code) ?? code
const personRows = (p: IntakePerson): Rows => [
  ['Name', p.name], ['Rolle', personRoles[p.role]], ['Anteil', p.share === null ? null : `${p.share.toLocaleString('de-DE')} %`], ['Geboren', [formatDate(p.birthDate), p.birthPlace].filter(Boolean).join(' in ')], ['Staatsangehörigkeit', country(p.nationality)],
  ['Anschrift', address(p)], ['Telefon', p.phone], ['E-Mail', p.email], ['Steuer-ID', p.taxId],
]
const idRows = (p: IntakePerson): Rows => [
  ['Ausweis', p.idKind && [idKinds[p.idKind], p.idNumber].filter(Boolean).join(' ')], ['Ausgestellt von', p.idAuthority], ['Gültig bis', formatDate(p.idExpires)], ['Politisch exponiert', yes(p.pep)],
]
const company = (f: IntakeForm): Rows => [['Name', f.name], ['Rechtsform', legalForms[f.legalForm]], ['Anschrift', address(f)], ['Ansprechperson', f.contact], ['Telefon', f.phone], ['E-Mail', f.email], ['Branche', f.industry], ['Register', [f.registerCourt, f.registerNumber].filter(Boolean).join(', ')]]
const bank = (f: IntakeForm): Rows => [['Bank', f.bankName], ['IBAN', f.iban?.replace(/(.{4})(?=.)/g, '$1 ')], ['BIC', f.bic]]
const plans = (f: IntakeForm): Rows => [['Umsatz im ersten Jahr', money(f.revenueFirst)], ['Umsatz im zweiten Jahr', money(f.revenueNext)], ['Gewinn im ersten Jahr', money(f.profitFirst)], ['Gewinn im zweiten Jahr', money(f.profitNext)]]

/** Everything the client handed in, for the file. */
export const formPdf = (db: Db, f: IntakeForm, submittedAt: string): Promise<Uint8Array> =>
  firmPaper(db, {
    title: 'Aufnahmebogen', subtitle: `${f.name}, abgeschickt am ${new Date(submittedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' })} Uhr`,
    content: [
      ...section('Unternehmen', company(f)),
      ...section('Steuern', [['Steuernummer', f.taxNumber], ['Steuer-ID', f.taxId], ['USt-IdNr.', f.vatId], ['Bisherige Beratung', f.previousAdviser]]),
      ...section('Bank', bank(f)),
      ...section('Tätigkeit', [['Beginn', formatDate(f.start)], ['Art', foundings[f.founding]], ['Beschreibung', f.activity], ...plans(f), ['Kleinunternehmer gewünscht', wishes[f.smallBusiness]], ['Mitarbeiter', f.employees], ['Löhne ab', formatDate(f.wagesFrom)], ['Handel mit der EU', yes(f.euTrade)]]),
      ...f.people.flatMap((p) => section(p.name, [...personRows(p).slice(1), ...idRows(p)])),
      ...section('Bemerkungen', [['', f.remarks]]),
    ],
  })

const persons = ['einzelunternehmen', 'freiberufler', 'privat']
/** Sheet to copy from into the questionnaire for the tax registration in ELSTER. */
export function registrationPdf(db: Db, f: IntakeForm): Promise<Uint8Array> {
  const single = persons.includes(f.legalForm)
  const owner = f.people.find((p) => p.role === 'owner') ?? f.people[0]
  return firmPaper(db, {
    title: 'Angaben zur steuerlichen Erfassung', subtitle: f.name,
    content: [
      { text: `Vorlage für den Fragebogen zur steuerlichen Erfassung. Er geht elektronisch über ELSTER an das Finanzamt, spätestens einen Monat nach dem Beginn der Tätigkeit (§ 138 Abs. 1b und 4 AO). Diese Seite ist nach Themen geordnet, das Formular kann eine andere Reihenfolge haben. Es ist noch nichts übermittelt.`, style: 'muted', margin: [0, 0, 0, 6] },
      ...(single
        ? section('Unternehmer', [...(owner ? personRows(owner).filter(([label]) => !['Rolle', 'Anteil'].includes(label)) : ([['Name', f.name]] as Rows)), ['Religion', f.church], ['Verheiratet oder verpartnert', yes(f.married)]], true)
        : [...section('Gesellschaft', company(f), true), ...f.people.flatMap((p) => section(`${personRoles[p.role]}: ${p.name}`, personRows(p).slice(2), true))]),
      ...section('Bankverbindung für Erstattungen', bank(f), true),
      ...section('Art und Beginn der Tätigkeit', [...(single ? ([['Bezeichnung', f.name], ['Anschrift des Betriebs', address(f)]] as Rows) : []), ['Beginn', formatDate(f.start)], ['Anlass', foundings[f.founding]], ['Genaue Beschreibung', f.activity ?? f.industry], ['Bisherige Steuernummer', f.taxNumber]], true),
      ...section('Voraussichtliche Einkünfte, für die Vorauszahlungen', plans(f).slice(2), true),
      ...section('Umsatzsteuer', [...plans(f).slice(0, 2), ['Kleinunternehmer (§ 19 UStG) gewünscht', wishes[f.smallBusiness]], ['Handel mit anderen EU-Staaten', yes(f.euTrade)], ['USt-IdNr. beantragen', yes(f.wantsVatId)]], true),
      ...section('Löhne', [['Zahl der Mitarbeiter', f.employees], ['Beginn der Lohnzahlungen', formatDate(f.wagesFrom)]], true),
      ...section('Von der Kanzlei zu ergänzen', [['Gewinnermittlung', '______________________________'], ['Besteuerung nach Soll oder Ist (§ 20 UStG)', '______________________________'], ['Empfangsvollmacht der Kanzlei', '______________________________']]),
    ],
  })
}
