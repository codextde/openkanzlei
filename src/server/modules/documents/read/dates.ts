import { addDays, diffDays, type IsoDate } from '../../../../core/dates.ts'

/** German and English dates, times of supply and payment terms as they are printed on invoices. */

const months: Record<string, number> = {
  jan: 1, feb: 2, mär: 3, mar: 3, mrz: 3, mae: 3, apr: 4, mai: 5, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, dez: 12, dec: 12,
}
const monthName = '(jan|feb|mär|mar|mrz|mae|apr|mai|may|jun|jul|aug|sep|okt|oct|nov|dez|dec)[a-zä]*\\.?'
const word = (pattern: string) => new RegExp(`(?<![\\p{L}\\d])${pattern}`, 'giu')

const iso = (year: number, month: number, day: number): IsoDate => {
  const full = year < 100 ? 2000 + year : year
  const date = new Date(Date.UTC(full, month - 1, day))
  if (full < 2000 || full > 2099 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return ''
  return date.toISOString().slice(0, 10)
}
const monthOf = (name: string) => months[name.slice(0, 3).toLowerCase()]!
const lastDay = (year: number, month: number) => new Date(Date.UTC(year < 100 ? 2000 + year : year, month, 0)).getUTCDate()

interface Found { date: IsoDate; index: number; end: number }

export function findDates(text: string): Found[] {
  const found: Found[] = []
  const collect = (pattern: RegExp, read: (groups: string[]) => IsoDate) => {
    for (const match of text.matchAll(pattern)) {
      const date = read(match.slice(1))
      const end = match.index + match[0].length
      if (date && !found.some((other) => match.index < other.end && end > other.index)) found.push({ date, index: match.index, end })
    }
  }
  collect(/(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/g, ([y, m, d]) => iso(Number(y), Number(m), Number(d)))
  collect(/(?<!\d)(\d{1,2})\s?[./-]\s?(\d{1,2})\s?[./-]\s?(\d{4}|\d{2})(?!\d)/g, ([a, b, y]) =>
    iso(Number(y), Number(b), Number(a)) || iso(Number(y), Number(a), Number(b)))
  collect(word(`(\\d{1,2})(?:\\.|st|nd|rd|th)?\\s*${monthName}\\s*,?\\s*(\\d{4}|\\d{2})(?!\\d)`), ([d, m, y]) => iso(Number(y), monthOf(m!), Number(d)))
  collect(word(`${monthName}\\s*(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})`), ([m, d, y]) => iso(Number(y), monthOf(m!), Number(d)))
  return found.sort((a, b) => a.index - b.index)
}

export const parseDate = (text: string): IsoDate => findDates(text)[0]?.date ?? ''

export interface Service { deliveryDate: IsoDate; periodStart: IsoDate; periodEnd: IsoDate }

const period = (start: IsoDate, end: IsoDate): Service | null => {
  if (!start || !end) return null
  const [periodStart, periodEnd] = start <= end ? [start, end] : [end, start]
  return start === end ? { deliveryDate: start, periodStart: '', periodEnd: '' } : { deliveryDate: '', periodStart, periodEnd }
}

function isoWeek(week: number, year: number): [IsoDate, IsoDate] {
  const fourth = `${year}-01-04`
  const monday = addDays(fourth, -((new Date(fourth).getUTCDay() + 6) % 7) + (week - 1) * 7)
  return [monday, addDays(monday, 6)]
}

/** Reads "Leistungsdatum" in all its forms: a day, a range, a month, a quarter, a calendar week. */
export function parseService(text: string, issueDate: IsoDate): Service {
  const none: Service = { deliveryDate: '', periodStart: '', periodEnd: '' }
  const dates = findDates(text)
  const first = dates[0]
  if (dates.length > 1) return period(first!.date, dates.at(-1)!.date) ?? none
  if (first) {
    const open = /(\d{1,2})\.\s?(?:(\d{1,2})\.)?\s*(?:-|–|—|bis)\s*$/.exec(text.slice(0, first.index))
    const [year, month] = first.date.split('-').map(Number) as [number, number]
    const start = open ? iso(year, Number(open[2] ?? month), Number(open[1])) : ''
    return (start && period(start, first.date)) || { ...none, deliveryDate: first.date }
  }
  const named = [...text.matchAll(word(`${monthName}\\s*(\\d{4}|\\d{2}(?!\\d))?`))].map((match) => ({ month: monthOf(match[1]!), year: match[2] }))
  const lastNamed = named.findLast(({ year }) => year)
  if (lastNamed) {
    const year = Number(lastNamed.year)
    return period(iso(Number(named[0]!.year ?? year), named[0]!.month, 1), iso(year, lastNamed.month, lastDay(year, lastNamed.month))) ?? none
  }
  const numeric = /(?<![\d.])(0?[1-9]|1[0-2])\s?[./]\s?(20\d{2})(?!\d)/.exec(text)
  if (numeric) {
    const [month, year] = [Number(numeric[1]), Number(numeric[2])]
    return period(iso(year, month, 1), iso(year, month, lastDay(year, month))) ?? none
  }
  const quarter = /(?:Q\s?([1-4])|([1-4])\.?\s*(?:Quartal|quarter))\D{0,4}(20\d{2})/i.exec(text)
  if (quarter) {
    const [end, year] = [Number(quarter[1] ?? quarter[2]) * 3, Number(quarter[3])]
    return period(iso(year, end - 2, 1), iso(year, end, lastDay(year, end))) ?? none
  }
  const week = /(?:KW|Kalenderwoche|week)\s*(\d{1,2})\D{0,4}(20\d{2})/i.exec(text)
  if (week) return period(...isoWeek(Number(week[1]), Number(week[2]))) ?? none
  const year = /^\D*(20\d{2})\D*$/.exec(text)
  if (year) return period(`${year[1]}-01-01`, `${year[1]}-12-31`) ?? none
  if (/rechnungsdatum|invoice date|datum der rechnung/i.test(text)) return { ...none, deliveryDate: issueDate }
  return none
}

const counts: Record<string, number> = {
  ein: 1, einer: 1, einem: 1, one: 1, zwei: 2, two: 2, drei: 3, three: 3, vier: 4, four: 4, sechs: 6, six: 6, sieben: 7, acht: 8, zehn: 10, ten: 10, vierzehn: 14, dreißig: 30, dreissig: 30, thirty: 30,
}

/** "10 T. 2 %" goes on after its dot, "30 Tagen. Nach ..." does not. */
const sentenceEnd = /(?<=\p{L}{4}|\d{4}|[%)])(?<!zgl|innerh)[.!?]+\s+|[\n•|]/iu
const clauseEnd = /;|(?<!\d),|,(?!\d|\s\d{4})|\s(?:oder|und|bzw\.|sonst|ansonsten|danach|or|and|otherwise)\s/iu
const late = /verzug|zinsen|mahn|säumnis|overdue|late payment|interest/i
const payment = /zahlbar|(?<!an|voraus)zahlung(?!seingang)|zahlen|fällig|überweis|begleich|ausgleich|skonto|netto|abzug|\bpay|\bdue\b|\bnet\b|discount/i
const otherMatter = /(?<!\b(?:nach|ab)\s)liefer|versand|gewährleist|garantie|widerruf|reklam|beanstand|anzahlung|vorauszahlung|mwst|umsatzsteuer|mehrwertsteuer|(?<!after )delivery|warranty/i

/** The clauses that say until when to pay, without those about late payment, delivery or warranty. */
const paymentClauses = (text: string): string[] => text.split(sentenceEnd).flatMap((sentence) => {
  const clauses = sentence.split(clauseEnd)
  const trouble = clauses.findIndex((clause) => late.test(clause))
  return clauses.filter((clause, i) => {
    if (late.test(clause) || (trouble > i && /\bnicht\b|^\s*nach\b/i.test(clause))) return false
    return payment.test(clause) || (!otherMatter.test(clause) && (trouble < 0 || i < trouble))
  })
})

interface Mark { index: number; end: number; days?: number; percent?: number }

function marksIn(clause: string, issueDate: IsoDate): Mark[] {
  const marks: Mark[] = findDates(clause).map(({ date, index, end }) => ({ index, end, days: issueDate ? diffDays(issueDate, date) : -1 }))
  for (const match of clause.matchAll(/(?<![\p{L}\d])(\d{1,3}|\p{L}+)\s*(?:Kalender|Werk|Bank)?-?((?:tage?n?|days?|wochen?|weeks?)(?!\p{L})|tg?n?\.)/giu)) {
    const count = Number(match[1]) || counts[match[1]!.toLowerCase()]
    if (count) marks.push({ index: match.index, end: match.index + match[0].length, days: /^w/i.test(match[2]!) ? count * 7 : count })
  }
  for (const match of clause.matchAll(/(?<![\d.,])(\d{1,2}(?:[.,]\d{1,2})?)\s*(?:%|v\.\s?H\.)(?!\s*(?:mwst|ust|umsatzsteuer|mehrwertsteuer|vat|anzahlung|vorauszahlung))/gi)) {
    const percent = Number(match[1]!.replace(',', '.'))
    // Above that it is an instalment, not a cash discount.
    if (percent > 0 && percent <= 10) marks.push({ index: match.index, end: match.index + match[0].length, percent })
  }
  return marks.sort((a, b) => a.index - b.index)
}

interface Clause { /** Ascending. */ days: number[]; /** Those not printed as "netto" or "ohne Abzug". */ early: number[]; /** Descending. */ percents: number[]; condition: boolean }

/** "14 Tage 3 %" is a discount even when nothing calls it one. */
const sideBySide = (clause: string, marks: Mark[]) => marks.some((mark, i) => {
  const next = marks[i + 1]
  return next && (mark.days === undefined) !== (next.days === undefined) && /^[^\p{L}\d]*(mit|abzgl)?[^\p{L}\d]*$/iu.test(clause.slice(mark.end, next.index))
})

function readClause(clause: string, issueDate: IsoDate, discounted: boolean): Clause {
  const marks = marksIn(clause, issueDate)
  const isNet = (mark: Mark, i: number) => [clause.slice(marks[i - 1]?.end ?? 0, mark.index), clause.slice(mark.end, marks[i + 1]?.index)]
    .some((words) => /\b(netto|net|ohne)\b/i.test(words))
  const daysOf = (chosen: Mark[]) => [...new Set(chosen.flatMap(({ days = -1 }) => (days >= 0 ? [days] : [])))].sort((a, b) => a - b)
  // "ab Rechnungsdatum 01.12.2026" is where the days start.
  const real = (days: number[]) => (days.at(-1) ? days.filter((count) => count > 0) : days)
  const discount = discounted || /bei zahlung/i.test(clause) || sideBySide(clause, marks)
  return {
    days: real(daysOf(marks)), early: real(daysOf(marks.filter((mark, i) => !isNet(mark, i)))),
    percents: discount ? marks.flatMap(({ percent }) => percent ?? []).sort((a, b) => b - a) : [],
    condition: /^\s*(wenn|falls|sofern|if|bei (be)?zahlung)\b/i.test(clause),
  }
}

/** "Wenn Sie in 10 Tagen zahlen, gewähren wir 2 % Skonto" is one statement. */
function joinConditions(clauses: Clause[]): Clause[] {
  const belong = (condition: Clause, offer: Clause) =>
    condition.condition && condition.early.length === 1 && condition.percents.length === 0 && offer.days.length === 0 && offer.percents.length > 0
  const joined: Clause[] = []
  for (const clause of clauses) {
    const last = joined.at(-1)
    if (last && belong(last, clause)) joined[joined.length - 1] = { ...last, percents: clause.percents }
    else if (last && belong(clause, last)) joined[joined.length - 1] = { ...clause, percents: last.percents }
    else joined.push(clause)
  }
  return joined
}

export interface Terms { dueDate: IsoDate; skonto: { days: number; percent: number }[]; /** Percentages and days can be paired in more than one way. */ unsure: boolean }

/** Deadline and cash discounts from the printed payment sentence. */
export function parseTerms(text: string, issueDate: IsoDate): Terms {
  const printed = paymentClauses(text)
  const all = printed.join(' , ')
  const discounted = /skonto|discount|abzug|abzgl|abzüglich|nachlass/i.test(all)
  const skonto: { days: number; percent: number }[] = []
  let deadline = -1
  let unsure = false
  for (const { days, early, percents } of joinConditions(printed.map((clause) => readClause(clause, issueDate, discounted)))) {
    // The discount always ends before the net deadline, and the higher one ends first.
    const paired = days.filter((count) => count > 0).slice(0, percents.length)
    skonto.push(...paired.map((count, i) => ({ days: count, percent: percents[i]! })))
    deadline = Math.max(deadline, ...days.filter((count) => !paired.includes(count)))
    if (percents.length > 1 || (percents.length === 1 && (early.length !== 1 || early[0] !== paired[0]))) unsure = true
  }
  const fromReceipt = findDates(all).length === 0 && /(nach|ab|upon|after|of)\s+(\p{L}+\s+)?(\p{L}*(erhalt|eingang|zugang)|receipt)/iu.test(all)
  return { dueDate: issueDate && deadline >= 0 && !fromReceipt ? addDays(issueDate, deadline) : '', skonto, unsure }
}
