import { type Cents, percentOf, round, splitGross, sum } from '../../../../core/money.ts'
import { type Cell, type Layout, type Row, sureOf } from './layout.ts'
import type { TaxLine } from './types.ts'

interface Amount {
  cents: Cents
  text: string
  cell: Cell
  row: Row
  /** Position in reading order. */
  index: number
}
export interface Sums {
  taxes: TaxLine[]
  net: Cents
  tax: Cents
  gross: Cents
  /** How well the printed amounts confirm each other. */
  sure: number
  /** The tax was worked out from the gross amount, it is not printed. */
  computed: boolean
  cells: { net?: Amount; tax?: Amount; gross?: Amount }
}

const comma = /(?<![\d.,])(\d{1,3}(?:[.\s'’]\d{3})+|\d+),(\d{2})(?![\d%]|[.,]\d|\s?%)/g
const point = /(?<![\d.,])(\d{1,3}(?:[,\s'’]\d{3})+|\d+)\.(\d{2})(?![\d%]|[.,]\d|\s?%)/g
const minusBefore = /(?:^|[\s€(])[-−–]\s?(?:€|EUR)?\s?$/

function amountsOf(l: Layout): Amount[] {
  const count = (pattern: RegExp) => l.rows.reduce((n, r) => n + [...r.text.matchAll(pattern)].length, 0)
  const pattern = count(point) > count(comma) ? point : comma
  const found: Amount[] = []
  for (const row of l.rows) {
    for (const cell of row.cells) {
      for (const match of cell.text.matchAll(pattern)) {
        const value = Number(match[1]!.replace(/\D/g, '')) * 100 + Number(match[2])
        const after = cell.text.slice(match.index + match[0].length)
        const negative = minusBefore.test(cell.text.slice(0, match.index)) || /^\s?[-−–](?!\s*\S)/.test(after)
        found.push({ cents: negative ? -value : value, text: match[0], cell, row, index: found.length })
      }
    }
  }
  return found
}

/** Enough for a phone bill of many pages; the sums stand at the front or at the end. */
const mostAmounts = 3000
const mostRates = 8
const mostPairs = 300

const vatWord = /mwst|mw-st|ust\b|umsatzst|umsatzsteuer|mehrwertst|vat\b|\btax\b|steuer(?!frei|nummer|schuld|-nr)/i
const strongGross = /(rechnungs|gesamt|end|zahl|brutto|überweisungs|abbuchungs)\s?-?(betrag|summe|preis)|zu zahlen|zahlbetrag|fälliger betrag|amount due|total due|grand total|bruttobetrag|summe brutto|gesamt brutto/i
const weakGross = /\b(gesamt|summe|total|betrag|brutto|sum)\b/i
const notGross = /netto|zwischen|sub-?total|übertrag|position|ohne\s+(mwst|ust)|excl|zzgl|einzel/i

/** Exactly these words tell why no tax is printed. */
const untaxed: [RegExp, string][] = [
  [/§\s?13b|steuerschuldnerschaft|reverse.?charge/i, 'AE'],
  [/innergemeinschaftliche[rn]?\s+lieferung|intra-?community|art(\.|icle)?\s?138/i, 'K'],
  [/ausfuhrlieferung|steuerfreie\s+ausfuhr|export delivery|§\s?4\s*(nr\.?|no\.?)\s*1\s?a/i, 'G'],
  [/§\s?19\s*(abs\.?\s*1\s*)?ustg|kleinunternehmer/i, 'E'],
  [/§\s?4\s*(nr\.?|no\.?)\s*\d+|umsatzsteuerfrei|steuerbefreit|steuerfrei|von der (umsatz|mehrwert)steuer befreit/i, 'E'],
  [/nicht\s+steuerbar/i, 'O'],
]

interface Pair {
  rate: number
  net: Amount
  tax: Amount
}

/** Finds net, tax and gross that agree with each other among all printed amounts. */
export function readSums(l: Layout): Sums | null {
  const every = amountsOf(l)
  if (every.length === 0) return null
  const all = every.length > mostAmounts ? [...every.slice(0, mostAmounts / 2), ...every.slice(-mostAmounts / 2)] : every
  const labels = new Map<Cell, number>()
  const labelled = (a: Amount): number => labels.get(a.cell) ?? (labels.set(a.cell, labelOf(a)), labels.get(a.cell)!)
  const amounts = all.map((a) => ({ ...a, cents: Math.abs(a.cents) })).filter((a) => a.cents > 0)
  const printed = new Map<Cents, Amount>()
  for (const a of amounts) if (!printed.has(a.cents) || labelled(a) > labelled(printed.get(a.cents)!)) printed.set(a.cents, a)
  const rates = ratesOf(l)
  const quality = (list: (Amount | undefined)[]) => Math.min(1, ...list.map((a) => (a ? sureOf(a.cell, a.text) : 1)))

  const pairs: Pair[] = []
  for (const rate of rates) {
    for (const net of printed.values()) {
      const wanted = percentOf(net.cents, rate)
      const tax = [wanted, wanted - 1, wanted + 1].map((c) => printed.get(c)).find((t) => t && t.cents > 0 && t !== net)
      if (tax && pairs.length < mostPairs) pairs.push({ rate, net, tax })
    }
  }
  const gross = [...printed.values()].sort((a, b) => b.cents - a.cents)
  let best: Sums | null = null
  let bestScore = 0
  const offer = (list: Pair[], total: Amount, free = 0) => {
    const label = labelled(total)
    const score = total.cents * (label === 2 ? 1000 : label === 1 ? 30 : 1) + list.length
    if (score <= bestScore) return
    bestScore = score
    const taxes = list.map((p): TaxLine => ({ category: 'S', rate: p.rate, net: p.net.cents, tax: p.tax.cents }))
    if (free > 0) taxes.push({ category: reasonFor(l) ?? 'E', rate: 0, net: free, tax: 0 })
    best = {
      taxes, net: sum(taxes.map((t) => t.net)), tax: sum(taxes.map((t) => t.tax)), gross: total.cents, computed: false,
      sure: (label === 2 ? 0.98 : label === 1 ? 0.95 : 0.85) * quality([total, ...list.flatMap((p) => [p.net, p.tax])]), cells: { net: list.length === 1 ? list[0]!.net : printed.get(sum(taxes.map((t) => t.net))), tax: list.length === 1 ? list[0]!.tax : printed.get(sum(taxes.map((t) => t.tax))), gross: total },
    }
  }
  for (const p of pairs) {
    const total = printed.get(p.net.cents + p.tax.cents)
    if (total) offer([p], total)
  }
  for (const [i, a] of pairs.entries()) {
    for (const b of pairs.slice(i + 1)) {
      if (a.rate === b.rate || a.net === b.net) continue
      const total = printed.get(a.net.cents + a.tax.cents + b.net.cents + b.tax.cents)
      if (total) offer([a, b], total)
    }
  }
  // Taxed and untaxed parts together, e.g. postage or deposits passed through.
  if (!best) {
    for (const p of pairs) {
      const total = gross.find((g) => labelled(g) === 2 && g.cents > p.net.cents + p.tax.cents && printed.has(g.cents - p.net.cents - p.tax.cents))
      if (total) offer([p], total, total.cents - p.net.cents - p.tax.cents)
    }
  }
  if (best) return best

  const total = gross.find((g) => labelled(g) === 2) ?? gross.find((g) => labelled(g) === 1) ?? gross[0]!
  const label = labelled(total)
  const reason = reasonFor(l)
  const taxed = [...new Set(l.rows.filter((r) => vatWord.test(r.text)).flatMap((r) => percents(r.text)))].filter((r) => r > 0)
  if (taxed.length === 1 && reason !== 'AE') {
    const { net, tax } = splitGross(total.cents, taxed[0]!)
    const shown = [tax, tax - 1, tax + 1].map((c) => printed.get(c)).find(Boolean)
    const t = shown?.cents ?? tax
    return { taxes: [{ category: 'S', rate: taxed[0]!, net: total.cents - t, tax: t }], net: shown ? total.cents - t : net, tax: t, gross: total.cents, computed: !shown, sure: (label ? (shown ? 0.92 : 0.82) : 0.6) * quality([total, shown]), cells: { gross: total, tax: shown } }
  }
  const biggest = gross[0]!.cents === total.cents
  return {
    taxes: [{ category: reason ?? 'O', rate: 0, net: total.cents, tax: 0 }], net: total.cents, tax: 0, gross: total.cents, computed: false,
    sure: (reason ? (label && biggest ? 0.92 : 0.7) : label === 2 ? 0.7 : 0.5) * quality([total]), cells: { gross: total },
  }
}

const percents = (text: string) => [...text.matchAll(/(?<![\d.,])(\d{1,2}(?:[.,]\d{1,2})?)\s?%/g)].map((m) => Number(m[1]!.replace(',', '.')))

function ratesOf(l: Layout): number[] {
  const usual = [19, 7]
  const seen = new Set(usual)
  for (const row of l.rows) for (const p of percents(row.text)) if (p >= 4 && p <= 27 && (vatWord.test(row.text) || [16, 5].includes(p))) seen.add(p)
  return [...seen].slice(0, mostRates)
}

/** 2: "Rechnungsbetrag". 1: "Summe". The label stands left of the amount or in the line above. */
function labelOf(a: Amount): number {
  const left = a.row.cells.filter((c) => c.x <= a.cell.x).map((c) => c.text).join(' ')
  if (notGross.test(left) && !/brutto/i.test(left)) return 0
  if (strongGross.test(left)) return 2
  // "MwSt 19 % … Gesamt" carries both; the tax words win unless a total is named.
  return weakGross.test(left) && !(vatWord.test(left) && !/inkl|incl|inklusive/i.test(left)) ? 1 : 0
}

export const reasonFor = (l: Layout): string | null => untaxed.find(([pattern]) => pattern.test(l.text.replace(/\s+/g, ' ')))?.[1] ?? null

/** Rows of the table of items: words in front, an amount at the end, before the sums start. */
export function itemRows(l: Layout, sums: Sums | null): { text: string; net: Cents }[] {
  const end = sums ? l.rows.findIndex((r) => /zwischensumme|nettobetrag|summe\s+netto|netto(summe)?\b|sub-?total|gesamtbetrag|rechnungsbetrag/i.test(r.text) && r.cells.some((c) => /\d[.,]\d{2}/.test(c.text))) : -1
  const items: { text: string; net: Cents }[] = []
  for (const row of l.rows.slice(0, end < 0 ? undefined : end)) {
    const last = row.cells.at(-1)!
    const amount = /(\d{1,3}(?:[.,\s'’]\d{3})*|\d+)[.,](\d{2})\s*(€|EUR|[A-Z*])?$/.exec(last.text)
    if (!amount) continue
    const words = row.cells.map((c) => c.text).filter((t) => /\p{L}{3}/u.test(t) && !/^\d+[.,]?\d*\s*\p{L}{0,8}\.?$/u.test(t))
    const text = words.sort((a, b) => b.length - a.length)[0]?.replace(/^\d+\s+(?=\p{L})/u, '').replace(/\s+[\d.,]+(\s*(€|EUR))?$/, '').trim()
    if (text && !vatWord.test(text) && !weakGross.test(text) && !strongGross.test(text)) items.push({ text: text.slice(0, 120), net: round(Number(amount[1]!.replace(/\D/g, '')) * 100 + Number(amount[2])) })
  }
  return items.slice(0, 60)
}
