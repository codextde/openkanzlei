import hgb from '../../data/hgb.json' with { type: 'json' }
import { allocate, type Cents, percentOf, round, sum } from '../money.ts'

/** Amounts per position of §§ 266, 275 HGB, debit minus credit. All positions of a complete set of books add up to zero. */
export type Positions = Record<string, Cents>
export interface PositionInfo {
  id: string
  no: string
  label: string
  level: number
  part: 'aktiva' | 'passiva' | 'guv'
  /** Factor from debit minus credit to the figure in the statement. */
  factor: 1 | -1
  /** Effect of the figure on the total of its parent. */
  sign: 1 | -1
  sum?: string[]
  children: string[]
  parent: string | null
}

interface Raw {
  id: string
  no: string
  label: string
  sign?: number
  davon?: boolean
  sum?: string[]
  legal?: string[]
  children?: Raw[]
}
const data = hgb as unknown as { aktiva: Raw[]; passiva: Raw[]; guvGkv: Raw[] }
/** Rows only a group has: §§ 301 Abs. 3, 307, 308a HGB. */
const extra: Record<string, Raw[]> = {
  'passiva.A': [
    { id: 'passiva.A.WU', no: '', label: 'Eigenkapitaldifferenz aus Währungsumrechnung' },
    { id: 'passiva.A.NB', no: '', label: 'Nicht beherrschende Anteile' },
  ],
}
/** Associated companies: a row of the balance sheet (§ 311 Abs. 1) and one of the income statement (§ 312 Abs. 4 Satz 2). */
const associates: Raw = { id: 'aktiva.A.III.2a', no: '2a.', label: 'Beteiligungen an assoziierten Unternehmen' }
const associatesResult: Raw = { id: 'guv.9b', no: '', label: 'Ergebnis aus assoziierten Unternehmen' }
const following = (list: Raw[], id: string, row: Raw) => list.flatMap((r) => (r.id === id ? [r, row] : [r]))
const afterEquity: Raw = { id: 'passiva.UB', no: '', label: 'Unterschiedsbetrag aus der Kapitalkonsolidierung' }
const minorityRow: Raw = { id: 'guv.nb', no: '', label: 'Nicht beherrschenden Anteilen zustehendes Ergebnis', sign: -1 }
const groupResult: Raw = { id: 'guv.konzern', no: '', label: 'Konzernergebnis des Mutterunternehmens', sign: 1, sum: ['guv.17', 'guv.nb'] }

const rows: PositionInfo[] = []
const noteParent = new Map<string, string>()
function collect(list: Raw[], part: PositionInfo['part'], level: number, parent: string | null) {
  for (const raw of list) {
    if (raw.davon || raw.id === 'guv.verwendung' || raw.id === 'guv.bilanzgewinn') {
      if (raw.davon && parent) noteParent.set(raw.id, parent)
      continue
    }
    const children = [...following(raw.children ?? [], 'aktiva.A.III.2', associates), ...(extra[raw.id] ?? [])]
    const sign = raw.sign === -1 ? -1 : 1
    rows.push({ id: raw.id, no: raw.no, label: raw.label, level, part, factor: part === 'aktiva' ? 1 : part === 'passiva' ? -1 : ((-sign) as 1 | -1), sign, sum: raw.sum?.flatMap((id) => (id === 'guv.9a' ? [id, associatesResult.id] : [id])), children: children.filter((c) => !c.davon).map((c) => c.id), parent })
    collect(children, part, level + 1, raw.id)
  }
}
collect(data.aktiva, 'aktiva', 0, null)
collect([data.passiva[0]!, afterEquity, ...data.passiva.slice(1)], 'passiva', 0, null)
collect([...following(data.guvGkv, 'guv.9a', associatesResult), minorityRow, groupResult], 'guv', 0, null)
export const groupRows = rows
export const positionInfo = (id: string): PositionInfo | undefined => rows.find((r) => r.id === id)
/** Rows that are only a note ("davon") belong to the row above them. */
export const leafOf = (id: string): string => noteParent.get(id) ?? id

export const add = (p: Positions, id: string, amount: Cents): void => {
  if (amount) p[id] = (p[id] ?? 0) + amount
}
const total = (p: Positions, prefix: string) => sum(Object.entries(p).filter(([id]) => id.startsWith(prefix)).map(([, v]) => v))
export const isEquity = (id: string) => id.startsWith('passiva.A.') && id !== 'passiva.A.V'

export interface Rates {
  /** 1 EUR = x units of the currency. */
  closing: number
  average: number
  equity: number
}
/** § 308a HGB: balance sheet at the closing rate, equity at its historical rate, income at the average rate; the rest is a difference in equity. */
export function translate(p: Positions, rates: Rates): Positions {
  const result: Positions = {}
  for (const [id, amount] of Object.entries(p)) add(result, id, round(amount / (isEquity(id) ? rates.equity : id.startsWith('guv') ? rates.average : rates.closing)))
  add(result, 'passiva.A.WU', -sum(Object.values(result)))
  return result
}

export interface Mutual {
  owner: number
  other: number
  /** debts: claims and debts. operating, financial: income and expense. */
  group: 'debts' | 'operating' | 'financial'
  positions: Positions
}
export interface PairCheck {
  group: Mutual['group'] | 'dividends'
  /** Company with the claim or the income. */
  creditor: number
  debtor: number
  claim: Cents
  debt: Cents
  eliminated: Cents
  /** Part of it that the creditor shows as sales. */
  sales: Cents
  difference: Cents
}

/** Takes an amount out of the rows on one side; says how much of it were sales. */
function takeOff(entries: Positions, positions: Positions, amount: Cents, side: 1 | -1): Cents {
  const own = Object.entries(positions).filter(([, v]) => v * side > 0)
  const parts = allocate(amount, own.map(([, v]) => Math.abs(v)))
  own.forEach(([id], i) => add(entries, id, -side * parts[i]!))
  return sum(own.map(([id], i) => (id === 'guv.1' ? parts[i]! : 0)))
}

/** §§ 303, 305 HGB: takes off what both sides show; what only one side shows stays and is listed as a difference. */
export function eliminateMutual(items: Mutual[]): { debts: Positions; income: Positions; checks: PairCheck[] } {
  const debts: Positions = {}
  const income: Positions = {}
  const checks: PairCheck[] = []
  const find = (owner: number, other: number, group: Mutual['group']) => items.find((i) => i.owner === owner && i.other === other && i.group === group)?.positions ?? {}
  const pairs = new Set(items.map((i) => `${i.group}:${Math.min(i.owner, i.other)}:${Math.max(i.owner, i.other)}`))
  for (const pair of pairs) {
    const [group, x, y] = pair.split(':') as [Mutual['group'], string, string]
    // Both directions: each may owe the other something.
    for (const [a, b] of [[Number(x), Number(y)], [Number(y), Number(x)]] as const) {
      const debitSide = group === 'debts' ? 1 : -1
      const own = find(a, b, group)
      const theirs = find(b, a, group)
      const claim = sum(Object.values(own).map((v) => Math.max(0, v * debitSide)))
      const debt = sum(Object.values(theirs).map((v) => Math.max(0, -v * debitSide)))
      if (claim === 0 && debt === 0) continue
      const eliminated = Math.min(claim, debt)
      const target = group === 'debts' ? debts : income
      const sales = takeOff(target, own, eliminated, debitSide)
      takeOff(target, theirs, eliminated, -debitSide as 1 | -1)
      checks.push({ group, creditor: a, debtor: b, claim, debt, eliminated, sales, difference: claim - debt })
    }
  }
  return { debts, income, checks }
}

/** What a subsidiary paid out came from profits the group has shown before: the parent's income is taken back into the profit carried forward. */
export function eliminateDividends(parent: number, income: Cents, paid: { company: number; amount: Cents }[]): { entries: Positions; checks: PairCheck[] } {
  const entries: Positions = {}
  const checks: PairCheck[] = []
  let left = income
  paid.forEach(({ company, amount }, i) => {
    const claim = i === paid.length - 1 ? left : Math.min(left, amount)
    const eliminated = Math.min(claim, amount)
    left -= claim
    add(entries, 'guv.9', eliminated)
    add(entries, 'passiva.A.IV', -eliminated)
    checks.push({ group: 'dividends', creditor: parent, debtor: company, claim, debt: amount, eliminated, sales: 0, difference: claim - amount })
  })
  return { entries, checks }
}

export interface InterimStock {
  /** Position of the goods at the buyer. */
  position: string
  /** Stock from the other company at the price paid. */
  amount: Cents
  /** Seller's profit in percent of that price. */
  margin: number
}
export const interimProfit = (s: InterimStock[]): Cents => sum(s.map((x) => percentOf(x.amount, x.margin)))

/** § 304 HGB: profits on goods that are still in the group, with deferred tax (§ 306 HGB). Last year's profits are realised now. */
export function eliminateInterim(now: InterimStock[], before: InterimStock[], taxRate: number): Positions {
  const e: Positions = {}
  const old = interimProfit(before)
  for (const s of now) add(e, s.position, -percentOf(s.amount, s.margin))
  const change = interimProfit(now) - old
  add(e, 'passiva.A.IV', old - percentOf(old, taxRate))
  add(e, 'guv.5a', change)
  add(e, 'guv.14', percentOf(old, taxRate) - percentOf(interimProfit(now), taxRate))
  add(e, 'aktiva.D', percentOf(interimProfit(now), taxRate))
  return e
}

/** Statement figures of every row: sums of the rows below, the result in the equity, signs as in the statement. */
export function statementFigures(p: Positions): Record<string, Cents> {
  const figures: Record<string, Cents> = {}
  const result = -total(p, 'guv')
  const read = (row: PositionInfo): Cents => {
    const own = row.id === 'passiva.A.V' ? result : row.factor * (p[row.id] ?? 0)
    figures[row.id] = own + sum(row.children.map((id) => {
      const child = positionInfo(id)!
      return child.sign * row.sign * read(child)
    })) || 0
    return figures[row.id]!
  }
  for (const row of rows) if (!row.parent && !row.sum) read(row)
  for (const row of rows) if (row.sum) figures[row.id] = sum(row.sum.map((id) => positionInfo(id)!.sign * (figures[id] ?? 0)))
  return figures
}
