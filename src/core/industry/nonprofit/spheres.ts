import { allocate, type Cents, sum } from '../../money.ts'

export const sphereIds = ['ideell', 'vermoegen', 'zweck', 'geschaeft'] as const
export type Sphere = (typeof sphereIds)[number]
export const spheres: Record<Sphere, { label: string; short: string; text: string }> = {
  ideell: { label: 'Ideeller Bereich', short: 'Ideell', text: 'Beiträge, Spenden, Zuschüsse und was die Satzung unmittelbar kostet' },
  vermoegen: { label: 'Vermögensverwaltung', short: 'Vermögen', text: 'Zinsen, langfristige Vermietung und Verpachtung (§ 14 AO)' },
  zweck: { label: 'Zweckbetrieb', short: 'Zweckbetrieb', text: 'Kurse, Sport und Kultur gegen Entgelt (§§ 65 bis 68 AO)' },
  geschaeft: { label: 'Wirtschaftlicher Geschäftsbetrieb', short: 'Geschäftsbetrieb', text: 'Bewirtung, Werbung, gesellige Feste (§ 64 AO)' },
}
export const isSphere = (text: string): text is Sphere => (sphereIds as readonly string[]).includes(text)

/** Percent per sphere, 100 together. */
export type SphereShares = Partial<Record<Sphere, number>>
/** A sphere, or "key:3" for a key that splits. */
export type Target = Sphere | `key:${number}`
export type SphereAmounts = Record<Sphere, Cents>
export const noAmounts = (): SphereAmounts => ({ ideell: 0, vermoegen: 0, zweck: 0, geschaeft: 0 })

export const keyProblem = (shares: SphereShares): string | null => {
  const values = Object.values(shares)
  if (values.some((v) => v < 0)) return 'Ein Anteil darf nicht unter null liegen.'
  const total = Math.round(sum(values) * 100) / 100
  return total === 100 ? null : `Die Anteile ergeben ${String(total).replace('.', ',')} statt 100 Prozent.`
}

/** Splits an amount without losing a cent. */
export function splitBySphere(amount: Cents, target: Target, keys: Map<number, SphereShares>): SphereAmounts {
  if (isSphere(target)) return { ...noAmounts(), [target]: amount }
  const shares = keys.get(Number(target.slice(4))) ?? {}
  const parts = allocate(amount, sphereIds.map((s) => shares[s] ?? 0))
  return Object.fromEntries(sphereIds.map((s, i) => [s, parts[i]!])) as SphereAmounts
}

export interface SphereRule {
  /** What the user said for this entry. */
  entry?: Target | null
  /** Target of the cost centre. */
  center?: Target | null
  account?: Target | null
  /** What the account of the pack stands for. */
  usual?: Target | null
}
export type RuleSource = keyof SphereRule
/** The closest rule wins: the entry itself, then its cost centre, then the account. */
export function targetOf(rule: SphereRule): { target: Target; source: RuleSource } | null {
  for (const source of ['entry', 'center', 'account', 'usual'] as const) if (rule[source]) return { target: rule[source]!, source }
  return null
}
