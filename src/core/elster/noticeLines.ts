import { type Cents, parseCents } from '../money.ts'
import { rowsOf } from '../tax/notices/rows.ts'
import type { AmountField } from './readable.ts'

/** Words of the notice, the field for the base and the one for the tax. The words may stand in the heading above. */
type Rule = [words: RegExp, base: string | null, tax: string | null]
const rate = (percent: number) => `^(?=.*\\b${percent} ?(?:%|v\\. ?h))`
const rated = (words: string, percent: number) => new RegExp(`${rate(percent)}.*(?:${words})`)
const acquired = '^(?!.*vorsteuer).*innergemeinschaftliche[rn]? erwerb'
const sold = '^(?!.*(?:erwerb|vorsteuer|dreieck|§ ?3 |13b)).*(?:leistungen|umsätze)'

const rules: Record<string, Rule[]> = {
  USt: [
    [rated('§ 3 abs\\w*\\.? 1b', 19), 'E3003405', 'E3003406'], [rated('§ 3 abs\\w*\\.? 9a', 19), 'E3003505', 'E3003506'], [rated('§ 3 abs\\w*\\.? 1b', 7), 'E3003703', 'E3003704'], [rated('§ 3 abs\\w*\\.? 9a', 7), 'E3003803', 'E3003804'],
    [rated(acquired, 19), 'E3100902', 'E3100903'], [rated(acquired, 7), 'E3101301', 'E3101302'], [rated('dreiecksgeschäft', 19), 'E3101701', 'E3101702'],
    [rated(sold, 19), 'E3003303', 'E3003304'], [rated(sold, 7), 'E3004401', 'E3004402'],
    [/rechnungen von anderen unternehme/, null, 'E3006201'], [/vorsteuer.*innergemeinschaftliche[rn]? erwerb/, null, 'E3006301'], [/einfuhrumsatzsteuer/, null, 'E3006401'], [/vorsteuer.*13b/, null, 'E3006502'],
    [/gemeinschaftsgebiet ansässige.*13b/, 'E3102205', 'E3102206'], [/grestg.*13b|13b.*grestg/, 'E3102307', 'E3102308'], [/andere leistungen.*13b/, 'E3102503', 'E3102504'], [/leistungsempfänger.*13b|13b.*leistungsempfänger/, null, 'E3009502'],
    [/§ ?14c/, null, 'E3010301'], [/15a.*nachträglich abziehbar/, null, 'E3010001'], [/15a.*zurückzuzahlen/, null, 'E3009701'], [/vorauszahlungssoll/, null, 'E3011301'], [/innergemeinschaftliche lieferungen/, 'E3103301', null], [/ausfuhrlieferungen/, 'E3103801', null],
  ],
  UStVA: [
    [rated(acquired, 19), 'Kz89', null], [rated(acquired, 7), 'Kz93', null], [rated(sold, 19), 'Kz81', null], [rated(sold, 7), 'Kz86', null], [rated(sold, 0), 'Kz87', null],
    [/rechnungen von anderen unternehme/, null, 'Kz66'], [/vorsteuer.*innergemeinschaftliche[rn]? erwerb/, null, 'Kz61'], [/einfuhrumsatzsteuer/, null, 'Kz62'], [/vorsteuer.*13b/, null, 'Kz67'],
    [/gemeinschaftsgebiet ansässige.*13b/, 'Kz46', 'Kz47'], [/grestg.*13b|13b.*grestg/, 'Kz73', 'Kz74'], [/andere leistungen.*13b/, 'Kz84', 'Kz85'], [/§ ?14c/, null, 'Kz69'], [/sondervorauszahlung/, null, 'Kz39'], [/innergemeinschaftliche lieferungen/, 'Kz41', null],
  ],
  LStA: [
    [/pauschale.* lohnsteuer.*(?<!ohne )§ ?37b/, null, 'Kz44'], [/pauschale.* lohnsteuer/, null, 'Kz41'], [/einzubehaltende.* lohnsteuer/, null, 'Kz42'], [/pauschale kirchensteuer/, null, 'Kz47'],
    [/solidaritätszuschlag/, null, 'Kz49'], [/^ev\S*( kirchensteuer|$)/, null, 'Kz61'], [/^r\S*(-| )kath\S*/, null, 'Kz62'],
  ],
}
/** Results of the lines above; the tax itself is read on its own. */
const sums = /^(festgesetzt|verbleiben|summe\b(?!.*(lohnsteuer))|zwischensumme|gesamt|insgesamt|abziehbare vorsteuer|bereits|noch zu|abzurechnen|zu zahlen|bitte)/

interface Value {
  amount: Cents
  /** Printed with cents, as taxes are; what they are worked out from stands in whole euros. */
  cents: boolean
}
/** The amounts at the end of a row. Rates, sections and field numbers are no amounts. Null: a number that is none, or a field number without its amount. */
function valuesOf(text: string, codes: Set<string>): Value[] | null {
  const words = text.replace(/€|EUR|Euro|(?<![\d.])\d{1,2}\.\s?\d{1,2}\.\s?\d{4}(?![\d.,])/g, ' ').replace(/\s+/g, ' ').trim().split(' ')
  const tail = words.slice(words.findLastIndex((word) => !/^-?\d[\d.]*(?:,\d{2})?-?$/.test(word)) + 1)
  if (tail.length && codes.has(tail.at(-1)!)) return null
  const all = tail.filter((v) => !codes.has(v)).map((v) => ({ amount: parseCents(v.endsWith('-') ? `-${v.slice(0, -1)}` : v), cents: v.includes(',') }))
  return all.every((v): v is Value => v.amount !== null) ? all : null
}

/** A notice of VAT or wage tax, field by field. `unclear`: rows with an amount that fit no field, or whose figures do not fit each other. */
export function readNoticeLines(text: string, type: string, fields: AmountField[]): { lines: Record<string, Cents>; unclear: string[] } {
  const lines: Record<string, Cents> = {}
  const unclear: string[] = []
  const known = new Map(fields.map((f) => [f.key, f]))
  const codes = new Map(fields.filter((f) => f.code).map((f) => [f.code, f]))
  let heading = ''
  for (const row of rowsOf(text)) {
    // No row of a table is that long.
    if (row.text.length > 300) continue
    const words = row.text.toLowerCase()
    const values = valuesOf(row.text, new Set(codes.keys()))
    if (!values?.length && !row.spoiled && values) {
      if (/\p{L}{4}/u.test(words) && words.length < 90) heading = words
      continue
    }
    if (sums.test(words) || /festgesetzt(?!e)|seite|telefon|steuernummer|iban|datum|bescheid/.test(words)) continue
    // "41 900": a gap among the thousands, or two numbers.
    if (!values || row.spoiled || !/\p{L}/u.test(words) || row.cells.some((c) => [...c.matchAll(/(?<![\d.,/])(\d{1,3}) \d{3}(?![\d.])/g)].some(([, first]) => !codes.has(first!)))) {
      if (words.length < 160) unclear.push(row.text)
      continue
    }
    // Every number of a field in the row, in front of its amount or at the start.
    const named = [...row.text.matchAll(/(?:^|\s|\()(?:Kz\.?|Kennzahl)?\s?(\d{2,3})\)?(?=\s)/g)].flatMap((m) => (/§ ?$|Abs\w*\.? ?$|Nr\. ?$/.test(row.text.slice(0, m.index + 1)) ? [] : (codes.get(m[1]!) ?? [])))
    const rule = rules[type]?.find(([r]) => r.test(words)) ?? rules[type]?.find(([r]) => r.test(`${heading} ${words}`))
    const [base, tax] = named.length ? [named.find((f) => f.type === 'base')?.key ?? null, named.find((f) => f.type === 'tax')?.key ?? (named[0]!.key === rule?.[1] ? rule[2] : null)] : rule ? [rule[1], rule[2]] : [null, null]
    const percent = Number(words.match(/\b(\d{1,2}) ?(?:%|v\. ?h)/)?.[1] ?? 0)
    const [first, last] = [values[0]!, values.at(-1)!]
    const proven = values.length > 1 ? !percent || !base || Math.abs(last.amount - (first.amount * percent) / 100) <= 100 + Math.abs(last.amount) / 200
      // A rate and one amount: whole euros are what it applies to; with cents, or where both have a field, the other one is missing.
      : !percent || !base || (!tax && !first.cents)
    const single = base && tax ? (first.cents ? tax : base) : (base ?? tax)
    // A tax without cents has lost its comma, or is a year or the number of a field.
    const whole = Boolean(tax) && !last.cents && (values.length > 1 || single === tax)
    if (!proven || whole || (!base && !tax)) {
      if ((whole || /,\d{2}|\d\.\d{3}/.test(row.text)) && words.length < 160) unclear.push(row.text)
      continue
    }
    const put = (key: string | null, value: Value) => key && known.has(key) && (lines[key] ??= value.amount)
    if (values.length > 1) {
      put(base, first)
      put(tax, last)
    } else put(single, first)
  }
  return { lines, unclear }
}
