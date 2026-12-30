import { localTime } from '../dates.ts'
import layout from '../../data/lohn/eubp-3.5.0.json' with { type: 'json' }
import { checkContent } from './eubpRules.ts'
import { type FieldValue, type FieldValues, latin1, latin1Bytes, type Parsed, readFields, type RecordField, type RecordFinding, writeFields } from './recordFormat.ts'

/** Files of the euBP (§ 28p Abs. 6a SGB IV): fixed positions, one record per line. The rules come from the euBP-Datentool, see tools/eubp.ts. */
export type EubpField = RecordField
export type EubpName = keyof typeof layout.records
export type EubpValue = FieldValue
export type EubpValues = FieldValues
export interface EubpRecord {
  name: EubpName
  values: EubpValues
}
export const eubpVersion = { version: layout.version, from: layout.from, until: layout.until }
/** The office that receives the files: Datenstelle der Rentenversicherung. */
export const eubpReceiver = '66667777'
const fieldsOf = (name: string): EubpField[] | null => (layout.records as unknown as Record<string, { fields: EubpField[] }>)[name]?.fields ?? null
/** One byte for each position. */
export const eubpText = latin1
export const eubpBytes = latin1Bytes

/** Amounts are integers in the last digit of their field; the sign field before them follows from the amount. */
export const writeRecord = ({ name, values }: EubpRecord): string => writeFields(fieldsOf(name)!, values, false)

export type EubpFinding = RecordFinding

/** 17 digits of German time, down to the millisecond, which must not be zero. */
export const eubpStamp = (at: string | Date): string => `${localTime(at).replace(/\D/g, '')}${String(new Date(at).getMilliseconds() || 1).padStart(3, '0')}`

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
    // Who the record is about stands before the fields that repeat.
    const who = name === 'DSAN' || name === 'DSLA' ? text.slice(160, 180).trim() || text.slice(180, 192).trim() : null
    const { values, end: at } = readFields(fields, text, (field, code, problem) => say(field, code, problem, who), { first, zeros: false })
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
  const content = records.some((r) => !['VOSZ', 'DSKO', 'DSST', 'NCSZ'].includes(r.name))
  if (records.some((r) => r.name === 'DSST' && r.values.kennzst === 'J')) {
    if (content) say(records[0], 'KENNZST', 'DAFE215', 'steht auf Stornierung, die Datei darf dann keine Daten enthalten')
  } else if (!content) say(records[0], 'KENNZST', 'DAFE214', 'steht nicht auf Stornierung, die Datei enthält aber keine Daten')
  else if (wages) for (const [name, code] of [['DSAG', 'DAFE220'], ['DSAN', 'DAFE221']] as const) if (!count(name)) say(records[0], name, code, 'fehlt')
  if (count('DSAN') > 500) say(records[0], 'DSAN', '', 'kommt mehr als 500-mal vor, die Datei ist zu teilen')
  const last = records.at(-1)
  if (last?.name === 'NCSZ' && Number(last.values.zlsz) !== records.length - 2) say(last, 'ZLSZ', 'NCSZv60', `nennt ${Number(last.values.zlsz)} Datensätze, es sind ${records.length - 2}`)
  return findings
}
