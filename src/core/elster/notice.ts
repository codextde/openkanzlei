import { makeDate } from '../dates.ts'
import { type Cents, parseCents } from '../money.ts'
import { isPeriod, periodLabel } from '../vat/periods.ts'

/** Field of a return with the amount the tax office fixes, by kind of filing. */
export const assessedField: Record<string, string> = { UStVA: 'Kz83', UStSVA: 'Kz38', USt: 'E3011101', LStA: 'Kz83' }
/** Kinds whose assessment is checked with the tax returns ("Bescheide"). */
export const taxReturnKinds: Record<string, string[]> = { ESt: ['est'], KSt: ['kst'], GewSt: ['gewstm', 'gewst'], Feststellung: ['fest'] }

export interface Notice {
  date: string | null
  amount: Cents | null
}

/** Whether the text names the period of the return, so that a file for another month does not slip through. Null: there is no text. */
export function mentions(text: string, period: string): boolean | null {
  const all = text.replace(/\s+/g, ' ')
  if (all.trim().length < 20) return null
  return all.toLowerCase().includes((isPeriod(period) ? periodLabel(period) : period).toLowerCase())
}

/** Day and amount of an assessment of VAT or wage tax. What the text does not say plainly stays empty. */
export function readNotice(text: string): Notice {
  const all = text.replace(/\s+/g, ' ')
  const day = all.match(/(?:Bescheid vom|Datum:?|vom|den) (\d{1,2})\.(\d{1,2})\.(\d{4})/i)
  const fixed = all.match(/festgesetzt(?! am)[^\d€]{0,120}?([-−]?\s?\d{1,3}(?:\.\d{3})*,\d{2}) ?(?:€|EUR|Euro)/i) ?? all.match(/auf ([-−]?\s?\d{1,3}(?:\.\d{3})*,\d{2}) ?(?:€|EUR|Euro) festgesetzt/i)
  return { date: day ? makeDate(Number(day[3]), Number(day[2]), Number(day[1])) : null, amount: fixed ? parseCents(fixed[1]!.replace('−', '-').replace(/\s/g, '')) : null }
}
