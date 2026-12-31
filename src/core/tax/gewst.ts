import raw from '../../data/steuer/kst-gewst.json'
import { allocate, sum, type Cents } from '../money.ts'
import { euroDown, lossLimit, mulDiv, stepList, type TaxStep } from './est.ts'
import { type ContinuedLoss, lossDeduction, type ShareChange } from './kst/shareChange.ts'
import { inYear } from './kst.ts'

const RULES = raw.tradeTax
const positive = (amount: Cents): Cents => Math.max(0, amount)

/** § 8 Nr. 1 GewStG: amounts as deducted from the profit. */
export interface Financing {
  interest?: Cents
  annuities?: Cents
  silentPartner?: Cents
  movableRent?: Cents
  /** Electric and plug-in vehicles and bicycles, contracts since 2020. */
  movableRentElectric?: Cents
  immovableRent?: Cents
  licences?: Cents
}

/** Dividends in the profit. A corporation has 95 % excluded net, a natural person 40 %. */
export interface DividendItem {
  /** Holding at the start of the period in basis points (1500 = 15 %). */
  share: number
  /** Part left out of the profit (§ 8b Abs. 1 KStG, § 3 Nr. 40 EStG), after the related costs left out as well. */
  excluded?: Cents
  /** Part contained in the profit. */
  included?: Cents
}

export interface Municipality {
  name: string
  /** Hebesatz in percent. */
  multiplier: number
  /** Wages for the apportionment, see `apportionmentWages`. */
  wages?: Cents
  /** The owners of a business that is not a legal entity work here (25,000 euro once per business). */
  owners?: boolean
  /** Installed capacity for wind, solar and storage businesses. */
  capacity?: number
}

export interface GewstInput {
  year: number
  legalForm: 'person' | 'partnership' | 'corporation' | 'association'
  /** § 7 GewStG: profit under income or corporation tax rules, trade tax added back, before loss deduction. */
  profit: Cents
  financing?: Financing
  dividends?: DividendItem[]
  additions?: { generalPartnerKgaa?: Cents; partnershipLoss?: Cents; shareWriteDowns?: Cents; foreignTax?: Cents }
  reductions?: {
    /** Property tax charged as an expense (since 2025). Until 2024: 1.2 % of 140 % of the assessed value. */
    property?: Cents
    /** Extended reduction instead (§ 9 Nr. 1 Satz 2 GewStG): share of the income from managing own property. */
    extendedProperty?: Cents
    partnershipProfit?: Cents
    foreignEstablishment?: Cents
    foreignDividends?: Cents
  }
  /** Donations deducted from the profit. */
  donations?: Cents
  donationsForward?: Cents
  turnoverAndWages?: Cents
  lossForward?: Cents
  /** Percent of the trade income of those partners who bring the loss (§ 10a Satz 5 GewStG); 100 without a value. */
  lossShare?: number
  /** Shares of a corporation have changed hands (§ 10a Satz 10, 11 GewStG). */
  shareChange?: ShareChange
  continuedLoss?: ContinuedLoss
  /** Subsidiary in a tax group: the parent pays for its trade income (§ 2 Abs. 2 Satz 2 GewStG). */
  controlled?: boolean
  members?: { name: string; income: Cents }[]
  municipalities: Municipality[]
  /** Apportion by nine tenths capacity and one tenth wages (§ 29 Abs. 1 Nr. 2, 3 GewStG). */
  byCapacity?: boolean
  prepaid?: Cents
}

export interface GewstShare {
  name: string
  multiplier: number
  /** Zerlegungsanteil of the Messbetrag. */
  base: Cents
  tax: Cents
}

export interface GewstResult {
  year: number
  financingAdded: Cents
  tradeIncome: Cents
  /** Trade income that counts at the parent; null outside a tax group. */
  attributed: Cents | null
  /** Gewerbeertrag after loss, rounding and allowance. */
  taxableIncome: Cents
  /** Steuermessbetrag */
  base: Cents
  shares: GewstShare[]
  tax: Cents
  /** Positive is a provision, negative a claim. */
  provision: Cents
  lossForward: Cents
  lossForfeited: Cents
  lossBound: Cents
  donationsForward: Cents
  warnings: string[]
  steps: TaxStep[]
}

/** § 8 Nr. 1 GewStG: a quarter of the financing shares above the allowance. */
export function financingAddition(financing: Financing, year: number): { sum: Cents; added: Cents } {
  const shares = RULES.financingShares.value
  const total = sum(
    (Object.keys(shares) as (keyof Financing)[]).map((key) => {
      const [num, den] = (key === 'movableRentElectric' && year > RULES.electricUntil.value ? shares.movableRent : shares[key]) as [number, number]
      return mulDiv(financing[key] ?? 0, num, den)
    }),
  )
  const [num, den] = RULES.financingAdded.value as [number, number]
  return { sum: total, added: mulDiv(positive(total - inYear(RULES.financingAllowance.value, year).amount), num, den, 'down') }
}

export interface ApportionmentEmployee {
  /** Taxable pay including tax-free supplements for nights and Sundays. */
  wages: Cents
  /** One-time pay based on the profit, not counted. */
  profitBased?: Cents
  apprentice?: boolean
}

/** § 31 GewStG: wages of one location that count for the apportionment. */
export const apportionmentWages = (employees: ApportionmentEmployee[]): Cents =>
  sum(employees.map((x) => (x.apprentice ? 0 : Math.min(positive(x.wages - (x.profitBased ?? 0)), RULES.wageCap.value))))

/** §§ 28 to 31 GewStG: shares of the Messbetrag, to the cent, in total exactly the Messbetrag. */
export function apportion(base: Cents, places: Municipality[], options: { byCapacity?: boolean; legalEntity?: boolean } = {}): Cents[] {
  if (places.length === 1) return [base]
  const unit = RULES.wageRounding.value
  const byWages = (part: Cents) => {
    const owners = places.findIndex((x) => x.owners)
    const wages = places.map((x, i) => Math.floor(((x.wages ?? 0) + (!options.legalEntity && i === owners ? RULES.ownerWages.value : 0)) / unit))
    return allocate(part, sum(wages) ? wages : places.map(() => 1))
  }
  if (!options.byCapacity) return byWages(base)
  const [num, den] = RULES.capacityShare.value as [number, number]
  const capacity = mulDiv(base, num, den)
  const first = allocate(capacity, places.map((x) => x.capacity ?? 0))
  return byWages(base - capacity).map((share, i) => share + first[i]!)
}

/** Trade tax from the profit to the provision. */
export function computeGewst(input: GewstInput): GewstResult {
  const { year, legalForm, financing = {}, additions = {}, reductions = {}, municipalities } = input
  if (!municipalities.length) throw new RangeError('A municipality with its multiplier is required')
  const { steps, add } = stepList()
  const warnings: string[] = []
  let income = add('Gewinn aus Gewerbebetrieb', '§ 7 GewStG', input.profit)
  const change = (label: string, law: string, amount: Cents | undefined) => {
    if (amount) income += add(label, law, amount)
  }

  const { sum: financingSum, added: financingAdded } = financingAddition(financing, year)
  if (financingSum) add('Summe der Finanzierungsanteile', '§ 8 Nr. 1 Buchst. a bis f GewStG', financingSum)
  change('Hinzurechnung: ein Viertel über dem Freibetrag', '§ 8 Nr. 1 GewStG', financingAdded)
  change('Gewinnanteile persönlich haftender Gesellschafter der KGaA', '§ 8 Nr. 4 GewStG', additions.generalPartnerKgaa)
  const minShare = RULES.participationMinShare.value
  const dividends = input.dividends ?? []
  change('Dividenden aus Streubesitz', '§ 8 Nr. 5 GewStG', sum(dividends.filter((x) => x.share < minShare).map((x) => x.excluded ?? 0)))
  change('Verlustanteile an Personengesellschaften', '§ 8 Nr. 8 GewStG', additions.partnershipLoss)
  change('Zuwendungen', '§ 8 Nr. 9 GewStG', input.donations)
  change('Gewinnminderungen aus Anteilen', '§ 8 Nr. 10 GewStG', additions.shareWriteDowns)
  change('Ausländische Steuern', '§ 8 Nr. 12 GewStG', additions.foreignTax)

  if (reductions.extendedProperty) {
    change('Erweiterte Kürzung für Grundbesitz', '§ 9 Nr. 1 Satz 2 GewStG', -reductions.extendedProperty)
    if (reductions.property) warnings.push('Die erweiterte Kürzung ersetzt die einfache Kürzung um die Grundsteuer (§ 9 Nr. 1 Satz 2 GewStG).')
  } else change(year >= 2025 ? 'Grundsteuer' : 'Kürzung für Grundbesitz', '§ 9 Nr. 1 Satz 1 GewStG', -(reductions.property ?? 0))
  change('Gewinnanteile an Personengesellschaften', '§ 9 Nr. 2 GewStG', -(reductions.partnershipProfit ?? 0))
  change('Dividenden aus Beteiligungen ab 15 %', '§ 9 Nr. 2a GewStG', -sum(dividends.filter((x) => x.share >= minShare).map((x) => x.included ?? 0)))
  change('Ausländische Betriebsstätten', '§ 9 Nr. 3 GewStG', -(reductions.foreignEstablishment ?? 0))
  const { percentOfIncome, perMilleOfTurnover } = RULES.donations.value
  const limit = Math.max(
    mulDiv(positive(input.profit + (input.donations ?? 0)), percentOfIncome, 100, 'down'),
    mulDiv(input.turnoverAndWages ?? 0, perMilleOfTurnover, 1000, 'down'),
  )
  const donations = (input.donations ?? 0) + (input.donationsForward ?? 0)
  const deducted = Math.min(donations, limit)
  change('Abziehbare Zuwendungen', '§ 9 Nr. 5 GewStG', -deducted)
  change('Gewinne aus ausländischen Beteiligungen ab 15 %, in der EU ab 10 %', '§ 9 Nr. 7 GewStG', -(reductions.foreignDividends ?? 0))
  for (const m of input.members ?? []) change(`Gewerbeertrag ${m.name}`, '§ 2 Abs. 2 Satz 2 GewStG', m.income)
  const tradeIncome = add('Maßgebender Gewerbeertrag', '§ 10 GewStG', income)
  if (input.controlled) change('Zählt beim Organträger', '§ 2 Abs. 2 Satz 2 GewStG', -tradeIncome)

  const { base: lossBase, percent } = RULES.lossCarryForward.value
  if (input.controlled && input.lossForward) warnings.push('Der Verlustvortrag aus der Zeit vor dem Gewinnabführungsvertrag ruht, solange der Vertrag läuft (§ 10a Satz 3 GewStG).')
  const forward = input.lossForward ?? 0
  const lossCap = input.controlled ? 0 : mulDiv(lossLimit(tradeIncome, lossBase, percent), Math.round((input.lossShare ?? 100) * 10_000), 1_000_000, 'down')
  const loss = lossDeduction({ forward, income: input.controlled ? 0 : tradeIncome, limit: lossCap, change: input.shareChange, continued: input.continuedLoss })
  if (loss.lost) add('Untergang des Gewerbeverlusts', '§ 10a Satz 10, 11 GewStG', loss.lost)
  if (loss.lostCurrent) add('Verlust des Jahres bis zum Erwerb, nicht mehr abziehbar', '§ 10a Satz 10 GewStG', loss.lostCurrent)
  warnings.push(...loss.warnings)
  change('Gewerbeverlust aus Vorjahren', '§ 10a GewStG', -loss.used)

  const unit = RULES.incomeRounding.value
  const rounded = add('Gewerbeertrag, abgerundet auf volle 100 Euro', '§ 11 Abs. 1 Satz 3 GewStG', Math.floor(positive(income) / unit) * unit)
  const allowance = Math.min(RULES.allowance.value[legalForm], rounded)
  if (allowance) add('Freibetrag', `§ 11 Abs. 1 Satz 3 Nr. ${legalForm === 'association' ? 2 : 1} GewStG`, -allowance)
  const taxableIncome = rounded - allowance
  const base = add('Steuermessbetrag (3,5 %)', '§ 11 Abs. 2, § 14 GewStG, R 14.1 GewStR', euroDown(mulDiv(taxableIncome, RULES.baseRateBasisPoints.value, 10_000, 'down')))

  const parts = apportion(base, municipalities, { byCapacity: input.byCapacity, legalEntity: legalForm === 'corporation' || legalForm === 'association' })
  const minimum = inYear(RULES.minimumMultiplier.value, year).percent
  const shares = municipalities.map((place, i) => {
    if (municipalities.length > 1) add(`Zerlegungsanteil ${place.name}`, '§§ 28, 29 GewStG', parts[i]!)
    if (place.multiplier < minimum && parts[i]!) warnings.push(`${place.name}: Hebesatz ${place.multiplier} % liegt unter dem gesetzlichen Mindesthebesatz von ${minimum} % (§ 16 Abs. 4 GewStG).`)
    const tax = add(`Gewerbesteuer ${place.name} (Hebesatz ${place.multiplier} %)`, '§ 16 Abs. 1 GewStG', mulDiv(parts[i]!, Math.round(place.multiplier * 100), 10_000, 'down'))
    return { name: place.name, multiplier: place.multiplier, base: parts[i]!, tax }
  })
  const tax = sum(shares.map((x) => x.tax))
  if (input.prepaid) add('Vorauszahlungen', '§ 20 Abs. 1 GewStG', -input.prepaid)
  const provision = tax - (input.prepaid ?? 0)
  add(provision < 0 ? 'Erstattungsanspruch' : 'Gewerbesteuerrückstellung', '§ 249 Abs. 1 HGB, § 4 Abs. 5b EStG', provision)

  return {
    year,
    financingAdded,
    tradeIncome,
    attributed: input.controlled ? tradeIncome : null,
    taxableIncome,
    base,
    shares,
    tax,
    provision,
    lossForward: loss.closing,
    lossForfeited: loss.lost + loss.lostCurrent,
    lossBound: loss.bound,
    donationsForward: donations - deducted,
    warnings,
    steps,
  }
}
