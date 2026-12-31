import { formatIban } from '../../checks.ts'
import { germanIban } from '../iban.ts'
import { ibanIn } from './details.ts'
import { currencyOf, type PaperRow } from './tokens.ts'

export interface OwnAccount {
  iban: string | null
  currency: string
}

/** The accounts a text names, as IBAN or by their number. */
export function accountsIn(text: string): string[] {
  const found: string[] = []
  let rest = text.replace(/\s+/g, ' ')
  for (let at = ibanIn(rest); at; at = ibanIn(rest)) {
    found.push(at.iban)
    rest = `${rest.slice(0, at.from)}|${rest.slice(at.to)}`
  }
  const number = /(?:Konto(?:nummer|-?nr\.?)?|Account)\s*:?\s*(\d[\d ]{4,12}\d)(?!\d)/i.exec(rest)?.[1]?.replace(/\s/g, '')
  return number ? [...found, number] : found
}
/** An account number stands inside of its IBAN. */
export const sameAccount = (a: string, b: string): boolean => a === b || a.includes(b.replace(/^0+/, '')) || b.includes(a.replace(/^0+/, ''))

interface Owner {
  /** Null when a person has to say which account it is. */
  iban: string | null
  account: string | null
  unclear: string[]
}
const isIbanForm = (text: string) => /^[A-Z]{2}/.test(text)
const shown = (list: string[]) => list.map((a) => (isIbanForm(a) ? formatIban(a) : a)).join(' und ')

/** The account a statement belongs to: the one above its bookings. What the small print names may be another one of the same owner. */
export function ownerOf(head: PaperRow[], foot: PaperRow[], own: OwnAccount[]): Owner {
  const text = head.map((r) => r.text).join('\n')
  const named = [...new Set(head.flatMap((r) => accountsIn(r.text)))]
  const ibans = named.filter(isIbanForm)
  const account = named.find((a) => !isIbanForm(a)) ?? null
  if (ibans.length > 1) return { iban: null, account, unclear: [`Über den Umsätzen stehen mehrere Konten: ${shown(ibans)}. Bitte das richtige wählen.`] }
  const [iban] = ibans
  if (iban) return { iban, account, unclear: account && !sameAccount(iban, account) ? [`Die Kontonummer ${account} passt nicht zur IBAN ${formatIban(iban)}.`] : [] }
  if (account) {
    const bank = /(?:BLZ|Bankleitzahl)\D{0,5}(\d{3}\s?\d{3}\s?\d\d)(?!\d)/i.exec(text)?.[1]?.replace(/\s/g, '')
    const made = bank ? germanIban(bank, account) : null
    const ours = own.flatMap((a) => a.iban ?? []).filter((i) => (bank ? i.slice(4, 12) === bank && sameAccount(i, account) : i.startsWith('DE') && i.slice(-10) === account.padStart(10, '0')))
    const only = new Set(ours).size === 1 ? ours[0]! : ours.length ? null : made
    return { iban: only, account, unclear: only ? [] : [`Der Auszug nennt nur die Kontonummer ${account}, aber keine IBAN.`] }
  }
  const below = [...new Set(foot.flatMap((r) => accountsIn(r.text)))]
  return { iban: null, account: null, unclear: [below.length ? `Über den Umsätzen steht kein Konto, nur darunter: ${shown(below)}.` : 'Der Auszug nennt kein Konto.'] }
}

const said = /(?:Konto)?w(?:ä|ae)hrung(?: des Kontos)?\s*:?\s*([\p{L}€-]+)/iu
/** The currencies a statement names: beside its amounts, above the columns or in its head. */
export function currenciesOf(head: PaperRow[], columns: PaperRow[], rest: { text: string }[], beside: (string | null)[]): string[] {
  const words = (rows: PaperRow[]) => rows.flatMap((r) => r.text.split(/[^\p{L}€-]+/u))
  return [...new Set([
    ...beside,
    ...words(columns).map(currencyOf),
    ...words(head).filter((w) => /^(EUR|Euro|€|USD|US-Dollar|CHF|GBP)$/.test(w)).map(currencyOf),
    ...rest.map((r) => currencyOf(said.exec(r.text)?.[1])),
  ])].flatMap((c) => c ?? []).sort()
}
