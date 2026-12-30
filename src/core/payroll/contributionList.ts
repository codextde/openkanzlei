import { type Cents, formatEuro } from '../money.ts'
import type { ContributionRow } from './reports.ts'
import type { SvLineYear } from './slip.ts'
import type { SvBranch } from './sv.ts'

/** What the Beitragsabrechnung says about a person (§ 9 Abs. 1 BVV): the bases, both shares of every branch, and what is special about them. */
export interface ContributionDetail {
  /** Contributable pay and the one-time pay in it: health and care, then pension or unemployment. */
  health: { all: Cents; once: Cents }
  pension: { all: Cents; once: Cents }
  branches: Record<SvBranch, { employee: Cents; employer: Cents }>
  marks: string[]
}
export const listedBranches = ['kv', 'kvZusatz', 'pv', 'rv', 'alv', 'u1', 'u2', 'insolvenzgeld', 'pauschsteuer'] as const satisfies readonly SvBranch[]

export function contributionDetail(r: ContributionRow): ContributionDetail {
  const of = (branch: SvBranch) => r.lines.filter((l) => l.branch === branch)
  const sum = (lines: SvLineYear[], pick: (l: SvLineYear) => Cents) => r.sign * lines.reduce((n, l) => n + pick(l), 0)
  const first = (names: SvBranch[]) => names.map(of).find((l) => l.length) ?? []
  const [health, pension] = [first(['kv', 'pv']), first(['rv', 'alv', 'insolvenzgeld'])]
  const base = (lines: SvLineYear[], once: Cents) => ({ all: sum(lines, (l) => l.basis), once: lines.length ? r.sign * once : 0 })
  const alone = pension.filter((l) => l.alone)
  const lower = pension.find((l) => l.basisArbeitnehmer !== l.basis && l.basisArbeitnehmer > 0)
  const earlier = r.lines.find((l) => l.year < Number(r.slip.month.slice(0, 4)))
  const { elsewhere } = r.slip.sv
  return {
    health: base(health, r.once.kv), pension: base(pension, r.once.rvAlv),
    branches: Object.fromEntries(listedBranches.map((b) => [b, { employee: sum(of(b), (l) => l.arbeitnehmer), employer: sum(of(b), (l) => l.arbeitgeber) }])) as ContributionDetail['branches'],
    marks: [
      ...(r.correction ? ['bisher gerechnet'] : []),
      ...(earlier ? [`Einmalzahlung zum Dezember ${earlier.year}`] : []),
      ...(r.midijob ? [`Übergangsbereich${lower ? `, Mitarbeiter aus ${formatEuro(lower.basisArbeitnehmer)}` : ''}`] : []),
      ...(alone.length && !r.lowPay ? [`${alone.some((l) => l.borne) ? 'Für das Land getragen' : 'Betrieb allein'}: aus ${formatEuro(alone.reduce((n, l) => n + l.basis, 0))}`] : []),
      ...(r.lowPay ? ['Geringverdiener, Betrieb trägt alles'] : []),
      ...(elsewhere && elsewhere.rvAlv + elsewhere.kv ? [`Andere Arbeitgeber: KV ${formatEuro(elsewhere.kv)}, RV ${formatEuro(elsewhere.rvAlv)}`] : []),
    ],
  }
}
