import { addMonths, type IsoDate, isDate } from '../../dates.ts'
import { parseXml, type XmlElement } from '../../einvoice/rules/xml.ts'
import { type Cents, round, sum } from '../../money.ts'
import { type AccountLine, quarterOf } from './prepayments.ts'
import type { TradeNotice, TradeYear } from './trade.ts'

/**
 * "Digitaler Gewerbesteuerbescheid", versions 1.2 and 1.3: the notice as a PDF with its figures inside as XML.
 * https://digitaler-gewerbesteuerbescheid.de/hkr-hersteller-und-it-dienstleister
 */
const notice = /<(?:[\w-]+:)?bescheide\.[a-z.]{1,60}\d{4}\b[^>]*gewerbesteuer/
/** A notice has some kilobytes and says at once what it is. Files come from strangers: longer ones are not read, others only at their head. */
const [longest, head] = [2_000_000, 4000]
/** The figures inside a PDF, null when it has none. */
export function tradeDataIn(files: { name: string; bytes: Uint8Array }[]): string | null {
  const file = files.find((f) => /\.xml$/i.test(f.name) && f.bytes.byteLength <= longest && notice.test(new TextDecoder().decode(f.bytes.subarray(0, head))))
  return file ? new TextDecoder().decode(file.bytes) : null
}
/** Municipality key of the town that sent it. The official samples have it in the name of the file: Gewerbesteuer-XML-09162000-….xml */
export const townKeyIn = (files: { name: string }[]): string | null => files.flatMap((f) => f.name.match(/^Gewerbesteuer-XML-(\d{8})-/)?.[1] ?? [])[0] ?? null

const deep = (e: XmlElement, name: string): XmlElement[] => e.children.flatMap((c) => (c.name === name ? [c] : deep(c, name)))
const value = (e: XmlElement, name: string): string | null => deep(e, name)[0]?.text.trim() || null
const codeOf = (e: XmlElement, name: string): string | null => (deep(e, name)[0] ? value(deep(e, name)[0]!, 'code') : null)
const cents = (text: string | null): Cents | null => (text === null || Number.isNaN(Number(text)) ? null : round(Number(text) * 100))
const times: Record<string, number> = { VJ: 3, HJ: 6, GJ: 12 }

interface Claim {
  year: number
  now: Cents
  /** Fixed before, or paid already when the notice counts payments. */
  before: Cents | null
  requests: { due: IsoDate; amount: Cents }[]
}
function claimOf(e: XmlElement): Claim | null {
  const [year, now] = [Number(value(e, 'bezugsjahr')), cents(value(e, 'festsetzungAktuell'))]
  if (!year || now === null) return null
  const requests = deep(e, 'zahlungsaufforderung').flatMap((r) => {
    const amount = cents(value(r, 'betrag'))
    const first = value(r, 'zahlungAb')
    const step = times[codeOf(r, 'wiederholung') ?? ''] ?? 12
    const days = first ? Array.from({ length: 12 / step }, (_, n) => (isDate(first) ? addMonths(first, n * step) : '')) : [value(r, 'zahlungBis') ?? '']
    return amount === null ? [] : days.filter(isDate).map((due) => ({ due, amount }))
  })
  const asked = requests.length ? now - sum(requests.map((r) => r.amount)) : null
  const fixed = cents(value(e, 'festsetzungBisher'))
  return { year, now, before: codeOf(e, 'SOLLoderIST') === 'IST' ? (asked ?? fixed) : (fixed ?? asked), requests }
}

export function readTradeData(xml: string): TradeNotice {
  const root = parseXml(xml)
  const claims = (name: string) => deep(root, name).flatMap((e) => claimOf(e) ?? [])
  const years = deep(root, 'gwstVeranlagung').flatMap((e): TradeYear[] => {
    const claim = claimOf(e)
    return claim ? [{ year: claim.year, base: cents(value(e, 'messbetrag')) ?? 0, rate: Number(value(e, 'hebesatz')) || 0, tax: claim.now, before: claim.before, interest: null }] : []
  })
  const lines: AccountLine[] = []
  const line = (kind: AccountLine['kind'], period: string, due: IsoDate | null, amount: Cents) => amount && lines.push({ tax: 'gewst', kind, period, due, amount, paid: 0, paidOn: null })
  for (const c of claims('gwstZinsen')) {
    const amount = c.now - (c.before ?? 0)
    const year = years.find((y) => y.year === c.year) ?? (years.length === 1 ? years[0] : undefined)
    if (year) year.interest = (year.interest ?? 0) + amount || null
    else line('interest', String(c.year), c.requests[0]?.due ?? null, amount)
  }
  for (const c of [...claims('gwstVerspaetungszuschlag'), ...claims('gwstSaeumniszuschlag')]) line('fee', String(c.year), c.requests[0]?.due ?? null, c.now - (c.before ?? 0) || c.now)
  const quarters = new Set<string>()
  for (const c of claims('gwstVorauszahlungen')) for (const r of c.requests) {
    const quarter = quarterOf(r.due)
    if (r.amount && !quarters.has(quarter)) line('assessment', quarter, r.due, r.amount)
    if (r.amount) quarters.add(quarter)
  }
  const codes = deep(root, 'kennzeichnungCode').map((e) => Number(value(e, 'code')))
  const words = deep(root, 'kennzeichnungText').map((e) => e.text).join(' ')
  const date = value(root, 'bescheidDatum')
  return { date: date && isDate(date) ? date : null, years, lines, unclear: [], provisional: codes.some((c) => [11, 12, 16, 18].includes(c)) || /vorläufig/i.test(words), reserved: codes.some((c) => [13, 24].includes(c)) || /Vorbehalt der Nachprüfung/i.test(words) }
}
