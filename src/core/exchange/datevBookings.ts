import { pad } from '../dates.ts'
import type { Book, EntryInput, Phase } from '../ledger/types.ts'
import { type Cell, type Header, readAmount, readDate, readDecimal, readShortDate, rowWriter, writeAmount, writeDate } from './datevFile.ts'
import { type ChartView, keyIn, keyOut, type OutKey } from './taxKeyBridge.ts'
import { withoutUmlauts } from './text.ts'

/** Category 21, Buchungsstapel: our entries as rows and back. */

/** Letters, digits and $ & % * + - / are allowed; the number must come out the same on invoice and payment. */
export const documentNumber = (text: string | null | undefined, max = 36): string =>
  withoutUmlauts((text ?? '').trim()).replace(/[^A-Za-z0-9_$&%*+\-/]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max)

const other = (side: 'S' | 'H') => (side === 'S' ? 'H' : 'S')
const writeRow = rowWriter(21)
const flip = { S: 'H', H: 'S' } as const

export interface OutRow {
  line: string
  key: OutKey
}

/** `guid` ties the row to a file handed over in the document package. */
export function bookingRow(entry: EntryInput, view: ChartView, options: { locked: boolean; guid?: string | null }): OutRow {
  const key = keyOut(entry, view)
  const foreign = entry.currency && entry.currency !== 'EUR' && entry.fxAmount && entry.fxRate ? { amount: Math.abs(entry.fxAmount), rate: entry.fxRate, currency: entry.currency } : null
  const doc2 = documentNumber(entry.doc2, 12)
  const discount = entry.discount ? (foreign ? Math.round(entry.discount * foreign.rate) : entry.discount) : null
  const eu = entry.vatRate ? `${entry.country ?? ''}${entry.vatId?.slice(2) ?? ''}` : (entry.vatId ?? '')
  const values: Record<number, Cell> = {
    1: foreign ? foreign.amount : entry.amount,
    // The format turns the sides of a reversal around and keeps the amount positive.
    2: key.reversal ? flip[entry.side] : entry.side,
    3: foreign?.currency, 4: foreign ? foreign.rate.toFixed(6).replace('.', ',') : null, 5: foreign ? writeAmount(entry.amount) : null, 6: foreign ? 'EUR' : null,
    7: Number(key.account), 8: Number(key.contra), 9: key.key, 10: `${entry.date.slice(8, 10)}${entry.date.slice(5, 7)}`,
    11: documentNumber(entry.doc1), 12: entry.dueDate && /^\d{6}$/.test(doc2) ? null : doc2, 13: discount, 14: entry.text,
    20: options.guid ? `BEDI "${options.guid}"` : null,
    37: entry.cost1, 38: entry.cost2, 39: entry.quantity && (entry.cost1 || entry.cost2) ? entry.quantity : null,
    40: eu.toUpperCase().replace(/[^A-Z0-9+*]/g, ''), 41: entry.vatRate,
    114: Number(options.locked),
    115: entry.serviceDate ? writeDate(entry.serviceDate) : null, 116: entry.serviceDate ? writeDate(entry.date) : null,
    117: entry.dueDate ? writeDate(entry.dueDate) : null, 118: key.reversal ? '1' : null,
  }
  return { line: writeRow(values), key }
}

export interface InRow {
  line: number
  entry: EntryInput
  /** Account numbers and key as the file has them. */
  raw: { account: string; contra: string; key: string }
  unknownKey: string | null
  guid: string | null
  /** The row carries the lock flag. */
  locked: boolean
  errors: string[]
  notes: string[]
}

const books: Record<number, Book> = { 30: 'tax', 40: 'calc', 50: 'hgb' }

export function readBooking(cells: string[], line: number, h: Header, keyMap: Record<string, string> = {}): InRow {
  const c = (i: number) => (cells[i - 1] ?? '').trim()
  const errors: string[] = []
  const notes: string[] = []
  const amountText = c(1)
  const currency = c(3) || h.currency
  const inEuro = readAmount(amountText)
  const base = c(5) ? readAmount(c(5)) : null
  const foreign = currency !== 'EUR'
  const amount = foreign ? base : inEuro
  const from = h.from ?? h.yearStart
  const to = h.to ?? `${Number(h.yearStart.slice(0, 4)) + 1}${h.yearStart.slice(4)}`
  const date = c(10) ? readShortDate(c(10).replace(/\D/g, ''), from, to) : null
  const sign = c(2).toUpperCase()
  const side = sign === 'H' ? 'H' : 'S'
  const key = keyIn(c(9), keyMap)
  const reversal = key.reversal || c(118) === '1' || c(118) === 'G'

  if (inEuro === null) errors.push(amountText ? `Der Umsatz „${amountText}“ ist kein Betrag.` : 'Der Umsatz fehlt.')
  else if (inEuro <= 0) errors.push('Der Umsatz muss größer als null sein.')
  else if (foreign && !base) errors.push(`Der Umsatz ist in ${currency}, der Betrag in Euro fehlt (Basis-Umsatz, Spalte 5).`)
  if (sign !== 'S' && sign !== 'H') errors.push('Soll oder Haben fehlt (Spalte 2).')
  if (!date) errors.push(c(10) ? `Das Belegdatum ${c(10)} liegt nicht im Zeitraum des Stapels.` : 'Das Belegdatum fehlt.')
  const account = c(7).replace(/^0+(?=\d{5})/, '')
  const contra = c(8).replace(/^0+(?=\d{5})/, '')
  if (!/^\d{1,9}$/.test(account) || Number(account) === 0) errors.push('Das Konto fehlt.')
  if (!/^\d{1,9}$/.test(contra) || Number(contra) === 0) errors.push('Das Gegenkonto fehlt.')

  const rate = readDecimal(c(4))
  const discount = readAmount(c(13))
  const doc2 = c(12)
  const due = readDate(c(117)) ?? dueFromDoc2(doc2, date)
  const taxPeriod = readDate(c(116))
  if (taxPeriod && date && taxPeriod.slice(0, 7) !== date.slice(0, 7)) notes.push(`Die Umsatzsteuer gehört laut Datei in den ${taxPeriod.slice(5, 7)}/${taxPeriod.slice(0, 4)}, gebucht wird sie im Monat des Belegdatums.`)
  const eu = c(40)
  const euRate = readDecimal(c(41))
  const quantity = readDecimal(c(39))
  const guid = c(20).match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0]?.toLowerCase() ?? null
  const phase: Phase = h.kind === 2 ? 'close' : 'run'
  return {
    line, guid, errors, notes, unknownKey: key.unknown ?? null, locked: c(114) !== '0',
    raw: { account, contra, key: c(9) },
    entry: {
      date: date ?? from, amount: amount ?? 0, side: reversal ? other(side) : side, account, contra, taxKey: key.key, reversal,
      doc1: c(11) || null, doc2: (due && dueFromDoc2(doc2, date) ? '' : doc2.slice(0, 12)) || null, text: c(14).slice(0, 60) || null,
      discount: discount && discount > 0 ? (foreign && rate ? Math.round(discount / rate) : discount) : null,
      cost1: c(37) || null, cost2: c(38) || null, quantity: quantity && (c(37) || c(38)) ? quantity : null,
      dueDate: due, serviceDate: readDate(c(115)),
      vatId: eu.length > 2 ? eu : null, country: euRate && eu ? eu.slice(0, 2) : null, vatRate: euRate || null,
      currency: foreign ? currency : null, fxAmount: foreign ? inEuro : null, fxRate: foreign ? rate : null,
      book: books[h.purpose] ?? 'all', phase,
    },
  }
}

/** Belegfeld 2 may hold a due date as TTMMJJ. */
function dueFromDoc2(doc2: string, date: string | null): string | null {
  if (!date || !/^\d{6}$/.test(doc2)) return null
  const iso = readDate(`${doc2.slice(0, 4)}20${doc2.slice(4)}`)
  return iso && iso >= date && Number(iso.slice(0, 4)) - Number(date.slice(0, 4)) <= 1 ? iso : null
}

/** Accounts in the length of the client: "840000" -> "8400", "10001" -> "1000100". Null when digits would be lost. */
export function fitAccount(nr: string, fileLength: number, ownLength: number): string | null {
  const personal = nr.length === fileLength + 1
  const length = personal ? ownLength + 1 : ownLength
  const full = personal ? nr : pad(Number(nr), fileLength)
  if (full.length > fileLength + 1) return null
  if (full.length === length) return full
  if (full.length < length) return full.padEnd(length, '0')
  return /^0*$/.test(full.slice(length)) ? full.slice(0, length) : null
}
