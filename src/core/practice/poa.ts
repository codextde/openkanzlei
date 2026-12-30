import { formatDate } from '../dates.ts'
import { toWindows1252 } from '../exchange/text.ts'

/** Line 15 of the official form: what the power of attorney does not cover. */
export const poaLimits = {
  est: 'Einkommensteuer', ust: 'Umsatzsteuer', gewst: 'Gewerbesteuer', fest: 'Feststellungsverfahren', kst: 'Körperschaftsteuer', lst: 'Lohnsteuer', grst: 'Grundsteuer', grest: 'Grunderwerbsteuer', erbst: 'Erbschaft- und Schenkungsteuer', minst: 'Mindeststeuer',
  ustva: 'Umsatzsteuer-Voranmeldungen', lstErm: 'Lohnsteuerermäßigung', invz: 'Investitionszulage', assess: 'Festsetzung', collect: 'Erhebung und Vollstreckung', objection: 'Einspruchsverfahren', court: 'Finanzgericht', penal: 'Straf- und Bußgeldverfahren',
} as const
export type PoaLimit = keyof typeof poaLimits

export interface PoaValues {
  /** First or second person of a joint return; each signs a form of its own. */
  who: 'A' | 'B'
  person: 'natural' | 'legal'
  /** Of a company or association. */
  name: string
  title: string
  lastName: string
  firstName: string
  birthDate: string | null
  /** Identifikationsnummer, or Wirtschafts-Identifikationsnummer of a company. */
  taxId: string | null
  without: PoaLimit[]
  /** May give powers of attorney to others. */
  sub: boolean
  /** Assessments, and reminders, go to the firm. */
  notices: boolean
  reminders: boolean
  /** Not for years before; or only for these years. */
  from: string | null
  only: string | null
  /** Powers of attorney given to others stay. */
  keepOthers: boolean
  /** Reading the data at the tax office: as far as the power goes, not at all, or without limits. */
  data: 'limited' | 'none' | 'full'
  place: string
}

export const grantorName = (v: PoaValues): string => (v.person === 'legal' ? v.name : [v.title, v.firstName, v.lastName].filter(Boolean).join(' '))

export function scopeOf(v: PoaValues): string {
  const time = v.only ? `nur für ${v.only}` : v.from ? `ab ${v.from}` : ''
  return [v.without.length ? `Ohne ${v.without.map((k) => poaLimits[k]).join(', ')}` : 'Alle Steuern', time, v.notices ? 'mit Bekanntgabe von Bescheiden' : 'ohne Bekanntgabe'].filter(Boolean).join('; ')
}

export interface Mark {
  page: 1 | 2
  /** Points from the left and from the top of the page to the box of the text. */
  x: number
  top: number
  width: number
  text: string
  size: number
}
/** Boxes of line 15 on page 1. */
const boxes: Record<PoaLimit, [x: number, top: number]> = {
  est: [86.4, 280.8], ust: [86.4, 295.8], gewst: [86.4, 310.8], fest: [86.4, 325.8], kst: [86.4, 352.8], lst: [86.4, 367.8], grst: [86.4, 382.8], grest: [86.4, 397.8], erbst: [86.4, 412.8], minst: [86.4, 427.8],
  ustva: [303.2, 280.8], lstErm: [303.2, 307.8], invz: [303.2, 322.8], assess: [303.2, 337.8], collect: [303.2, 352.8], objection: [303.2, 379.8], court: [303.2, 406.8], penal: [303.2, 433.8],
}

/** What goes where on the form of the BMF letter of 27 March 2025 (595 x 842 points). */
export function marksOf(v: PoaValues, firm: string): Mark[] {
  const marks: Mark[] = []
  const line = (page: 1 | 2, x: number, rule: number, width: number, text: string | null) => {
    if (!text) return
    // Helvetica is about half as wide as high; a long name is set smaller, so that it stays on its line.
    const size = Math.max(6, Math.min(10, (width / text.length) * 1.95))
    marks.push({ page, x, top: rule - size * 1.4, width, text, size })
  }
  const box = (page: 1 | 2, [x, top]: [number, number], on: boolean) => on && marks.push({ page, x: x + 0.5, top: top - 1.6, width: 12, text: 'X', size: 9 })
  line(1, 71, 62, 290, grantorName(v))
  line(1, 71, 91, 95, v.person === 'natural' && v.birthDate ? formatDate(v.birthDate) : null)
  line(1, 71, 120, 130, v.taxId)
  line(1, 83.4, 182.5, 428, firm)
  box(1, [72, 245.6], v.sub)
  for (const key of v.without) box(1, boxes[key], true)
  box(1, [72, 479.6], v.notices)
  box(1, [72, 508.6], v.reminders)
  if (v.only) {
    box(1, [72, 591.6], true)
    line(1, 437, 603, 77, v.only)
  } else if (v.from) {
    box(1, [72, 574.1], true)
    line(1, 380, 585.5, 84, v.from)
  }
  box(1, [72, 661.6], v.keepOthers)
  box(1, [72, 750.1], v.data === 'none')
  box(2, [72, 50.6], v.data === 'full')
  line(2, 71, 211, 91, v.place)
  return marks
}

export interface ImportRow {
  /** Stays the same for one person, up to 36 characters. */
  id: string
  number: number
  values: PoaValues
  /** Bundesfinanzamtsnummer */
  office: string
  taxNumber: string
  vatId: string | null
}
const columns = [
  'Typ', 'Aenderungstyp', 'SteuerID', 'WID', 'Finanzamtsnummer1', 'Steuernummer1', 'TechnischerIdentifikator', 'OrdnungsbegriffZentralerMandant', 'NachnameVollmachtgeber', 'VornameVollmachtgeber', 'TitelVollmachtgeber',
  'GeburtsdatumVollmachtgeber', 'NameUnternehmen', 'UStIDUnternehmen', 'Version:2.1', 'Prüfzeichen:ÄÖÜäöüß',
]

/** Import file of the chambers' database, version 2.1 (help of the Bundessteuerberaterkammer, Dok.-Nr. 1048839): who gave a power of attorney. Its extent is filled in there. */
export function importFile(rows: ImportRow[]): Uint8Array {
  const line = (cells: string[]) => cells.map((c) => c.replace(/\s+/g, ' ').trim()).join('\t')
  const natural = (r: ImportRow) => r.values.person === 'natural'
  return toWindows1252([line(columns), ...rows.map((r) => {
    const v = r.values
    return line([
      natural(r) ? '1' : '2', 'N', natural(r) ? (v.taxId ?? '') : '', natural(r) ? '' : (v.taxId ?? ''), r.office, r.taxNumber.slice(0, 20), r.id, String(r.number),
      ...(natural(r) ? [v.lastName.slice(0, 30), v.firstName.slice(0, 30), v.title.slice(0, 15), v.birthDate ? formatDate(v.birthDate) : '', '', ''] : ['', '', '', '', v.name.slice(0, 103), r.vatId ?? '']), '', '',
    ])
  }), ''].join('\r\n'))
}
/** Mandatory fields that are empty; without them the database refuses the row. */
export function missingFor(r: ImportRow): string[] {
  const v = r.values
  const needed: [string, unknown][] = [['Finanzamt', /^\d{4}$/.test(r.office)], ['Steuernummer', r.taxNumber], ...(v.person === 'natural' ? [['Identifikationsnummer', v.taxId], ['Name', v.lastName && v.firstName], ['Geburtsdatum', v.birthDate]] as [string, unknown][] : [['Name', v.name]] as [string, unknown][])]
  return needed.filter(([, ok]) => !ok).map(([label]) => label)
}
