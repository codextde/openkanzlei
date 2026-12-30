import type { Cents } from '../../money.ts'

/** § 2a Abs. 1 Satz 1 Nr. 1 to 7 EStG, 6b: ships. */
export type LossKind = '1' | '2' | '3' | '4' | '5' | '6a' | '6b' | '6c' | '7'

export interface ThirdCountryIncome {
  state: string
  kind: LossKind
  /** Result of the year; already part of the income elsewhere in the return. */
  income: Cents
  /** Not used in earlier years. */
  before: Cents
  /** Exempt under a treaty: it only counts for the tax rate (§ 32b EStG). */
  exempt?: boolean
}

export interface LossPot {
  person: number
  state: string
  kind: LossKind
  exempt: boolean
  /** Loss of this year that nothing sets off. */
  blocked: Cents
  /** Earlier loss used this year. */
  used: Cents
  left: Cents
}

/** Ships are one pot for all states. */
export const lossKey = (x: { state: string; kind: LossKind; exempt?: boolean }): string => [x.kind, x.kind === '6b' ? '' : x.state.trim().toLowerCase(), x.exempt ? 'exempt' : ''].join('|')

/** § 2a Abs. 1 Satz 1, 3 to 5 EStG: each kind and state on its own; spouses taxed together then help each other (R 2a Abs. 7 EStR). */
export function lossPots(persons: ThirdCountryIncome[][]): LossPot[] {
  const pots = persons.flatMap((list, person) => {
    const own = new Map<string, LossPot & { rest: Cents }>()
    for (const x of list) {
      const key = lossKey(x)
      const pot = own.get(key) ?? { person, state: x.kind === '6b' ? '' : x.state.trim(), kind: x.kind, exempt: Boolean(x.exempt), blocked: 0, used: 0, left: 0, rest: 0 }
      own.set(key, { ...pot, rest: pot.rest + x.income, left: pot.left + x.before })
    }
    for (const pot of own.values()) {
      if (pot.rest < 0) Object.assign(pot, { blocked: -pot.rest, left: pot.left - pot.rest, rest: 0 })
      else use(pot, pot)
    }
    return [...own.values()]
  })
  for (const pot of pots) for (const other of pots) if (other !== pot && lossKey(other) === lossKey(pot)) use(pot, other)
  return pots.map(({ rest: _, ...pot }) => pot)
}

/** Sets the loss of one pot off against the income of another, or its own. */
function use(loss: LossPot & { rest: Cents }, gain: { rest: Cents }): void {
  const amount = Math.min(loss.left, Math.max(0, gain.rest))
  loss.used += amount
  loss.left -= amount
  gain.rest -= amount
}
