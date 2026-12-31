import raw from '../../data/afa.json'
import { type IsoDate, year } from '../dates.ts'
import { type Cents, round, sum } from '../money.ts'

const rules = raw.rules.priceSplit.value
/** Kinds of buildings with their usual total life and the interest that stands in when the local committee publishes none. */
export const buildingKinds = rules.kinds
export const priceSplitSource = 'Arbeitshilfe des Bundesfinanzministeriums zur Kaufpreisaufteilung, Stand März 2026'
/** What another split needs. § 6f EStG applies to contracts after 22 December 2026 (§ 52 Abs. 14b EStG). */
export const splitRule = (contract: IsoDate): string =>
  contract > '2026-12-22'
    ? 'Eine Aufteilung im Kaufvertrag geht vor, solange sie die wirklichen Wertverhältnisse nicht grundsätzlich verfehlt (§ 6f Abs. 1 EStG). Sonst kann diese Rechnung gelten. Eine andere Aufteilung weist nur ein Gutachten nach, das ein öffentlich bestellter oder zertifizierter Sachverständiger nach einer Besichtigung erstellt hat (§ 6f Abs. 3 EStG).'
    : 'Eine Aufteilung im Kaufvertrag geht vor, solange sie die wirklichen Wertverhältnisse trifft (BFH vom 16.09.2015, IX R 12/14). Die Rechnung lässt sich mit Marktdaten oder einem Gutachten widerlegen (BFH vom 10.10.2000, IX R 86/97).'

export interface PropertyInput {
  method: 'comparison' | 'income' | 'cost'
  /** Price with incidental costs. */
  price: Cents
  /** Day of the contract. */
  contract: IsoDate
  /** Year of construction, a later one after a modernisation. */
  built: number
  /** Living or usable space in square metres. */
  area: number
  /** Up to two parts of the plot with their value per square metre. */
  land: { area: number; value: Cents }[]
  /** Co-ownership share. */
  share: [numerator: number, denominator: number]
  /** Total life of the kind of building, in years. */
  totalLife: number
  /** A shorter life that an expert has proven (§ 7 Abs. 4 Satz 2 EStG). */
  remainingLife: number | null
  /** Value per square metre with the land in it; `extras`: garages. */
  comparison: { perMetre: Cents; extras: Cents } | null
  /** Net rent per month. */
  income: IncomeInput | null
  /** Standard construction cost per square metre of gross floor space, its conversion to living space, outdoor works in percent, price index with 100 for 2010, factors. */
  cost: { perMetre: Cents; conversion: number; outdoor: number; index: number; regional: number; market: number; extras: Cents } | null
}
export interface IncomeInput {
  rent: Cents
  units: number
  condominium: boolean
  business: boolean
  garages: number
  /** Property interest rate in percent. */
  interest: number
}
export interface SplitStep {
  label: string
  /** How the amount comes about. */
  formula: string
  amount: Cents
}
export interface PriceSplit {
  land: Cents
  building: Cents
  total: Cents
  /** Percent with two digits. */
  landShare: number
  buildingShare: number
  landPrice: Cents
  buildingPrice: Cents
  remainingLife: number
  steps: SplitStep[]
}

const euro = (value: number): Cents => round(value / 100) * 100
const text = (value: number, digits = 2) => value.toLocaleString('de-DE', { maximumFractionDigits: digits })
const money = (cents: Cents) => `${text(cents / 100)} €`

/** Costs a landlord cannot pass on, per year (Anlage 3 ImmoWertV, raised with consumer prices). */
export function managementCosts(i: IncomeInput, area: number, contractYear: number): Cents {
  const rate = rules.costs.find((c) => c.year <= contractYear) ?? rules.costs.at(-1)!
  const gross = i.rent * 12
  const administration = i.business ? euro((gross * rules.business.administration) / 100) : i.units * (i.condominium ? rate.condominium : rate.home) + i.garages * rate.garage
  return administration + euro(area * rate.perMetre) + i.garages * rate.garageUpkeep + euro((gross * (i.business ? rules.business.vacancy : rules.vacancy)) / 100)
}

/** Divides the price of a built-up plot between land and building by their values, as the guide of the Federal Ministry of Finance does (BFH IX R 86/97). */
export function splitPrice(i: PropertyInput): PriceSplit {
  const steps: SplitStep[] = []
  const step = (label: string, formula: string, amount: Cents): Cents => (steps.push({ label, formula, amount }), amount)
  const [numerator, denominator] = i.share
  const parts = i.land.filter((l) => l.area && l.value)
  const shared = numerator !== denominator
  const plot = parts.map((l) => `${text(l.area, 0)} m² × ${money(l.value)}`).join(' + ')
  const land = step('Bodenwert', shared ? `(${plot}) × ${numerator}/${denominator}` : plot, euro((sum(parts.map((l) => Math.round(l.area) * euro(l.value))) * numerator) / denominator))
  const least = Math.ceil((i.totalLife * rules.minimumLife) / 100)
  const remainingLife = i.remainingLife ?? Math.min(i.totalLife, Math.max(least, i.totalLife - (year(i.contract) - i.built)))

  let building: Cents
  if (i.method === 'comparison') {
    const c = i.comparison!
    const whole = step('Vergleichswert', `${money(c.perMetre)} × ${text(i.area)} m²${c.extras ? ` + ${money(c.extras)} Stellplätze` : ''}`, euro(c.perMetre * i.area) + c.extras)
    building = whole - land
  } else if (i.method === 'income') {
    const { rent, interest } = i.income!
    const gross = step('Rohertrag im Jahr', `${money(rent)} × 12`, euro(rent * 12))
    const costs = step('Bewirtschaftungskosten', 'Verwaltung, Instandhaltung, Mietausfall', managementCosts(i.income!, i.area, year(i.contract)))
    const net = step('Reinertrag', `${money(gross)} − ${money(costs)}`, gross - costs)
    const onLand = step('Verzinsung des Bodenwerts', `${money(land)} × ${text(interest)} %`, euro((land * interest) / 100))
    const ofBuilding = step('Reinertrag des Gebäudes', `${money(net)} − ${money(onLand)}`, net - onLand)
    const q = 1 + interest / 100
    const factor = interest ? round((q ** remainingLife - 1) / (q ** remainingLife * (q - 1)), 4) : remainingLife
    building = step('Ertragswert des Gebäudes', `${money(ofBuilding)} × ${text(factor, 4)} für ${remainingLife} Jahre`, euro(ofBuilding * factor))
  } else {
    const c = i.cost!
    let perMetre = step('Herstellungskosten je m² Wohnfläche', `${money(c.perMetre)} × ${text(c.conversion)}`, euro(c.perMetre * c.conversion))
    perMetre = step('mit Außenanlagen', `+ ${text(c.outdoor)} %`, euro(perMetre * (1 + c.outdoor / 100)))
    perMetre = step('zum Preisstand des Kaufs', `× ${text(c.index)} / 100`, euro((perMetre * c.index) / 100))
    if (c.regional !== 1) perMetre = step('mit Regionalfaktor', `× ${text(c.regional)}`, euro(perMetre * c.regional))
    perMetre = step('nach Alter', `× ${remainingLife} / ${i.totalLife}`, euro((perMetre * remainingLife) / i.totalLife))
    const value = step('Sachwert des Gebäudes', `${money(perMetre)} × ${text(i.area)} m²${c.extras ? ` + ${money(c.extras)} Stellplätze` : ''}`, euro(perMetre * i.area) + c.extras)
    building = step('Sachwert am Markt', `(${money(land)} + ${money(value)}) × ${text(c.market)}`, euro((land + value) * c.market)) - land
  }
  if (building <= 0) throw new RangeError('Der Bodenwert ist höher als der Wert des ganzen Grundstücks. Bitte die Werte prüfen')
  step('Gebäudewert', i.method === 'income' ? 'wie oben' : 'ohne Bodenwert', building)
  const total = land + building
  // The guide rounds the share of the building up to two digits
  const buildingShare = Math.ceil(round((building / total) * 10_000, 6)) / 100
  const buildingPrice = round((i.price * buildingShare) / 100)
  return { land, building, total, landShare: round(100 - buildingShare, 2), buildingShare, landPrice: i.price - buildingPrice, buildingPrice, remainingLife, steps }
}
