import type { IsoDate } from '../dates.ts'
import { isDate } from '../dates.ts'
import { type Cents, formatEuro, percentOf, round } from '../money.ts'
import { caseLabel, isCaseType, type Payment, paymentTypeOf, type SalesCase } from './report.ts'

/** What the export of a till says, whatever its format. */
export interface TillClosing {
  register: string
  number: string
  createdAt: string
  date: IsoDate
  version: string
  owner: { name: string; taxNumber: string; vatId: string }
  cases: SalesCase[]
  payments: Payment[]
  total: Cents
  /** Change of the drawer, without the opening stock. */
  cash: Cents
  problems: string[]
}
export interface TillRegister {
  id: string
  /** Known to the TSE as its client. */
  serial: string
  brand: string
  model: string
  software: string
}
export interface TillUnit {
  /** SHA-256 of the public key, hex. */
  serial: string
  algorithm: string
}
export interface ReceiptTax {
  key: number
  rate: number
  gross: Cents
  net: Cents
  tax: Cents
}
export interface TillLine {
  text: string
  type: string
  quantity: number
  price: Cents
  /** null: more than one rate. */
  rate: number | null
  gross: Cents
  discount: Cents
  void: boolean
}
export interface TillReceipt {
  /** BON_ID: never repeats within a till. */
  uid: string
  /** BON_NR: unique within a closing, printed on the receipt. */
  number: string
  /** Beleg, AVTraining … (DSFinV-K annex B). */
  type: string
  name: string
  void: boolean
  /** German time, "2026-12-01T09:30:00". */
  start: string
  end: string
  operator: string
  gross: Cents
  taxes: ReceiptTax[]
  payments: { type: string; name: string; amount: Cents }[]
  /** Price reductions as a positive amount. */
  discount: Cents
  /** Table, order or the like. */
  group: string
  note: string
  references: { type: string; name: string; register: string; closing: string; uid: string }[]
  tse: { unit: string; transaction: number | null; counter: number | null; start: string; end: string; error: string } | null
  lines: TillLine[]
}
export interface TillExport {
  format: 'dsfinvk' | 'dfka'
  closings: TillClosing[]
  registers: TillRegister[]
  units: TillUnit[]
  /** Receipts closing by closing, so that a whole year never sits in memory. `hold`: for files that are not sorted, needs more memory. */
  receipts: (hold?: boolean) => Iterable<{ closing: string; receipts: TillReceipt[] }>
}

/** Kinds of receipts after annex B of the DSFinV-K. Only "Beleg" moves money. */
export const receiptTypes: Record<string, string> = {
  Beleg: 'Beleg', AVTraining: 'Training', AVBestellung: 'Bestellung', AVVorbestellung: 'Vorbestellung', AVTransfer: 'Umbuchung', AVRechnung: 'Rechnung zu einem Beleg', AVBelegstorno: 'Sofortstorno', AVBelegabbruch: 'Abbruch', AVSachbezug: 'Sachbezug', AVSonstige: 'Sonstiger Vorgang',
}

export class TillError extends Error {}
/** Rows of one closing come in several places of a file. */
export class Unsorted extends Error {}

export const closingKey = (c: Pick<TillClosing, 'register' | 'createdAt' | 'number'>): string => `${c.register}\n${c.createdAt}\n${c.number}`

export function decimal(text: string | undefined): number {
  if (!text) return 0
  const plain = text.trim()
  const value = Number(plain.includes(',') ? plain.replaceAll('.', '').replace(',', '.') : plain)
  if (Number.isNaN(value)) throw new TillError(`„${text}“ ist kein Betrag.`)
  return value
}
export const cents = (text: string | undefined): Cents => round(decimal(text) * 100)
const digits = (text: string) => text.replace(/\W/g, '').toUpperCase()

/** Rates where the export names none: DSFinV-K annex 2 of 5 December 2024. */
const usualRates: Record<number, number> = { 1: 19, 2: 7, 11: 19, 12: 7, 13: 10.7, 21: 16, 22: 5, 23: 9.5, 33: 9, 43: 8.4 }
export const rateOf = (key: number | null, own: number | undefined): number => own ?? usualRates[key ?? 0] ?? 0

export interface RawClosing {
  register: string
  number: string
  createdAt: string
  bookingDate: string
  version: string
  owner: TillClosing['owner']
  /** null: the file does not name it. */
  total: Cents
  cash: Cents
  cases: { type: string; name: string; key: number | null; rate: number; gross: Cents; net: Cents; tax: Cents }[]
  payments: { type: string; name: string; amount: Cents }[]
}

/** Checks a closing and rounds it to cents. Amounts may have five decimals: the largest line takes the rounding. */
export function buildClosing(raw: RawClosing): TillClosing {
  const problems: string[] = []
  const booked = raw.bookingDate.slice(0, 10)
  const date = isDate(booked) ? booked : localTime(raw.createdAt).slice(0, 10)
  if (!isDate(date)) throw new TillError(`Der Abschluss ${raw.number} hat kein Datum.`)
  const cases = raw.cases.map(({ type, name, ...c }) => {
    if (!isCaseType(type)) throw new TillError(`Den Geschäftsvorfall „${type}“ kennt die DSFinV-K nicht.`)
    const line: SalesCase = { type, name: name || null, ...c }
    if (Math.abs(line.gross - line.net - line.tax) > 1) problems.push(`${caseLabel(line)}: Brutto ist nicht Netto plus Steuer.`)
    else if (Math.abs(line.tax - (line.gross - percentOf(line.gross, 10_000 / (100 + line.rate)))) > Math.max(2, Math.abs(line.gross) / 2000)) problems.push(`${caseLabel(line)}: Die Steuer passt nicht zum Satz.`)
    return line
  })
  const payments = raw.payments.map(({ type, name, amount }) => {
    const known = paymentTypeOf(type)
    if (!known) throw new TillError(`Die Zahlart „${type}“ kennt die DSFinV-K nicht.`)
    return { type: known, name, amount }
  })
  if (!cases.length) problems.push('Der Abschluss enthält keine Geschäftsvorfälle.')

  const sum = (list: { amount: Cents }[]) => list.reduce((n, p) => n + p.amount, 0)
  const paid = sum(payments)
  const gross = cases.reduce((n, c) => n + c.gross, 0)
  const largest = [...cases].sort((a, b) => Math.abs(b.gross) - Math.abs(a.gross)).find((c) => c.type !== 'Anfangsbestand')
  if (largest && gross !== paid && Math.abs(gross - paid) <= cases.length) {
    largest.gross += paid - gross
    largest.net = percentOf(largest.gross, 10_000 / (100 + largest.rate))
    largest.tax = largest.gross - largest.net
  } else if (gross !== paid) problems.push(`Geschäftsvorfälle ${formatEuro(gross)} und Zahlungen ${formatEuro(paid)} gehen nicht auf.`)
  if (paid !== raw.total) problems.push(`Die Zahlungen ergeben ${formatEuro(paid)}, der Abschluss nennt ${formatEuro(raw.total)}.`)
  if (sum(payments.filter((p) => p.type === 'Bar')) !== raw.cash) problems.push(`Die Barzahlungen ergeben nicht die ${formatEuro(raw.cash)} des Abschlusses.`)
  const opening = cases.filter((c) => c.type === 'Anfangsbestand').reduce((n, c) => n + c.gross, 0)
  return { register: raw.register, number: raw.number, createdAt: raw.createdAt, date, version: raw.version, owner: raw.owner, cases, payments, total: raw.total, cash: raw.cash - opening, problems }
}
export const inOrderOfDay = (closings: TillClosing[]): TillClosing[] => closings.sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number, 'de', { numeric: true }))

/** The export must belong to the client it is booked for. */
export function ownerProblem({ owner }: Pick<TillClosing, 'owner'>, client: { taxNumber: string | null; vatId: string | null }): string | null {
  const same = (a: string, b: string | null) => !a || !b || digits(a) === digits(b)
  if (same(owner.vatId, client.vatId) && same(owner.taxNumber, client.taxNumber)) return null
  return `Der Export nennt ${owner.name || 'ein anderes Unternehmen'} (${owner.vatId || owner.taxNumber}). Gehört die Kasse zu diesem Mandanten?`
}

/** Numbers missing between closings of one till, as the tax office would ask for them. */
export function missingNumbers(numbers: string[]): string[] {
  const plain = [...new Set(numbers.filter((n) => /^\d+$/.test(n)).map(Number))].sort((a, b) => a - b)
  const gaps: string[] = []
  for (let i = 1; i < plain.length; i++) if (plain[i]! > plain[i - 1]! + 1) gaps.push(plain[i]! - plain[i - 1]! === 2 ? String(plain[i]! - 1) : `${plain[i - 1]! + 1} bis ${plain[i]! - 1}`)
  return gaps
}

const hour = 3_600_000
/** Offset of Germany at a moment in UTC: summer time from the last Sunday of March to the last Sunday of October, 1:00 UTC. */
function germanOffset(moment: number): number {
  const year = new Date(moment).getUTCFullYear()
  const lastSunday = (month: number) => {
    const last = new Date(Date.UTC(year, month + 1, 0))
    return last.getTime() - last.getUTCDay() * 24 * hour + hour
  }
  return moment >= lastSunday(2) && moment < lastSunday(9) ? 2 * hour : hour
}
const shifts = new Map<string, number>()
/** ISO 8601 with or without a zone, as German time with seconds. Empty when it is no time. */
export function localTime(text: string): string {
  const [, date, clock, zone] = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d(?::\d\d)?)(?:[.,]\d+)?(Z|[+-]\d\d:?\d\d)?$/.exec(text) ?? []
  if (!date || !clock) return ''
  const time = clock.length === 5 ? `${clock}:00` : clock
  if (!zone) return `${date}T${time}`
  const behind = zone === 'Z' ? 0 : (Number(zone.slice(0, 3)) * 60 + Number(`${zone[0]}${zone.slice(-2)}`)) * 60_000
  let shift = shifts.get(date + zone)
  if (shift === undefined) {
    const day = Date.parse(`${date}T00:00:00Z`) - behind
    if (Number.isNaN(day)) return ''
    const [first, last] = [germanOffset(day), germanOffset(day + 24 * hour)]
    if (first === last) {
      if (shifts.size > 5000) shifts.clear()
      shifts.set(date + zone, (shift = first - behind))
    } else {
      const moment = Date.parse(`${date}T${time}Z`) - behind
      return new Date(moment + germanOffset(moment)).toISOString().slice(0, 19)
    }
  }
  return shift === 0 ? `${date}T${time}` : new Date(Date.parse(`${date}T${time}Z`) + shift).toISOString().slice(0, 19)
}
