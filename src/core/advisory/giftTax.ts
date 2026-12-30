import rules from '../../data/beratung/erbst.json'
import { addMonths, type IsoDate } from '../dates.ts'
import { type Cents, percentOf } from '../money.ts'
import type { BusinessInput } from './businessRelief.ts'
import { ageAt, type Reserved } from './capital.ts'

export const relations = {
  spouse: 'Ehegatte, Lebenspartner', child: 'Kind, Stiefkind', grandchildOfDeceased: 'Enkel, Elternteil verstorben', grandchild: 'Enkel', greatGrandchild: 'Urenkel', parent: 'Eltern, Großeltern',
  sibling: 'Geschwister', nephew: 'Nichte, Neffe', childInLaw: 'Schwiegerkind', parentInLaw: 'Schwiegereltern', divorced: 'Geschiedener Ehegatte', other: 'Andere Person',
} as const
export type Relation = keyof typeof relations
export type TransferKind = 'gift' | 'death'

/** § 15 Abs. 1 ErbStG */
export function taxClass(relation: Relation, kind: TransferKind): 1 | 2 | 3 {
  if (['spouse', 'child', 'grandchildOfDeceased', 'grandchild', 'greatGrandchild'].includes(relation) || (relation === 'parent' && kind === 'death')) return 1
  return relation === 'other' ? 3 : 2
}
/** § 16 Abs. 1 ErbStG in cents */
export function allowance(relation: Relation, kind: TransferKind): Cents {
  const a = rules.allowances
  const euro = relation === 'spouse' ? a.spouse : relation === 'child' ? a.child : relation === 'grandchildOfDeceased' ? a.grandchildOfDeceased : relation === 'grandchild' ? a.grandchild : taxClass(relation, kind) === 1 ? a.otherClass1 : taxClass(relation, kind) === 2 ? a.class2 : a.class3
  return euro * 100
}

/** § 19 ErbStG on a taxable acquisition cut to full 100 euro, with the hardship rule of Abs. 3. */
export function giftTaxRate(taxable: Cents, cls: 1 | 2 | 3): { tax: Cents; rate: number; hardship: boolean } {
  const x = Math.max(0, Math.floor(taxable / 100_00)) * 100
  const at = rules.rates.brackets.findIndex((b) => b[0] === null || x <= b[0]!)
  const rate = rules.rates.brackets[at]![cls]!
  const full = percentOf(x * 100, rate)
  if (at === 0) return { tax: full, rate, hardship: false }
  const [limit, ...before] = rules.rates.brackets[at - 1]!
  const lower = percentOf(limit! * 100, before[cls - 1]!)
  const most = lower + Math.floor(((x - limit!) * 100 * (rate <= 30 ? 2 : 3)) / 4)
  return most < full ? { tax: most, rate, hardship: true } : { tax: full, rate, hardship: false }
}

export const itemKinds = { money: 'Geld, Wertpapiere, Sonstiges', home: 'Familienheim', rented: 'Vermietete Wohnimmobilie', property: 'Andere Immobilie', business: 'Betrieb, Anteil am Unternehmen', household: 'Hausrat', movables: 'Andere bewegliche Sachen' } as const
export type ItemKind = keyof typeof itemKinds
export interface Item {
  id: string
  label: string
  kind: ItemKind
  /** Tax value of what this person receives. */
  value: Cents
  /** Debts taken over or tied to the item. */
  debts: Cents
  /** Kept by the giver or owed by the receiver. */
  reserved?: Reserved | null
  home?: { area: number; selfUse: boolean }
  business?: BusinessInput
}
export interface Transfer {
  id: string
  date: IsoDate
  kind: TransferKind
  giver: string
  receiver: string
  relation: Relation
  items: Item[]
  /** The giver pays the tax as well (§ 10 Abs. 2 ErbStG). */
  taxPaidByGiver: boolean
  /** Death only: equalisation of accrued gains (§ 5 ErbStG). */
  accruedGains: Cents
  /** All that the deceased left at tax values, to cut the claim for exempt assets; empty: what this scenario lists for the death. */
  finalAssets?: Cents
  /** Death only: legacies, compulsory shares, other debts of the estate. */
  estateDebts: Cents
  /** Death only: proven costs of the funeral and the estate this person paid; the lump sum counts when it is more (§ 10 Abs. 5 Nr. 3 ErbStG). */
  estateCosts: Cents
  receiverBirthDate?: IsoDate | null
  /** Capital value of tax-free pensions, reduces § 17 ErbStG. */
  pensionValue: Cents
}

const positive = (n: number) => Math.max(0, n)

/** § 17 ErbStG */
export function pensionAllowance(t: Pick<Transfer, 'kind' | 'relation' | 'receiverBirthDate' | 'date' | 'pensionValue'>): Cents {
  if (t.kind !== 'death') return 0
  if (t.relation === 'spouse') return positive(rules.pension.spouse * 100 - t.pensionValue)
  if (t.relation !== 'child' || !t.receiverBirthDate) return 0
  // "bis zu 5 Jahren" ends with the fifth birthday; the last step ends when 27 years are completed.
  const age = ageAt(t.receiverBirthDate, t.date)
  const step = age >= 27 ? undefined : rules.pension.child.find(([to]) => (t.receiverBirthDate! && addMonths(t.receiverBirthDate, to! * 12) >= t.date))
  return positive((step?.[1] ?? 0) * 100 - t.pensionValue)
}
