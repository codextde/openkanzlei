import type { Cents } from '../money.ts'
import { allocate, round, sum } from '../money.ts'
import type { Positions } from './consolidation.ts'

/** How a company comes into the group accounts (§§ 290, 296, 310 to 312 HGB, read on 29 December 2026 at gesetze-im-internet.de). */
export const methods = { full: 'Voll', proportional: 'Quotal', equity: 'At equity', cost: 'Anschaffungskosten' } as const
export type Method = keyof typeof methods
export const influences = { control: 'beherrscht das Unternehmen', joint: 'führt es gemeinsam mit anderen', significant: 'hat maßgeblichen Einfluss', none: 'hat keinen maßgeblichen Einfluss' } as const
export type Influence = keyof typeof influences

/** More than half gives control (§ 290 Abs. 2 Nr. 1), a fifth is presumed to give influence (§ 311 Abs. 1 Satz 2). Joint control has no share of its own. */
export const suggestInfluence = (share: number): Influence => (share > 50 ? 'control' : share >= 20 ? 'significant' : 'none')
export const methodFor = (influence: Influence): Method => ({ control: 'full', joint: 'proportional', significant: 'equity', none: 'cost' } as const)[influence]

export interface Inclusion {
  share: number
  /** Null when nobody has said yet. */
  influence: Influence | null
  method: Method
  reason: string
}
/** Why method and influence do not go together; such a group has no final accounts. */
export function methodProblem({ influence, method }: Inclusion): string | null {
  if (influence === null) return 'Es ist nicht festgehalten, welchen Einfluss das Mutterunternehmen hat. Voll einbezogen werden nur beherrschte Unternehmen (§ 290 HGB).'
  if (method === 'full' && influence !== 'control') return 'Voll einbezogen, obwohl das Mutterunternehmen es nicht beherrscht. Voll einbezogen werden nur Tochterunternehmen (§ 290 HGB).'
  if (method === 'proportional' && influence !== 'joint') return 'Quotal einbezogen werden nur Unternehmen, die gemeinsam mit anderen geführt werden (§ 310 HGB).'
  if (method === 'equity' && influence === 'none') return 'At equity setzt einen maßgeblichen Einfluss voraus (§ 311 Abs. 1 HGB).'
  return null
}
/** What has to be explained, because it departs from the rule or the law asks for the reason in the notes. */
export function reasonFor({ share, influence, method }: Inclusion): string | null {
  if (influence === null) return null
  if (influence === 'control' && method !== 'full') return 'Warum wird das Tochterunternehmen nicht voll einbezogen (§ 296 HGB)?'
  if (influence === 'control' && share <= 50) return 'Worauf beruht die Beherrschung ohne Mehrheit der Anteile (§ 290 Abs. 2 HGB)?'
  if (influence !== 'control' && share > 50) return 'Warum besteht trotz der Mehrheit der Anteile keine Beherrschung?'
  if (influence === 'joint' && method !== 'cost') return 'Woraus ergibt sich die gemeinsame Führung (§ 310 HGB)?'
  if (influence !== 'none' && method === 'cost') return 'Warum ist die Beteiligung für die Lage des Konzerns von untergeordneter Bedeutung (§ 311 Abs. 2 HGB)?'
  if (influence === 'significant' && share < 20) return 'Woraus ergibt sich der maßgebliche Einfluss unter 20 %?'
  if (influence === 'none' && share >= 20) return 'Was widerlegt den Einfluss, den das Gesetz ab 20 % vermutet (§ 311 Abs. 1 HGB)?'
  return null
}

/** Part of a company that goes into the sums: its share for a joint venture, otherwise all of it. */
export const quotaOf = (m: { method: Method; share: number } | null): number => (m?.method === 'proportional' ? m.share / 100 : 1)

/** Takes a part of a list that adds up to zero; the cents of the rounding go to the profit carried forward. */
export function proportion(p: Positions, quota: number): Positions {
  if (quota === 1) return p
  const result = Object.fromEntries(Object.entries(p).map(([id, amount]) => [id, round(amount * quota)]))
  const rest = round(sum(Object.values(p)) * quota) - sum(Object.values(result))
  return rest ? { ...result, 'passiva.A.IV': (result['passiva.A.IV'] ?? 0) + rest } : result
}
/** Takes a part of each side, so that claim and debt of the same amount stay the same. */
export function proportionBySide(p: Positions, quota: number): Positions {
  if (quota === 1) return p
  const result: Positions = {}
  for (const side of [1, -1]) {
    const rows = Object.entries(p).filter(([, amount]) => amount * side > 0)
    const parts = allocate(round(sum(rows.map(([, amount]) => amount * side)) * quota), rows.map(([, amount]) => amount * side)) as Cents[]
    rows.forEach(([id], i) => (result[id] = side * parts[i]!))
  }
  return result
}
