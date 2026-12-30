import type { Cents } from '../money.ts'

/** Euro notes and coins in cents, largest first. */
export const notes = [500_00, 200_00, 100_00, 50_00, 20_00, 10_00, 5_00] as const
export const coins = [2_00, 1_00, 50, 20, 10, 5, 2, 1] as const
/** How many of each: { "5000": 3 }. */
export type Pieces = Record<string, number>
export const countPieces = (pieces: Pieces): Cents => [...notes, ...coins].reduce((sum, value) => sum + value * (pieces[value] ?? 0), 0)

/** One part of a cash line: what it was for. Signed like the line, + into the drawer. */
export interface Split {
  /** null: the firm still has to assign an account. */
  account: string | null
  taxKey: string | null
  amount: Cents
  text?: string
}

interface Orderable {
  id: number
  date: string
  amount: Cents
  /** Set when the day is closed. */
  number: number | null
}

/** Closed lines by number; open ones by day, money in before money out, then as entered. */
export const inOrder = <T extends Orderable>(lines: T[]): T[] =>
  [...lines].sort((a, b) => a.date.localeCompare(b.date) || (a.number !== null && b.number !== null ? a.number - b.number : Number(b.amount > 0) - Number(a.amount > 0) || a.id - b.id))

export const withBalance = <T extends Orderable>(lines: T[], opening: Cents): (T & { balance: Cents })[] => {
  let balance = opening
  return inOrder(lines).map((line) => ({ ...line, balance: (balance += line.amount) }))
}

/** First day on which more would have been taken out than was there. A cash drawer cannot hold less than nothing. */
export function firstShortage(lines: Orderable[], opening: Cents): { date: string; balance: Cents } | null {
  const line = withBalance(lines, opening).find((l) => l.balance < 0)
  if (!line) return null
  const day = withBalance(lines, opening).filter((l) => l.date === line.date)
  return { date: line.date, balance: day.at(-1)!.balance }
}

/** Takings of an open drawer (offene Ladenkasse): what is there now, plus what went out, less what was there and what was put in. */
export const takingsFromCount = (day: { counted: Cents; before: Cents; paidOut: Cents; paidIn: Cents }): Cents => day.counted + day.paidOut - day.before - day.paidIn
