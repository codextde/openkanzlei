import { formatDate, type IsoDate } from '../../dates.ts'
import { type Cents, formatCents } from '../../money.ts'
import type { ForeignForm, ForeignKind } from './foreign.ts'
import states from './states.json'

/**
 * Import file for the form "Anmeldung über den Steuerabzug nach § 50a EStG" in the portal of the BZSt, by its template version 1.0 as of
 * 06.11.2026 and the guide as of 20.08.2026. Text as a German spreadsheet saves the template: UTF-8, semicolons, amounts and rates as shown in the cell.
 */

export type Right = 'copyright' | 'personality' | 'industrial' | 'player' | 'other'
export const rights: Record<Right, string> = { copyright: 'Urheberrechte', personality: 'Persönlichkeitsrechte', industrial: 'Gewerbliche Schutzrechte', player: 'Spielerleihe', other: 'Sonstige Rechte' }
export type Salutation = 'Frau' | 'Herr' | 'Ohne'
export const stateNames: Record<string, string> = states

export interface BzstRow {
  form: ForeignForm
  salutation: Salutation | null
  first: string
  last: string
  organisation: string
  foreignTin: string
  bzstNumber: string
  country: string
  street: string
  zip: string
  city: string
  paidOn: IsoDate
  kind: ForeignKind
  shows: { date: IsoDate; count: number }[]
  members: number
  right: Right | null
  rightText: string
  birthDate: IsoDate | null
  amount: Cents
  net: boolean
  payout: Cents
  costs: Cents
  expenses: Cents
  /** Hundredths of a percent. */
  rate: number
  relief: { by: 'certificate' | 'limit'; rate: number; share: number | null; from: IsoDate | null; to: IsoDate | null } | null
  /** Kulturorchestererlass, § 50 Abs. 4 Nr. 2 EStG */
  orchestra?: { attached: boolean } | null
  tax: Cents
  soli: Cents
}

const forms: Record<ForeignForm, string> = { person: 'Natürliche Person', company: 'Juristische Person', transparent: 'Transparente Gesellschaft' }
const reasons = { certificate: 'Freistellungsbescheinigung des BZSt im Sinne von § 50c (2) Nummer 1 EStG liegt vor.', limit: 'Freigrenze im Sinne von § 50c (2) Nummer 2 EStG wird in Anspruch genommen.' }
export const MAX_SHOW_DAYS = 100
export const MAX_ROWS = 1_000

const money = (cents: Cents) => `${formatCents(cents)} €`
const optional = (cents: Cents) => (cents ? money(cents) : '')
const percent = (rate: number) => `${formatCents(rate)}%`

/** Heading in row 10 of the template and the value below. */
type Column = [heading: string, value: (r: BzstRow, index: number) => string]
const person = (value: (r: BzstRow) => string) => (r: BzstRow) => (r.form === 'person' ? value(r) : '')
const show = (value: (r: BzstRow) => string) => (r: BzstRow) => (r.kind === 'performance' ? value(r) : '')

const before: Column[] = [
  ['Fortlaufende Nummer *', (_, i) => String(i + 1)],
  ['Rechtsform *', (r) => forms[r.form]],
  ['Anrede (*)', person((r) => r.salutation ?? 'Ohne')],
  ['Akademische Grade (min. 3 Zeichen)', () => ''],
  ['Titel', () => ''],
  ['Vorname (*)', person((r) => r.first)],
  ['Nachname (*)', person((r) => r.last)],
  ['Name der Organisation (*)', (r) => (r.form === 'person' ? '' : r.organisation)],
  ['Organisationseinheit', () => ''],
  ['Ausländische steuerliche Identifikationsnummer', (r) => r.foreignTin],
  ['BZSt-Steuernummer für das Verfahren der Entlastung der Abzugsteuer (12-stellig)', (r) => r.bzstNumber],
  ['Staat/unselbständiges Gebiet *', (r) => stateNames[r.country] ?? ''],
  ['Straße *', (r) => r.street],
  ['Hausnummer', () => ''],
  ['Adresszusatz', () => ''],
  ['Postleitzahl', (r) => r.zip],
  ['Ort *', (r) => r.city],
  ['Zuflusstag (TT.MM.JJJJ) *', (r) => formatDate(r.paidOn)],
]
/** A hundred pairs, an empty column after every twenty but the last. */
const days: Column[] = Array.from({ length: MAX_SHOW_DAYS }, (_, i): Column[] => {
  const mark = i ? '' : ' (*)'
  return [
    [`${i + 1}. Auftrittstag (TT.MM.JJJJ)${mark}`, show((r) => formatDate(r.shows[i]?.date))],
    [`${i + 1}. Anzahl Auftritte${mark}`, show((r) => (r.shows[i] ? String(r.shows[i].count) : ''))],
    ...((i + 1) % 20 === 0 && i + 1 < MAX_SHOW_DAYS ? [['', () => ''] as Column] : []),
  ]
}).flat()
const after: Column[] = [
  ['Gruppenmitgliedschaft (z. B. Band, Orchester) (*)', show((r) => (r.form === 'transparent' ? 'Ja' : 'Nein'))],
  ['Gruppenname (*)', show((r) => (r.form === 'transparent' ? r.organisation : ''))],
  ['Anzahl der Mitglieder (*)', show((r) => (r.form === 'transparent' ? String(r.members) : ''))],
  ['Inländische Verwertung von Darbietungen', (r) => (r.kind === 'exploitation' ? 'x' : '')],
  ['Rechte (*)', (r) => (r.kind === 'rights' && r.right ? rights[r.right] : '')],
  ['Sonstige Rechte (*)', (r) => (r.kind === 'rights' && r.right === 'other' ? r.rightText : '')],
  ['Tätigkeit in Kontrollgremien', (r) => (r.kind === 'board' ? 'x' : '')],
  ['Geburtsdatum (TT.MM.JJJJ) (*)', person((r) => formatDate(r.birthDate))],
  ['Vereinbarte Vergütung (in Euro, Cent) *', (r) => money(r.amount)],
  ['Aufteilung - Prozentsatz der Aufteilung (steuerpflichtiger Anteil)', () => ''],
  ['Nettovereinbarung', (r) => (r.net ? 'x' : '')],
  ['Ausgezahlter Betrag (Euro, Cent) *', (r) => money(r.payout)],
  ['Übernommene Kosten (Euro, Cent)', (r) => optional(r.costs)],
  ['Berücksichtigte Betriebskosten/ Werbungskosten (Euro, Cent) (*)', (r) => optional(r.expenses)],
  ['Steuersatz (in Prozent) *', (r) => percent(r.rate)],
  ['Steuersatz nach DBA (in Prozent) (*)', (r) => (r.relief ? percent(r.relief.rate) : '')],
  ['Freistellungssatz (in Prozent) (*)', (r) => (r.relief?.share != null ? percent(r.relief.share) : '')],
  ['Ermächtigung zum Kontrollverfahren vom (TT.MM.JJJJ)', () => ''],
  ['Freistellungsbescheinigung erteilt von (TT.MM.JJJJ) (*)', (r) => (r.relief?.by === 'certificate' ? formatDate(r.relief.from) : '')],
  ['Freistellungsbescheinigung erteilt bis (TT.MM.JJJJ) (*)', (r) => (r.relief?.by === 'certificate' ? formatDate(r.relief.to) : '')],
  ['Warum liegt keine Verpflichtung zum Einbehalt und zur Abführung der Steuer vor? (*)', (r) => (r.relief ? reasons[r.relief.by] : '')],
  ['Freistellung nach § 50 (4) EStG in Verbindung mit dem Kulturorchestererlass', (r) => (r.orchestra ? 'x' : '')],
  ['Freistellungsbescheinigung Kulturorchestererlass wird beigefügt', (r) => (r.orchestra?.attached ? 'x' : '')],
  ['Einbehaltener Steuerbetrag (Euro, Cent) *', (r) => money(r.tax)],
  ['Einbehaltener Solidaritätszuschlag (Euro, Cent) *', (r) => money(r.soli)],
  ['Nutzung grenzüberschreitende Steuergestaltung', () => ''],
  ['Registrier- und Offenlegungsnummer', () => ''],
  ['Registrierungsnummer (Arrangement ID) (*)', () => ''],
  ['Offenlegungsnummer (Disclosure ID) (*)', () => ''],
]
const columns = [...before, ...days, ...after]

/** Headings above row 10 with their column, counted from 0. */
const HO = before.length + days.length
const above: Record<number, [column: number, text: string][]> = {
  1: [[1, 'Logo des BZSt']],
  2: [[3, 'Vorlage für CSV-Datenimport zu: Anmeldung über den Steuerabzug nach § 50a Einkommensteuergesetz (EStG)']],
  4: [[3, 'Version 1.0 | Stand 06.11.2026']],
  7: [[1, 'Angaben zum Vergütungsgläubiger'], [17, 'Angaben zu Einnahmen/Vergütung']],
  8: [[2, 'Allgemeine Angaben für „Rechtsform unbekannt" (bitte mindestens Vorname, Nachname oder Name der Organisation ausfüllen)'], [17, 'Art der Einnahmen'], [HO + 7, 'Zusatzangaben zum Vergütungsgläubiger'], [HO + 8, 'Angaben zur Vergütung'], [HO + 15, 'Freistellung'], [HO + 23, 'Abzugsbeträge'], [HO + 25, 'Mitteilung von Steuergestaltungen']],
  9: [[2, 'Allgemeine Angaben für „Natürliche Person“'], [7, 'Allgemeine Angaben für „Juristische Person“ oder „Transparente Gesellschaft“'], [11, 'Adresse'], [18, 'Darbietungen'], [HO + 4, 'Nutzung von Rechten'], [HO + 15, 'Nach § 50c EStG i.V.m. DBA (bitte die Anleitung beachten)'], [HO + 21, 'nach § 50 (4) EStG in Verbindung Kulturorchestererlass'], [HO + 26, 'Registrier- und Offenlegungsnummer']],
}

/** Quoted only where a spreadsheet would; a leading sign must not turn text into a formula. */
const cell = (text: string) => {
  const plain = text.replace(/\s+/g, ' ').trim().replace(/^[=+\-@]+/, '')
  return /[;"]/.test(plain) ? `"${plain.replaceAll('"', '""')}"` : plain
}

export function bzstImport(rows: BzstRow[]): string {
  const headings = Array.from({ length: 9 }, (_, i) => {
    const line = new Array<string>(columns.length).fill('')
    for (const [column, text] of above[i + 1] ?? []) line[column] = text
    return line
  })
  const lines = [...headings, columns.map(([heading]) => heading), ...rows.map((r, i) => columns.map(([, value]) => value(r, i)))]
  return `\ufeff${lines.map((l) => l.map(cell).join(';')).join('\r\n')}\r\n`
}
