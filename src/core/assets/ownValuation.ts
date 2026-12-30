import type { Asset, BookPlan, Method } from './depreciation.ts'

/** A further valuation a firm defines for a client: it follows the main plan and changes method and life. Shown and printed, never booked. */
export const ownBooks = ['own1', 'own2'] as const
export type OwnBook = (typeof ownBooks)[number]
export interface OwnValuation {
  name: string
  method: 'main' | 'linear' | 'declining'
  /** Falling amounts: basis points of the book value. */
  rate: number | null
  /** The life of the main plan, a fixed one for every asset, or a share of the main one in percent. */
  life: 'main' | 'years' | 'percent'
  value: number | null
}

const monthsOf = (method: Method): number | null => ('months' in method ? method.months : null)

/** Plan of an asset in a valuation of one's own, or null where the main plan stays: land, buildings, holdings, pools and what is written off at once. */
export function ownPlan<P extends Omit<BookPlan, 'takeover'> & { takeover?: { value: number; monthsLeft?: number } }>(v: OwnValuation, type: Asset['type'], main: P): P | null {
  const old = monthsOf(main.method)
  if ((type !== 'movable' && type !== 'intangible' && type !== 'goodwill') || (old === null && !(v.life === 'years' && ['digital', 'electricCar'].includes(main.method.kind)))) return null
  const months = Math.max(1, Math.round(v.life === 'years' ? (v.value ?? 0) * 12 : v.life === 'percent' ? (old! * (v.value ?? 100)) / 100 : old!))
  const kind = v.method === 'main' && main.method.kind === 'declining' ? 'declining' : v.method === 'declining' ? 'declining' : 'linear'
  const rate = v.method === 'declining' ? v.rate : main.method.kind === 'declining' ? main.method.rate : null
  const method: Method = kind === 'declining' ? { kind, months, switch: true, ...(rate ? { rate } : {}) } : { kind, months }
  // Special depreciation and reductions belong to tax law only.
  const { special: _, reduction: __, proof: ___, takeover, ...rest } = main
  const left = takeover?.monthsLeft
  return { ...rest, method, ...(takeover ? { takeover: { value: takeover.value, ...(left === undefined ? {} : { monthsLeft: Math.max(1, v.life === 'years' ? months - ((old ?? left) - left) : Math.round((left * months) / old!)) }) } } : {}) } as P
}
