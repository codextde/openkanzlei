import { splitCsv } from '../../bank/csv.ts'
import { type Platform, platforms, SettlementError } from './types.ts'

/** Names a column has in the exports of the platforms; the first one is shown when it is missing. */
export type Columns<F extends string> = Record<F, { names: string[]; optional?: boolean }>
export interface Table<F extends string> {
  rows: string[][]
  get(row: string[], field: F): string
  column(field: F): string[]
}

const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9äöüß]+/g, ' ').trim()

/** Every line with cells under the heading; some files have a few lines of text above it. */
export function openTable<F extends string>(platform: Platform, head: string[], rows: string[][], columns: Columns<F>): Table<F> {
  const names = head.map(plain)
  const at = {} as Record<F, number>
  for (const field of Object.keys(columns) as F[]) {
    const { names: known, optional } = columns[field]
    at[field] = known.reduce<number>((found, name) => (found >= 0 ? found : names.indexOf(plain(name))), -1)
    if (at[field] < 0 && !optional) throw new SettlementError(`In dieser Datei von ${platforms[platform]} fehlt die Spalte „${known.at(-1)}“ (englisch „${known[0]}“). Bitte laden Sie den Bericht mit allen Spalten herunter.`)
  }
  const get = (row: string[], field: F) => {
    // No platform writes more into a cell, and the kinds are found by patterns.
    const value = at[field] < 0 ? '' : (row[at[field]] ?? '').trim().slice(0, 1000)
    return /^-+$/.test(value) ? '' : value
  }
  return { rows, get, column: (field) => rows.map((r) => get(r, field)) }
}

/** What only the heading of this export has. */
const marks: Record<Platform, string[][]> = {
  amazon: [['settlement-id', 'amount-type', 'amount-description']],
  ebay: [['Payout ID', 'Net amount'], ['Auszahlung Nr.', 'Nettobetrag'], ['Auszahlungsnr.', 'Nettobetrag'], ['Auszahlungsnummer', 'Nettobetrag']],
  shopify: [['Payout ID', 'Payout Status', 'Fee', 'Net']],
  paypal: [['Transaction ID', 'Gross', 'TimeZone'], ['Transaktionscode', 'Brutto', 'Zeitzone'], ['Transaction ID', 'Gross', 'Fee'], ['Transaktionscode', 'Brutto', 'Entgelt']],
}

export function detect(text: string): { platform: Platform; head: string[]; rows: string[][] } {
  for (const separator of ['\t', ';', ',']) {
    const rows = splitCsv(text, separator)
    for (const [index, row] of rows.slice(0, 30).entries()) {
      const names = new Set(row.map(plain))
      const platform = (['amazon', 'shopify', 'paypal', 'ebay'] as const).find((p) => marks[p].some((m) => m.every((name) => names.has(plain(name)))))
      if (platform) return { platform, head: row, rows: rows.slice(index + 1).filter((r) => r.length > 1 && r.some(Boolean)) }
    }
  }
  throw new SettlementError('Diese Datei ist keine Abrechnung von Amazon, eBay, PayPal oder Shopify, die sich hier lesen lässt. Gebraucht wird der Abrechnungsbericht V2 von Amazon, der Transaktionsbericht von eBay, die Aktivitäten von PayPal oder die Transaktionen der Auszahlungen von Shopify.')
}
