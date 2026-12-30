import { type Cents, round, sum } from '../../money.ts'
import { type Farm, type FarmUse, livestock } from './farm.ts'
import { german } from './params.ts'

/** Farm of a partnership or community (§ 158 Abs. 2 Satz 2 BewG) or joint keeping of livestock (§ 160 Abs. 10 BewG, § 13b EStG). */
export const jointKinds = { company: 'Gesellschaft oder Gemeinschaft', livestock: 'Gemeinschaftliche Tierhaltung' } as const
export interface FarmPartner {
  id: string
  name: string
  /** Percent of the company. */
  share: number
  /** Book value of own machines, buildings and animals that serve the farm. */
  goods: Cents
  debts: Cents
  /** Joint livestock: land the member farms himself (m²) and livestock units he has handed over. */
  area: number
  units: number
}
export interface FarmJoint {
  kind: keyof typeof jointKinds
  /** Book value of what belongs to the company beside the land. */
  goods: Cents
  partners: FarmPartner[]
  /** Partner whose part passes, how much of his share in the company and of his own things, percent. */
  mine: string
  given: number
  givenOwn: number
}
export interface Portion { id: string; name: string; value: Cents; given: { business: Cents; homes: Cents[] } }

export const jointDebts = (j: FarmJoint | null | undefined): Cents => sum((j?.partners ?? []).map((p) => p.debts))

/** § 168 Abs. 3 to 6 BewG, R B 168 ErbStR: the business part follows what the minimum value is made of, the homes follow their owners. */
export function splitFarm(j: FarmJoint, farm: { business: Cents; grounds: { owner: string; value: number }[]; stock: number; debts: Cents; homes: { owner: string; value: Cents }[] }): Portion[] {
  const known = (owner: string) => j.partners.some((p) => p.id === owner)
  const goods = j.goods + sum(j.partners.map((p) => p.goods))
  const ground = (owner: string) => sum(farm.grounds.filter((g) => (known(g.owner) ? g.owner : '') === owner).map((g) => g.value))
  // Without figures for the things everything counts as the company's.
  const stock = (part: Cents) => (goods ? (farm.stock * part) / goods : part === j.goods ? farm.stock : 0)
  const parts = j.partners.map((p) => {
    const share = p.share / 100
    return { p, share, joint: (ground('') + stock(j.goods)) * share, own: ground(p.id) + (p.goods ? stock(p.goods) : 0), jointDebts: farm.debts * share }
  })
  const net = sum(parts.map((x) => x.joint + x.own - x.jointDebts - x.p.debts))
  const gross = sum(parts.map((x) => x.joint + x.own))
  // Debts above the assets leave nothing to divide by; then the assets alone decide.
  const [whole, less] = net > 0 ? [net, 1] : [gross, 0]
  const cut = (value: number) => (whole > 0 ? (farm.business * value) / whole : 0)
  return parts.map(({ p, share, ...x }) => {
    const [joint, own] = [cut(x.joint - less * x.jointDebts), cut(x.own - less * p.debts)]
    const [given, givenOwn] = [j.given / 100, j.givenOwn / 100]
    return {
      id: p.id, name: p.name, value: round(joint + own + sum(farm.homes.map((h) => (h.owner === p.id ? h.value : known(h.owner) ? 0 : h.value * share)))),
      given: { business: round(joint * given + own * givenOwn), homes: farm.homes.map((h) => round(h.owner === p.id ? h.value * givenOwn : known(h.owner) ? 0 : h.value * share * given)) },
    }
  })
}

/** § 13b Abs. 1 Satz 1 Nr. 2, Abs. 3 EStG: the animals may exceed neither the units handed over nor what the land of all members allows. */
export function livestockLimits(j: FarmJoint, animals: Farm['animals'], uses: FarmUse[]): string[] {
  const own = sum(uses.filter((u) => u.group === 'agriculture').map((u) => u.worked))
  const { units, limit } = livestock(animals, (own + sum(j.partners.map((p) => p.area))) / 10_000)
  const handed = sum(j.partners.map((p) => p.units))
  const over = [...(units > handed ? [`${german(handed)} übertragene Vieheinheiten`] : []), ...(units > limit ? [`${german(limit)} Vieheinheiten nach der Fläche aller Mitglieder`] : [])]
  return [
    ...(over.length ? [`${german(units)} Vieheinheiten überschreiten ${over.join(' und ')}. Dann ist die Tierhaltung ein Gewerbebetrieb (§ 13b Abs. 1 Satz 1 Nr. 2 EStG).`] : animals.length ? [`${german(units)} Vieheinheiten, erlaubt sind ${german(Math.min(handed, limit))} (§ 13b Abs. 1 Satz 1 Nr. 2 EStG).`] : []),
    ...(own ? [] : ['Die Tierhaltung bewirtschaftet keine eigene Fläche. Anlage 14 BewG rechnet je Hektar, deshalb ergibt sich kein Besatzkapital. Bitte den Ansatz mit dem Finanzamt abstimmen.']),
  ]
}
