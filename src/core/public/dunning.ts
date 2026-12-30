import type { Cents } from '../money.ts'
import type { StateProfile } from './state.ts'

/** Reminder fee by state law, on the sum of the claims reminded. `own` is what the municipality set where the law leaves it the choice. */
export function reminderFee(claims: Cents, { fee: rule }: Pick<StateProfile['dunning'], 'fee'>, withPenalty: boolean, own: Cents | null = null): Cents {
  if (rule.kind === 'own') return claims > 0 ? Math.min(Math.max(own ?? 0, rule.min ?? 0), rule.max ?? Infinity) : 0
  if (rule.kind === 'table') return claims > 0 ? rule.steps.find((s) => s.upTo === null || claims <= s.upTo)!.fee : 0
  const base = Math.floor(claims / rule.step) * rule.step
  if (base <= 0) return 0
  const raw = rule.fee + (Math.max(0, base - rule.upTo) * rule.percent) / 100
  const fee = Math.min(rule.round === 'cent' ? Math.round(raw) : rule.round === 'up' ? Math.ceil(raw / 100 - 1e-9) * 100 : Math.floor(raw / 100 + 1e-9) * 100, rule.max ?? Infinity)
  return withPenalty ? Math.min(fee, rule.withPenalty ?? Infinity) : fee
}

export interface Claim {
  id: number
  kind: 'main' | 'cost' | 'interest' | 'surcharge'
  due: string
  open: Cents
}
const order: Claim['kind'][] = ['main', 'cost', 'interest', 'surcharge']
/** § 225 Abs. 2 AO: taxes, costs, interest, late payment penalties; inside a kind the oldest first. */
export function settleOrder(claims: Claim[], amount: Cents): { parts: { id: number; amount: Cents }[]; rest: Cents } {
  let rest = amount
  const parts: { id: number; amount: Cents }[] = []
  for (const c of [...claims].filter((x) => x.open > 0).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.due.localeCompare(b.due) || a.id - b.id)) {
    if (rest <= 0) break
    const part = Math.min(rest, c.open)
    parts.push({ id: c.id, amount: part })
    rest -= part
  }
  return { parts, rest }
}
