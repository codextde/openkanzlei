import { type Cents, parseCents } from '../../../core/money.ts'
import { makeDate } from '../../../core/dates.ts'
import type { AssessmentKind } from './states.ts'

export interface ReadAssessment {
  kind: AssessmentKind | null
  year: number | null
  date: string | null
  taxNumber: string | null
  main: Cents | null
  soli: Cents | null
  church: Cents | null
  /** Left to pay; negative: refund. */
  payable: Cents | null
  taxable: Cents | null
  provisional: boolean
  reserved: boolean
  /** Further amounts by the words in front of them. */
  amounts: { label: string; amount: Cents }[]
  prepayments: { due: string; amount: Cents }[]
}

const amount = String.raw`(-?\s?\d{1,3}(?:\.\d{3})*(?:,\d{2})?|-?\s?\d+(?:,\d{2})?)`
const toCents = (text: string | undefined): Cents | null => (text ? parseCents(text) : null)
const toDate = (text: string | undefined): string | null => {
  const m = text?.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/)
  return m ? makeDate(Number(m[3]), Number(m[2]), Number(m[1])) : null
}

const kinds: [AssessmentKind, RegExp][] = [
  ['vest', /verbleibenden Verlustvortrags? zur Einkommensteuer/i], ['vkst', /verbleibenden Verlustvortrags? zur Körperschaftsteuer/i], ['vgewst', /vortragsfähigen Gewerbeverlust/i],
  ['gewstm', /Gewerbesteuermessbetrag/i], ['fest', /gesonderte(?: und einheitliche)? Feststellung/i], ['kst', /Bescheid.{0,40}Körperschaftsteuer/is], ['est', /Bescheid.{0,40}Einkommensteuer/is], ['gewst', /Gewerbesteuerbescheid|Bescheid.{0,40}Gewerbesteuer/is],
]

/** Reads the text of a tax assessment. Everything it does not find stays null and is typed in. */
export function readAssessmentText(text: string): ReadAssessment {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const all = lines.join('\n')
  const find = (label: RegExp): Cents | null => {
    for (const line of lines) {
      const m = line.match(new RegExp(`(?:${label.source})[^\\d-]*${amount}\\s*(?:€|EUR|Euro)?`, 'i'))
      if (m) return toCents(m.at(-1))
    }
    return null
  }
  /** "Festgesetzt werden 9.120,00 0,00 729,60": the three taxes stand side by side. */
  const row = (label: RegExp): (Cents | null)[] => {
    const line = lines.find((l) => label.test(l) && /\d,\d{2}/.test(l))
    return line ? [...line.replace(label, '').matchAll(new RegExp(amount, 'g'))].map((m) => toCents(m[1])) : []
  }
  const fixed = row(/^.*?(?:Festgesetzt werden|festgesetzt)\s*:?/i)
  const refund = find(/(?:Erstattungsbetrag|zu erstatten|Erstattung)/)
  const due = find(/(?:Nachzahlung|noch zu zahlen|zu zahlender Betrag|Abschlusszahlung)/)
  const prepayments = lines.flatMap((l) => {
    const m = l.match(new RegExp(`(?:Vorauszahlung|zum)\\D{0,30}(\\d{1,2}\\.\\d{1,2}\\.\\d{4})\\D{1,12}${amount}`, 'i'))
    const day = toDate(m?.[1])
    const value = toCents(m?.[2])
    return day && value ? [{ due: day, amount: value }] : []
  })
  const amounts = lines.flatMap((l) => {
    const m = l.match(new RegExp(`^([A-ZÄÖÜ][^\\d€]{4,70}?)\\s*[.:]*\\s+${amount}\\s*(?:€|EUR|Euro)?$`))
    const value = toCents(m?.[2])
    return m && value !== null && !/Seite|Steuernummer|Datum|Telefon|IBAN/.test(m[1]!) ? [{ label: m[1]!.replace(/[.\s:]+$/, ''), amount: value }] : []
  })
  return {
    kind: kinds.find(([, r]) => r.test(all))?.[0] ?? null,
    year: Number(all.match(/Bescheid\s+(?:für|über)[^\n]{0,60}?(20\d\d)/i)?.[1] ?? all.match(/(?:für|Kalenderjahr|Veranlagungszeitraum|Erhebungszeitraum)\s+(20\d\d)/i)?.[1]) || null,
    date: toDate(all.match(/(?:vom|Datum:?|den)\s+(\d{1,2}\.\d{1,2}\.\d{4})/i)?.[1]) ?? toDate(all.match(/\d{1,2}\.\d{1,2}\.\d{4}/)?.[0]),
    taxNumber: all.match(/\b(\d{2,3}\s?\/\s?\d{3,4}\s?\/\s?\d{3,5})\b/)?.[1]?.replace(/\s/g, '') ?? null,
    main: fixed[0] ?? null,
    soli: fixed[1] ?? null,
    church: fixed[2] ?? null,
    payable: refund !== null ? -Math.abs(refund) : due,
    taxable: find(/zu versteuerndes Einkommen/),
    provisional: /(?:teilweise\s+)?vorläufig(?:\s+gemäß)?/i.test(all) && /§ 165/.test(all),
    reserved: /Vorbehalt der Nachprüfung/i.test(all),
    amounts,
    prepayments,
  }
}

/** The reading put into the lines of the comparison, by matching words. */
export function matchAmounts<T extends { label: string; theirs: Cents }>(lines: T[], amounts: ReadAssessment['amounts']): { lines: T[]; found: number } {
  const plain = (text: string) => text.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-zäöüß: ]/g, '').replace(/\s+/g, ' ').trim()
  let found = 0
  const used = new Set<number>()
  const result = lines.map((line) => {
    const name = plain(line.label)
    const index = amounts.findIndex((a, i) => !used.has(i) && plain(a.label) === name)
    if (index < 0) return line
    used.add(index)
    found++
    const value = amounts[index]!.amount
    // Deductions are printed without a sign.
    return { ...line, theirs: line.theirs < 0 && value > 0 ? -value : value }
  })
  return { lines: result, found }
}
