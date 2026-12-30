import { addDays, diffDays } from '../../dates.ts'

export const moveKinds = { opening: 'Anfangsbestand', birth: 'Geburt', purchase: 'Zukauf', sale: 'Verkauf', slaughter: 'Eigene Schlachtung', loss: 'Verendet', move: 'Umstellung' } as const
export type MoveKind = keyof typeof moveKinds
export interface Move {
  herdId: number
  date: string
  kind: MoveKind
  count: number
  /** Only for `move`: the group the animals go to. */
  toHerdId: number | null
}

const sign: Record<MoveKind, 1 | -1> = { opening: 1, birth: 1, purchase: 1, sale: -1, slaughter: -1, loss: -1, move: -1 }
/** What a line changes in the number of one herd. */
export const effect = (m: Move, herdId: number): number => (m.herdId === herdId ? sign[m.kind] * m.count : 0) + (m.kind === 'move' && m.toHerdId === herdId ? m.count : 0)

/** Animals at the end of a day. */
export const stockOn = (moves: Move[], herdId: number, date: string): number => moves.reduce((n, m) => (m.date <= date ? n + effect(m, herdId) : n), 0)

/** Average number kept, weighted by days. */
export function averageStock(moves: Move[], herdId: number, from: string, to: string): number {
  if (to < from) return 0
  const days = diffDays(from, to) + 1
  let total = stockOn(moves, herdId, addDays(from, -1)) * days
  for (const m of moves) if (m.date >= from && m.date <= to) total += effect(m, herdId) * (diffDays(m.date, to) + 1)
  return total / days
}

export const countOf = (moves: Move[], herdId: number, kinds: MoveKind[], from: string, to: string): number =>
  moves.reduce((n, m) => (m.herdId === herdId && kinds.includes(m.kind) && m.date >= from && m.date <= to ? n + m.count : n), 0)
/** Sold or used on the farm: what counts as produced (R 13.2 Abs. 1 Satz 2 EStR). */
export const producedOf = (moves: Move[], herdId: number, from: string, to: string): number => countOf(moves, herdId, ['sale', 'slaughter'], from, to)
