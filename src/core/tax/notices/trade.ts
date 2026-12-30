import type { IsoDate } from '../../dates.ts'
import type { Cents } from '../../money.ts'
import { type AccountLine, newest, readPrepayments } from './prepayments.ts'
import { dayOf, type Row, rowsOf, slipped, split } from './rows.ts'

export interface TradeYear {
  year: number
  /** Steuermessbetrag or the part of it that belongs to the town. */
  base: Cents
  rate: number
  tax: Cents
  /** What is taken off: fixed before or paid already. Null: not named. */
  before: Cents | null
  /** To pay; negative: refund. */
  interest: Cents | null
}
export interface TradeNotice {
  date: IsoDate | null
  years: TradeYear[]
  /** Prepayments and surcharges for the tax account. */
  lines: AccountLine[]
  unclear: string[]
  provisional: boolean
  reserved: boolean
}

const mostColumns = 12
const ratesIn = (text: string) => [...text.matchAll(/(?<![\d.,])([2-9]\d{2}|1[0-2]\d{2})(?:[.,]0+)?(?![\d.,])/g)].map((m) => Number(m[1]))
const withoutDates = (text: string) => text.replace(/\d{1,2}\.\s?\d{1,2}\.(?:\s?\d{2,4})?/g, ' ')
const yearIn = (row: Row): number | null => Number(withoutDates(row.text).match(/(?<![\d.,])(20\d\d)(?![\d.,])/)?.[1]) || null
const before = /bisher|bereits|abzüglich|festgesetzte Vorauszahl|vorher|angerechnet/i

/**
 * Trade tax notices of the towns look different everywhere, but their figures prove each other: basic amount times rate is the tax.
 * Only such a match counts, so nothing is read out of a row that merely looks right.
 */
export function readTrade(text: string): TradeNotice {
  const rows = rowsOf(text)
  const all = rows.map((r) => r.text).join('\n')
  const known = Number(all.match(/(?:für(?: das)?(?: Jahr| Kalenderjahr)?|(?:Erhebungs|Veranlagungs|Kalender|Wirtschafts)(?:zeitraum|jahr))\s*:?\s*(20\d\d)/)?.[1]) || null
  /** Named in the row or in a heading shortly above. */
  const yearAt = (index: number): number | null => {
    for (let i = index; i >= Math.max(0, index - 6); i--) if (yearIn(rows[i]!) && (i === index || !rows[i]!.amounts.length)) return yearIn(rows[i]!)
    return known
  }
  const years = new Map<number, TradeYear>()
  // A row of a notice has a handful of figures; trying every pair of a longer one takes for ever.
  const rates = rows.map((r) => ratesIn(r.text).slice(0, mostColumns))
  const bases = rows.map((r) => r.amounts.slice(0, mostColumns))
  /** Inside the part about prepayments the same arithmetic gives next year's amount, not the tax this notice fixes. */
  let ahead = false
  rows.forEach((row, i) => {
    if (/Vorauszahl/i.test(row.text) && !row.amounts.length) ahead = !/abzüglich|bisher|bereits|angerechnet|steuer-? und/i.test(row.text)
    else if (/Gewerbesteuerbescheid|Festsetzung|Abrechnung|Veranlagung|Erhebungszeitraum|Nachzahlung|Erstattung/i.test(row.text)) ahead = false
    if (ahead || row.amounts.length > mostColumns || /Vorauszahl/i.test(row.text) || /^bisher/i.test(row.text)) return
    const proven = row.amounts.flatMap((tax) => {
      for (let j = i; j >= Math.max(0, i - 4) && !/^Vorauszahl/i.test(rows[j]!.text); j--) {
        for (const base of bases[j]!) for (const rate of rates.slice(j, i + 1).flat()) if (tax > 0 && base > 0 && rate * 100 !== tax && rate * 100 !== base && Math.abs(tax - (base * rate) / 100) < 1) return [{ tax, base, rate }]
      }
      return []
    })
    const head = rows.slice(Math.max(0, i - 6), i).findLast((r) => !r.amounts.length && /\bneu/i.test(r.text) && /\b(bisher|alte)/i.test(r.text))?.text ?? ''
    const oldFirst = head.search(/\b(bisher|alte)/i) < head.search(/\bneu/i)
    const hit = oldFirst && proven[0]?.tax !== proven.at(-1)?.tax ? proven.at(-1) : proven[0]
    const year = hit && yearAt(i)
    // New and old basic amount side by side: only the new one is what the notice fixes.
    if (!hit || !year || years.has(year) || (/\balte/i.test(head) && hit.base !== row.amounts[oldFirst ? 1 : 0])) return
    const own = [row.amounts.indexOf(hit.tax), row.amounts.indexOf(hit.base)]
    const others = row.amounts.filter((_, n) => !own.includes(n))
    const below = rows.slice(i + 1, i + 5).find((r) => before.test(r.text) && r.amounts.length)
    /** Beside interest in the same row only what the change below confirms. */
    const taken = !below || below.spoiled ? undefined : below.amounts.length === 1 ? below.amounts[0] : below.amounts.find((a) => rows.slice(i + 1, i + 7).some((r) => r !== below && r.amounts.some((d) => Math.abs(d) === Math.abs(hit.tax - Math.abs(a)))))
    const beside = others.find((a) => a !== hit.tax && others.some((d) => d !== a && Math.abs(d) === Math.abs(hit.tax - a)))
    years.set(year, { year, base: hit.base, rate: hit.rate, tax: hit.tax, before: below ? (taken === undefined ? null : Math.abs(taken)) : (beside ?? null), interest: null })
  })

  // The tax offices of the city states print the tax, the interest and what was paid side by side.
  const fixed = rows.findIndex((r) => /^Festgesetzt werden/i.test(r.text) && r.amounts.length)
  const only = years.size === 1 ? [...years.values()][0]! : null
  if (only && fixed >= 0 && split(rows, fixed).main === only.tax) {
    const at = (label: RegExp) => rows.findIndex((r, i) => i > fixed && label.test(r.text) && r.amounts.length === rows[fixed]!.amounts.length)
    const [paid, left] = [at(/^bereits/i), at(/^(noch zu zahlen|zu viel|verbleib)/i)]
    if (paid >= 0) only.before = split(rows, paid, fixed).main ?? null
    only.interest = split(rows, left >= 0 ? left : fixed, fixed).interest || null
  }

  const lines: AccountLine[] = []
  const open: string[] = []
  let late = false
  rows.forEach((row, i) => {
    if (/Säumniszuschl/i.test(row.text)) late = true
    const interest = row.text.match(/(Nachzahlungs|Nachforderungs|Erstattungs)zinsen/i)
    if (!row.amounts.length || row.spoiled) {
      // Somebody has to see the row when its amount cannot be read or stands elsewhere.
      if ((interest || /^(?:Versp\S*|Säumnis)zusch?l/i.test(row.text)) && row.text.length < 80 && (row.spoiled || slipped(rows, i) || /\s(?!20\d\d$)\d[\d.]*$/.test(row.text.replace(/\s*(?:€|EUR|Euro)$/, '')))) open.push(row.text)
      return
    }
    const target = interest && (years.get(yearAt(i) ?? 0) ?? only)
    // Interest is fixed in whole euros (§ 239 Abs. 2 AO); the exact figure is only its calculation.
    const amount = row.amounts.at(-1)!
    if (target && target.interest === null && amount % 100 === 0) {
      const old = rows[i + 1] && /^bisher/i.test(rows[i + 1]!.text) ? (rows[i + 1]!.amounts.at(-1) ?? 0) : 0
      target.interest = (/Erstattung/i.test(interest[0]) ? -Math.abs(amount) : amount) - old || null
    }
    const fee = (due: IsoDate | null, year: number | null, value: Cents | null) => {
      if (value === null || (value && !year)) open.push(row.text)
      else if (value) lines.push({ tax: 'gewst', kind: 'fee', period: String(year), due, amount: value, paid: 0, paidOn: null })
    }
    if (/^Versp\S*zusch?l/i.test(row.text)) {
      // A row of two cells stands for itself, not below the columns of a table.
      const own = row.amounts.length === 1 && row.cells.length < 3 && !row.dates.length && !slipped(rows, i)
      fee(row.dates[0] ?? null, yearAt(i), own ? row.amounts[0]! : newest(rows, i))
    }
    else if (late && /^am \d/.test(row.text) && row.dates.length) fee(row.dates[0]!, yearIn(row), row.amounts[0]!)
  })
  const prepaid = readPrepayments(rows, 'gewst')
  return {
    date: dayOf(rows), years: [...years.values()], lines: [...lines, ...prepaid.lines], unclear: [...new Set([...open, ...prepaid.unclear])],
    provisional: /^Gewerbesteuerbescheid.{0,5}vorläufig|§ 165 Abs\. 1/im.test(all) && /vorläufig/i.test(all), reserved: /Vorbehalt der Nachprüfung/i.test(all),
  }
}
