import raw from '../../data/steuer/kst-gewst.json'
import { type Cents, formatEuro } from '../money.ts'
import { euroDown, euroUp, lossLimit, mulDiv, stepList, type TaxStep } from './est.ts'
import { type ContinuedLoss, lossDeduction, type ShareChange } from './kst/shareChange.ts'

/** Picks the entry of a table with from/to years. */
export function inYear<T extends { from: number; to: number | null }>(table: T[], year: number): T {
  const entry = table.find((x) => year >= x.from && (x.to === null || year <= x.to))
  if (!entry) throw new RangeError(`No value for ${year}`)
  return entry
}

const RULES = raw.corporateTax
const positive = (amount: Cents): Cents => Math.max(0, amount)

/** § 23 KStG in percent */
export const corporateTaxRate = (year: number): number => inYear(RULES.rates.value, year).percent

export interface Participation {
  kind: 'dividend' | 'saleGain' | 'loss'
  /** Positive amount as booked in the profit and loss account. */
  amount: Cents
  /** Direct holding at the start of the calendar year in basis points (1000 = 10 %), needed for dividends. Buying 10 % during the year counts from the start (§ 8b Abs. 4 Satz 6 KStG). */
  share?: number
  /** A company of another member state of the EU: from 10 % its dividends stay out of the trade tax (§ 9 Nr. 7 Satz 3 GewStG). */
  eu?: boolean
  name?: string
}

/** A company whose income this one taxes (Organgesellschaft). */
export interface KstMember {
  name: string
  /** Its income before the transfer, with shares in corporations in full (§ 15 Satz 1 Nr. 2 KStG). */
  income: Cents
  participations?: Participation[]
  /** Paid to its other shareholders by this company, in the own result. */
  compensation?: Cents
}

export interface KstInput {
  year: number
  /** Jahresüberschuss (+) or Jahresfehlbetrag (-) after all taxes. */
  profit: Cents
  /** Differences between commercial and tax balance sheet (§ 60 Abs. 2 EStDV). */
  taxAdjustments?: Cents
  /** Taxes charged to the result; refunds negative. */
  expensed?: { corporateTax?: Cents; soli?: Cents; tradeTax?: Cents; capitalTax?: Cents; surcharges?: Cents }
  nonDeductible?: {
    /** Full amount of reasonable, documented entertainment; 30 % are added. */
    entertainment?: Cents
    /** Gifts above 50 euro per person. */
    gifts?: Cents
    fines?: Cents
    /** Full pay of the supervisory board; half is added. */
    supervisoryBoard?: Cents
    /** Interest above the limit of § 4h EStG and everything else, calculated outside. */
    interestLimit?: Cents
    other?: Cents
  }
  hiddenDistributions?: Cents
  hiddenContributions?: Cents
  participations?: Participation[]
  /** Investitionszulagen and other exempt income (§ 3 EStG, tax treaties). */
  exemptIncome?: Cents
  /** § 7g EStG outside the balance sheet: deduction and add-back. */
  investmentDeduction?: Cents
  investmentAddBack?: Cents
  /** Surcharge on reserves released without a new asset. */
  reserveSurcharge?: Cents
  /** Donations of the year in the result. */
  donations?: Cents
  donationsForward?: Cents
  turnoverAndWages?: Cents
  lossForward?: Cents
  lossBack?: Cents
  /** Shares have changed hands: the loss brought forward can be lost (§§ 8c, 8d KStG). */
  shareChange?: ShareChange
  continuedLoss?: ContinuedLoss
  /** Subsidiary under a profit transfer agreement (§§ 14, 17 KStG). */
  controlled?: {
    transferred: Cents
    /** Loss the parent covered. */
    absorbed: Cents
    /** To shareholders outside the group (§ 304 AktG). */
    compensation: Cents
    paidByParent: boolean
  }
  /** Parent: transferred profits less covered losses in the own result, and the income that takes their place. */
  received?: Cents
  members?: KstMember[]
  /** Exempt under § 5 Abs. 1 KStG: only the taxable businesses count, those of a charity above the limit of § 64 Abs. 3 AO. Their income with VAT, their result. */
  exempt?: { law: string; income: Cents; profit: Cents; limit: Cents | null }
  /** Of a taxed association or foundation: result of dues, gifts and what the statutes ask for, which is no income. */
  ideal?: Cents
  /** Association, foundation or business of a public body with the allowance of § 24 KStG. */
  association?: boolean
  /** Cooperative or association that only farms, in its first ten years (§ 25 KStG). */
  farming?: boolean
  /** Refunds of a cooperative in the costs, percent of the business with members, profit from side business (§ 22 KStG). */
  refunds?: { paid: Cents; share: number; side: Cents }
  foreignTax?: Cents
  prepaid?: { corporateTax?: Cents; soli?: Cents }
  /** Kapitalertragsteuer and its surcharge that count towards the tax. */
  withheld?: { capitalTax?: Cents; soli?: Cents }
}

export interface KstResult {
  year: number
  /** Einkommen before donations and loss deduction (§ 9 Abs. 2 KStG). */
  incomeBeforeDonations: Cents
  totalIncome: Cents
  taxableIncome: Cents
  /** Income the parent has to tax; null outside a tax group. */
  attributed: Cents | null
  rate: number
  corporateTax: Cents
  soli: Cents
  /** Year-end position: positive is a provision, negative a claim. */
  provision: { corporateTax: Cents; soli: Cents }
  lossForward: Cents
  /** Loss that is gone after a change of the owners, and what is bound to the business (§ 8d KStG). */
  lossForfeited: Cents
  lossBound: Cents
  /** Hidden reserves left for the interest carried forward (§ 8a Abs. 1 Satz 3 KStG); null when nothing is lost. */
  reservesLeft: Cents | null
  donationsForward: Cents
  warnings: string[]
  steps: TaxStep[]
}

const five = (amount: Cents) => mulDiv(amount, RULES.exemptIncomeNonDeductiblePercent.value, 100)
/** § 8b KStG for one holding. */
export function exemptSteps(item: Participation): { label: string; law: string; amount: Cents }[] {
  const name = item.name ? ` ${item.name}` : ''
  if (item.kind === 'loss') return [{ label: `Gewinnminderung aus Anteilen${name}`, law: '§ 8b Abs. 3 Satz 3 KStG', amount: item.amount }]
  if (item.kind === 'saleGain') return [{ label: `Veräußerungsgewinn Anteile${name}`, law: '§ 8b Abs. 2 KStG', amount: -item.amount }, { label: 'Pauschal nicht abziehbar (5 %)', law: '§ 8b Abs. 3 Satz 1 KStG', amount: five(item.amount) }]
  if ((item.share ?? 0) >= RULES.dividendMinShare.value) return [{ label: `Dividende${name}`, law: '§ 8b Abs. 1 KStG', amount: -item.amount }, { label: 'Pauschal nicht abziehbar (5 %)', law: '§ 8b Abs. 5 Satz 1 KStG', amount: five(item.amount) }]
  return []
}
/** What a subsidiary taxes itself for payments to other shareholders (§ 16 KStG). */
export const ownShare = (compensation: Cents): Cents => {
  const [num, den] = raw.taxGroup.compensation.value as [number, number]
  return mulDiv(compensation, num, den)
}

/** Below the limit nothing of the year reaches the tax, neither profit nor loss. */
export const isUntaxed = ({ exempt }: Pick<KstInput, 'exempt'>): boolean => Boolean(exempt && exempt.limit !== null && exempt.income <= exempt.limit)

/** Corporation tax from the annual result to the provision, in the order of R 7.1 KStR. */
export function computeKst(given: KstInput): KstResult {
  const input = isUntaxed(given) ? { year: given.year, profit: given.profit, exempt: given.exempt, lossForward: given.lossForward, donationsForward: given.donationsForward, prepaid: given.prepaid } satisfies KstInput as KstInput : given
  const { year, expensed = {}, nonDeductible = {}, participations = [], prepaid = {}, withheld = {} } = input
  const { steps, add } = stepList()
  const warnings: string[] = []
  let income = add(input.profit < 0 ? 'Jahresfehlbetrag' : 'Jahresüberschuss', '§ 8 Abs. 1 KStG, § 4 Abs. 1, § 5 EStG', input.profit)
  const change = (label: string, law: string, amount: Cents | undefined) => {
    if (amount) income += add(label, law, amount)
  }

  const { exempt, refunds } = input
  if (exempt) {
    change(exempt.limit === null ? 'Steuerfreier Teil' : 'Ideeller Bereich, Vermögensverwaltung und Zweckbetrieb, steuerfrei', exempt.law, exempt.profit - input.profit)
    if (isUntaxed(input)) change(`Geschäftsbetriebe, steuerfrei bis ${formatEuro(exempt.limit!)} Einnahmen`, '§ 64 Abs. 3 AO', -exempt.profit)
  }
  change('Ideeller Bereich, kein Einkommen', '§ 8 Abs. 5, § 10 Nr. 1 KStG', -(input.ideal ?? 0))
  change('Abweichungen der Steuerbilanz', '§ 60 Abs. 2 EStDV', input.taxAdjustments)
  change('Körperschaftsteuer', '§ 10 Nr. 2 KStG', expensed.corporateTax)
  change('Solidaritätszuschlag', '§ 10 Nr. 2 KStG', expensed.soli)
  change('Kapitalertragsteuer', '§ 10 Nr. 2 KStG', expensed.capitalTax)
  change('Gewerbesteuer', '§ 4 Abs. 5b EStG', expensed.tradeTax)
  change('Nebenleistungen auf nicht abziehbare Steuern', '§ 10 Nr. 2 KStG, § 4 Abs. 5b EStG', expensed.surcharges)
  change('Bewirtung, nicht abziehbarer Teil (30 %)', '§ 4 Abs. 5 Satz 1 Nr. 2 EStG', mulDiv(nonDeductible.entertainment ?? 0, RULES.entertainmentNonDeductiblePercent.value, 100))
  change('Geschenke über 50 Euro', '§ 4 Abs. 5 Satz 1 Nr. 1 EStG', nonDeductible.gifts)
  change('Geldbußen und Geldstrafen', '§ 4 Abs. 5 Satz 1 Nr. 8 EStG, § 10 Nr. 3 KStG', nonDeductible.fines)
  change('Hälfte der Aufsichtsratsvergütungen', '§ 10 Nr. 4 KStG', mulDiv(nonDeductible.supervisoryBoard ?? 0, RULES.supervisoryBoardPercent.value, 100))
  change('Nicht abziehbare Zinsen', '§ 4h EStG, § 8a KStG', nonDeductible.interestLimit)
  change('Übrige nicht abziehbare Aufwendungen', '§ 4 Abs. 5 EStG', nonDeductible.other)
  change('Verdeckte Gewinnausschüttungen', '§ 8 Abs. 3 Satz 2 KStG', input.hiddenDistributions)
  change('Verdeckte Einlagen', '§ 8 Abs. 3 Satz 3 KStG', -(input.hiddenContributions ?? 0))
  change('Steuerfreie Erträge', '§ 3 EStG, § 8 Abs. 1 KStG', -(input.exemptIncome ?? 0))
  change('Investitionsabzugsbetrag', '§ 7g Abs. 1 EStG', -(input.investmentDeduction ?? 0))
  change('Hinzurechnung Investitionsabzugsbetrag', '§ 7g Abs. 2 EStG', input.investmentAddBack)
  change('Gewinnzuschlag für aufgelöste Rücklagen', '§ 6b Abs. 7 EStG', input.reserveSurcharge)

  const { controlled, members = [] } = input
  if (controlled && participations.length) add('Erträge aus Anteilen: steuerfrei erst beim Organträger', '§ 15 Satz 1 Nr. 2 KStG', 0)
  else
    for (const item of participations) {
      const list = exemptSteps(item)
      for (const s of list) change(s.label, s.law, s.amount)
      if (list.length) continue
      const name = item.name ? ` ${item.name}` : ''
      add(`Dividende${name}, Beteiligung unter 10 %: steuerpflichtig`, '§ 8b Abs. 4 KStG', 0)
      if (item.share === undefined) warnings.push(`Dividende${name}: Beteiligungsquote fehlt, voll besteuert (§ 8b Abs. 4 KStG).`)
    }
  if (controlled) {
    change('Abgeführter Gewinn', '§ 14 Abs. 1 Satz 1 KStG', controlled.transferred)
    change('Ertrag aus Verlustübernahme', '§ 14 Abs. 1 Satz 1 KStG', -controlled.absorbed)
    if (!controlled.paidByParent) change('Ausgleichszahlungen an andere Gesellschafter', '§ 4 Abs. 5 Satz 1 Nr. 9 EStG', controlled.compensation)
  }
  change('Gewinnabführungen von Töchtern im eigenen Ergebnis', '§ 14 Abs. 1 Satz 1 KStG, R 14.6 KStR', -(input.received ?? 0))
  for (const m of members) change(`Ausgleichszahlungen für ${m.name}`, '§ 4 Abs. 5 Satz 1 Nr. 9 EStG', m.compensation)

  if (refunds) change('Rückvergütung, soweit nicht mit Mitgliedern erwirtschaftet', '§ 22 Abs. 1 KStG', positive(refunds.paid - positive(mulDiv(income + refunds.paid - refunds.side, Math.round(refunds.share * 100), 10_000, 'down'))))
  change('Zuwendungen im Aufwand', '§ 9 Abs. 1 Nr. 2, Abs. 2 KStG', input.donations)
  const incomeBeforeDonations = add('Einkommen vor Zuwendungen und Verlustabzug', '§ 9 Abs. 2 Satz 1 KStG', income)
  const { percentOfIncome, perMilleOfTurnover } = RULES.donations.value
  const limit = Math.max(mulDiv(positive(income), percentOfIncome, 100, 'down'), mulDiv(input.turnoverAndWages ?? 0, perMilleOfTurnover, 1000, 'down'))
  const donations = (input.donations ?? 0) + (input.donationsForward ?? 0)
  const deducted = Math.min(donations, limit)
  change('Abziehbare Zuwendungen', '§ 9 Abs. 1 Nr. 2 KStG', -deducted)
  for (const m of members) {
    change(`Einkommen ${m.name}`, '§ 14 Abs. 1 Satz 1 KStG', m.income)
    for (const s of (m.participations ?? []).flatMap(exemptSteps)) change(s.label, `§ 15 Satz 1 Nr. 2 KStG, ${s.law}`, s.amount)
    change(`Davon versteuert ${m.name} selbst`, '§ 16 Satz 2 KStG', -ownShare(m.compensation ?? 0))
  }
  const own = ownShare(controlled?.compensation ?? 0)
  const attributed = controlled ? income - (controlled.paidByParent ? 0 : own) : null
  if (attributed !== null) {
    add('Einkommen der Organgesellschaft', '§ 14 Abs. 1 Satz 1 KStG', income)
    change('Davon versteuert der Organträger', '§ 14 Abs. 1 Satz 1 KStG', -attributed)
    if (controlled!.paidByParent) change('20/17 der Ausgleichszahlungen des Organträgers', '§ 16 Satz 2 KStG', own)
  }
  const totalIncome = add('Gesamtbetrag der Einkünfte', '§ 10d EStG, § 8 Abs. 1 KStG', income)

  const { base, percent } = inYear(RULES.lossCarryForward.value, year)
  const forward = input.lossForward ?? 0
  const loss = lossDeduction({ forward, income: controlled ? 0 : totalIncome, limit: controlled ? 0 : lossLimit(totalIncome, base, percent), change: input.shareChange, continued: input.continuedLoss })
  if (year >= 2027 && input.shareChange && loss.laws.includes('§ 8c Abs. 1 Satz 1 KStG')) warnings.push('Mit dem Verlustvortrag gehen ab 2027 auch gesondert festgestellte Verluste unter, etwa aus Termingeschäften oder nach § 15a EStG (§ 8c Abs. 1 Satz 9 KStG). Das Programm führt sie nicht.')
  if (loss.lost) add('Untergang des Verlustvortrags', loss.laws.at(-1)!, loss.lost)
  if (loss.lostCurrent) add('Verlust des Jahres bis zum Erwerb, nicht mehr abziehbar', '§ 8c Abs. 1 Satz 1 KStG', loss.lostCurrent)
  warnings.push(...loss.warnings)
  if (controlled && forward > loss.lost) warnings.push('Der Verlustvortrag aus der Zeit vor dem Gewinnabführungsvertrag ruht, solange der Vertrag läuft (§ 15 Satz 1 Nr. 1 KStG).')
  change('Verlustvortrag', '§ 10d Abs. 2 EStG', -loss.used)
  const back = controlled ? 0 : Math.min(input.lossBack ?? 0, inYear(RULES.lossCarryBackMax.value, Math.max(2020, year)).max, positive(income))
  change('Verlustrücktrag', '§ 10d Abs. 1 EStG', -back)
  if (input.farming) change('Freibetrag', '§ 25 KStG', -Math.min(RULES.farmingAllowance.value, positive(income)))
  else if (input.association) change('Freibetrag', '§ 24 KStG', -Math.min(RULES.associationAllowance.value, positive(income)))
  const taxableIncome = add('Zu versteuerndes Einkommen', '§ 7 Abs. 1, 2 KStG', income)

  const rate = corporateTaxRate(year)
  let corporateTax = add(`Körperschaftsteuer (${rate} %)`, '§ 23 Abs. 1, § 31 Abs. 1 Satz 2 KStG', euroDown(mulDiv(positive(taxableIncome), rate, 100, 'down')))
  const foreign = Math.min(euroUp(input.foreignTax ?? 0), corporateTax)
  if (foreign) corporateTax += add('Ausländische Steuern', '§ 26 KStG', -foreign)
  const soli = add('Solidaritätszuschlag (5,5 %)', '§ 3 Abs. 1 Nr. 1, § 4 SolzG', mulDiv(corporateTax, RULES.soliBasisPoints.value, 10_000, 'down'))

  const paid = { corporateTax: (prepaid.corporateTax ?? 0) + euroUp(withheld.capitalTax ?? 0), soli: (prepaid.soli ?? 0) + (withheld.soli ?? 0) }
  if (paid.corporateTax || paid.soli) add('Vorauszahlungen und anrechenbare Kapitalertragsteuer', '§ 31 Abs. 1 KStG, § 36 Abs. 2 EStG', -(paid.corporateTax + paid.soli))
  const provision = { corporateTax: corporateTax - paid.corporateTax, soli: soli - paid.soli }
  const total = provision.corporateTax + provision.soli
  add(total < 0 ? 'Erstattungsanspruch' : 'Steuerrückstellung', '§ 249 Abs. 1, § 266 Abs. 3 B. 2. HGB', total)

  return {
    year,
    incomeBeforeDonations,
    totalIncome,
    taxableIncome,
    attributed,
    rate,
    corporateTax,
    soli,
    provision,
    // A subsidiary keeps what it had; its own loss went to the parent.
    lossForward: loss.closing + (controlled ? positive(-totalIncome) : 0),
    lossForfeited: loss.lost + loss.lostCurrent,
    lossBound: loss.bound,
    reservesLeft: loss.reservesLeft,
    donationsForward: donations - deducted,
    warnings,
    steps,
  }
}
