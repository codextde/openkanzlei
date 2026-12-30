import { formatDate, type IsoDate } from '../../dates.ts'
import { type Cents, formatCents } from '../../money.ts'

/** Values for the fields of an official form, by the name of the field: text, or true for a tick. */
export type FieldValues = Record<string, string | true>

/** Short names keep the maps readable: T12 is "Textfeld 12", K3 "Kontrollkästchen 3", A1 "Ankreuzfeld1". */
export const fieldName = (short: string): string => (short.startsWith('T') ? `Textfeld ${short.slice(1)}` : short.startsWith('K') ? `Kontrollkästchen ${short.slice(1)}` : `Ankreuzfeld${short.slice(1)}`)

export class FormWriter {
  readonly values: FieldValues = {}
  text(short: string, value: string | null | undefined): void {
    if (value) this.values[fieldName(short)] = value
  }
  tick(short: string, on: unknown = true): void {
    if (on) this.values[fieldName(short)] = true
  }
  money(short: string, value: Cents): void {
    this.text(short, formatCents(value))
  }
  date(short: string, value: IsoDate | null | undefined): void {
    this.text(short, value ? formatDate(value) : null)
  }
}

export const personKinds = { mr: 'Herr', ms: 'Frau', company: 'Unternehmen' } as const
export type PersonKind = keyof typeof personKinds
export interface FormPerson {
  /** null: not chosen yet. */
  kind: PersonKind | null
  /** Name of a company, or last name. */
  name: string
  firstName: string
  street: string
  houseNumber: string
  zip: string
  city: string
  country?: string
}
/** Kind of person: three boxes, then name, first name, street, house number, postcode, town and country. */
export type PersonMap = [mr: string, ms: string, company: string, name: string, firstName: string, street: string, houseNumber: string, zip: string, city: string, country: string]
export function writePerson(w: FormWriter, map: PersonMap, p: FormPerson): void {
  if (p.kind) w.tick(map[{ mr: 0, ms: 1, company: 2 }[p.kind]]!)
  ;[p.name, p.firstName, p.street, p.houseNumber, p.zip, p.city, p.country].forEach((value, n) => w.text(map[n + 3]!, value))
}

const company = /\b(gGmbH|GmbH|mbH|UG|AG|KG|OHG|GbR|SE|eG|e\. ?K\.|e\. ?V\.|e\. ?Kfm\.|e\. ?Kfr\.|KGaA|PartG|Ltd|Inc|B\.V\.|S\.A\.|Bank|Sparkasse|Kasse|Finanzamt|Agentur|Stadt|Gemeinde)(?=$|[\s,.)])/i
/** "Industriestraße 8 a" into street and number; "Vera Muster" into last and first name. */
export function personOf(p: { name: string; street?: string | null; zip?: string | null; city?: string | null }): FormPerson {
  const [, street, houseNumber] = /^(.*?\D)\s+(\d+\s*[a-zA-Z]?(?:\s*[-/]\s*\d+\s*[a-zA-Z]?)?)$/.exec((p.street ?? '').trim()) ?? [null, p.street ?? '', '']
  const words = p.name.trim().split(/\s+/)
  const legal = company.test(p.name) || words.length < 2
  return { kind: legal ? 'company' : null, name: legal ? p.name.trim() : words.at(-1)!, firstName: legal ? '' : words.slice(0, -1).join(' '), street: street!.trim(), houseNumber: houseNumber!, zip: p.zip ?? '', city: p.city ?? '' }
}
