import { emptyBusiness, type BusinessInput } from '../../advisory/businessRelief.ts'
import type { Reserved } from '../../advisory/capital.ts'
import type { Relation, TransferKind } from '../../advisory/giftTax.ts'
import type { IsoDate } from '../../dates.ts'
import type { Cents } from '../../money.ts'
import type { Farm } from './farm.ts'
import type { Property } from './property.ts'

/** Assets in the order of the official return. */
export const assetKinds = {
  farm: 'Land- und Forstwirtschaft', land: 'Grundstück', business: 'Betriebsvermögen', shares: 'Nicht notierte Anteile', securities: 'Wertpapiere', bank: 'Bankguthaben', building: 'Bausparguthaben', taxRefund: 'Steuererstattung',
  capital: 'Andere Kapitalforderung', claim: 'Sonstige Forderung', interest: 'Zinsen', insurance: 'Versicherung, Sterbegeld', annuity: 'Rente, wiederkehrender Bezug', cash: 'Bargeld', metals: 'Münzen, Edelmetalle, Schmucksteine',
  household: 'Hausrat', movables: 'Andere bewegliche Sachen', rights: 'Sonstige Rechte',
} as const
export type AssetKind = keyof typeof assetKinds

export const estateDebtKinds = {
  loan: 'Darlehen', tax: 'Steuerschuld', other: 'Sonstige Verbindlichkeit', funeral: 'Bestattung', grave: 'Grabdenkmal', graveCare: 'Grabpflege im Jahr', settlement: 'Regelung des Nachlasses', reimbursed: 'Kostenersatz, Sterbegeld',
  legacy: 'Vermächtnis, Auflage', compulsory: 'Pflichtteil',
} as const
export const giftDebtKinds = { assumed: 'Übernommene Schuld', consideration: 'Gegenleistung, Abfindung', annuity: 'Rente, dauernde Last', usufruct: 'Nießbrauch, Wohnrecht', costs: 'Notar, Grundbuch', advice: 'Steuerberatung' } as const
export const debtKinds = { ...estateDebtKinds, ...giftDebtKinds }
export type DebtKind = keyof typeof debtKinds

export interface Person {
  name: string
  birthDate: IsoDate | null
  street: string
  city: string
  taxId: string
  taxOffice: string
  taxNumber: string
}
/** Earlier acquisition from the same person (§ 14 ErbStG). */
export interface Prior {
  id: string
  date: IsoDate | null
  label: string
  /** Tax value then, after exemptions, before the personal allowance. */
  value: Cents
  /** Personal allowance used then. */
  allowance: Cents
  /** Tax that was due then, before a relief under § 19a ErbStG. */
  tax: Cents
  /** Favoured business property in it, for the limit of 26 million (§ 13c Abs. 2 ErbStG). */
  favoured: Cents
  office: string
  /** Assets in it that were not subject to limited tax liability, at their value then (§ 16 Abs. 2 ErbStG). */
  outside?: Cents
  /** It came from the first deceased and was taxed that way (§ 6 Abs. 2, § 7 Abs. 2 ErbStG). */
  bound?: boolean
}
export interface Acquirer extends Person {
  id: string
  relation: Relation
  /** Share of an heir, or of the gift when nothing else is said; 0 for legatees. */
  num: number
  den: number
  /** Spouse only: claim under § 1371 Abs. 2 BGB; final assets of the deceased at market and tax value, 0: from the list. */
  gains: { claim: Cents; market: Cents; taxValue: Cents }
  /** Capital value of tax-free pensions (§ 17 ErbStG). */
  pensionValue: Cents
  /** Fair pay for care or support given (§ 13 Abs. 1 Nr. 9 ErbStG). */
  care: Cents
  /** Other exemptions of § 13 ErbStG. */
  otherExempt: Cents
  otherReason: string
  /** The deduction of § 13a Abs. 2 ErbStG was used within ten years. */
  deductionUsed: boolean
  prior: Prior[]
  /** § 27 ErbStG: the same assets were taxed when the deceased got them. Values net of their debts. */
  repeat: { date: IsoDate | null; then: Cents; now: Cents; tax: Cents }
  /** Foreign tax that can be set off (§ 21 ErbStG). */
  foreignTax: Cents
  /** Gift: the giver pays the tax too (§ 10 Abs. 2 ErbStG). */
  taxPaidByGiver: boolean
  /** Day the acquirer heard of the acquisition (§ 30 ErbStG). */
  knownOn: IsoDate | null
  noticeSent: IsoDate | null
  assessedOn: IsoDate | null
  deferralYears: number
  /** Subsequent heir (§ 6 ErbStG) or final heir of a joint will (§ 15 Abs. 3 ErbStG): taxed on request by the relation to the first deceased. Paid and kept: tax of the prior heir and tax on what he really got, when he did not die (§ 6 Abs. 3 ErbStG). */
  after: { on: boolean; relation: Relation; paid: Cents; kept: Cents }
  /** Family foundation: the relation is that of the most distant beneficiary; a later endowment is class III (§ 15 Abs. 2 Satz 1 ErbStG, R E 15.2). */
  foundation: 'none' | 'family' | 'later'
  /** Dissolution of a family foundation: share of the tax under § 1 Abs. 1 Nr. 4 ErbStG and the day it arose (§ 26 ErbStG). */
  dissolved: { date: IsoDate | null; tax: Cents }
  /** Application under § 28a ErbStG; own: net value of everything he owned himself that is not favoured. */
  need: { on: boolean; own: Cents }
}
export interface Part {
  who: string
  num: number
  den: number
}
export interface Asset {
  id: string
  kind: AssetKind
  name: string
  /** Bank, account, tax office, company. */
  detail: string
  /** Whole asset, unless a valuation is linked. */
  value: Cents
  property: string
  farm: string
  /** Share that belonged to the deceased or is given away. */
  num: number
  den: number
  place: 'domestic' | 'eea' | 'third'
  /** Empty: by the shares of the heirs. */
  to: Part[]
  /** How a person got it who is not simply an heir. */
  via: 'estate' | 'legacy' | 'contract' | 'other'
  /** Heir who takes it in the division of the estate and gives other assets for it. */
  takenBy: string
  heritage: 0 | 60 | 85 | 100
  /** Family home: living space of the home, whole space, and who lives there. */
  home: { area: number; by: string[] }
  /** Let as homes, m². */
  rented: number
  total: number
  /** Share that serves as homes, for § 28 Abs. 3 ErbStG. */
  housing: number
  business: BusinessInput | null
  /** Counts as domestic property (§ 121 BewG) though its kind does not say so: let to a domestic business, secured on domestic land, registered patent. */
  inland: boolean
  /** Comes from the first deceased, see `after` of the acquirer. */
  bound: boolean
}
export interface Debt {
  id: string
  kind: DebtKind
  name: string
  creditor: string
  value: Cents
  right: Reserved | null
  /** Asset the debt belongs to, empty: general. */
  asset: string
  /** Empty: like the asset or by the shares. */
  to: Part[]
  /** Legacy or compulsory portion: person of this case who gets it. */
  receiver: string
}
export interface Estate {
  kind: TransferKind
  date: IsoDate
  giver: Person
  place: string
  will: 'none' | 'will' | 'contract'
  /** Will opened by a German court, notary or consul; gift: notarised. */
  official: boolean
  executor: string
  regime: 'gains' | 'separate' | 'community' | 'single'
  /** Limited: neither the giver nor the acquirer is resident (§ 2 Abs. 1 Nr. 3 ErbStG). */
  liability: 'full' | 'limited'
  /** The states of residence give administrative assistance, needed for § 17 ErbStG in limited liability (§ 17 Abs. 3 ErbStG). */
  assistance: boolean
  /** Tax every 30 years on the assets of a family foundation (§ 1 Abs. 1 Nr. 4 ErbStG); the foundation is the only acquirer. */
  periodic: boolean
  acquirers: Acquirer[]
  assets: Asset[]
  debts: Debt[]
  properties: Property[]
  farms: Farm[]
  /** Return: asked for on, due on, filed on (§ 31 ErbStG). */
  filing: { asked: IsoDate | null; due: IsoDate | null; filed: IsoDate | null }
}

const person: Person = { name: '', birthDate: null, street: '', city: '', taxId: '', taxOffice: '', taxNumber: '' }
export const emptyAcquirer = (id: string): Acquirer => ({
  ...person, id, relation: 'child', num: 1, den: 1, gains: { claim: 0, market: 0, taxValue: 0 }, pensionValue: 0, care: 0, otherExempt: 0, otherReason: '', deductionUsed: false, prior: [], repeat: { date: null, then: 0, now: 0, tax: 0 },
  foreignTax: 0, taxPaidByGiver: false, knownOn: null, noticeSent: null, assessedOn: null, deferralYears: 0,
  after: { on: false, relation: 'child', paid: 0, kept: 0 }, foundation: 'none', dissolved: { date: null, tax: 0 }, need: { on: false, own: 0 },
})
export const emptyAsset = (id: string, kind: AssetKind): Asset => ({
  id, kind, name: '', detail: '', value: 0, property: '', farm: '', num: 1, den: 1, place: 'domestic', to: [], via: 'estate', takenBy: '', heritage: 0, home: { area: 0, by: [] }, rented: 0, total: 0, housing: 0,
  business: kind === 'business' || kind === 'shares' || kind === 'farm' ? { ...emptyBusiness, sharePercent: kind === 'shares' ? 100 : null } : null, inland: false, bound: false,
})
export const emptyDebt = (id: string, kind: DebtKind): Debt => ({ id, kind, name: '', creditor: '', value: 0, right: null, asset: '', to: [], receiver: '' })
export const emptyEstate = (kind: TransferKind, date: IsoDate): Estate => ({ kind, date, giver: { ...person }, place: '', will: 'none', official: false, executor: '', regime: 'single', liability: 'full', assistance: false, periodic: false, acquirers: [], assets: [], debts: [], properties: [], farms: [], filing: { asked: null, due: null, filed: null } })
/** Cases saved before a field existed get its default. */
export const complete = (e: Estate): Estate => ({ ...emptyEstate(e.kind, e.date), ...e, acquirers: e.acquirers.map((a) => ({ ...emptyAcquirer(a.id), ...a })), assets: e.assets.map((a) => ({ ...emptyAsset(a.id, a.kind), ...a })) })

export const laterKinds = {
  sale: 'Verkauf oder Aufgabe', payroll: 'Lohnsumme verfehlt', withdrawal: 'Zu hohe Entnahmen', family: 'Regeln der Familiengesellschaft beendet', limit: 'Weiteres begünstigtes Vermögen von derselben Person',
  home: 'Familienheim aufgegeben', heritage: 'Kulturgut verkauft', acquired: 'Weiteres Vermögen nach einem Erlass',
} as const
export type LaterKind = keyof typeof laterKinds
/** What happens after the acquisition and takes a relief away. */
export interface Later {
  id: number
  kind: LaterKind
  who: string
  /** Empty for `limit` and `acquired`. */
  asset: string
  date: IsoDate
  /** Sale: percent of the unit. */
  percent: number
  /** Payroll reached; withdrawals above contributions, profits and the 150,000 euro; net value acquired. */
  amount: Cents
  /** Sale: the proceeds went into property of the same kind within six months (§ 13a Abs. 6 Satz 3, 4 ErbStG). */
  reinvested: boolean
  notified: IsoDate | null
}
