import { addDays, addMonths, type IsoDate } from '../dates.ts'
import { allocate, type Cents, round, sum } from '../money.ts'
import type { RemainingTerms } from './loan.ts'

export interface LeaseTerms {
  object: 'movable' | 'building'
  /** full: the payments cover the cost of the lessor. partial: a residual value stays open. */
  coverage: 'full' | 'partial'
  /** Useful life of the object by the AfA table, in months. */
  usefulLife: number | null
  /** Cost of the object for the lessor, when known. */
  objectCost: Cents | null
  /** Only this lessee can use the object. */
  specialised: boolean
  /** Right of the lessee to buy at the end of the basic term. */
  buyPrice: Cents | null
  /** Right of the lessee to extend, rent per year afterwards. */
  extensionRent: Cents | null
  /** Usual rent per year of a comparable building. */
  marketRent: Cents | null
  /** Partial coverage: right of the lessor to sell to the lessee, or how a surplus over the residual value is shared. */
  partial: 'put' | 'share' | 'cancel' | 'mileage' | null
  /** Share of the surplus the lessor keeps, in percent. */
  lessorShare: number | null
  residual: Cents | null
  /** Buildings: the lessee bears risks an owner bears. */
  ownerRisks: boolean
  /** Short term or low value: stays an expense under IFRS (IFRS 16.5, 16.6). */
  ifrsExempt?: boolean
}
export interface LeasePlan {
  start: IsoDate
  /** Basic term that neither side can cancel, in months. */
  months: number
  every: number
  /** Net payment per interval, in advance. */
  payment: Cents
  /** Net special payment at the start. */
  special: Cents
}

export interface Classification {
  owner: 'lessor' | 'lessee' | 'unclear'
  /** Basic term as a share of the useful life. */
  share: number | null
  reasons: string[]
  source: string
}
const decrees = {
  movableFull: 'BMF 19.04.1971, BStBl. I S. 264 (Mobilien, Vollamortisation)',
  movablePartial: 'BMF 22.12.1975, BB 1976 S. 72 (Mobilien, Teilamortisation)',
  buildingFull: 'BMF 21.03.1972, BStBl. I S. 188 (Immobilien, Vollamortisation)',
  buildingPartial: 'BMF 23.12.1991, BStBl. I 1992 S. 13 (Immobilien, Teilamortisation)',
}
const percent = (n: number) => `${round(n * 100, 1).toLocaleString('de-DE')} %`

/** Who shows the object in the balance sheet, after the four leasing decrees. */
export function classifyLease(plan: LeasePlan, t: LeaseTerms): Classification {
  const source = decrees[`${t.object}${t.coverage === 'full' ? 'Full' : 'Partial'}`]
  const reasons: string[] = []
  const share = t.usefulLife ? plan.months / t.usefulLife : null
  const done = (owner: Classification['owner'], reason: string): Classification => ({ owner, share, reasons: [...reasons, reason], source })

  if (t.specialised) return done('lessee', 'Spezialleasing: Der Gegenstand ist nur für diesen Leasingnehmer brauchbar.')
  if (share === null) return done('unclear', 'Die betriebsgewöhnliche Nutzungsdauer fehlt.')
  if (share > 0.9) return done('lessee', `Die Grundmietzeit beträgt ${percent(share)} der Nutzungsdauer, mehr als 90 %.`)
  if (share < 0.4 && t.coverage === 'full') return done('lessee', `Die Grundmietzeit beträgt ${percent(share)} der Nutzungsdauer, weniger als 40 %.`)
  if (share < 0.4 && t.object === 'movable' && t.partial !== 'mileage') return done('unclear', `Die Grundmietzeit beträgt ${percent(share)} der Nutzungsdauer. Der Teilamortisationserlass setzt mindestens 40 % voraus, der Einzelfall entscheidet.`)
  reasons.push(`Die Grundmietzeit beträgt ${percent(share)} der Nutzungsdauer.`)

  if (t.buyPrice !== null) {
    if (t.objectCost === null || !t.usefulLife) return done('unclear', 'Für die Kaufoption fehlen die Anschaffungskosten des Leasinggebers.')
    const value = round((t.objectCost * Math.max(0, t.usefulLife - plan.months)) / t.usefulLife)
    if (t.buyPrice < value) return done('lessee', 'Der Kaufpreis der Option liegt unter dem linearen Restbuchwert.')
    reasons.push('Der Kaufpreis der Option erreicht den linearen Restbuchwert.')
  }
  if (t.extensionRent !== null) {
    if (t.object === 'building') {
      if (t.marketRent === null) return done('unclear', 'Für die Verlängerungsoption fehlt die übliche Miete.')
      if (t.extensionRent <= t.marketRent * 0.75) return done('lessee', 'Die Anschlussmiete beträgt höchstens 75 % der üblichen Miete.')
    } else {
      if (t.objectCost === null || !t.usefulLife) return done('unclear', 'Für die Verlängerungsoption fehlen die Anschaffungskosten des Leasinggebers.')
      if (t.extensionRent < round((t.objectCost * 12) / t.usefulLife)) return done('lessee', 'Die Anschlussmiete deckt den linearen Wertverzehr nicht.')
    }
    reasons.push('Die Anschlussmiete deckt den Wertverzehr.')
  }
  if (t.coverage === 'partial') {
    if (t.object === 'building' && t.ownerRisks && (t.buyPrice !== null || t.extensionRent !== null)) return done('lessee', 'Der Leasingnehmer trägt Risiken eines Eigentümers und hat eine Option.')
    if (t.partial === 'share') {
      if (t.lessorShare === null) return done('unclear', 'Der Anteil des Leasinggebers am Mehrerlös fehlt.')
      if (t.lessorShare < 25) return done('lessee', 'Der Leasinggeber erhält weniger als 25 % des Mehrerlöses.')
      return done('lessor', 'Der Leasinggeber erhält mindestens 25 % des Mehrerlöses.')
    }
    if (t.partial === 'put') return done('lessor', 'Nur der Leasinggeber hat ein Andienungsrecht, die Wertsteigerung bleibt bei ihm.')
    if (t.partial === 'cancel') return done('lessor', 'Kündbarer Vertrag mit Abschlusszahlung unter Anrechnung von 90 % des Verkaufserlöses.')
    if (t.partial === 'mileage') return done('lessor', 'Kilometervertrag: Das Verwertungsrisiko trägt der Leasinggeber.')
  }
  return done('lessor', t.buyPrice === null && t.extensionRent === null ? 'Der Leasingnehmer hat keine Option.' : 'Damit bleibt der Leasinggeber wirtschaftlicher Eigentümer.')
}

export const leaseEnd = (p: Pick<LeasePlan, 'start' | 'months'>): IsoDate => addDays(addMonths(p.start, p.months), -1)
/** Instalments without the special payment. */
export const leasePayments = (p: LeasePlan): { date: IsoDate; amount: Cents }[] =>
  Array.from({ length: Math.ceil(p.months / p.every) }, (_, k) => ({ date: addMonths(p.start, k * p.every), amount: p.payment }))

/** Obligations not in the balance sheet (§ 285 Nr. 3a HGB): what is still to be paid after a day. */
export function leaseObligation(p: LeasePlan, date: IsoDate): RemainingTerms {
  const all = [...(p.special && p.start > date ? [{ date: p.start, amount: p.special }] : []), ...leasePayments(p)].filter((x) => x.date > date)
  const [one, five] = [addMonths(date, 12), addMonths(date, 60)]
  const upTo1 = sum(all.filter((x) => x.date <= one).map((x) => x.amount))
  const over5 = sum(all.filter((x) => x.date > five).map((x) => x.amount))
  const total = sum(all.map((x) => x.amount))
  return { total, upTo1, from1To5: total - upTo1 - over5, over5 }
}

/** The special payment in equal parts over the basic term (prepaid expense, § 250 Abs. 1 HGB, § 5 Abs. 5 EStG). */
export const specialPaymentPlan = (p: LeasePlan): Map<string, Cents> =>
  new Map(p.special ? allocate(p.special, Array.from({ length: p.months }, () => 1)).map((amount, i) => [addMonths(`${p.start.slice(0, 7)}-01`, i).slice(0, 7), amount]) : [])

export interface RightOfUseYear {
  /** Lease year, from the start of the contract. */
  year: number
  from: IsoDate
  payments: Cents
  interest: Cents
  liability: Cents
  depreciation: Cents
  asset: Cents
}
export interface RightOfUseMonth {
  /** YYYY-MM */
  month: string
  payment: Cents
  /** Not rounded, so that years of any kind add up. */
  interest: number
  /** Debt at the end of the month. */
  liability: number
  depreciation: Cents
  asset: Cents
}
/** Debt at present value and right of use at the start: what is paid later, and that plus what is paid at once (IFRS 16.24, 16.26). `rate` in percent per year. */
function start(p: LeasePlan, rate: number): { monthly: number; liability: Cents; asset: Cents } {
  const monthly = (1 + rate / 100) ** (1 / 12) - 1
  const payments = leasePayments(p)
  const liability = round(sum(payments.slice(1).map((_, i) => p.payment / (1 + monthly) ** ((i + 1) * p.every))))
  return { monthly, liability, asset: liability + p.special + (payments[0]?.amount ?? 0) }
}
/** Every month of the lease under IFRS 16, with equal depreciation over the term. */
export function rightOfUseMonths(p: LeasePlan, rate: number): RightOfUseMonth[] {
  const { monthly, liability, asset } = start(p, rate)
  const straight = allocate(asset, Array.from({ length: p.months }, () => 1))
  let debt: number = liability
  let left = asset
  return straight.map((depreciation, m) => {
    const due = m % p.every === 0
    if (due && m > 0) debt = m + p.every >= p.months ? 0 : debt - p.payment
    const interest = debt * monthly
    debt += interest
    left -= depreciation
    return { month: addMonths(p.start, m).slice(0, 7), payment: (due ? p.payment : 0) + (m === 0 ? p.special : 0), interest, liability: debt, depreciation, asset: left }
  })
}
/** The same by lease year. */
export function rightOfUse(p: LeasePlan, rate: number): { liability: Cents; asset: Cents; years: RightOfUseYear[] } {
  const { liability, asset } = start(p, rate)
  const months = rightOfUseMonths(p, rate)
  const years = Array.from({ length: Math.ceil(p.months / 12) }, (_, y): RightOfUseYear => {
    const own = months.slice(y * 12, y * 12 + 12)
    const end = own.at(-1)!
    return { year: y + 1, from: addMonths(p.start, y * 12), payments: sum(own.map((m) => m.payment)), interest: round(sum(own.map((m) => m.interest))), liability: end === months.at(-1) ? 0 : round(end.liability), depreciation: sum(own.map((m) => m.depreciation)), asset: end.asset }
  })
  return { liability, asset, years }
}
