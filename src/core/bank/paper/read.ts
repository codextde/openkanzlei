import type { IsoDate } from '../../dates.ts'
import { emptyLine, type Statement, type StatementLine } from '../statement.ts'
import { check, ends } from './check.ts'
import { datesOf, periodOf } from './days.ts'
import { detailsOf } from './details.ts'
import { accountsIn, currenciesOf, type OwnAccount, ownerOf, sameAccount } from './owner.ts'
import { type Entry, type Read, readRows } from './rows.ts'
import type { PaperRow } from './tokens.ts'

/** A statement read off paper. It is clear only when every part of it was understood; everything else is said here. */
export interface PaperStatement {
  /** Without an IBAN a person has to say which account it belongs to; without a currency too. */
  statement: Statement
  /** For every line why somebody should look at it, or null. */
  doubts: (string | null)[]
  /** What does not agree between balances and lines. */
  problem: string | null
  /** What else is not certain about the statement as a whole. */
  unclear: string[]
}
interface Known {
  /** For papers without any year. */
  today: IsoDate
  /** Our own accounts. */
  accounts?: OwnAccount[]
}
export const isClear = (p: PaperStatement): boolean => p.problem === null && p.unclear.length === 0 && !p.doubts.some(Boolean)

/** A page may be a statement of its own: where one ends and the next begins, also for another account. */
function parts({ entries, balances, booked, heads }: Read, rows: PaperRow[]): { from: number; to: number }[] {
  const money = [...entries.map((e) => ({ row: e.row, kind: 'entry' as const, cents: 0 })), ...balances.map((b) => ({ row: b.row, kind: b.kind, cents: b.amount.cents }))].sort((a, b) => a.row - b.row)
  const cuts = [0]
  const named = (a: number, b: number) => rows.slice(a, b).flatMap((r, i) => (booked.has(a + i) ? [] : accountsIn(r.text).map((account) => ({ account, row: a + i }))))
  let mine = named(0, (money[0]?.row ?? 0) + 1).map((n) => n.account)
  let start = 0
  for (const [n, q] of money.entries()) {
    const p = money[n - 1]
    if (!p) continue
    const between = named(p.row + 1, q.row + 1)
    const last = between.at(-1)
    const page = rows[q.row]!.page
    const other = last !== undefined && mine.length > 0 && !mine.some((m) => sameAccount(m, last.account))
    const ended = p.kind === 'closing' || p.kind === 'named'
    const begins = q.kind === 'opening' || q.kind === 'named'
    // The head of another account: above the old balance, or on a new page above the words of the columns.
    const changed = other && ((ended && begins) || (rows[p.row]!.page !== page && rows[last.row]!.page === page && q.kind !== 'carry' && (begins || [...heads].some((h) => h > last.row && h < q.row))))
    const next = ended && begins && rows[p.row]!.page !== page && rows.slice(p.row + 1, q.row + 1).some((r) => r.page === page && /auszug|statement/i.test(r.text))
    if (!changed && !next && !(q.kind === 'opening' && again(money.slice(start, n), money.slice(n)))) continue
    const top = rows.findIndex((r) => r.page === page)
    cuts.push(Math.max(p.row + 1, top))
    start = n
    mine = named(cuts.at(-1)!, q.row + 1).map((x) => x.account)
  }
  return cuts.map((from, i) => ({ from, to: cuts[i + 1] ?? rows.length }))
}
type Money = { kind: string; cents: number }[]
/** Whether an old balance begins another statement, or only stands in a box that every page repeats. */
function again(before: Money, rest: Money): boolean {
  const [opening, closing] = [before.find((m) => m.kind === 'opening'), before.findLast((m) => m.kind === 'closing')]
  if (!opening || !closing) return false
  const end = rest.findIndex((m) => m.kind === 'closing')
  if (rest[0]!.cents !== opening.cents || (end >= 0 && rest[end]!.cents !== closing.cents)) return true
  const booked = (list: Money) => list.some((m) => m.kind === 'entry')
  return booked(before.slice(before.indexOf(opening), before.indexOf(closing))) && booked(rest.slice(0, Math.max(end, 0)))
}

const numbered = /(?:auszugs?|statement)[-\s]*(?:nr|nummer|no)?\.?\s*[:.]?\s*(?:nr\.?\s*)?(\d{1,5})(?!\d*\.)(?:\s*\/\s*(\d{4}))?|(?:auszugs?)[-\s]*(?:nr|nummer)?\.?\s*:?\s*(20\d\d)\s*\/\s*(\d{1,5})/i
const most = 8
const short = (list: string[]) => (list.length > most ? [...list.slice(0, most), `Und ${list.length - most} weitere Stellen.`] : list)

/** Reads the statements on a paper, from any bank: nothing is known but how statements look. Empty when it is none. */
export function readPaper(rows: PaperRow[], known: Known): PaperStatement[] {
  const read = readRows(rows)
  const found: PaperStatement[] = []
  const loose: string[] = []
  for (const { from, to } of parts(read, rows)) {
    const inside = <T extends { row: number }>(list: T[]) => list.filter((x) => x.row >= from && x.row < to)
    const part = { rows, from, to, entries: inside(read.entries), balances: inside(read.balances), left: inside(read.left), booked: read.booked, heads: read.heads }
    const one = statementIn(part, known)
    // Pages that are no statement: what stands there belongs to the one before, as a question.
    if (Array.isArray(one)) loose.push(...one)
    else found.push({ ...one, unclear: [...loose.splice(0), ...one.unclear] })
    if (Array.isArray(one) && found.length) found.at(-1)!.unclear.push(...loose.splice(0))
  }
  for (const p of found) p.unclear = short(p.unclear)
  return found
}

type Part = Read & { rows: PaperRow[]; from: number; to: number }
const quoted = (text: string) => `„${text.replace(/\s+/g, ' ').slice(0, 120)}“`
const textOf = (e: Entry, rows: PaperRow[]) => quoted(`${rows[e.row]!.text}${e.texts.length > 1 ? ` ${e.texts.slice(1).join(' ')}` : ''}`)

/** One statement, or what stands there when it is none. */
function statementIn({ rows, from, to, entries, balances, left, booked, heads }: Part, known: Known): PaperStatement | string[] {
  const [first, last] = ends(balances, entries)
  const booking = entries.filter((e) => e.amount!.cents !== 0)
  // Above the old and below the new balance come notes on interest and limits; with both balances on top come the bookings.
  const [low, high] = first && last ? [Math.min(first.row, last.row), Math.max(first.row, last.row)] : [0, 0]
  const between = booking.filter((e) => e.row > low && e.row < high)
  const taken = between.length ? between : booking
  const outside = taken === booking ? [] : booking.filter((e) => e.row <= low || e.row >= high)
  const page = (row: number) => (rows.at(-1)!.page > rows[0]!.page ? ` (Seite ${rows[row]!.page - rows[0]!.page + 1})` : '')
  const top = Math.min(...[...taken, ...balances].map((x) => x.row), to)
  const bottom = Math.max(...[...taken, ...balances].map((x) => x.row), from)
  const closed = last !== null && last.row >= bottom
  const unplaced = [
    ...outside.map((e) => ({ row: e.row, text: `Außerhalb der Bestände steht noch ein Umsatz, er ist nicht übernommen: ${textOf(e, rows)}${page(e.row)}` })),
    ...left.filter((l) => !l.booking || (l.row > top && (!closed || l.row < bottom))).map((l) => ({ row: l.row, text: l.booking ? `Zu dieser Zeile ist kein Betrag zu lesen: ${quoted(l.text)}${page(l.row)}` : `Dieser Betrag ist nicht zuzuordnen: ${quoted(l.text)}${page(l.row)}` })),
  ].sort((a, b) => a.row - b.row).map((l) => l.text)
  if (!taken.length && !(first && last)) return unplaced

  const part = rows.slice(from, to)
  const free = part.map((r, i) => ({ row: from + i, text: r.text })).filter((r) => !booked.has(r.row))
  const head = rows.slice(from, taken[0]?.row ?? Math.min(bottom + 2, to)).filter((_, i) => !booked.has(from + i))
  const foot = rows.slice(bottom + 1, to).filter((_, i) => !booked.has(bottom + 1 + i))
  const title = head.map((r) => r.text.replace(/\s+/g, ' ')).join('\n')
  const [, plain, inYear, yearFirst, behind] = numbered.exec(title) ?? []
  const period = periodOf(head, [first, last], Number(inYear ?? yearFirst) || null, known.today)
  const days = datesOf(taken, period)
  const checked = check(taken, balances, [first, last], days.newestFirst)
  // A table with days and amounts alone may be any list.
  if (!balances.length && checked.problem && !/auszug|umsätze|umsatz|kontobewegung|transaktion|statement/i.test(part.map((r) => r.text).join(' '))) return [...taken.map((e) => `Dieser Betrag ist nicht zuzuordnen: ${textOf(e, rows)}${page(e.row)}`), ...unplaced]

  const owner = ownerOf(head, foot, known.accounts ?? [])
  const strange = strangers(free.filter((r) => r.row > top && r.row < bottom), [...heads, ...balances.map((b) => b.row)], [owner.iban, owner.account].filter((a) => a !== null), known).map((s) => `Zwischen den Umsätzen steht ein anderes Konto: ${s.account}${page(s.row)}.`)
  const printed = currenciesOf(head, [...[...heads].filter((h) => h >= from && h < to), ...balances.map((b) => b.row)].map((h) => rows[h]!), free, [...taken.flatMap((e) => [e.amount!, ...(e.saldo ? [e.saldo] : [])]), ...balances.map((b) => b.amount)].map((a) => a.currency))
  const here = (known.accounts ?? []).filter((a) => a.iban !== null && a.iban === owner.iban)
  const [currency, money, iban] = ((): [string, string[], string | null] => {
    if (printed.length === 1) return [printed[0]!, [], owner.iban]
    if (printed.length > 1) return [here.find((a) => printed.includes(a.currency))?.currency ?? printed[0]!, [`Der Auszug nennt ${printed.join(' und ')}. Bitte das Konto prüfen.`], owner.iban]
    if (here.length > 1) return ['', ['Der Auszug nennt keine Währung, und zu dieser IBAN gibt es mehrere Konten. Bitte das richtige wählen.'], null]
    const [only] = here
    return [only?.currency ?? (owner.iban ? 'EUR' : ''), [only || owner.iban ? `Der Auszug nennt keine Währung. Angenommen ist ${only?.currency ?? 'EUR'}.` : 'Der Auszug nennt keine Währung.'], owner.iban]
  })()

  const lines = checked.kept.map((i, n): StatementLine => ({ ...emptyLine, parts: [], ...detailsOf(taken[i]!.texts, owner.iban), date: days.dates[i]![0], valueDate: days.dates[i]![1], amount: checked.amounts[n]! }))
  const doubts = checked.kept.map((i, n) => [checked.doubts[n], days.doubts[i]].filter(Boolean).join(' ') || null)
  if (days.newestFirst) lines.reverse(), doubts.reverse()
  const sorted = lines.map((l) => l.date).sort()
  return {
    statement: {
      format: 'pdf', iban, bic: null, account: owner.account, currency, number: (behind ?? plain)?.replace(/^0+(?=\d)/, '') ?? null,
      from: period.from ?? sorted[0] ?? null, to: period.to ?? sorted.at(-1) ?? null, opening: checked.opening, closing: checked.closing, lines, pending: 0,
    },
    doubts, problem: checked.problem, unclear: [...owner.unclear, ...money, ...period.unclear, ...checked.unclear, ...strange, ...unplaced],
  }
}

/** Another account in the middle of the bookings: ours, or in the head of a page. The account of a partner stands with its booking. */
function strangers(free: { row: number; text: string }[], marks: number[], mine: string[], known: Known): { row: number; account: string }[] {
  const named = free.flatMap((r) => accountsIn(r.text).map((account) => ({ row: r.row, account })))
  const own = (account: string) => known.accounts?.some((a) => a.iban !== null && sameAccount(a.iban, account))
  return named.filter((n, i) => {
    if (mine.some((m) => sameAccount(m, n.account))) return false
    // Small print of one page, and the next one begins with the right account again.
    const next = named.slice(i + 1).find((o) => mine.some((m) => sameAccount(m, o.account)))
    const heading = marks.some((m) => m >= n.row && m - n.row < 12)
    return (own(n.account) || heading) && !(next && !marks.some((m) => m > n.row && m < next.row))
  })
}
