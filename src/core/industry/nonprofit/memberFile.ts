import { readSheet } from '../../exchange/csvTable.ts'
import { parseDate, today } from '../../dates.ts'

export const memberFields = { nr: 'Mitgliedsnummer', name: 'Name', first: 'Vorname', born: 'Geburtsdatum', street: 'Straße', zip: 'PLZ', city: 'Ort', email: 'E-Mail', phone: 'Telefon', joined: 'Eintritt', left: 'Austritt', fee: 'Beitrag', group: 'Abteilung', iban: 'IBAN', mandateRef: 'Mandatsreferenz', mandateDate: 'Mandat vom' } as const
export type MemberField = keyof typeof memberFields
/** The first pattern that fits wins; more special headings come first. */
const headings: [MemberField, RegExp][] = [
  ['iban', /iban/], ['mandateDate', /mandat.*(datum|vom)|unterschrift/], ['mandateRef', /mandat/], ['born', /geb/], ['first', /vorname|rufname/], ['nr', /mitgl[a-z]*\.?\s*-?\s*(nr|nummer)|^(nr|nummer)\.?$/], ['joined', /eintritt|beitritt|mitglied seit/], ['left', /austritt/],
  ['fee', /beitrag|tarif/], ['group', /abteilung|sparte|gruppe/], ['email', /mail/], ['phone', /tel|handy|mobil/], ['zip', /plz|postleit/], ['city', /^ort|stadt|wohnort/], ['street', /stra(ß|ss)e|anschrift/], ['name', /name/],
]
export interface MemberRow {
  line: number
  nr: number | null
  name: string
  born: string | null
  street: string | null
  zip: string | null
  city: string | null
  email: string | null
  phone: string | null
  joined: string
  left: string | null
  fee: string | null
  group: string | null
  iban: string | null
  mandateRef: string | null
  mandateDate: string | null
}
export interface MemberFile { rows: MemberRow[]; found: string[]; errors: string[] }

/** Reads the member list another program wrote as CSV. Columns are found by their headings. */
export function readMembers(text: string): MemberFile {
  const sheet = readSheet(text)
  if (!sheet) return { rows: [], found: [], errors: ['Die Datei enthält keine Tabelle mit Überschriften.'] }
  const place = new Map<MemberField, number>()
  sheet.header.forEach((h, n) => {
    const field = headings.find(([f, test]) => !place.has(f) && test.test(h.toLowerCase()))?.[0]
    if (field) place.set(field, n)
  })
  const errors = (['name', 'joined'] as const).filter((f) => !place.has(f)).map((f) => `Die Spalte „${memberFields[f]}“ fehlt.`)
  if (errors.length) return { rows: [], found: [...place.keys()].map((f) => memberFields[f]), errors }
  const rows = sheet.rows.flatMap((r, n): MemberRow[] => {
    const cell = (f: MemberField) => (place.has(f) ? r[place.get(f)!]?.trim() || null : null)
    const date = (f: MemberField) => (cell(f) ? parseDate(cell(f)!, today()) : null)
    const name = [cell('first'), cell('name')].filter(Boolean).join(' ')
    const joined = date('joined')
    const line = sheet.lines[n]!
    if (!name || !joined) {
      errors.push(`Zeile ${line}: ${name ? 'Eintritt fehlt oder ist kein Datum' : 'Name fehlt'}.`)
      return []
    }
    return [{ line, nr: Number(cell('nr')) || null, name, born: date('born'), street: cell('street'), zip: cell('zip'), city: cell('city'), email: cell('email'), phone: cell('phone'), joined, left: date('left'), fee: cell('fee'), group: cell('group'), iban: cell('iban')?.replace(/\s/g, '').toUpperCase() ?? null, mandateRef: cell('mandateRef'), mandateDate: date('mandateDate') }]
  })
  return { rows, found: [...place.keys()].map((f) => memberFields[f]), errors }
}
