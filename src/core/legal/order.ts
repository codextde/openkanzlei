import type { IsoDate } from '../dates.ts'
import { type CourtFee, courtFee, type Position, rvg, rvgFee, type RvgLine, type RvgResult } from '../fees/rvg.ts'
import { type Cents, round, sum } from '../money.ts'
import type { ClaimEntry, CreditOrder } from './claim.ts'
import { type InterestRow, titleStatement } from './enforcement.ts'

export interface OpenCost extends ClaimEntry {
  running?: InterestRow
}
/** What a Mahnantrag asks for: the rest after payments, not the sums the claim began with. */
export interface OrderBasis {
  main: { entry: ClaimEntry; open: Cents; running: InterestRow[] }[]
  /** Interest of periods that are over, as one sum. */
  interest: { from: IsoDate; to: IsoDate; amount: Cents } | null
  /** Costs before the application, each with the part that is still open. */
  costs: OpenCost[]
  /** § 43 GKG, § 23 RVG: the debt without interest and costs; only when nothing of it is left, those. */
  value: Cents
  /** Fee Nr. 2300 stands in the claim account, paid or not (§ 15a Abs. 3 RVG): its rate, and the value it was charged on. */
  business: { rate: number; value: Cents } | null
}
/** Costs before the lawsuit by the word in their text. */
export const costTypes: [RegExp, 'MAHNK' | 'AUSK' | 'BKRL' | 'INKB' | 'VV23'][] = [[/inkasso/i, 'INKB'], [/2300|geschäftsgebühr|anwalt/i, 'VV23'], [/rücklast/i, 'BKRL'], [/auskunft|register/i, 'AUSK'], [/mahn/i, 'MAHNK']]
export const costType = (text: string) => costTypes.find(([pattern]) => pattern.test(text))?.[1] ?? 'ANF'

/** The bare fee in "Geschäftsgebühr" as it was charged: without VAT and Nr. 7002 (20 %, at most 20 euros). */
const bareFee = (amount: Cents, vatPercent: number): Cents => {
  const net = round((amount * 100) / (100 + vatPercent))
  return net > 120_00 ? net - 20_00 : round(net / 1.2)
}

export function orderBasis(entries: ClaimEntry[], order: CreditOrder, on: IsoDate, vatPercent: number): OrderBasis {
  const s = titleStatement({ entries, creditOrder: order, titleKind: 'judgment' }, on)
  const main = s.main.map((b, n) => ({ entry: s.debts[n]!, open: b.open, running: b.running }))
  const old = s.main.flatMap((b) => b.closed)
  const amount = sum(old.map((r) => r.amount!)) + sum(s.main.map((b) => b.fixedInterest))
  const isPre = (e: ClaimEntry) => e.kind === 'cost' && (e.costKind ?? 'pre') === 'pre' && e.date <= on
  // Payments settle the oldest costs first; what is left belongs to the newest ones.
  let left = s.pre?.open ?? 0
  const costs = entries.filter(isPre).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).flatMap((e): OpenCost[] => {
    const open = Math.min(left, e.amount)
    left -= open
    return open ? [{ ...e, amount: open, running: s.pre!.running.find((r) => r.base === open) }] : []
  }).reverse()
  const fee = sum(entries.filter((e) => isPre(e) && costType(e.text) === 'VV23').map((e) => bareFee(e.amount, vatPercent)))
  const full = sum(entries.filter((e) => e.kind === 'principal' && e.date <= on).map((e) => e.amount))
  return {
    main: main.filter((m) => m.open > 0), costs, value: sum(main.map((m) => m.open)) || Math.min(full, amount + sum(costs.map((e) => e.amount))),
    interest: amount ? { from: old.map((r) => r.from).sort()[0] ?? s.debts[0]!.date, to: old.map((r) => r.to!).sort().at(-1) ?? on, amount } : null,
    business: fee && full ? { rate: round((fee / rvgFee(full)) * 100) / 100, value: full } : null,
  }
}

/** Nr. 1100 KV GKG, Nr. 3305 and 7002 VV RVG; half of an earlier Geschäftsgebühr comes off (Vorbemerkung 3 Abs. 4 VV RVG). */
export function orderCosts(b: Pick<OrderBasis, 'business' | 'value'>, vatPercent: number): { court: CourtFee; lawyer: RvgResult; credit: Cents } {
  const lawyer = rvg({ value: b.value, positions: [{ no: 3305 }, { no: 7002 }], vatPercent, earlier: b.business ?? undefined })
  return { court: courtFee(b.value, 1100), lawyer, credit: -sum(lawyer.lines.filter((l) => l.amount < 0).map((l) => l.amount)) }
}
/** What the Vollstreckungsbescheid adds: Nr. 3308, and Nr. 7002 only as far as the Mahnbescheid has not used it up; both are one matter. */
export function enforcementOrderCosts(orderValue: Cents, value: Cents, vatPercent: number): RvgLine[] {
  const costs = (positions: Position[]) => rvg({ value: orderValue, positions: [{ no: 3305 }, ...positions, { no: 7002 }], vatPercent: 0 })
  const both = costs([{ no: 3308, value }])
  const post = both.expenses - costs([]).expenses
  const lines = both.lines.flatMap((l) => (l.no === 3308 ? [l] : l.no === 7002 && post ? [{ ...l, amount: post }] : []))
  const vat = round((sum(lines.map((l) => l.amount)) * vatPercent) / 100)
  return vat ? [...lines, { no: 7008, label: `Umsatzsteuer ${vatPercent} %`, law: 'Nr. 7008 VV RVG', amount: vat }] : lines
}
