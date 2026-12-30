import type { IsoDate } from '../dates.ts'
import { addDays } from '../dates.ts'
import { rvg } from '../fees/rvg.ts'
import { type Cents, sum } from '../money.ts'
import { type ClaimEntry, claimStatement, type CostKind, type CreditOrder, type OpenDebt, type OpenInterest } from './claim.ts'
import type { TitleKind } from './labels.ts'

export interface InterestRow {
  /** Points above the base rate, otherwise percent. */
  points: boolean
  rate: number
  base: Cents
  from: IsoDate
  to?: IsoDate
  amount?: Cents
}
/** One block of the official statement of claims (Anlage 6 and 7 ZVFV). */
export interface ClaimBlock {
  amount: Cents
  open: Cents
  /** Sums that came with the title. */
  fixedInterest: Cents
  /** Periods that are over and not paid. */
  closed: InterestRow[]
  running: InterestRow[]
}
export interface TitleStatement {
  main: ClaimBlock[]
  /** The debts behind `main`, in the same order. */
  debts: ClaimEntry[]
  order: ClaimBlock | null
  pre: ClaimBlock | null
  assessed: ClaimBlock | null
  /** Costs of earlier enforcement, proved by a list. */
  earlier: Cents
  /** Everything but interest that runs on. */
  total: Cents
}
interface TitledClaim {
  entries: ClaimEntry[]
  creditOrder: CreditOrder
  titleKind: TitleKind
}

const rateOf = (e: ClaimEntry) => (e.interest === 'fixed' ? { points: false, rate: e.rate ?? 0 } : { points: true, rate: e.interest === 'consumer' ? 5 : 9 })
const closedRow = (u: OpenInterest): InterestRow => ({ ...rateOf(u.entry), base: u.base!, from: u.from, to: u.to, amount: u.open })
/** Periods in a row on the same amount become one. */
function joined(rows: InterestRow[]): InterestRow[] {
  const result: InterestRow[] = []
  for (const r of rows) {
    const last = result.at(-1)
    if (last && last.base === r.base && last.rate === r.rate && last.points === r.points && addDays(last.to!, 1) === r.from) Object.assign(last, { to: r.to, amount: last.amount! + r.amount! })
    else result.push({ ...r })
  }
  return result
}

/** What a title still gives, sorted the way the official forms ask for it. */
export function titleStatement(claim: TitledClaim, on: IsoDate): TitleStatement {
  const s = claimStatement(claim.entries, on, claim.creditOrder)
  const past = s.unpaid.filter((u) => !u.running)
  const block = (debts: OpenDebt[], fixedInterest = 0): ClaimBlock | null => {
    const rows = debts.map((d) => ({ d, closed: joined(past.filter((u) => u.base !== null && u.entry.id === d.entry.id).map(closedRow)) }))
    const open = sum(debts.map((d) => d.open))
    if (!open && !fixedInterest && !rows.some((r) => r.closed.length)) return null
    return {
      amount: sum(debts.map((d) => d.entry.amount)), open, fixedInterest, closed: rows.flatMap((r) => r.closed),
      running: debts.filter((d) => d.open > 0 && d.entry.interest !== 'none').map((d) => ({ ...rateOf(d.entry), base: d.open, from: d.runsFrom })),
    }
  }
  const fixedInterest = sum(past.filter((u) => u.base === null).map((u) => u.open))
  const usual: CostKind = claim.titleKind === 'enforcementOrder' ? 'order' : claim.titleKind === 'costOrder' ? 'assessed' : 'pre'
  const principal = s.debts.filter((d) => d.entry.kind === 'principal')
  const costs = (kind: CostKind) => s.debts.filter((d) => d.entry.kind === 'cost' && (d.entry.costKind ?? usual) === kind)
  const ordered = claim.titleKind === 'costOrder'
  const mains = ordered ? [] : principal.flatMap((d, n) => {
    const b = block([d], n === 0 ? fixedInterest : 0)
    return b ? [{ entry: d.entry, b }] : []
  })
  const main = mains.map((m) => m.b)
  const assessed = block([...(ordered ? principal : []), ...costs('assessed')], ordered ? fixedInterest : 0)
  const [order, pre] = [block(costs('order')), block(costs('pre'))]
  const earlier = sum(costs('enforcement').map((d) => d.open))
  const sumOf = (b: ClaimBlock | null) => (b ? b.open + b.fixedInterest + sum(b.closed.map((r) => r.amount!)) : 0)
  return { main, debts: mains.map((m) => m.entry), order, pre, assessed, earlier, total: sum([...main, order, pre, assessed].map(sumOf)) + earlier }
}

export interface MeasureFee {
  label: string
  /** § 25 RVG */
  value: Cents
  fee: Cents
  post: Cents
  vat: Cents
  total: Cents
}
/** Nr. 2111 KV GKG, as of 1 June 2025. */
export const attachmentCourtFee: Cents = 24_00
/** § 25 Abs. 1 Nr. 4 RVG */
const disclosureMax: Cents = 2_000_00
export const bailiffMeasures = { settlement: 'Gütliche Erledigung', seizure: 'Pfändung', disclosure: 'Vermögensauskunft' } as const
export type BailiffMeasure = keyof typeof bailiffMeasures

function measureFee(label: string, value: Cents, vatPercent: number): MeasureFee {
  const r = rvg({ value: Math.max(1, value), positions: [{ no: 3309 }, { no: 7002 }], vatPercent })
  const of = (no: number) => sum(r.lines.filter((l) => l.no === no).map((l) => l.amount))
  return { label, value, fee: of(3309), post: of(7002), vat: r.vat, total: r.total }
}
/** Seizure and disclosure of assets are separate matters (§ 18 Abs. 1 Nr. 1 and 16 RVG). */
export const bailiffFees = (value: Cents, measures: BailiffMeasure[], vatPercent: number): MeasureFee[] => measures.map((m) => measureFee(bailiffMeasures[m], m === 'disclosure' ? Math.min(value, disclosureMax) : value, vatPercent))
export const attachmentFees = (value: Cents, vatPercent: number) => ({ court: attachmentCourtFee, lawyer: measureFee('Forderungspfändung', value, vatPercent) })
