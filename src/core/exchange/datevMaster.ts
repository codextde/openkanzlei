import { type Rhythm } from '../booking/schedule.ts'
import type { ChartName, EntryInput } from '../ledger/types.ts'
import { type Cell, readAmount, readDate, readDecimal, rowWriter, writeDate } from './datevFile.ts'
import { documentNumber } from './datevBookings.ts'
import { type ChartView, keyIn, keyOut } from './taxKeyBridge.ts'

/** Categories 16, 20, 46 and 65: addresses, account names, payment terms, recurring postings. */

export interface Address {
  kind: 'customer' | 'supplier'
  account: string
  name: string
  contact?: string | null
  street?: string | null
  zip?: string | null
  city?: string | null
  country?: string | null
  email?: string | null
  phone?: string | null
  vatId?: string | null
  taxNumber?: string | null
  iban?: string | null
  bic?: string | null
  customerNumber?: string | null
  termDays?: number | null
  discountDays?: number | null
  discountPercent?: number | null
  dunningBlocked?: number
  paymentBlocked?: number
  mandateRef?: string | null
}

const partnerRow = rowWriter(16)
/** Greece and Northern Ireland have their own letters in VAT numbers. */
const splitVatId = (id: string | null | undefined) => (id && /^[A-Z]{2}/.test(id) ? [id.slice(0, 2), id.slice(2, 15)] : ['', ''])

export function writeAddress(p: Address, term: number | null): string {
  const customer = p.kind === 'customer'
  const [country, vat] = splitVatId(p.vatId)
  const values: Record<number, Cell> = {
    1: Number(p.account), 2: p.name, 7: '2', 8: p.name, 9: country, 10: vat, 15: p.street ? 'STR' : null, 16: p.street, 18: p.zip, 19: p.city, 20: p.country ?? 'DE',
    26: 1, 29: p.phone, 33: p.email, 44: p.iban?.slice(0, 2), 45: p.iban, 47: p.bic, 49: p.iban ? '1' : null, 99: p.customerNumber, 100: p.taxNumber, 102: p.contact, 109: term,
    ...(customer ? { 110: p.termDays, 111: p.discountPercent, 121: p.dunningBlocked ? 9 : null } : { 112: p.discountDays, 113: p.discountPercent, 116: p.termDays, 136: p.paymentBlocked ? '9' : null }),
    222: p.mandateRef,
  }
  return partnerRow(values)
}

export interface InAddress extends Address {
  line: number
  /** Number of a payment term from category 46. */
  term: number | null
  errors: string[]
}

export function readAddress(cells: string[], line: number): InAddress {
  const c = (i: number) => (cells[i - 1] ?? '').trim()
  const account = c(1).replace(/\D/g, '')
  const customer = Number(account[0]) < 7
  const person = [c(5), c(4)].filter(Boolean).join(' ')
  const name = (c(7) === '1' ? person : '') || c(2) || person || c(6) || c(8)
  // The main bank account is marked; the first one counts otherwise.
  const banks = [41, 52, 63, 74, 85].map((at) => ({ iban: c(at + 4).replace(/\s/g, ''), bic: c(at + 6), main: c(at + 8) === '1', until: readDate(c(at + 10)) })).filter((b) => b.iban && !b.until)
  const bank = banks.find((b) => b.main) ?? banks[0]
  const days = (i: number) => (c(i) === '' ? null : Number(c(i)) || null)
  const vat = c(9) && c(10) ? `${c(9)}${c(10).replace(/\s/g, '')}` : null
  return {
    line, account, kind: customer ? 'customer' : 'supplier', name: name || `${customer ? 'Debitor' : 'Kreditor'} ${account}`, contact: c(102) || null,
    street: c(16) || (c(17) && `Postfach ${c(17)}`) || null, zip: c(18) || null, city: c(19) || null, country: /^[A-Z]{2}$/.test(c(20)) ? c(20) : 'DE',
    phone: c(29) || null, email: /@/.test(c(33)) ? c(33) : null, vatId: vat, taxNumber: c(100) || null, iban: bank?.iban ?? null, bic: bank?.bic || null, customerNumber: c(99) || null,
    term: days(109), termDays: customer ? days(110) : days(116), discountDays: customer ? null : days(112), discountPercent: readDecimal(c(customer ? 111 : 113)) || null,
    dunningBlocked: Number(customer && c(121) === '9'), paymentBlocked: Number(!customer && c(136) === '9'), mandateRef: c(222) || null,
    errors: /^\d{5,9}$/.test(account) ? [] : [`„${c(1)}“ ist keine Nummer eines Debitors oder Kreditors.`],
  }
}

const nameRow = rowWriter(20)
export const writeAccountName = (nr: string, name: string): string => nameRow({ 1: Number(nr), 2: name.slice(0, 40), 3: 'de-DE', 4: name.length > 40 ? name : null })
export const readAccountName = (cells: string[], line: number) => ({ line, nr: (cells[0] ?? '').trim(), name: (cells[3]?.trim() || cells[1]?.trim() || '').slice(0, 80), language: cells[2]?.trim() || 'de-DE' })

export interface Term {
  nr: number
  name: string
  days: number
  discountDays: number | null
  discountPercent: number | null
}
const termRow = rowWriter(46)
export const writeTerm = (t: Term): string => termRow({ 1: t.nr, 2: t.name, 3: 1, 4: t.discountPercent ? String(Math.round(t.discountPercent * 100)) : null, 5: t.discountPercent ? t.discountDays : null, 8: t.days })
/** Terms by day of the month (type 2) have no counterpart here. */
export function readTerm(cells: string[], line: number): Term & { line: number; byDate: boolean } {
  const c = (i: number) => (cells[i - 1] ?? '').trim()
  const percent = Number(c(4)) / 100
  return { line, nr: Number(c(1)), name: c(2), byDate: c(3) === '2', days: Number(c(8)) || 0, discountDays: percent ? Number(c(5)) || 0 : null, discountPercent: percent || null }
}
export const termName = (days: number, discountDays: number | null, percent: number | null): string =>
  percent ? `${discountDays ?? 0} Tage ${percent.toLocaleString('de-DE')} %, ${days} Tage netto` : days === 0 ? 'Sofort ohne Abzug' : `${days} Tage netto`

export interface Series {
  name: string
  every: Rhythm
  day: number
  /** "YYYY-MM" */
  start: string
  end: string | null
  entry: Omit<EntryInput, 'date'>
}
const seriesRow = rowWriter(65)
const months: Record<Rhythm, number> = { month: 1, quarter: 3, half: 6, year: 12 }
const day = (month: string, d: number) => {
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate()
  return `${month}-${String(Math.min(d, last)).padStart(2, '0')}`
}

/** S/H refers to field 13 (account), field 9 is the contra account. */
export function writeSeries(s: Series, next: string, view: ChartView): string {
  const key = keyOut(s.entry, view)
  const text = (t: string | null | undefined) => (t ?? '').replace(/\s*\{[^}]+\}(\/\{[^}]+\})?/g, '').trim()
  return seriesRow({
    1: 1, 3: s.entry.amount, 4: s.entry.side, 8: key.key, 9: Number(key.contra), 10: documentNumber(text(s.entry.doc1)), 12: writeDate(day(next, s.day)), 13: Number(key.account),
    16: s.entry.cost1, 17: s.entry.cost2, 20: text(s.entry.text) || s.name, 80: s.end ? writeDate(day(s.end, 31)) : null, 81: 'MON', 82: months[s.every], 85: s.day, 87: s.end ? 3 : 1,
  })
}

export interface InSeries extends Series {
  line: number
  errors: string[]
  unknownKey: string | null
}
export function readSeries(cells: string[], line: number, keyMap: Record<string, string> = {}): InSeries {
  const c = (i: number) => (cells[i - 1] ?? '').trim()
  const errors: string[] = []
  const amount = readAmount(c(3))
  const begin = readDate(c(79)) ?? readDate(c(12))
  const step = Number(c(82)) || 0
  const every = (Object.keys(months) as Rhythm[]).find((r) => months[r] === step)
  if (!amount || amount < 0) errors.push('Der Umsatz fehlt.')
  if (!begin) errors.push('Das Beginndatum fehlt.')
  if (c(81) !== 'MON' || !every) errors.push(c(81) === 'TAG' ? 'Tägliche oder wöchentliche Buchungen gibt es hier nicht.' : `Alle ${step} Monate gibt es hier nicht, nur monatlich, viertel-, halbjährlich und jährlich.`)
  if (c(86)) errors.push('Ein Wochentag im Monat (zum Beispiel erster Montag) lässt sich hier nicht abbilden.')
  if (c(87) === '2') errors.push('Ein Ende nach einer Anzahl von Buchungen steht nicht in der Datei. Bitte das Enddatum von Hand eintragen.')
  const end = c(87) === '3' ? readDate(c(80)) : null
  const key = keyIn(c(8), keyMap)
  return {
    line, errors, unknownKey: key.unknown ?? null, name: c(20) || `Wiederkehrende Buchung ${line - 2}`, every: every ?? 'month', day: Number(c(85)) || Number(begin?.slice(8)) || 1, start: begin?.slice(0, 7) ?? '', end: end?.slice(0, 7) ?? null,
    entry: { amount: amount ?? 0, side: c(4).toUpperCase() === 'H' ? 'H' : 'S', account: c(13), contra: c(9), taxKey: key.key, doc1: c(10) || null, text: c(20) || null, cost1: c(16) || null, cost2: c(17) || null },
  }
}

export const chartNumber: Record<ChartName, string> = { skr03: '03', skr04: '04' }
