import { addDays, addMonths, daysInMonth, endOfMonth, type IsoDate, startOfMonth } from '../dates.ts'
import { type Cents, round } from '../money.ts'

/**
 * Yearly notice to a pension fund of the public service: DATÜV-ZVE, VBL version 1.10 (VBL, September 2024).
 * Keys and periods as in the RIMA guideline of the VBL and the sample notices of the ZVK of the KV Sachsen (January 2021).
 */
export const fundNoticeSources = [
  { name: 'VBL, DATÜV-ZVE, Version 1.10', url: 'https://www.vbl.de/de/dat%C3%BCv-zve' },
  { name: 'VBL, RIMA-Richtlinie', url: 'https://www.vbl.de/de/rima-meldeverfahren' },
]

export type FundDay = 'paid' | 'maternity' | 'parental' | 'none'
export interface FundPeriod {
  from: IsoDate
  to: IsoDate
  state: FundDay
}
/** Maternity and parental leave count to the day; other days without pay only when they fill a calendar month or touch one of the two. */
export function fundPeriods(from: IsoDate, to: IsoDate, state: (day: IsoDate) => FundDay): FundPeriod[] {
  const list: FundPeriod[] = []
  // Months are complete beyond the turn of the year as well.
  const [first, last] = [addMonths(startOfMonth(from), -1), endOfMonth(addMonths(startOfMonth(to), 1))]
  for (let d = first; d <= last; d = addDays(d, 1)) {
    const now = state(d)
    const before = list.at(-1)
    if (before?.state === now) before.to = d
    else list.push({ from: d, to: d, state: now })
  }
  const protectedPay = (p: FundPeriod | undefined) => p?.state === 'maternity' || p?.state === 'parental'
  const fillsMonth = (p: FundPeriod) => {
    const month = p.from === startOfMonth(p.from) ? p.from : addMonths(startOfMonth(p.from), 1)
    return endOfMonth(month) <= p.to
  }
  const result: FundPeriod[] = []
  list.forEach((p, n) => {
    const counts = p.state !== 'none' || fillsMonth(p) || protectedPay(list[n - 1]) || protectedPay(list[n + 1])
    const kept: FundPeriod = counts ? { ...p } : { ...p, state: 'paid' }
    const before = result.at(-1)
    if (before?.state === kept.state) before.to = kept.to
    else result.push(kept)
  })
  return result.flatMap((p) => (p.to < from || p.from > to ? [] : [{ ...p, from: p.from < from ? from : p.from, to: p.to > to ? to : p.to }]))
}

/** What a month brought the fund. */
export interface FundPay {
  pay: Cents
  /** Levy of the employer: free of tax, and taxed at 20 percent or with the wage. */
  levyFree: Cents
  levyTaxed: Cents
  levyOwn: Cents
  /** Funded contributions of employer and employee: free of tax, taxed. */
  capital: Cents
  capitalTaxed: Cents
  own: Cents
  ownTaxed: Cents
  restructuring: Cents
  /** Pay above the limit and the additional levy on it (§ 82 Abs. 2 VBLS). */
  above: Cents
  aboveFree: Cents
  aboveTaxed: Cents
}
export const noFundPay: FundPay = { pay: 0, levyFree: 0, levyTaxed: 0, levyOwn: 0, capital: 0, capitalTaxed: 0, own: 0, ownTaxed: 0, restructuring: 0, above: 0, aboveFree: 0, aboveTaxed: 0 }
export const addFundPay = (a: FundPay, b: FundPay): FundPay => Object.fromEntries(Object.keys(a).map((k) => [k, a[k as keyof FundPay] + b[k as keyof FundPay]])) as unknown as FundPay

export interface FundSection {
  from: IsoDate
  to: IsoDate
  /** Einzahler, Versicherungsmerkmal, Steuermerkmal. */
  payer: '01' | '03'
  feature: string
  tax: string
  pay: Cents
  amount: Cents
  children: number | null
}
export type FundSystem = 'vbl' | 'own'

/** One section for each payer and tax treatment; the pay is shared like the amounts, so that together it stays the same. */
export function paidSections(from: IsoDate, to: IsoDate, p: FundPay, system: FundSystem): FundSection[] {
  const share = (parts: [FundSection['payer'], string, string, Cents][], whole = p.pay): FundSection[] => {
    const used = parts.filter((x) => x[3])
    const total = used.reduce((n, x) => n + x[3], 0)
    let left = whole
    return used.map(([payer, feature, tax, amount], n) => {
      const pay = n === used.length - 1 ? left : round((whole * amount) / total)
      left -= pay
      return { from, to, payer, feature, tax, pay, amount, children: null }
    })
  }
  const levy = p.levyFree || p.levyTaxed || p.levyOwn
  // Beside a levy the funds of the municipalities call it Zusatzbeitrag, otherwise Pflichtbeitrag.
  const funded = system === 'own' && levy ? '20' : '15'
  return [
    ...share([['01', '10', '11', p.levyFree], ['01', '10', '10', p.levyTaxed], ['03', '10', '10', p.levyOwn]]),
    ...share([['01', funded, '01', p.capital], ['01', funded, '03', p.capitalTaxed], ['03', funded, '01', p.own], ['03', funded, '03', p.ownTaxed]]),
    ...share([['01', '17', '11', p.aboveFree], ['01', '17', '10', p.aboveTaxed]], p.above),
    // The VBL wants no notice of it.
    ...(system === 'own' ? share([['01', '19', '10', p.restructuring]]) : []),
  ]
}

export interface FundYearInput {
  periods: FundPeriod[]
  months: Map<string, FundPay>
  /** Pay by § 21 TVöD for days of maternity leave, and children somebody has parental leave for. */
  fictive: (from: IsoDate, to: IsoDate) => Cents
  children: (day: IsoDate) => number
  system: FundSystem
}
export function fundSections({ periods, months, fictive, children, system }: FundYearInput): FundSection[] {
  const paid = periods.map((p) => ({ ...p, sum: noFundPay }))
  const extra: { from: IsoDate; to: IsoDate; sum: FundPay }[] = []
  const inside = (p: FundPeriod, month: string) => {
    const [a, b] = [`${month}-01`, `${month}-${daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5)))}`]
    return p.to < a || p.from > b ? null : { from: p.from > a ? p.from : a, to: p.to < b ? p.to : b }
  }
  for (const [month, pay] of [...months].sort(([a], [b]) => a.localeCompare(b))) {
    if (!pay.pay && !pay.levyFree && !pay.levyTaxed && !pay.capital) continue
    const home = paid.filter((p) => p.state === 'paid' && inside(p, month)).sort((a, b) => (b.to > a.to ? 1 : -1))[0]
    if (home) home.sum = addFundPay(home.sum, pay)
    else {
      // One-time pay in a month without other pay: a section of its own.
      const range = periods.map((p) => inside(p, month)).find(Boolean)
      if (range) extra.push({ ...range, sum: pay })
    }
  }
  const empty = (p: FundPeriod, feature: string, pay: Cents, kids: number | null): FundSection => ({ from: p.from, to: p.to, payer: '01', feature, tax: '00', pay, amount: 0, children: kids })
  const list = paid.flatMap((p) => (p.state === 'maternity' ? [empty(p, '27', fictive(p.from, p.to), null)] : p.state === 'parental' ? [empty(p, '28', 0, Math.max(1, children(p.from)))] : p.state === 'none' ? [empty(p, '40', 0, null)] : paidSections(p.from, p.to, p.sum, system)))
  // By beginning, then by Versicherungsmerkmal and Steuermerkmal (section 9.2.3).
  return [...list, ...extra.flatMap((x) => paidSections(x.from, x.to, x.sum, system))].sort((a, b) => a.from.localeCompare(b.from) || a.feature.localeCompare(b.feature) || a.tax.localeCompare(b.tax) || a.payer.localeCompare(b.payer))
}

export interface FundPerson {
  /** Number the fund gave. */
  insured: string
  name: { firstName: string; lastName: string }
  sections: FundSection[]
  /** The insurance ended in the year: day and reason (Anlage 1). */
  left: { on: IsoDate; reason: string } | null
}
export interface FundSender {
  name: string
  street: string
  city: string
  contact: string
  phone: string
  /** Account at the fund, number and version from its admission, number of this file. */
  account: string
  admission: string
  version: string
  file: number
  created: IsoDate
}

const short = (n: FundPerson['name']) => (n.lastName.length >= 12 ? n.lastName : `${n.lastName || '+'}*${n.firstName || '+'}`)
const day = (d: IsoDate) => `${d.slice(8, 10)}${d.slice(5, 7)}${d.slice(0, 4)}`
const digits = (s: string) => s.replace(/\D/g, '')

/** A record of 300 characters: [first position, length, value]. Numbers stand right with zeros, everything else left with blanks. */
function record(fields: [number, number, string | number][]): string {
  const row = Array.from({ length: 300 }, () => ' ')
  for (const [at, length, value] of fields) {
    const text = typeof value === 'number' ? String(Math.abs(value)).padStart(length, '0') : value.replace(/[<>[\]{}]/g, ' ').slice(0, length).padEnd(length, ' ')
    if (text.length > length) throw new Error(`Feld ab Stelle ${at}: ${value} ist zu lang.`)
    for (let i = 0; i < length; i++) row[at - 1 + i] = text[i]!
  }
  return row.join('')
}
const sign = (n: Cents) => (n < 0 ? '-' : ' ')

export function fundNoticeFile(sender: FundSender, people: FundPerson[]): string {
  const account = digits(sender.account).slice(0, 7)
  const rows = [record([[1, 2, '01'], [3, 2, '01'], [5, 4, 'ZVE'], [9, 4, String(sender.file).padStart(4, '0')], [13, 8, day(sender.created)], [21, 45, sender.name], [66, 35, sender.street], [101, 35, sender.city], [136, 13, sender.contact], [149, 15, sender.phone], [197, 4, sender.version], [297, 4, sender.admission]])]
  for (const p of people) {
    const kind = p.left ? '40' : '60'
    const head: [number, number, string][] = [[1, 2, kind], [5, 12, p.insured.replace(/\s/g, '')], [19, 7, account], [46, 12, short(p.name)]]
    if (p.left) rows.push(record([...head, [3, 2, '40'], [66, 2, p.left.reason], [68, 8, day(p.left.on)]]))
    for (const s of p.sections) rows.push(record([...head, [3, 2, '60'], [66, 8, day(s.from)], [74, 8, day(s.to)], [84, 2, s.payer], [86, 2, s.feature], [88, 2, s.tax], [96, 9, s.pay], [105, 1, sign(s.pay)], [106, 9, s.amount], [115, 1, sign(s.amount)], [116, 2, s.children === null ? '' : String(s.children)]]))
  }
  rows.push(record([[1, 2, '99'], [3, 2, '99'], [5, 4, '1'], [29, 6, String(rows.length + 1)]]))
  return rows.map((r) => `${r}\r\n`).join('')
}

/** Reason of the end of the insurance (Anlage 1). */
export const leavingReason = (reason: string | null): string => (reason === 'death' ? '11' : reason === 'retirement' ? '03' : '13')
