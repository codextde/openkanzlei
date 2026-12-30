import type { AccountLine } from '../../../core/tax/notices/prepayments.ts'
import { readPrepayments } from '../../../core/tax/notices/prepayments.ts'
import { dayOf, type Row, rowsOf, type Split, surely } from '../../../core/tax/notices/rows.ts'
import { townIn } from '../../../core/tax/notices/town.ts'
import { readTrade, type TradeNotice } from '../../../core/tax/notices/trade.ts'
import { type Cents, parseCents, sum } from '../../../core/money.ts'
import type { AssessmentKind } from './states.ts'

export interface ReadAssessment {
  kind: AssessmentKind | null
  year: number | null
  date: string | null
  taxNumber: string | null
  /** The town that sent a trade tax notice. */
  town: string | null
  main: Cents | null
  soli: Cents | null
  church: Cents | null
  /** § 233a AO; negative: paid to the taxpayer. */
  interest: Cents | null
  /** Wage tax, prepayments and payments the office takes off. */
  credited: Cents | null
  /** Left to pay; negative: refund. */
  payable: Cents | null
  taxable: Cents | null
  provisional: boolean
  reserved: boolean
  /** Further amounts by the words in front of them; `columns`: one for each spouse. */
  amounts: ReadAmount[]
  /** What belongs on the tax account besides the tax: prepayments and surcharges. */
  account: AccountLine[]
  /** All years of one notice, as towns put them together. */
  years: number[]
  /** Amounts whose meaning the text leaves open. */
  unclear: string[]
  /** Rows of the settlement that contradict each other or cannot be read for sure. The amounts they belong to stay null. */
  doubt: string[]
}
interface ReadAmount {
  label: string
  amount: Cents
  columns?: Cents[]
}

const toCents = (text: string | undefined): Cents | null => (text ? parseCents(text) : null)

const kinds: [AssessmentKind, RegExp][] = [
  ['vest', /verbleibenden Verlustvortrags? zur Einkommensteuer/i], ['vkst', /verbleibenden Verlustvortrags? zur Körperschaftsteuer/i], ['vgewst', /vortragsfähigen Gewerbeverlust/i],
  ['gewstm', /Bescheid.{0,60}Gewerbesteuermessbetrag/is], ['fest', /Bescheid.{0,60}gesonderte(?: und einheitliche)? Feststellung|Feststellungsbescheid/is], ['kst', /Bescheid.{0,40}Körperschaftsteuer/is], ['est', /Bescheid.{0,40}Einkommensteuer/is], ['gewst', /Gewerbesteuer\S*\s?(?:und \S*)?bescheid|Bescheid.{0,40}Gewerbesteuer/is],
]

/** "Bruttoarbeitslohn 30.650 102.106": the words, then one amount or one for each spouse and their sum. */
function amountsOf(rows: Row[]): ReadAmount[] {
  let heading = ''
  return rows.flatMap((r) => {
    const m = r.text.match(/^(?:- )?(\D{3,200}?|Freibetrag für das am [\d.]+ geborene Kind)[.:\s]*((?:\s-?\d[\d.]*(?:,\d{2})?)+)\s*(?:€|EUR|Euro)?$/)
    if (!m) {
      if (/^(Einkünfte aus|Sonstige Einkünfte)/.test(r.text) && r.text.length < 70) heading = r.text
      return []
    }
    // "60 000": a gap among the thousands, or one amount for each spouse.
    if (r.spoiled || r.cells.some((c) => /(?<![\d.,])\d{1,3} \d{3}(?![\d.])/.test(c))) return []
    const values = m[2]!.trim().split(/\s+/).map(toCents)
    if (values.some((v) => v === null) || /Seite|Steuernummer|Datum|Telefon|IBAN/.test(m[1]!)) return []
    const numbers = values as Cents[]
    const label = m[1] === 'Einkünfte' && heading ? heading : m[1]!
    const both = numbers.length === 3 && numbers[2] === numbers[0]! + numbers[1]! ? numbers.slice(0, 2) : numbers.length === 2 ? numbers : null
    // The same figure twice is an amount carried into the column of the sums.
    const carried = numbers.length === 2 && Math.abs(numbers[0]!) === Math.abs(numbers[1]!)
    return [{ label, amount: both && !carried ? sum(both) : numbers.at(-1)!, ...(both && { columns: both }) }]
  })
}

const owed = /bitte (?:zahlen|überweisen|entrichten) sie|noch (?:zu )?(?:zahlen|entrichten|leisten|offen)|zu ?wenig (?:gezahlt|entrichtet|getilgt)|zu zahlen(?:der betrag| sind)|nachzahlung(?!szins)|abschlusszahlung|restbetrag/i
const back = /erstattungsbetrag|zu erstatten|(?:wird|werden) erstattet|erstattung(?!szins|en)|zu ?viel (?:gezahlt|entrichtet|getilgt)|guthaben|überzahl/i
const paidAlready = /getilgt|gezahlt|entrichtet|^(?:abzug )?vom lohn|abzug vom|lohnsteuer|kapitalertragst|anzurechn|angerechnet|vorauszahlung|^(?:ab|abzüglich)\b|^- /i
const fixing = /^(?:es |hiermit )?(?:werden |wird )?festgesetzt(?: werden| wird)?(?=\s|:|$)(?! am)/i

/** Every way the figures of a row can add up: all columns, the last one as their total, or the others beside a total of two tables. */
const totalsOf = (amounts: Cents[]): Cents[] => {
  const all = sum(amounts)
  const rest = all - amounts.at(-1)!
  return amounts.length < 2 ? [all] : amounts.length > 2 && rest === amounts.at(-1) ? [rest] : [...new Set([all, amounts.at(-1)!, rest])]
}

interface Settled {
  payable: Cents | null
  credited: Cents | null
  doubt: string[]
  /** The rows that say what is left, with every amount they can stand for. */
  said: { text: string; values: Cents[] }[]
}
/** What is left to pay (negative: refund) and what was paid before. They count only when they make up the tax together; otherwise the rows are named. */
function settle(rows: Row[], tables: number[], tax: 'est' | 'kst' | 'gewst' | null, fixed: Cents | null): Settled {
  const from = tables[0] ?? -1
  /** Names above the only table also say what the columns below it are. */
  const valuesOf = (row: Row, i: number) => {
    const read = tables.length === 1 && row === rows[i] ? surely(rows, i, tax, { below: from }) : null
    return read ? [read.total ?? sum(Object.values(read))] : totalsOf(row.amounts)
  }
  const found: { row: Row; at: number; values: Cents[] }[] = []
  const doubt = new Set<string>()
  rows.forEach((row, i) => {
    const sign = owed.test(row.text) ? 1 : back.test(row.text) ? -1 : 0
    if (!sign || /vorauszahl|zinsen|voraussichtlich/i.test(row.text)) return
    // The amount may stand alone below the words.
    const next = rows[i + 1]
    const own = row.amounts.length || row.spoiled || !next || /\p{L}/u.test(next.text.replace(/€|EUR|Euro/g, '')) ? row : { ...next, text: `${row.text} ${next.text}` }
    if (own.spoiled || (!own.amounts.length && /(?:^|\s)\d[\d.]*\s?(?:€|EUR|Euro)$/.test(own.text))) doubt.add(own.text)
    else if (own.amounts.length) found.push({ row: own, at: i, values: valuesOf(own, i).map((v) => sign * Math.abs(v)) })
  })
  const nothing = { payable: null, credited: null, said: found.map((f) => ({ text: f.row.text, values: f.values })) }
  if (doubt.size || !found.length) return { ...nothing, doubt: [...doubt] }
  const paid = rows.slice(from + 1).filter((r, n) => r.amounts.length && !fixing.test(r.text) && paidAlready.test(r.text) && !found.some((f) => f.at === from + 1 + n) && from + 1 + n < found.at(-1)!.at)
  /** All sums the rows with payments can stand for. */
  const credits = paid.reduce<Set<Cents>>((sums, r) => new Set([...sums].flatMap((s) => valuesOf(r, rows.indexOf(r)).map((v) => s + Math.abs(v))).slice(0, 5000)), new Set([0]))
  const fits = (left: Cents) => fixed === null || (paid.length ? !paid.some((r) => r.spoiled) && credits.has(fixed - left) : fixed - left >= 0)
  const likely = new Set(found.filter((f) => f.values.length === 1).flatMap((f) => f.values))
  const possible = [...(likely.size ? likely : new Set(found.flatMap((f) => f.values)))]
  // Every row has to allow the amount, whichever way its columns are meant.
  const left = possible.filter((v) => found.every((f) => f.values.includes(v)) && (likely.size || paid.length) && fits(v))
  if (left.length !== 1) return { ...nothing, doubt: [...paid.map((r) => r.text), ...found.map((f) => f.row.text)] }
  return { ...nothing, payable: left[0]!, credited: fixed === null ? null : fixed - left[0]!, doubt: [] }
}

const numberAt = /(?:^|\s)(-?\d{1,3}(?:\.\d{3})*(?:,\d{2})?|-?\d+(?:,\d{2})?)\s*(?:€|EUR|Euro)?$/

/** Reads the text of a tax assessment. Everything it does not find or that is in doubt stays null and is typed in. `trade`: figures a town put into the PDF. */
export function readAssessmentText(text: string, { trade, year: wanted }: { trade?: TradeNotice; year?: number } = {}): ReadAssessment {
  const rows = rowsOf(text)
  const all = rows.map((r) => r.text).join('\n')
  // The title goes first: the explanations of a notice name other notices.
  const at = rows.findIndex((r) => /bescheid/i.test(r.text) && r.text.length < 120)
  const title = rows.slice(Math.max(0, at), Math.max(0, at) + 4).map((r) => r.text).join('\n')
  const kind = (kinds.find(([, r]) => r.test(title)) ?? kinds.find(([, r]) => r.test(all)))?.[0] ?? null
  const tax = kind === 'est' || kind === 'kst' ? kind : kind === 'gewst' || kind === 'gewstm' ? 'gewst' : null
  const loss = kind === 'vest' || kind === 'vkst' || kind === 'vgewst'
  const plain = rows.filter((r) => !/vorauszahl/i.test(r.text)).map((r) => r.text).join('\n')
  const year = (loss ? all.match(/\bzum \d{1,2}\.\s?\d{1,2}\.\s?(20\d\d)/)?.[1] : undefined) ?? all.match(/Bescheid\s+(?:für|über)[^\n]{0,60}?(20\d\d)/i)?.[1] ?? plain.match(/(?:für|Kalenderjahr|Veranlagungszeitraum|Erhebungszeitraum)\s+(20\d\d)/i)?.[1]

  /** The taxes stand side by side; what does not fit on the page follows in a second table. */
  const tables = rows.flatMap((r, i) => (fixing.test(r.text) && r.amounts.length ? [i] : []))
  const fixed: Split = {}
  const lost = new Set<string>()
  for (const i of tables) {
    const read = surely(rows, i, tables.length > 1 ? null : tax, { known: fixed.main })
    if (!read || Object.entries(read).some(([part, value]) => (fixed[part as keyof Split] ?? value) !== value)) lost.add(rows[i]!.text)
    else Object.assign(fixed, read)
  }
  // Without a table: "Die Einkommensteuer wird auf 9.120,00 EUR festgesetzt."
  if (!tables.length) {
    for (const r of rows.filter((x) => x.amounts.length && /festgesetzt(?! am)|festgesetzte\b/i.test(x.text) && !/vorauszahl|bisher|bereits|zuletzt|früher|zinsen|zuschläge/i.test(x.text))) {
      const parts = ([['soli', /solidarit/i], ['church', /kirchenst/i], ['main', /einkommenst|körperschaftst|gewerbest|messbetrag/i]] as const).filter(([, words]) => words.test(r.text)).map(([part]) => part)
      const part = parts.length === 1 ? parts[0]! : parts.length === 0 && tax === 'gewst' ? 'main' : null
      if (r.spoiled || r.amounts.length !== 1 || !part || (fixed[part] ?? r.amounts[0]) !== r.amounts[0]) lost.add(r.text)
      else fixed[part] = r.amounts[0]
    }
  }
  const { main = null, soli = null, church = null, interest = null, total } = fixed
  const together = main === null ? null : main + (soli ?? 0) + (church ?? 0) + (interest ?? 0)
  if (total !== undefined && total !== together) for (const i of tables) lost.add(rows[i]!.text)
  const sure = !lost.size
  const settled = settle(rows, tables, tax, sure ? together : null)
  const income = rows.find((r) => /zu versteuerndes Einkommen/i.test(r.text) && numberAt.test(r.text) && !r.spoiled)
  const result: ReadAssessment = {
    kind, year: Number(year) || null, date: dayOf(rows),
    taxNumber: all.match(/\b(\d{2,4}\s?\/\s?\d{3,4}\s?\/\s?\d{3,5})\b/)?.[1]?.replace(/\s/g, '') ?? null, town: kind === 'gewst' ? townIn(rows) : null,
    ...(sure ? { main, soli, church, interest } : { main: null, soli: null, church: null, interest: null }), credited: settled.credited, payable: settled.payable,
    taxable: toCents(income?.text.match(numberAt)?.[1]),
    provisional: /(?:teilweise\s+)?vorläufig(?:\s+gemäß)?/i.test(all) && /§ 165/.test(all),
    reserved: /Vorbehalt der Nachprüfung/i.test(all),
    amounts: amountsOf(rows), account: [], years: [], unclear: [], doubt: [...new Set([...lost, ...settled.doubt])],
  }
  if (kind === 'gewst') return withTrade(result, trade ?? readTrade(text), settled, wanted)
  if (kind === 'est' || kind === 'kst') Object.assign(result, prepaid(rows, kind))
  // A line of the calculation nobody can read must not pass for "as declared".
  const lines = rows.filter((r) => (r.spoiled || r.cells.some((c) => /(?<![\d.,])\d{1,3} \d{3}(?![\d.])/.test(c))) && /^(?:- )?\p{L}[^\d]{4,}/u.test(r.text) && !/Seite|Steuernummer|Telefon|IBAN|Datum|Vorauszahl/i.test(r.text)).map((r) => r.text)
  return { ...result, unclear: [...new Set([...result.unclear, ...lines.filter((l) => !result.doubt.some((d) => d.startsWith(l)))])] }
}
const prepaid = (rows: Row[], tax: 'est' | 'kst') => {
  const { lines, unclear } = readPrepayments(rows, tax)
  return { account: lines, unclear }
}

/** Every amount a town can ask for: what is left of one year or of all, with or without interest, surcharges and the prepayments that come with it. */
function demands({ years, lines }: TradeNotice): Set<Cents> {
  const left = years.flatMap((y) => (y.before === null ? [] : [y.tax - y.before]))
  const more = [...years.map((y) => y.interest ?? 0), ...lines.map((l) => l.amount ?? 0)].filter(Boolean).slice(0, 10)
  return more.reduce((sums, m) => new Set([...sums].flatMap((s) => [s, s + m])), new Set([...left, sum(left)]))
}

/** One year of a trade tax notice; the figures of the town go first. */
function withTrade(read: ReadAssessment, trade: TradeNotice, { said, doubt }: Settled, wanted: number | undefined): ReadAssessment {
  const y = trade.years.find((x) => x.year === wanted) ?? trade.years[0]
  const common = { ...read, date: trade.date ?? read.date, provisional: trade.provisional || read.provisional, reserved: trade.reserved || read.reserved, account: trade.lines.map((l) => ({ ...l, due: l.due ?? trade.date, ...(read.town && { town: read.town }) })), unclear: trade.unclear }
  if (!y) return common.main === null ? { ...common, credited: null, payable: null, doubt: [...new Set([...read.doubt, ...said.map((s) => s.text)])] } : common
  const possible = demands(trade)
  const against = y.before === null ? [] : [...(said.length ? [] : doubt), ...said.filter((s) => !s.values.some((v) => possible.has(v))).map((s) => s.text)]
  const before = against.length ? null : y.before
  return {
    ...common, year: y.year, years: trade.years.map((x) => x.year), main: y.tax, soli: null, church: null, interest: y.interest, credited: before, payable: before === null ? null : y.tax - before,
    doubt: y.before === null ? [...new Set([...doubt, ...said.map((s) => s.text)])] : against,
    amounts: [{ label: 'Steuermessbetrag', amount: y.base }, { label: 'Gewerbesteuer', amount: y.tax }, ...(y.before === null ? [] : [{ label: 'Vorauszahlungen', amount: y.before }])],
  }
}

/** The words of the office for lines we call differently; several of them make up one line. */
const others: [own: string, theirs: RegExp][] = [
  ['haushaltsnahe leistungen und handwerker', /^ermäßigung für (haushaltsnahe|handwerker)/], ['freibeträge für kinder', /^freibetrag für das am/], ['zuwendungen', /^im veranlagungszeitraum abziehbar/],
  ['solidaritätszuschlag', /^festzusetzender solidaritätszuschlag/], ['steuermessbetrag', /^(festzusetzender |festgesetzter )?(gewerbesteuermessbetrag|messbetrag)/], ['außergewöhnliche belastungen', /^summe der außergewöhnlichen belastungen/],
]

/** The reading put into the lines of the comparison, by matching words. Lines that name a person take the column of the first or second spouse. */
export function matchAmounts<T extends { label: string; theirs: Cents }>(lines: T[], amounts: ReadAssessment['amounts']): { lines: T[]; found: number } {
  const plain = (text: string) => text.toLowerCase().replace(/^[^:]{1,30}: /, '').replace(/\(.*?\)/g, '').replace(/[^a-zäöüß ]/g, '').replace(/\s+/g, ' ').trim()
  let found = 0
  const used = new Set<ReadAmount>()
  const people = Map.groupBy(lines, (l) => plain(l.label))
  const result = lines.map((line) => {
    const name = plain(line.label)
    const same = people.get(name)!
    const own = amounts.filter((a) => (same.length > 1 || !used.has(a)) && plain(a.label) === name)
    const more = own.length ? [] : amounts.filter((a) => others.some(([ours, theirs]) => ours === name && theirs.test(plain(a.label))))
    const hit = own[0] ?? (more.length ? { label: line.label, amount: sum(more.map((a) => a.amount)) } : undefined)
    // One amount for two people: the text does not say whose it is.
    if (!hit || (same.length > 1 && hit.columns?.length !== same.length)) return line
    used.add(hit)
    found++
    const value = same.length > 1 ? hit.columns![same.indexOf(line)]! : hit.amount
    // Deductions are printed without a sign.
    return { ...line, theirs: line.theirs < 0 && value > 0 ? -value : value }
  })
  return { lines: result, found }
}
