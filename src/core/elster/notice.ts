import { type Cents, parseCents } from '../money.ts'
import { dayOf, letterText, rowsOf, surely } from '../tax/notices/rows.ts'
import { isPeriod, periodLabel } from '../vat/periods.ts'

/** Field of a return with the amount the tax office fixes, by kind of filing. */
export const assessedField: Record<string, string> = { UStVA: 'Kz83', UStSVA: 'Kz38', USt: 'E3011101', LStA: 'Kz83' }
/** Kinds whose assessment is checked with the tax returns ("Bescheide"). */
export const taxReturnKinds: Record<string, string[]> = { ESt: ['est'], KSt: ['kst'], GewSt: ['gewstm', 'gewst'], Feststellung: ['fest'] }

export interface Notice {
  date: string | null
  amount: Cents | null
  /** § 233a AO, in a column of its own. */
  interest: Cents | null
}

/** Whether the text names the period of the return, so that a file for another month does not slip through. Null: there is no text. */
export function mentions(text: string, period: string): boolean | null {
  const all = letterText(text).replace(/\s+/g, ' ')
  if (all.trim().length < 20) return null
  return all.toLowerCase().includes((isPeriod(period) ? periodLabel(period) : period).toLowerCase())
}

const euros = String.raw`(?<![\d.,])([-−]?\s?\d{1,3}(?:\.\d{3})*,\d{2}) ?(?:€|EUR|Euro)`
const inText = [new RegExp(`(?<!bisher |zuletzt |zuvor )festgesetzt(?! am)[^\\d€]{0,120}?${euros}`, 'gi'), new RegExp(`(?<!bisher |zuletzt |zuvor )auf ${euros} festgesetzt`, 'gi')]

/** Day and amount of an assessment of VAT or wage tax. What the text does not say plainly, or in two ways, stays empty. */
export function readNotice(text: string): Notice {
  const rows = rowsOf(text)
  const all = rows.map((r) => r.text).join(' ')
  const table = rows.findIndex((r) => /^festgesetzt (werden|wird)/i.test(r.text) && (r.amounts.length || r.spoiled))
  const parts = table < 0 ? {} : surely(rows, table, null)
  const left = rows.filter((r) => /^verbleibende[rs]? (umsatzsteuer|überschuss)|^gesamtbetrag/i.test(r.text) && (r.amounts.length || r.spoiled))
  // A surplus goes to the taxpayer, also where the paper prints no minus.
  const rest = left.map((r) => (r.spoiled || r.amounts.length > 1 ? null : /überschuss/i.test(r.text) ? -Math.abs(r.amounts[0]!) : r.amounts[0]!))
  const said = inText.flatMap((r) => [...all.matchAll(r)]).map((m) => parseCents(m[1]!.replace('−', '-').replace(/\s/g, '')))
  const values = parts?.main !== undefined ? [parts.main, ...said] : parts === null ? [null] : said.length ? said : rest
  const consistent = parts === null || parts.total === undefined || parts.total === (parts.main ?? 0) + (parts.interest ?? 0)
  return { date: dayOf(rows), amount: consistent && new Set(values).size === 1 ? values[0]! : null, interest: (consistent && parts?.interest) || null }
}
