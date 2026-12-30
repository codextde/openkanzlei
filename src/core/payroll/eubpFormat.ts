import layout from '../../data/lohn/eubp-3.5.0.json' with { type: 'json' }
import { isDate } from '../dates.ts'
import { isCompanyNumber } from './checks.ts'
import { checkContent } from './eubpRules.ts'

/** Files of the euBP (§ 28p Abs. 6a SGB IV): fixed positions, one record per line. The rules come from the euBP-Datentool, see tools/eubp.ts. */
export interface EubpField {
  name: string
  kind: 'fixed' | 'text' | 'number' | 'date' | 'block'
  length: number
  must?: true
  value?: string
  pattern?: string
  range?: [number, number]
  check?: 'company' | 'sender' | 'stamp' | 'mail'
  /** "vosz:absn": has to be what the record before says. */
  same?: string
  error?: string
  /** Of a block: the field that says how often it comes. */
  count?: string
  fields?: EubpField[]
}
export type EubpName = keyof typeof layout.records
export type EubpValue = string | number | null | undefined | EubpValues[]
export interface EubpValues {
  [field: string]: EubpValue
}
export interface EubpRecord {
  name: EubpName
  values: EubpValues
}
export const eubpVersion = { version: layout.version, from: layout.from, until: layout.until }
/** The office that receives the files: Datenstelle der Rentenversicherung. */
export const eubpReceiver = '66667777'
const fieldsOf = (name: string): EubpField[] | null => (layout.records as unknown as Record<string, { fields: EubpField[] }>)[name]?.fields ?? null
const isSign = (f: EubpField | undefined): boolean => f?.length === 1 && f.pattern === '[\\+\\- ]'
const isFlag = (f: EubpField): boolean => f.kind === 'text' && f.length === 1

/** One byte for each position, so everything has to fit ISO 8859-1. */
const letters: Record<string, string> = { '–': '-', '—': '-', '„': '"', '“': '"', '”': '"', '’': "'", '‘': "'", '…': '...', '€': 'EUR', œ: 'oe', Œ: 'OE', Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', ı: 'i', ẞ: 'SS' }
export const eubpText = (text: string): string =>
  [...text.normalize('NFC').replace(/\s+/g, ' ')].map((c) => (c.charCodeAt(0) < 256 ? c : (letters[c] ?? ([...c.normalize('NFD')].filter((x) => x.charCodeAt(0) < 128).join('') || '?')))).join('')
/** Bytes of a finished file. */
export const eubpBytes = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0))

function writeField(f: EubpField, value: EubpValue): string {
  if (f.kind === 'fixed') return f.value!
  if (f.name === 'dsende') return 'E'
  const empty = value === null || value === undefined || value === ''
  if (f.kind === 'date') return empty ? (f.must ? '0' : ' ').repeat(f.length) : String(value).replaceAll('-', '')
  if (f.kind === 'number' || typeof value === 'number') {
    if (empty && f.pattern && /^\d+$/.test(f.pattern)) return f.pattern
    if (empty) return (f.must ? '0' : ' ').repeat(f.length)
    const digits = String(typeof value === 'number' ? Math.abs(Math.round(value)) : value)
    if (digits.length > f.length) throw new RangeError(`${f.name}: ${digits} has more than ${f.length} digits`)
    return digits.padStart(f.length, '0')
  }
  const text = String(value ?? '')
  // Some days are text by the rules.
  return eubpText(f.length === 8 && isDate(text) ? text.replaceAll('-', '') : text).slice(0, f.length).padEnd(f.length)
}
function writeFields(fields: EubpField[], values: EubpValues): string {
  for (const key in values) if (!fields.some((f) => f.name === key)) throw new RangeError(`${fields[0]!.value ?? ''}: no field ${key}`)
  const lists = new Map(fields.filter((f) => f.kind === 'block').map((b) => [b.count!, ((values[b.name] as EubpValues[] | undefined) ?? []) ]))
  return fields.map((f, i) => {
    if (f.kind === 'block') return lists.get(f.count!)!.map((v) => writeFields(f.fields!, v)).join('')
    const list = lists.get(f.name)
    if (list) return isFlag(f) ? (list.length ? 'J' : 'N') : writeField(f, list.length)
    if (isSign(f)) {
      const amount = values[fields[i + 1]!.name]
      return typeof amount !== 'number' ? ' ' : amount < 0 ? '-' : '+'
    }
    return writeField(f, values[f.name])
  }).join('')
}
/** Amounts are integers in the last digit of their field; the sign field before them follows from the amount. */
export const writeRecord = ({ name, values }: EubpRecord): string => writeFields(fieldsOf(name)!, values)

export interface EubpFinding {
  record: string
  line: number
  /** Whom it is about, when the record says so. */
  who: string | null
  field: string
  /** Error number of the Rentenversicherung. */
  code: string
  text: string
}
export interface Parsed {
  name: string
  line: number
  values: EubpValues
}

const iso = (raw: string) => `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`
const isStamp = (raw: string) => isDate(iso(raw)) && Number(raw.slice(8, 10)) < 24 && Number(raw.slice(10, 12)) < 60 && Number(raw.slice(12, 14)) < 60

/** What the published rules say against one field, null when it is right. */
function problemOf(f: EubpField, raw: string, first: EubpValues): string | null {
  const text = raw.trimEnd()
  if (f.kind === 'fixed') return raw === f.value ? null : `muss „${f.value!.trim()}“ sein`
  if (!text) return f.must && !(f.pattern && new RegExp(`^(?:${f.pattern})$`).test(raw)) ? 'fehlt' : null
  if (f.kind === 'date') return /^\d{8}$/.test(raw) && isDate(iso(raw)) ? null : 'ist kein Datum'
  if (f.kind === 'number' && !/^\d+$/.test(raw)) return 'darf nur Ziffern enthalten'
  if (f.pattern && !new RegExp(`^(?:${f.pattern})$`).test(raw)) return `hat den unzulässigen Wert „${text}“`
  if (f.range && (Number(raw) < f.range[0] || Number(raw) > f.range[1])) return `muss zwischen ${f.range[0]} und ${f.range[1]} liegen`
  if (f.check === 'company' && !isCompanyNumber(text)) return `ist keine gültige Betriebsnummer (${text})`
  if (f.check === 'sender' && /^\d/.test(text) && !isCompanyNumber(text)) return `ist keine gültige Betriebsnummer (${text})`
  if (f.check === 'stamp' && !isStamp(raw)) return 'ist kein Zeitpunkt'
  if (f.check === 'mail' && !/^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(text)) return 'ist keine E-Mail-Adresse'
  if (f.same?.startsWith('vosz:') && text !== first[f.same.slice(5)]) return 'stimmt nicht mit dem Vorlaufsatz überein'
  return null
}

/** Reads a file back by its positions alone and names every breach of the rules. */
export function checkEubp(file: string): { records: Parsed[]; findings: EubpFinding[] } {
  const records: Parsed[] = []
  const findings: EubpFinding[] = []
  let first: EubpValues = {}
  file.split(/\r?\n/).forEach((text, index) => {
    if (!text && index > 0) return
    const line = index + 1
    const name = text.slice(0, 4)
    const fields = fieldsOf(name)
    const say = (field: string, code: string, problem: string, who: string | null = null) => void findings.push({ record: name, line, who, field: field.toUpperCase(), code, text: problem })
    if (!fields) return say('KE', 'DAFE203', 'ist keine bekannte Satzart')
    let at = 0
    const read = (list: EubpField[]): EubpValues => {
      const values: EubpValues = {}
      for (const f of list) {
        if (f.kind === 'block') {
          const count = values[f.count!] === 'J' ? 1 : Number(values[f.count!] === 'N' ? 0 : values[f.count!])
          values[f.name] = Array.from({ length: count || 0 }, () => read(f.fields!))
          continue
        }
        const raw = text.slice(at, at + f.length)
        at += f.length
        // Who the record is about stands before the fields that repeat.
        const problem = raw.length < f.length ? 'fehlt, der Satz ist zu kurz' : problemOf(f, raw, first)
        if (problem) say(f.name, f.error ?? '', problem, name === 'DSAN' || name === 'DSLA' ? text.slice(160, 180).trim() || text.slice(180, 192).trim() : null)
        values[f.name] = raw.trimEnd()
      }
      return values
    }
    const values = read(fields)
    if (name === 'VOSZ') first = values
    if (at !== text.length) say('SATZLAENGE', `${name}910`, `ist ${text.length}, nach den Wiederholungen müssten es ${at} sein`)
    records.push({ name, line, values })
  })
  return { records, findings: [...findings, ...checkOrder(records), ...records.flatMap(checkContent)] }
}

/** Rules between records: order, counts, and that a pay record follows its person (Grundsätze 6.3, Anlage 5 chapter 8.4). */
function checkOrder(records: Parsed[]): EubpFinding[] {
  const findings: EubpFinding[] = []
  const say = (r: Parsed | undefined, field: string, code: string, text: string, who: string | null = null) => void findings.push({ record: r?.name ?? '', line: r?.line ?? 0, who, field, code, text })
  const count = (name: string) => records.filter((r) => r.name === name).length
  for (const [name, code] of [['VOSZ', 'DAFE210'], ['NCSZ', 'DAFE211'], ['DSKO', 'DAFE213'], ['DSST', 'DAFE216']] as const) if (count(name) !== 1) say(records[0], name, code, `ist ${count(name)}-mal vorhanden`)
  const wages = records[0]?.values.vfmm === 'AGBPL'
  const order = wages ? ['VOSZ', 'DSKO', 'DSST', 'DSZE', 'DSFB', 'DSAG', 'DSEK', 'DSBN', 'DSAN', 'NCSZ'] : ['VOSZ', 'DSKO', 'DSST', 'DSKB', 'NCSZ']
  let step = 0
  records.forEach((r, i) => {
    const place = order.indexOf(r.name === 'DSLA' ? 'DSAN' : r.name)
    if (place < step) say(r, 'KE', '', 'steht an der falschen Stelle')
    else step = place
    if (r.name !== 'DSLA') return
    const before = records[i - 1]
    if (before?.name !== 'DSAN' || ['mandant', 'azvu', 'vsnr'].some((k) => before.values[k] !== r.values[k])) say(r, 'AZVU', 'DSLA090', 'muss direkt hinter dem Stammsatz derselben Person stehen', String(r.values.azvu ?? ''))
  })
  if (wages && !count('DSAG')) say(records[0], 'DSAG', 'DAFE220', 'fehlt')
  if (wages && !count('DSAN')) say(records[0], 'DSAN', 'DAFE221', 'fehlt')
  if (count('DSAN') > 500) say(records[0], 'DSAN', '', 'kommt mehr als 500-mal vor, die Datei ist zu teilen')
  const last = records.at(-1)
  if (last?.name === 'NCSZ' && Number(last.values.zlsz) !== records.length - 2) say(last, 'ZLSZ', 'NCSZv60', `nennt ${Number(last.values.zlsz)} Datensätze, es sind ${records.length - 2}`)
  return findings
}
