import { bookAccount, bookAccounts, type BookKind } from '../../../../core/closing/partnerBook.ts'
import type { IsoDate } from '../../../../core/dates.ts'
import type { Drive } from '../../../../core/closing/privateUse.ts'
import { type Cents, sum } from '../../../../core/money.ts'
import type { PartnerEntry, PartnerYear } from '../partnerBooks.ts'

/** What is still owed. With cash accounting income and costs count when they are paid (§ 11 EStG). */
const owed: Record<BookKind, string[]> = { special: ['0600', '3000', '3200'], supplement: ['3000'] }
/** Assets the annexes show; a loan to the partnership and other claims are none of them. */
const shown: Record<BookKind, string[]> = { special: ['0100', '0200', '0300', '0400'], supplement: bookAccounts.supplement.filter((a) => a.side === 'asset').map((a) => a.nr) }
export const depreciationNr = '5000'
export const debtInterestNr = '5100'

export interface Move {
  nr: string
  side: 'income' | 'cost'
  /** The account on the other side. */
  other: string
  /** Income and costs are positive. */
  amount: Cents
  text: string
  carId?: number | null
}
const flowOf = (kind: BookKind, nr: string): Move['side'] | null => {
  const side = bookAccount(kind, nr)?.side
  return side === 'income' || side === 'cost' ? side : null
}

/** Income and costs a partner has received or paid, and the entries this leaves out. */
export function paidMoves(kind: BookKind, book: PartnerYear): { moves: Move[]; unpaid: Cents; settled: Cents } {
  const moves: Move[] = []
  let [unpaid, settled] = [0, 0]
  for (const e of book.entries.filter((x) => !x.opening)) {
    const flows = [{ nr: e.debit, other: e.credit, sign: 1 }, { nr: e.credit, other: e.debit, sign: -1 }].flatMap((x) => (flowOf(kind, x.nr) ? [{ ...x, side: flowOf(kind, x.nr)! }] : []))
    const owes = e.id !== null && [e.debit, e.credit].some((nr) => owed[kind].includes(nr))
    if (owes && flows.length) unpaid += e.amount
    else if (owes && [e.debit, e.credit].some((nr) => bookAccount(kind, nr)?.side === 'capital')) settled += e.amount
    else for (const { nr, other, sign, side } of flows) moves.push({ nr, side, other, amount: (side === 'cost' ? sign : -sign) * e.amount, text: e.text, carId: e.carId })
  }
  return { moves, unpaid, settled }
}
export const resultOf = (moves: Move[]): Cents => sum(moves.map((m) => (m.side === 'income' ? m.amount : -m.amount)))

/** What one asset or added value did in the year. Entries by hand make one part per account. */
export interface Part {
  account: string
  name: string
  /** Cost of what was there at the start of the year. */
  cost: Cents
  opening: Cents
  added: Cents
  written: Cents
  left: Cents
  closing: Cents
  /** Known for a car with private use. */
  drive?: Drive
}

function typedPart(kind: BookKind, book: PartnerYear, account: string): Part {
  const own = book.entries.filter((e) => e.id !== null && !e.opening && (e.debit === account || e.credit === account))
  const total = (test: (e: PartnerEntry, other: string) => boolean) => sum(own.filter((e) => test(e, e.debit === account ? e.credit : e.debit)).map((e) => (e.debit === account ? e.amount : -e.amount)))
  const opening = (book.rows.find((r) => r.nr === account)?.start ?? 0) - sum(book.goods.filter((g) => g.account === account).map((g) => g.year.opening))
  // The annex ER parts by effect on the profit, the annex AVSE by the reason of the change.
  const [added, written, left] = kind === 'supplement'
    ? [total((_, other) => !flowOf(kind, other)), -total((_, other) => Boolean(flowOf(kind, other))), 0]
    : [total((e, other) => e.debit === account && other !== depreciationNr), -total((_, other) => other === depreciationNr), -total((e, other) => e.credit === account && other !== depreciationNr)]
  return { account, name: [...new Set(own.map((e) => e.text).filter(Boolean))].join(', '), cost: opening, opening, added, written, left, closing: opening + added - written - left }
}

/** A gain or loss of the supplementary book without an asset: it comes and goes within the year. */
const loosePart = (m: Move): Part => {
  const amount = m.side === 'cost' ? m.amount : -m.amount
  return { account: '0600', name: m.text, cost: 0, opening: 0, added: amount, written: amount, left: 0, closing: 0 }
}

export const partsOf = (kind: BookKind, book: PartnerYear, start: IsoDate): Part[] =>
  shown[kind].flatMap((account) => [
    ...book.goods.filter((g) => g.account === account).map(({ name, acquired, cost, use, year: y }) => ({ account, name, ...(use ? { drive: use.terms.drive } : {}), cost: acquired < start ? cost : 0, opening: y.opening, added: y.additions, written: y.depreciation, left: y.disposed, closing: y.opening + y.additions - y.depreciation - y.disposed })),
    typedPart(kind, book, account),
  ]).concat(kind === 'supplement' ? paidMoves(kind, book).moves.filter((m) => !shown.supplement.includes(m.other)).map(loosePart) : []).filter((p) => p.cost || p.opening || p.added || p.written || p.left)

export const isCar = (name: string): boolean => /kfz|pkw|lkw|fahrzeug|transporter|kombi|motorrad|anhänger|schlepper|traktor|kleinbus|\bauto\b|elektroauto/i.test(name)
/** Running costs name the car or what it needs. */
export const isCarCost = (text: string): boolean => isCar(text) || /benzin|diesel|tanken|tankstelle|ladestrom|reifen|werkstatt/i.test(text)
export const namesOf = (list: { name: string }[]): string | undefined => [...new Set(list.map((x) => x.name).filter(Boolean))].join(', ') || undefined
