import type { Cents } from '../money.ts'

/** "RE-2026/012", "2026-012" and "re 2026012" are the same number. */
export function docKey(doc: string | null | undefined): string | null {
  const plain = (doc ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  const key = plain.replace(/^(RECHNUNGSNUMMER|RECHNUNG|RECHNR|RECH|RGNR|RENR|RNR|RG|RE|R|NR|INVOICE|INV|GUTSCHRIFT|GS)(?=\d)/, '').replace(/^0+(?=.)/, '')
  return key || null
}

/**
 * Numbers named in a text: "RE 2026-012, 2026-015" or "2026-012/015" for both. One or two digits only count after "Rechnung" and the like.
 * With `known`, any other number only counts when it is one of these: "Miete August 2027" names no invoice.
 */
export function references(text: string | null | undefined, known?: ReadonlySet<string>): Set<string> {
  const found = new Set<string>()
  let announced = false
  const add = (word: string) => {
    const key = docKey(word)
    if (key && /\d/.test(key) && (announced || (known ? known.has(key) || /^(rechnung|rechn|rech|rg|re|rnr|inv)[^a-z]*\d/i.test(word) : key.length >= 3))) found.add(key)
  }
  for (const word of (text ?? '').split(/[\s,;+&]+/)) {
    if (/^(rechnung(en)?|rechn|rech|rg|re|rnr|nr|inv|invoice)[.:]?$/i.test(word)) announced = true
    else if (!/\d/.test(word) && !/^(und|u\.?)$/i.test(word)) announced = false
    add(word)
    const [first, ...more] = word.split('/')
    if (!first || more.length === 0) continue
    add(first)
    for (const part of more) if (/^\d+$/.test(part) && part.length < first.length) add(first.slice(0, -part.length) + part)
  }
  return found
}

/** invoice and opening ask for money, credit takes it back, payment is money that moved. */
export type ItemType = 'invoice' | 'credit' | 'payment' | 'opening'

export interface Matchable {
  id: number
  type: ItemType
  /** What is still open, without sign. */
  rest: Cents
  key: string | null
  text: string | null
}

/** Payments and credit notes name the invoices they belong to. */
const names = (a: Matchable, b: Matchable) => (a.type === 'payment' || a.type === 'credit') && b.key !== null && references(a.text).has(b.key)

/**
 * Which open items a new one settles, candidates oldest first. The same number or a number named in the text;
 * without any number a payment only when exactly one item has its amount.
 */
export function plan(item: Matchable, candidates: Matchable[]): { id: number; amount: Cents }[] {
  const same = candidates.filter((c) => c.key !== null && c.key === item.key)
  const named = candidates.filter((c) => !same.includes(c) && (names(item, c) || names(c, item)))
  let chosen = [...same, ...named]
  if (chosen.length === 0) {
    const fits = candidates.filter((c) => c.rest === item.rest && (item.type === 'payment' ? c.type !== 'payment' && item.key === null : c.type === 'payment' && c.key === null))
    if (fits.length === 1) chosen = fits
  }
  return firstIn(item.rest, chosen)
}

/** Pays items with an amount in the given order. */
export function firstIn(amount: Cents, items: { id: number; rest: Cents }[]): { id: number; amount: Cents }[] {
  const result: { id: number; amount: Cents }[] = []
  let left = amount
  for (const item of items) {
    const part = Math.min(left, item.rest)
    if (part > 0) result.push({ id: item.id, amount: part })
    left -= part
  }
  return result
}
