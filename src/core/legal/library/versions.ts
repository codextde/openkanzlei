import { addDays, formatDate, type IsoDate, makeDate } from '../../dates.ts'
import type { LawNorm } from './law.ts'

export interface Span {
  /** Empty when nobody knows since when the text was in force. */
  validFrom: IsoDate | null
  /** Empty for the text in force. */
  validTo: IsoDate | null
}

/** "1.1.2024 bis 31.12.2025"; `known` is false when the first day is only the one on which the copy was made. */
export function spanText(v: Span & { known: boolean }): string {
  if (v.validFrom && v.validTo) return `${v.known ? '' : 'mindestens '}${formatDate(v.validFrom)} bis ${formatDate(v.validTo)}`
  if (v.validFrom) return `${v.known ? 'seit' : 'mindestens seit'} ${formatDate(v.validFrom)}`
  return v.validTo ? `bis ${formatDate(v.validTo)}` : 'ohne Datum'
}

const dateIn = (text: string, after: RegExp): IsoDate | null => {
  const m = new RegExp(`${after.source}\\s*(\\d{1,2})\\.\\s?(\\d{1,2})\\.\\s?(\\d{4})`).exec(text)
  return m ? makeDate(Number(m[3]), Number(m[2]), Number(m[1])) : null
}
/** The amending law as the ministry names it: "Art. 14 G v. 21.12.2026 I Nr. 408". */
const actOf = (text: string): string | null => /(Art\.?\s*\d+[a-z]*)?[^;]*?\bv\.\s*(\d{1,2}\.\s?\d{1,2}\.\s?\d{4})\s+I\s+(?:Nr\.\s*)?(\d+)/.exec(text.slice(0, 1000))?.slice(1).join('|').replace(/\s/g, '') ?? null

/**
 * When a new text began to apply. The ministry announces changes with their day ("mWv 1.1.2027 noch nicht berücksichtigt"); once the notice is gone and the change stands in `state`,
 * that day is the beginning. Without such a notice only the day we saw the new text is known.
 */
export function beginning(pending: readonly string[], now: { state: string; pending: readonly string[] }, seen: IsoDate): { from: IsoDate; until: IsoDate; known: boolean } {
  const [open, last] = [new Set(now.pending.map(actOf)), actOf(now.state)]
  const done = pending.filter((p) => !open.has(actOf(p))).map((p) => ({ act: actOf(p), from: dateIn(p, /mWv/) })).filter((p): p is { act: string | null; from: IsoDate } => p.from !== null && p.from <= seen)
  const from = done.find((p) => p.act !== null && p.act === last)?.from ?? null
  if (!from) return { from: seen, until: addDays(seen, -1), known: false }
  // Several changes in one go: the text between the first and the last was never here.
  return { from, until: addDays(done.map((p) => p.from).sort()[0]!, -1), known: true }
}

/** The version in force on a day. `sure` is false when none covers it and the nearest one stands in. */
export function versionAt<T extends Span>(versions: readonly T[], day: IsoDate): { version: T; sure: boolean } | null {
  const inForce = versions.filter((v) => v.validFrom !== null && v.validFrom <= day && (v.validTo === null || v.validTo >= day)).sort((a, b) => (a.validFrom! < b.validFrom! ? 1 : -1))[0]
  if (inForce) return { version: inForce, sure: true }
  // The next later text first: what applied before the first one we have is closer to it than to anything else.
  const byStart = [...versions].sort((a, b) => ((a.validFrom ?? '') < (b.validFrom ?? '') ? -1 : 1))
  const near = byStart.find((v) => (v.validFrom ?? '') > day) ?? byStart.at(-1)
  return near ? { version: near, sure: false } : null
}
export const overlaps = (a: Span, b: Span): boolean => (a.validFrom ?? '') <= (b.validTo ?? '9999') && (b.validFrom ?? '') <= (a.validTo ?? '9999')

export type Change = { path: string; key: string; title: string; kind: 'new' | 'gone' | 'changed' }
type Norm = Pick<LawNorm, 'key' | 'title' | 'text'> & { path: string }
const same = (a: Norm, b: Norm) => a.title === b.title && a.text === b.text
/** Which paragraphs differ, in the order of the newer text; those that are gone at the end. */
export function changesBetween(before: readonly Norm[], after: readonly Norm[]): Change[] {
  const old = Map.groupBy(before, (n) => n.path)
  const list: Change[] = []
  for (const n of after) {
    const known = old.get(n.path)?.shift()
    if (!known || !same(known, n)) list.push({ path: n.path, key: n.key, title: n.title || (known?.title ?? ''), kind: known ? 'changed' : 'new' })
  }
  return [...list, ...[...old.values()].flat().map((n): Change => ({ path: n.path, key: n.key, title: n.title, kind: 'gone' }))]
}

export type Piece = { kind: 'same' | 'new' | 'gone'; text: string }
export type DiffLine = { kind: 'same' | 'new' | 'gone'; text: string } | { kind: 'changed'; pieces: Piece[] }

/** Longest common subsequence as a list of steps. Costs the product of both lengths; what is too long, or comes when `budget` is spent, counts as replaced. */
function steps<T>(a: readonly T[], b: readonly T[], budget: { cells: number }): { kind: Piece['kind']; at: number }[] {
  let [start, end] = [0, 0]
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const [n, m] = [a.length - start - end, b.length - start - end]
  let middle: { kind: Piece['kind']; at: number }[] = []
  if (n * m > Math.min(4_000_000, budget.cells)) middle = [...Array.from({ length: n }, (_, i) => ({ kind: 'gone' as const, at: start + i })), ...Array.from({ length: m }, (_, i) => ({ kind: 'new' as const, at: start + i }))]
  else {
    budget.cells -= n * m
    const width = m + 1
    const table = new Uint32Array((n + 1) * width)
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) table[i * width + j] = a[start + i] === b[start + j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!)
    let [i, j] = [0, 0]
    while (i < n || j < m) {
      if (i < n && j < m && a[start + i] === b[start + j]) (middle.push({ kind: 'same', at: start + j++ }), i++)
      else if (i < n && (j === m || table[(i + 1) * width + j]! >= table[i * width + j + 1]!)) middle.push({ kind: 'gone', at: start + i++ })
      else middle.push({ kind: 'new', at: start + j++ })
    }
  }
  return [...Array.from({ length: start }, (_, i) => ({ kind: 'same' as const, at: i })), ...middle, ...Array.from({ length: end }, (_, i) => ({ kind: 'same' as const, at: b.length - end + i }))]
}
const wordsOf = (line: string) => line.match(/\s+|[^\s]+/g) ?? []
function pieces(before: string, after: string, budget: { cells: number }): Piece[] {
  const [a, b] = [wordsOf(before), wordsOf(after)]
  const list: Piece[] = []
  for (const s of steps(a, b, budget)) {
    const text = (s.kind === 'gone' ? a : b)[s.at]!
    const last = list.at(-1)
    if (last?.kind === s.kind) last.text += text
    else list.push({ kind: s.kind, text })
  }
  return list
}
/** Two wordings line by line; lines that take each other's place are compared word by word. */
export function compareText(before: string, after: string): DiffLine[] {
  const [a, b] = [before ? before.split('\n') : [], after ? after.split('\n') : []]
  const lines: DiffLine[] = []
  let [gone, added]: [string[], string[]] = [[], []]
  const budget = { cells: 20_000_000 }
  const perPair = 1000
  const flush = () => {
    const pairs = Math.min(gone.length, added.length, Math.max(0, Math.floor(budget.cells / perPair)))
    budget.cells -= pairs * perPair
    for (let n = 0; n < pairs; n++) {
      const parts = pieces(gone[n]!, added[n]!, budget)
      const kept = parts.filter((p) => p.kind === 'same').reduce((sum, p) => sum + p.text.trim().length, 0)
      // Two lines with nothing in common are no changed line.
      if (kept * 4 < Math.min(gone[n]!.length, added[n]!.length)) lines.push({ kind: 'gone', text: gone[n]! }, { kind: 'new', text: added[n]! })
      else lines.push({ kind: 'changed', pieces: parts })
    }
    for (const text of gone.slice(pairs)) lines.push({ kind: 'gone', text })
    for (const text of added.slice(pairs)) lines.push({ kind: 'new', text })
    ;[gone, added] = [[], []]
  }
  for (const s of steps(a, b, budget)) {
    if (s.kind === 'gone') gone.push(a[s.at]!)
    else if (s.kind === 'new') added.push(b[s.at]!)
    else (flush(), lines.push({ kind: 'same', text: b[s.at]! }))
  }
  flush()
  return lines
}
