import { isDate } from '../dates.ts'
import { isCompanyNumber } from './checks.ts'

/** Records with fixed positions, one per line, as the social security bodies exchange them. */
export interface RecordField {
  name: string
  kind: 'fixed' | 'text' | 'number' | 'date' | 'block'
  length: number
  must?: true
  value?: string
  pattern?: string
  range?: [number, number]
  check?: 'company' | 'sender' | 'stamp' | 'mail'
  /** A sign of somebody else that goes back as it came, with every blank. */
  asis?: true
  /** A day that may be all nines: there is none, or none yet. */
  nines?: true
  /** Not in use: nothing may stand here. */
  blank?: true
  /** "vosz:absn": has to be what the record before says. */
  same?: string
  error?: string
  /** Error numbers of the single checks, where the description names them. */
  codes?: { must?: string; number?: string; date?: string; value?: string; blank?: string }
  /** Of a block: the field that says how often it comes. */
  count?: string
  fields?: RecordField[]
}
export type FieldValue = string | number | null | undefined | FieldValues[]
export interface FieldValues {
  [field: string]: FieldValue
}
export interface DataRecord {
  name: string
  values: FieldValues
}
export interface RecordFinding {
  record: string
  line: number
  /** Whom it is about, when the record says so. */
  who: string | null
  field: string
  /** Error number of the receiving body. */
  code: string
  text: string
}
export interface Parsed {
  name: string
  line: number
  values: FieldValues
}
export type Say = (field: string, code: string, problem: string) => void

const isSign = (f: RecordField | undefined): boolean => f?.length === 1 && (f.pattern === '[\\+\\- ]' || f.pattern === '[\\+\\-]')
const isFlag = (f: RecordField): boolean => f.kind === 'text' && f.length === 1

/** One byte for each position, so everything has to fit ISO 8859-1. */
const letters: Record<string, string> = { '–': '-', '—': '-', '„': '"', '“': '"', '”': '"', '’': "'", '‘': "'", '…': '...', '€': 'EUR', œ: 'oe', Œ: 'OE', Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', ı: 'i', ẞ: 'SS' }
export const latin1 = (text: string): string =>
  [...text.normalize('NFC').replace(/\s+/g, ' ')].map((c) => (c.charCodeAt(0) < 256 ? c : (letters[c] ?? ([...c.normalize('NFD')].filter((x) => x.charCodeAt(0) < 128).join('') || '?')))).join('')
/** Bytes of a finished file. */
export const latin1Bytes = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0))

/** `zeros`: an empty number or day is written as zeros (DEÜV and its relatives); the euBP leaves optional ones blank. */
export function writeFields(fields: RecordField[], values: FieldValues, zeros = true): string {
  const one = (f: RecordField, value: FieldValue): string => {
    if (f.kind === 'fixed') return f.value!
    if (f.name === 'dsende') return 'E'
    const empty = value === null || value === undefined || value === ''
    const none = f.must || zeros ? '0' : ' '
    if (f.kind === 'date') return empty ? none.repeat(f.length) : String(value).replaceAll('-', '')
    if (f.kind === 'number' || typeof value === 'number') {
      if (empty && f.pattern && /^\d+$/.test(f.pattern)) return f.pattern
      if (empty) return none.repeat(f.length)
      const digits = String(typeof value === 'number' ? Math.abs(Math.round(value)) : value)
      if (digits.length > f.length) throw new RangeError(`${f.name}: ${digits} has more than ${f.length} digits`)
      return digits.padStart(f.length, '0')
    }
    const text = String(value ?? '')
    // Some days are text by the rules.
    const written = f.asis ? [...text].map((c) => latin1(c)).join('') : latin1(f.length === 8 && isDate(text) ? text.replaceAll('-', '') : text)
    return written.slice(0, f.length).padEnd(f.length)
  }
  for (const key in values) if (!fields.some((f) => f.name === key)) throw new RangeError(`${fields[0]!.value ?? ''}: no field ${key}`)
  const lists = new Map(fields.filter((f) => f.kind === 'block').map((b) => [b.count!, (values[b.name] as FieldValues[] | undefined) ?? []]))
  return fields.map((f, i) => {
    if (f.kind === 'block') return lists.get(f.count!)!.map((v) => writeFields(f.fields!, v, zeros)).join('')
    const list = lists.get(f.name)
    if (list) return isFlag(f) ? (list.length ? 'J' : 'N') : one(f, list.length)
    if (isSign(f)) {
      const amount = values[fields[i + 1]!.name]
      return typeof amount !== 'number' ? (f.pattern!.includes(' ') ? ' ' : '+') : amount < 0 ? '-' : '+'
    }
    return one(f, values[f.name])
  }).join('')
}

const iso = (raw: string) => `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`
const isStamp = (raw: string) => isDate(iso(raw)) && Number(raw.slice(8, 10)) < 24 && Number(raw.slice(10, 12)) < 60 && Number(raw.slice(12, 14)) < 60

/** What the published rules say against one field: error number and words, null when it is right. */
function problemOf(f: RecordField, raw: string, first: FieldValues, zeros: boolean): [string, string] | null {
  const text = raw.trimEnd()
  const is = (code: keyof NonNullable<RecordField['codes']>, words: string): [string, string] => [f.codes?.[code] ?? (code === 'must' ? (f.codes?.date ?? f.codes?.number) : undefined) ?? f.error ?? '', words]
  if (f.kind === 'fixed') return raw === f.value ? null : is('value', `muss „${f.value!.trim()}“ sein`)
  if (f.blank) return /^[ 0]*$/.test(raw) ? null : is('blank', 'muss leer bleiben')
  if (zeros && f.kind === 'date' && /^0+$/.test(raw)) return f.must ? is('date', 'fehlt') : null
  if (!text) return f.must && !(f.pattern && new RegExp(`^(?:${f.pattern})$`).test(raw)) ? is('must', 'fehlt') : zeros && f.kind !== 'text' ? is(f.kind === 'date' ? 'date' : 'number', 'darf nur Ziffern enthalten') : null
  if (f.nines && /^9+$/.test(raw)) return null
  if (f.kind === 'date') return /^\d{8}$/.test(raw) && isDate(iso(raw)) ? null : is('date', 'ist kein Datum')
  if (f.kind === 'number' && !/^\d+$/.test(raw)) return is('number', 'darf nur Ziffern enthalten')
  if (f.pattern && !new RegExp(`^(?:${f.pattern})$`).test(raw)) return is('value', `hat den unzulässigen Wert „${text}“`)
  if (f.range && (Number(raw) < f.range[0] || Number(raw) > f.range[1])) return is('value', `muss zwischen ${f.range[0]} und ${f.range[1]} liegen`)
  if (f.check === 'company' && !isCompanyNumber(text)) return is('value', `ist keine gültige Betriebsnummer (${text})`)
  if (f.check === 'sender' && /^\d/.test(text) && !isCompanyNumber(text)) return is('value', `ist keine gültige Betriebsnummer (${text})`)
  if (f.check === 'stamp' && !isStamp(raw)) return is('date', 'ist kein Zeitpunkt')
  if (f.check === 'mail' && !/^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(text)) return is('value', 'ist keine E-Mail-Adresse')
  if (f.same?.startsWith('vosz:') && text !== first[f.same.slice(5)]) return is('value', 'stimmt nicht mit dem Vorlaufsatz überein')
  return null
}

/** Reads one line by its positions alone; `end`: where the line should end. */
export function readFields(fields: RecordField[], text: string, say: Say, { first = {}, zeros = true }: { first?: FieldValues; zeros?: boolean } = {}): { values: FieldValues; end: number } {
  let at = 0
  const read = (list: RecordField[]): FieldValues => {
    const values: FieldValues = {}
    for (const f of list) {
      if (f.kind === 'block') {
        const count = values[f.count!]
        values[f.name] = Array.from({ length: count === 'J' ? 1 : count === 'N' ? 0 : Number(count) || 0 }, () => read(f.fields!))
        continue
      }
      const raw = text.slice(at, at + f.length)
      at += f.length
      const problem = raw.length < f.length ? [f.error ?? '', 'fehlt, der Satz ist zu kurz'] as const : problemOf(f, raw, first, zeros)
      if (problem) say(f.name, problem[0], problem[1])
      values[f.name] = raw.trimEnd()
    }
    return values
  }
  return { values: read(fields), end: at }
}
