import { allocate, type Cents, percentOf, sum } from '../../money.ts'
import { type CareType, careTypes, grades } from './care.ts'

/** What a cost centre works for, in percent: care, board and lodging, extra services, investment cost. */
export type Split = [care: number, board: number, extra: number, investment: number]
export interface CareCenter {
  nr: string
  name: string
  /** Centres that work for all; the others belong to one kind of care and one grade. */
  split?: Split
  type?: CareType
  grade?: number
}
const common = (nr: string, name: string, ...split: Split): CareCenter => ({ nr, name, split })
const ward = (group: string, type: CareType, name: string) => grades.map((g): CareCenter => ({ nr: `${group}${g - 1}`, name: `${name}, Pflegegrad ${g}`, type, grade: g }))
/** Annex 5 PBV. The shares are a proposal: what counts is the agreement of the state under § 75 SGB XI. */
export const careCenters: CareCenter[] = [
  common('900', 'Gebäude einschließlich Grundstücke', 0, 0, 0, 100), common('901', 'Außenanlagen', 0, 0, 0, 100), common('902', 'Leitung und Verwaltung', 50, 50, 0, 0), common('903', 'Hilfs- und Nebenbetriebe', 0, 0, 100, 0),
  common('904', 'Ausbildung, Fortbildung', 100, 0, 0, 0), common('905', 'Personaleinrichtungen', 50, 50, 0, 0), common('906', 'Sonstige allgemeine Kosten', 50, 50, 0, 0),
  common('910', 'Wäscherei', 0, 100, 0, 0), common('911', 'Küche', 0, 100, 0, 0), common('912', 'Hol- und Bringedienst', 50, 50, 0, 0), common('913', 'Zentrale Sterilisation', 100, 0, 0, 0), common('914', 'Zentraler Reinigungsdienst', 0, 100, 0, 0),
  common('915', 'Energieversorgung', 50, 50, 0, 0), common('916', 'Sonstige Versorgung', 50, 50, 0, 0),
  ...ward('92', 'ambulant', 'Häusliche Pflegehilfe'), ...ward('93', 'teil', 'Tagespflege'), ...ward('94', 'teil', 'Nachtpflege'), ...ward('95', 'voll', 'Vollstationäre Pflege'), ...ward('96', 'kurz', 'Kurzzeitpflege'),
  { nr: '970', name: 'Zusätzliche Betreuung und Aktivierung (§ 43b SGB XI)' }, { nr: '971', name: 'Entlastungsleistungen (§ 45b SGB XI)' },
]
export const careCenter = (nr: string): CareCenter | undefined => careCenters.find((c) => c.nr === nr)
/** The centres a house needs for its kinds of care; night care only when it is there. */
export const centersFor = (types: CareType[]): CareCenter[] => careCenters.filter((c) => (c.type ? types.includes(c.type) && !c.nr.startsWith('94') : true))

export interface BranchIncome {
  type: CareType
  /** Income of care per grade. */
  grades: Cents[]
  support: Cents
  board: Cents
  extra: Cents
  investment: Cents
}
export interface CareCostInput {
  /** Cost per centre of annex 5; null: booked on no centre, or on one that has no place there. */
  costs: { nr: string | null; amount: Cents }[]
  income: BranchIncome[]
  /** Income without a kind of care of its own, also from dissolving grants. */
  other: Cents
  splits: Partial<Record<string, Split>>
  /** Occupied days per grade in the home, and how much work a day of a grade takes compared to grade 1. */
  days: number[]
  weights: number[]
}
export interface CostObject { key: string; label: string; income: Cents; cost: Cents; result: Cents; days: number | null; incomePerDay: Cents | null; costPerDay: Cents | null }
export interface CareCosts {
  /** Betriebszweige, § 7 Satz 2 PBV. */
  branches: { key: string; label: string; income: Cents; own: Cents; shared: Cents; result: Cents }[]
  /** Kostenträger after annex 6. */
  objects: CostObject[]
  open: Cents
  total: Cents
  problem: 'days' | null
}

const share = (amount: Cents, weights: number[]) => (weights.some((w) => w > 0) ? allocate(amount, weights) : weights.map((_, i) => (i === 0 ? amount : 0)))
export function careCosts(i: CareCostInput): CareCosts {
  const at = (nr: string) => sum(i.costs.filter((c) => c.nr === nr).map((c) => c.amount))
  const shared = careCenters.filter((c) => c.split).map((c) => ({ ...c, split: i.splits[c.nr] ?? c.split!, amount: at(c.nr) }))
  const earned = (b: BranchIncome) => sum(b.grades) + b.support + b.board + b.extra + b.investment
  // § 43b exists only in homes: its cost goes where its surcharges come in.
  const helpers = i.income.filter((b) => b.type !== 'ambulant' && b.support > 0)
  const help = helpers.length ? allocate(at('970'), helpers.map((b) => b.support)) : []
  const own = (type: CareType) => sum(careCenters.filter((c) => c.type === type).map((c) => at(c.nr))) + sum(help.filter((_, n) => helpers[n]!.type === type))
  const types = (Object.keys(careTypes) as CareType[]).map((type) => ({ type, income: sum(i.income.filter((b) => b.type === type).map(earned)), own: own(type) })).filter((t) => t.income || t.own)
  const base = types.some((t) => t.own > 0) ? types.map((t) => Math.max(0, t.own)) : types.map((t) => Math.max(0, t.income))
  const all = sum(shared.map((c) => c.amount))
  const portions = types.length ? share(all, base) : []
  const more = at('971') + (helpers.length ? 0 : at('970'))
  const branches = types.map((t, n) => ({ key: t.type as string, label: careTypes[t.type] as string, income: t.income, own: t.own, shared: portions[n]!, result: t.income - t.own - portions[n]! }))
  if (more || i.other) branches.push({ key: 'more', label: 'Betreuung, Entlastung und Übriges', income: i.other, own: more, shared: 0, result: i.other - more })

  // Annex 6 is for homes. The part of the common cost that belongs to outpatient care stays out.
  const service = types.findIndex((t) => t.type === 'ambulant')
  const left = all - (service < 0 ? 0 : portions[service]!)
  const homes = types.some((t) => t.type !== 'ambulant')
  const pools = [0, 1, 2, 3].map((k) => sum(shared.map((c) => percentOf(c.amount, c.split[k]!))))
  // Rounding and splits below 100 % end up in care, so that nothing gets lost.
  pools[0]! += all - sum(pools)
  const [care, board, extra, investment] = all ? share(left, pools.map((p) => Math.max(0, p))) as [number, number, number, number] : [0, 0, 0, 0]
  const stay = i.income.filter((b) => b.type !== 'ambulant')
  const days = grades.map((_, g) => i.days[g] ?? 0)
  const careParts = share(care, days.map((d, g) => d * (i.weights[g] ?? 1)))
  const boardParts = share(board, days)
  const object = (key: string, label: string, income: Cents, cost: Cents, n: number | null): CostObject => ({ key, label, income, cost, result: income - cost, days: n, incomePerDay: n ? Math.round(income / n) : null, costPerDay: n ? Math.round(cost / n) : null })
  const boardIncome = share(sum(stay.map((b) => b.board)), days)
  const objects = homes
    ? [
        ...grades.flatMap((g) => [
          object(`c${g}`, `Pflegegrad ${g}: Pflegeleistungen`, sum(stay.map((b) => b.grades[g - 1]!)), careParts[g - 1]! + sum(careCenters.filter((c) => c.grade === g && c.type !== 'ambulant').map((c) => at(c.nr))), days[g - 1]!),
          object(`b${g}`, `Pflegegrad ${g}: Unterkunft und Verpflegung`, boardIncome[g - 1]!, boardParts[g - 1]!, days[g - 1]!),
        ]),
        object('support', 'Zusätzliche Betreuung (§ 43b SGB XI)', sum(stay.map((b) => b.support)), at('970'), null),
        object('extra', 'Zusatzleistungen', sum(stay.map((b) => b.extra)), extra, null),
        object('investment', 'Investitionskosten', sum(stay.map((b) => b.investment)), investment, null),
      ].filter((o) => o.income || o.cost || o.days)
    : []
  const open = sum(i.costs.filter((c) => !c.nr || !careCenter(c.nr)).map((c) => c.amount))
  return { branches, objects, open, total: sum(i.costs.map((c) => c.amount)), problem: homes && !days.some((d) => d > 0) ? 'days' : null }
}
