import { type IsoDate, isDate, makeDate } from '../dates.ts'
import { round } from '../money.ts'
import { emptyLine, plain, reference, type Statement, StatementError, type StatementLine } from './statement.ts'

/** Which column of a CSV file holds what, by the names in its header. */
export interface CsvMapping {
  date: string
  valueDate?: string
  /** One column with a sign, or debit and credit apart. */
  amount?: string
  debit?: string
  credit?: string
  /** Charge kept back by PayPal or a card processor; `amount` is then the net sum. */
  fee?: string
  name?: string
  /** Second name column, used when the first is our own (payer and payee apart). */
  nameOut?: string
  iban?: string
  bic?: string
  text: string[]
  type?: string
  endToEndId?: string
  mandateRef?: string
  creditorId?: string
  reference?: string
  balance?: string
  currency?: string
  dateFormat: 'dmy' | 'ymd' | 'mdy'
  decimal: ',' | '.'
  /** Card statements that write purchases as positive. */
  invert?: boolean
  /** Rows with one of these values in the column are not bookings. */
  skip?: { column: string; values: string[] }
}
export type CsvField = Exclude<keyof CsvMapping, 'text' | 'dateFormat' | 'decimal' | 'invert' | 'skip'>

/** Bytes as text: UTF-8 when valid, otherwise the Windows code page of older bank programs. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

export function splitCsv(text: string, separator: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  /** Nothing but blanks in the cell so far. */
  let blank = true
  let quoted = false
  const clean = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i]!
    if (quoted) {
      if (c !== '"') cell += c
      else if (clean[i + 1] === '"') (cell += '"'), i++
      else (quoted = false), (blank = !cell.trim())
    } else if (c === '"' && blank) (cell = ''), (quoted = true)
    else if (c === separator) row.push(cell.trim()), (cell = ''), (blank = true)
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && clean[i + 1] === '\n') i++
      row.push(cell.trim())
      if (row.some(Boolean)) rows.push(row)
      row = []
      cell = ''
      blank = true
    } else {
      cell += c
      blank &&= !c.trim()
    }
  }
  row.push(cell.trim())
  if (row.some(Boolean)) rows.push(row)
  return rows
}

/** Words the banks use, compared without spaces, dots and umlauts. The first hit wins. */
const words: Record<CsvField | 'text', string[]> = {
  date: ['Buchungstag', 'Buchungsdatum', 'Buchung', 'Booking Date', 'Datum', 'Created (UTC)', 'Belegdatum', 'Date', 'Transaktionsdatum'],
  valueDate: ['Valutadatum', 'Wertstellung', 'Wertstellung (Valuta)', 'Wertstellungsdatum', 'Valuta', 'Wert', 'Value Date', 'Available On (UTC)'],
  amount: ['Betrag', 'Betrag (€)', 'Betrag (EUR)', 'Umsatz', 'Umsatz in EUR', 'Amount (EUR)', 'Buchungsbetrag', 'Amount', 'Netto'],
  debit: ['Soll', 'Belastung', 'Ausgang', 'Debit'],
  credit: ['Haben', 'Gutschrift', 'Eingang', 'Credit'],
  fee: ['Gebühr', 'Fee', 'Entgelt'],
  name: ['Beguenstigter/Zahlungspflichtiger', 'Name Zahlungsbeteiligter', 'Auftraggeber/Empfänger', 'Begünstigter / Auftraggeber', 'Auftraggeber/Begünstigter', 'Zahlungspflichtige*r', 'Zahlungspflichtiger', 'Partner Name', 'Name', 'Empfänger', 'Transaktionsbeschreibung', 'Beschreibung', 'Merchant'],
  nameOut: ['Zahlungsempfänger*in', 'Zahlungsempfänger'],
  iban: ['Kontonummer/IBAN', 'IBAN Zahlungsbeteiligter', 'IBAN / Kontonummer', 'Partner Iban', 'Gegen-IBAN', 'IBAN'],
  bic: ['BIC (SWIFT-Code)', 'BIC (SWIFT-Code) Zahlungsbeteiligter', 'BIC'],
  text: ['Verwendungszweck', 'Payment Reference', 'Buchungstext', 'Transaktionsbeschreibung', 'Description', 'Beschreibung', 'Betreff'],
  type: ['Buchungstext', 'Umsatzart', 'Vorgang', 'Umsatztyp', 'Typ', 'Type'],
  endToEndId: ['Kundenreferenz (End-to-End)', 'Kundenreferenz', 'End-to-End-Referenz'],
  mandateRef: ['Mandatsreferenz'],
  creditorId: ['Glaeubiger ID', 'Gläubiger-ID', 'Gläubiger ID'],
  reference: ['Transaktionscode', 'id', 'Referenz', 'Referenznummer', 'Transaction ID'],
  balance: ['Saldo nach Buchung', 'Saldo', 'Guthaben', 'Kontostand', 'Balance'],
  currency: ['Waehrung', 'Währung', 'Currency', 'Buchungswährung'],
}

interface Preset {
  name: string
  /** Columns that together appear only in this export. */
  needs: string[]
  set?: Partial<CsvMapping>
}
/** Known exports; the columns come from `words` unless a line here says otherwise. */
export const csvPresets: Preset[] = [
  { name: 'Sparkasse (CSV-CAMT)', needs: ['Auftragskonto', 'Beguenstigter/Zahlungspflichtiger', 'Verwendungszweck'] },
  { name: 'Volksbank, VR Bank', needs: ['IBAN Auftragskonto', 'Name Zahlungsbeteiligter'] },
  { name: 'DKB', needs: ['Zahlungspflichtige*r', 'Zahlungsempfänger*in'], set: { skip: { column: 'Status', values: ['Vorgemerkt'] } } },
  { name: 'ING', needs: ['Auftraggeber/Empfänger', 'Buchungstext', 'Saldo'] },
  { name: 'Commerzbank', needs: ['Umsatzart', 'Buchungstext', 'Wertstellung', 'Betrag'], set: { text: ['Buchungstext'], type: 'Umsatzart', name: undefined, iban: undefined } },
  { name: 'Deutsche Bank, Postbank', needs: ['Umsatzart', 'Begünstigter / Auftraggeber', 'Soll', 'Haben'] },
  { name: 'comdirect', needs: ['Wertstellung (Valuta)', 'Vorgang', 'Umsatz in EUR'], set: { text: ['Buchungstext'], type: 'Vorgang' } },
  { name: 'N26', needs: ['Booking Date', 'Partner Name', 'Amount (EUR)'] },
  { name: 'PayPal', needs: ['Transaktionscode', 'Brutto', 'Netto'], set: { amount: 'Netto', fee: 'Gebühr', name: 'Name', text: ['Betreff', 'Artikelbezeichnung', 'Rechnungsnummer', 'Hinweis'], type: 'Typ', balance: 'Guthaben', skip: { column: 'Auswirkung auf Guthaben', values: ['Memo'] } } },
  { name: 'Stripe', needs: ['id', 'Fee', 'Net', 'Created (UTC)'], set: { amount: 'Net', fee: 'Fee', type: 'Type', text: ['Description'], name: undefined, reference: 'id' } },
  { name: 'Kreditkarte (Sparkasse)', needs: ['Belegdatum', 'Buchungsbetrag', 'Transaktionsbeschreibung'], set: { date: 'Buchungsdatum', name: 'Transaktionsbeschreibung', text: ['Transaktionsbeschreibung', 'Transaktionsbeschreibung Zusatz'] } },
  { name: 'American Express', needs: ['Datum', 'Beschreibung', 'Betrag', 'Karteninhaber'], set: { invert: true, name: 'Beschreibung', text: ['Beschreibung'] } },
]

export interface CsvTable {
  header: string[]
  rows: string[][]
}
const same = (a: string, b: string) => plain(a) === plain(b)
const has = (header: string[], name: string) => header.some((h) => same(h, name))

/** PayPal has the most with some sixty. */
const mostColumns = 300

/** Finds the header below the lines with account and period that many banks put on top. */
export function readCsv(text: string): CsvTable {
  if (text.split('\n', 100_001).length > 100_000) throw new StatementError('Die Tabelle hat mehr als 100.000 Zeilen. Bitte in kürzeren Zeiträumen abrufen.')
  return tableIn([';', ',', '\t'].map((separator) => splitCsv(text, separator)))
}
/** The table in one of several ways to read a file, or in the rows of a sheet. */
export function tableIn(readings: string[][][]): CsvTable {
  const candidates = readings.map((all) => {
    const rows = all.some((r) => r.length > mostColumns) ? [] : all
    const index = rows.slice(0, 30).findIndex((r) => r.filter(Boolean).length >= 3 && words.date.some((w) => has(r, w)) && [...words.amount, ...words.debit, 'Brutto'].some((w) => has(r, w)))
    return { rows, index }
  })
  const best = candidates.find((c) => c.index >= 0)
  if (best) return { header: best.rows[best.index]!, rows: best.rows.slice(best.index + 1) }
  // Unknown words: take the first wide row and let the person choose the columns.
  const wide = candidates.map((c) => ({ ...c, width: c.rows.reduce((n, r) => Math.max(n, r.length), 0) })).sort((a, b) => b.width - a.width)[0]!
  const index = wide.rows.findIndex((r) => r.length === wide.width)
  if (wide.width < 2 || index < 0) throw new StatementError('In der Datei ist keine Tabelle mit Umsätzen.')
  return { header: wide.rows[index]!, rows: wide.rows.slice(index + 1) }
}

function parseDay(text: string, format: CsvMapping['dateFormat']): IsoDate | null {
  const parts = text.trim().split(/[T ]/)[0]!.split(/[.\-/]/).map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null
  const [a, b, c] = parts as [number, number, number]
  const [y, m, d] = format === 'ymd' ? [a, b, c] : format === 'mdy' ? [c, a, b] : [c, b, a]
  const date = makeDate(y < 100 ? 2000 + y : y, m, d)
  return isDate(date) ? date : null
}

function parseAmount(text: string, decimal: ',' | '.'): number | null {
  let value = text.replace(/[\s€']|EUR/g, '').replace(/^\((.*)\)$/, '-$1').replace(/^(.*)-$/, '-$1')
  value = decimal === ',' ? value.replace(/\./g, '').replace(',', '.') : value.replace(/,/g, '')
  return /^[+-]?\d+(\.\d+)?$/.test(value) ? round(Number(value) * 100) : null
}

/** A first idea of the mapping: a known export, otherwise the words of the header. */
export function guessMapping({ header, rows }: CsvTable): { mapping: CsvMapping | null; preset: string | null } {
  const real = (name: string) => header.find((h) => same(h, name))
  const preset = csvPresets.find((p) => p.needs.every((n) => has(header, n)))
  const found = Object.fromEntries(Object.entries(words).map(([field, list]) => [field, list.map(real).find(Boolean)])) as Partial<Record<CsvField | 'text', string>>
  const texts = ['Verwendungszweck', 'Payment Reference'].map(real).filter((t): t is string => Boolean(t))
  const set = preset?.set ?? {}
  const fixed = Object.fromEntries(Object.entries(set).map(([key, value]) => [key, typeof value === 'string' ? real(value) : key === 'text' ? (value as string[]).map(real).filter(Boolean) : value]))
  const mapping = { ...found, text: texts.length ? texts : found.text ? [found.text] : [], fee: undefined, ...fixed } as unknown as CsvMapping
  if (mapping.amount) mapping.debit = mapping.credit = undefined
  if (!mapping.date || !(mapping.amount || (mapping.debit && mapping.credit))) return { mapping: null, preset: null }
  const sample = (column: string | undefined) => rows.slice(0, 50).map((r) => r[header.indexOf(column ?? '')] ?? '').filter(Boolean)
  const dates = sample(mapping.date)
  mapping.dateFormat = dates.every((d) => /^\d{4}-/.test(d)) ? 'ymd' : dates.some((d) => /^\d{1,2}\/\d{1,2}\/\d{2,4}/.test(d)) && dates.every((d) => Number(d.split('/')[0]) <= 12) && dates.some((d) => Number(d.split('/')[1]) > 12) ? 'mdy' : 'dmy'
  const amounts = sample(mapping.amount ?? mapping.credit).concat(sample(mapping.debit))
  mapping.decimal = amounts.some((a) => /,\d{1,2}$/.test(a)) ? ',' : amounts.some((a) => /\.\d{1,2}$/.test(a)) ? '.' : ','
  return { mapping, preset: preset?.name ?? null }
}

/** Stable name of a file layout, so that a mapping is asked for only once. */
export const csvSignature = (header: string[]): string => header.map(plain).join('|')

/** Applies the mapping. Rows without a date and an amount are sums and remarks; they are skipped. */
export function parseCsv(table: CsvTable, mapping: CsvMapping, own: { iban: string | null; currency?: string } = { iban: null }): Statement {
  const places = new Map(table.header.map((name, i) => [name, i] as const).reverse())
  const at = (row: string[], column: string | undefined) => (column ? (row[places.get(column) ?? -1] ?? '').trim() : '')
  const lines: (StatementLine & { balance: number | null })[] = []
  let skipped = 0
  const unread: string[] = []
  const currency = own.currency ?? 'EUR'
  const other: Record<string, number> = {}
  for (const row of table.rows) {
    const date = parseDay(at(row, mapping.date), mapping.dateFormat)
    const debit = parseAmount(at(row, mapping.debit), mapping.decimal)
    const credit = parseAmount(at(row, mapping.credit), mapping.decimal)
    let amount = mapping.amount ? parseAmount(at(row, mapping.amount), mapping.decimal) : credit || debit ? Math.abs(credit ?? 0) - Math.abs(debit ?? 0) : null
    if (!date || !amount) {
      // One without the other is a booking that cannot be read, unless it is a sum or a remark with nothing booked.
      if (Boolean(date) !== Boolean(amount) && amount !== 0 && !/^(summe|gesamt|saldo|(end|anfangs)?(saldo|bestand)|(alter|neuer)? ?konto(stand|saldo)|total|uebertrag|übertrag)/i.test(row.find((c) => c.trim())?.trim() ?? '')) unread.push(row.map((c) => c.trim()).filter(Boolean).join(' ').slice(0, 80))
      continue
    }
    if (mapping.skip && mapping.skip.values.includes(at(row, mapping.skip.column))) {
      skipped++
      continue
    }
    if (mapping.invert) amount = -amount
    const foreign = at(row, mapping.currency).toUpperCase().replace('€', 'EUR').replace('$', 'USD')
    if (/^[A-Z]{3}$/.test(foreign) && foreign !== currency) {
      other[foreign] = (other[foreign] ?? 0) + 1
      continue
    }
    const name = (amount < 0 && at(row, mapping.nameOut)) || at(row, mapping.name)
    const iban = at(row, mapping.iban).replace(/\s/g, '').toUpperCase()
    lines.push({
      ...emptyLine,
      parts: [],
      date,
      valueDate: parseDay(at(row, mapping.valueDate), mapping.dateFormat) ?? date,
      amount,
      name: name || null,
      iban: iban && iban !== own.iban ? iban : null,
      bic: at(row, mapping.bic) || null,
      text: mapping.text.map((t) => at(row, t)).filter(Boolean).join(' ').replace(/\s+/g, ' '),
      type: at(row, mapping.type) || null,
      endToEndId: reference(at(row, mapping.endToEndId)),
      mandateRef: reference(at(row, mapping.mandateRef)),
      creditorId: reference(at(row, mapping.creditorId)),
      bankRef: reference(at(row, mapping.reference)),
      fee: Math.abs(parseAmount(at(row, mapping.fee), mapping.decimal) ?? 0),
      returned: /R(ue|ü)ck(lastschrift|belastung)|Retoure|Rückgabe/i.test(`${at(row, mapping.type)} ${at(row, mapping.text[0])}`),
      balance: parseAmount(at(row, mapping.balance), mapping.decimal),
    })
  }
  if (lines.length === 0 && Object.keys(other).length) throw new StatementError(`Die Datei enthält nur Umsätze in ${Object.keys(other).join(' und ')}, das Konto wird in ${currency} geführt.`)
  if (lines.length === 0) throw new StatementError('In der Datei steht kein Umsatz, der sich mit dieser Zuordnung lesen lässt.')
  // Newest first is the habit of most online banks.
  if (lines[0]!.date > lines.at(-1)!.date || (lines[0]!.balance !== null && lines.length > 1 && lines[1]!.balance === lines[0]!.balance - lines[0]!.amount)) lines.reverse()
  const first = lines[0]!
  const last = lines.at(-1)!
  const chained = lines.every((l, i) => l.balance !== null && (i === 0 || l.balance === lines[i - 1]!.balance! + l.amount))
  return {
    format: 'csv', iban: own.iban, bic: null, account: null, currency, number: null, from: first.date, to: last.date,
    opening: chained ? first.balance! - first.amount : null,
    closing: chained ? last.balance : null,
    lines: lines.map(({ balance: _, ...line }) => line),
    pending: skipped,
    ...(Object.keys(other).length ? { other } : {}),
    ...(unread.length ? { unread } : {}),
  }
}
