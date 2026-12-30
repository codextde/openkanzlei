import type { IsoDate } from '../../dates.ts'
import { type Cents, sum } from '../../money.ts'
import { paperOf } from './paper.ts'
import type { AccountLine } from './prepayments.ts'
import { dayOf, type NoticeTax, periodIn, type Row, rowsOf, slipped, taxIn } from './rows.ts'

export interface ReadAccount {
  date: IsoDate | null
  lines: AccountLine[]
  /** Rows with an amount that belong to no tax or period. */
  unclear: string[]
  /** The total the paper prints, to check the reading against. */
  printed: Cents | null
  /** The amounts are what is still open, not what was fixed. */
  open: boolean
}

/** `skip`: a running balance. `sum`: what the columns before it make up together. */
type Role = 'amount' | 'paid' | 'open' | 'fee' | 'interest' | 'sum' | 'skip'
const roles: [Role, RegExp][] = [
  ['open', /noch|offen|rückst|\brest/i], ['fee', /säumnis|verspätung|zuschl|gebühr|nebenleistung|kosten/i], ['interest', /zins/i], ['paid', /gezahlt|getilgt|zahlung|gutschrift|^ist$|^haben$/i], ['skip', /saldo|kontostand/i], ['sum', /gesamt|summe/i], ['amount', /./],
]
const column = /noch (?:zu zahlen(?:de\S*)?|offen\S*)|offene\S* (?:betr\S*|forderung\S*|posten)|offen\S*|Rückst[aä]nd\S*|\bRest\S*|Säumnis\S*|Verspätungs\S*|Nebenleistung\S*|Zins\S*|(?<!\S)\S{0,30}gebühr\S*|Kosten\b|(?:bereits |schon )?gezahlt\S*(?: betr\S*)?|(?:bereits )?getilgt\S*(?: betr\S*)?|\bZahlung(?:en)?\b|Gutschrift\S*|\bIst\b|\bHaben\b|\bSaldo\b|Kontostand|\b(?:Ins)?gesamt\S*|\bSumme\b|\bBetrag\b|\bSoll\b|Hauptforderung|\bForderung\b|festgesetzt\S*(?: betr\S*)?|Steuerschuld/gi
const rolesIn = (header: string): Role[] => [...header.matchAll(column)].map((m) => roles.find(([, r]) => r.test(m[0]))![0])
/** Nothing but names of columns and the currency. */
const onlyColumns = (words: string) => rolesIn(words).length > 0 && !/\p{L}/u.test(words.replace(column, ' ').replace(/EUR|Euro|€|\bin\b/gi, ' '))
const kindIn = (text: string): AccountLine['kind'] | null => (/säumnis|verspätung|gebühr/i.test(text) ? 'fee' : /zinsen/i.test(text) ? 'interest' : null)
const partIn = (text: string): 'soli' | 'church' | null => (/solidarit/i.test(text) ? 'soli' : /kirchen/i.test(text) ? 'church' : null)
const isPayment = /\b(?:ein|aus)?zahlung\b|lastschrift|einzug|überweisung|umbuchung|verrechnung|aufrechnung|\berstattung\b/i
/** Money that goes back to the taxpayer. */
const goesBack = /\berstattung\b|\bauszahlung\b|rücklast|rückbuch|rückgabe|storn/i
const transfer = /umbuchung|verrechnung|aufrechnung/i
const charged = /anmeldung|veranlagung|festsetzung|bescheid|vorauszahlung|nachzahlung|\bsoll\b/i

/** The columns of one row; null when they contradict each other or it is not clear which of them the row has. */
function columnsOf(amounts: Cents[], header: Role[], words: string): Partial<Record<Role, Cents>> | null {
  // A running balance at the end belongs to no claim.
  const named = header.at(-1) === 'skip' && amounts.length === header.length - 1 && amounts.length > 1 ? header.slice(0, amounts.length) : header
  const useful = named.filter((r) => r !== 'skip')
  // The one amount could be the balance.
  if (amounts.length === 1 && named.length === 2 && named[1] === 'skip') return null
  if (amounts.length === 1 && named.length !== 1) {
    // Without a column of payments or balances a single amount can only be the claim.
    const claims = useful.filter((r) => r === 'amount' || r === 'open')
    if (!named.length || (claims.length === 1 && !useful.includes('paid') && !(useful.includes('sum') && useful.length > 2))) return { [claims[0] ?? 'amount']: amounts[0]! }
    return isPayment.test(words) !== charged.test(words) ? { amount: amounts[0]! } : null
  }
  if (amounts.length === 2 && named.length === 3 && header.at(-1) === 'skip' && useful.length === 2 && isPayment.test(words) !== charged.test(words)) return { amount: amounts[0]! }
  if (named.length !== amounts.length || new Set(useful).size !== useful.length) return null
  const of = Object.fromEntries(named.map((r, n) => [r, amounts[n]!])) as Partial<Record<Role, Cents>>
  // Payments may be printed with a minus.
  if (of.paid !== undefined && of.amount !== undefined && of.open !== undefined && of.amount - of.paid !== of.open) {
    if (of.amount + of.paid !== of.open) return null
    of.paid = -of.paid
  }
  const claim = of.open ?? (of.amount ?? 0) - (of.paid ?? 0)
  const more = (of.fee ?? 0) + (of.interest ?? 0)
  return of.sum !== undefined && ![claim + more, (of.amount ?? claim) + more].includes(of.sum) ? null : of
}

/** A statement of the tax account, a reminder, late payment penalties or interest, row by row. */
export function readAccount(text: string): ReadAccount {
  const rows = rowsOf(text)
  const paper = paperOf(text)
  const result: ReadAccount = { date: dayOf(rows), lines: [], unclear: [], printed: null, open: paper === 'reminder' || rows.some((r) => /^(offene beträge|rückstands?aufstellung|rückstände)/i.test(r.text)) }
  if (paper === 'interest') return { ...result, ...interestOf(rows) }

  const lineOf = (tax: NoticeTax, kind: AccountLine['kind'], period: string): AccountLine => {
    const known = result.lines.find((l) => l.tax === tax && l.kind === kind && l.period === period)
    if (known) return known
    const line: AccountLine = { tax, kind, period, due: null, amount: null, paid: 0, paidOn: null }
    result.lines.push(line)
    return line
  }
  /** From the headings; a row that names its own tax goes first. */
  const heading: { tax: NoticeTax | null; last: NoticeTax | null; kind: AccountLine['kind'] | null; part: 'soli' | 'church' | null; period: string | null; roles: Role[] } = { tax: null, last: null, kind: null, part: null, period: null, roles: [] }
  let payUntil: IsoDate | null = null
  let [whole, rest] = [false, false]
  const sums: { amount: Cents; last: boolean }[] = []
  const payments: { line: AccountLine; amount: Cents; words: string; day: IsoDate | undefined }[] = []
  const claims: Cents[] = []
  for (const [i, row] of rows.entries()) {
    const { text: words, amounts, dates } = row
    const ask = () => void (words.length < 200 && result.unclear.push(words))
    if (!amounts.length) {
      if ((/fällig|zeitraum\b.*betrag|abgabeart|^betrag/i.test(words) || onlyColumns(words)) && rolesIn(words).length) heading.roles = rolesIn(words)
      else if (words.length < 70 && (taxIn(words) || partIn(words)) && !row.spoiled) Object.assign(heading, { tax: taxIn(words) ?? 'est', kind: kindIn(words), part: partIn(words) })
      if (/^zeitraum:|\bfür 20\d\d/i.test(words)) heading.period = periodIn(words) ?? heading.period
      // A row of the table whose amount cannot be read, is lost or stands in the next row.
      const numbers = words.replace(/\d{1,2}\.\s?\d{1,2}\.\s?\d{2,4}/g, ' ').replace(/(?<!\d)20\d\d(?!\d)/g, ' ')
      const whole = /(?:^|\s)-?\d{1,3}(?:\.?\d{3})+(?=\s|$)|\s\d{1,3}\s?(?:€|EUR|Euro)?$/.test(numbers)
      if (row.spoiled || (dates.length && (taxIn(words) || periodIn(words)) && (whole || slipped(rows, i) || isPayment.test(words) || charged.test(words)))) ask()
      continue
    }
    // A sum below its column; a scan often loses the word beside it. What the page before added up is no claim of its own.
    if (/^zwischensumme|übertrag/i.test(words) || !/\p{L}|\d{2}\.\d{2}\./u.test(words)) continue
    if (/^(summe|gesamt|insgesamt|saldo|zu zahlen|bitte (über)?(zahlen|weisen))/i.test(words)) {
      if (/bis|spätestens/i.test(words)) payUntil = dates[0] ?? payUntil
      if (row.spoiled) continue
      const of = amounts.length > 1 ? columnsOf(amounts, heading.roles, '') : null
      const last = !/^summe/i.test(words)
      if (of) sums.push({ amount: (of.open ?? (of.amount ?? 0) - (of.paid ?? 0)) + (of.fee ?? 0) + (of.interest ?? 0), last })
      else if (last || amounts.length === 1) sums.push({ amount: amounts.at(-1)!, last })
      continue
    }
    const own = taxIn(words) ?? (partIn(words) ? (heading.tax ?? 'est') : null)
    const tax = own ?? heading.tax ?? heading.last
    const period = periodIn(words) ?? heading.period
    const of = row.spoiled || (heading.roles.length !== amounts.length && slipped(rows, i)) ? null : columnsOf(amounts, heading.roles, words)
    // Only VAT, wage tax and tax on capital are due by the month: the heading of the next tax is missing.
    if (!tax || !period || !of || (/^(est|kst|gewst)$/.test(tax) && /-\d\d$/.test(period))) {
      ask()
      continue
    }
    heading.last = tax
    const kind = kindIn(words) ?? (own ? 'assessment' : heading.kind) ?? 'assessment'
    if (isPayment.test(words) && (amounts.length === 1 || Object.keys(of).every((r) => r === 'amount' || r === 'skip'))) {
      payments.push({ line: lineOf(tax, kind, period), amount: of.amount ?? amounts[0]!, words, day: dates[0] })
      continue
    }
    const amount = of.amount ?? (of.open !== undefined && of.paid !== undefined ? of.open + of.paid : of.open)
    const paid = of.paid ?? (of.amount !== undefined && of.open !== undefined ? of.amount - of.open : 0)
    if (amount !== undefined) {
      const line = lineOf(tax, kind, period)
      // Once more the same tax and period, and no word whether it is a claim or a payment.
      if (line.amount !== null && !partIn(words) && !heading.part && !charged.test(words)) {
        ask()
        continue
      }
      line.due ??= dates[0] ?? null
      line.amount = (line.amount ?? 0) + amount
      line.paid += paid
      claims.push(amount)
      if (of.open !== undefined && of.amount === undefined && of.paid === undefined) rest = true
      else if (of.open !== undefined || of.paid !== undefined) whole = true
      const part = own ? partIn(words) : heading.part
      if (part && (tax === 'est' || tax === 'kst')) line[part] = (line[part] ?? 0) + amount
    } else if (of.paid) ask()
    for (const extra of ['fee', 'interest'] as const) {
      if (!of[extra]) continue
      const line = lineOf(tax, extra, period)
      line.amount = (line.amount ?? 0) + of[extra]
    }
  }
  if (whole) result.open = false
  else if (rest) result.open = true

  // Some offices print payments with the opposite sign of the claims, some without any. In the first case every payment, refund and transfer says by its sign which way it went.
  const owedAs = claims.filter((a) => a > 0).length >= claims.filter((a) => a < 0).length ? 1 : -1
  const plain = payments.filter((p) => !goesBack.test(p.words) && !transfer.test(p.words))
  const signed = plain.some((p) => Math.sign(p.amount) === -owedAs) && !plain.some((p) => Math.sign(p.amount) === owedAs)
  for (const { line, amount, words, day } of payments) {
    if (!signed && transfer.test(words) && Math.sign(amount) !== -owedAs) result.unclear.push(words)
    else {
      // A refund closes the claim it belongs to, whatever sign it has; one of money paid in excess goes against it.
      const closes = goesBack.test(words) && line.amount !== null && !plain.some((p) => p.line === line)
      line.paid += signed || transfer.test(words) ? -amount : (closes ? Math.sign(line.amount!) : goesBack.test(words) ? -owedAs : owedAs) * Math.abs(amount)
      line.paidOn = day ?? line.paidOn
    }
  }
  result.lines = result.lines.filter((l) => l.amount !== null || l.paid || l.paidOn)
  // The last total of the paper; where every tax has only its own, all of them.
  const total = sum(result.lines.map((l) => (l.amount ?? 0) - l.paid))
  const single = sums.map((x) => x.amount)
  result.printed = sums.findLast((x) => x.last)?.amount ?? (single.length > 1 && single.at(-1) !== total && sum(single) === total ? total : (single.at(-1) ?? null))
  for (const line of result.lines) if (line.amount !== null) line.due ??= payUntil
  return result
}

/** Notice of interest under § 233a AO: only the amount fixed counts, not the figures of its calculation. */
function interestOf(rows: Row[]): Pick<ReadAccount, 'lines' | 'printed' | 'unclear'> {
  const all = rows.map((r) => r.text).join('\n')
  const named = rows.filter((r) => /zinsen/i.test(r.text) && (r.amounts.length || r.spoiled) && !/bisher|zuvor|bereits/i.test(r.text))
  const said = rows.filter((r) => /^bitte (?:zahlen|überweisen)|erstattet|erstattungsbetrag/i.test(r.text) && r.amounts.length)
  // Interest is fixed in whole euros (§ 239 Abs. 2 Satz 1 AO).
  const fixed = named.filter((r) => !r.spoiled && r.amounts.at(-1)! % 100 === 0)
  const signOf = (r: Row) => (r.amounts.at(-1)! < 0 || /erstattungszinsen|zu ihren gunsten|zu erstatten|erstattet/i.test(r.text) ? -1 : 1)
  const values = new Set([...fixed.filter((r) => r.amounts.at(-1)), ...said].map((r) => signOf(r) * Math.abs(r.amounts.at(-1)!)))
  const [tax, period] = [taxIn(all), all.match(/\bfür (20\d\d)/)?.[1] ?? periodIn(all)]
  if (!tax || !period || !fixed.length || values.size > 1 || named.some((r) => r.spoiled)) return { lines: [], printed: null, unclear: [...new Set([...named, ...said].map((r) => r.text))] }
  const due = rows.find((r) => /zahlen|fällig/i.test(r.text) && r.dates.length)?.dates[0] ?? null
  return { lines: [{ tax, kind: 'interest', period, due, amount: [...values][0] ?? 0, paid: 0, paidOn: null }], printed: null, unclear: [] }
}
