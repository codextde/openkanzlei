import { type Cents, percentOf, round, sum } from '../money.ts'
import { svBeitraege, svParams, type SvYear } from '../payroll/sv.ts'
import { type ChurchMember, computeEst, euroDown, type EstPerson, type EstYear, mulDiv, soli, type State } from '../tax/est.ts'
import { computeGewst } from '../tax/gewst.ts'
import { computeKst } from '../tax/kst.ts'

export const variantNames = {
  sole: 'Einzelunternehmen',
  partnership: 'Personengesellschaft',
  coKg: 'GmbH & Co. KG',
  retained: 'Personengesellschaft mit § 34a EStG',
  option: 'Personengesellschaft mit Option (§ 1a KStG)',
  gmbhKeep: 'GmbH, Gewinn bleibt',
  gmbhPay: 'GmbH, volle Ausschüttung',
} as const
export type VariantKey = keyof typeof variantNames
export const variantKeys = Object.keys(variantNames) as VariantKey[]

export interface LegalFormInput {
  /** First year of the comparison and number of years. */
  year: number
  years: number
  /** Profit of the whole business before the owners' pay, trade tax and income taxes. */
  profit: Cents
  /** Change of the profit per year in percent. */
  growth: number
  /** Financing shares in the sense of § 8 Nr. 1 GewStG, already weighted. */
  financing: Cents
  multiplier: number
  /** Freiberufler: no trade tax as sole trader or partnership. */
  freelance: boolean
  /** Equal partners; everything about persons is per partner. */
  partners: number
  state: State
  church: 'ev' | 'rk' | null
  joint: boolean
  children: number
  /** Taxable income of the household beside the business, e.g. wages of the spouse. */
  otherIncome: Cents
  /** Basisrente, Versorgungswerk and the like, the same in every legal form. */
  pensionSaving: Cents
  health: 'gkv' | 'pkv'
  /** Yearly premium incl. care insurance. */
  pkvPremium: Cents
  /** Zusatzbeitrag of the health fund in percent. */
  gkvExtra: number
  /** Net amount each owner needs for living per year. */
  privateNeed: Cents
  gmbh: {
    /** Yearly gross pay per managing partner. */
    salary: Cents
    /** Managing partner without control: subject to social security. */
    insured: boolean
    /** Yearly addition to a pension provision per partner (§ 6a EStG). */
    pension: Cents
    /** Extra yearly cost of the GmbH: annual accounts, publication, payroll. */
    costs: Cents
  }
  /** Extra yearly cost of the GmbH & Co. KG for the general partner. */
  coKgCosts: Cents
}

export const defaultLegalForm: LegalFormInput = {
  year: 2027, years: 6, profit: 150_000_00, growth: 0, financing: 0, multiplier: 400, freelance: false, partners: 1, state: 'BW', church: null, joint: false, children: 0,
  otherIncome: 0, pensionSaving: 0, health: 'gkv', pkvPremium: 9_600_00, gkvExtra: 2.9, privateNeed: 48_000_00,
  gmbh: { salary: 84_000_00, insured: false, pension: 0, costs: 3_500_00 }, coKgCosts: 4_500_00,
}

export interface VariantYear {
  year: number
  profit: Cents
  extraCosts: Cents
  tradeTax: Cents
  corporateTax: Cents
  /** Income tax incl. tax on dividends. */
  incomeTax: Cents
  /** Solidaritätszuschlag of company and owners. */
  soli: Cents
  churchTax: Cents
  /** Health, care and, when insured, all branches with the employer's share. */
  social: Cents
  /** Pension savings of the owners and additions to the pension provision. */
  provision: Cents
  /** What the owners have for living. */
  privateNet: Cents
  /** What stays in the business. */
  kept: Cents
  /** Taxes, social security and the extra cost of the legal form. */
  burden: Cents
  rate: number
  /** Tax still to come when the retained profit is taken out later. */
  latent: Cents
  /** Private net is below the need. */
  short: Cents
}
export interface Variant {
  key: VariantKey
  years: VariantYear[]
  total: Cents
  latent: Cents
  /** Burden plus latent tax. */
  final: Cents
}

const lastEst = 2027
const estYear = (year: number): EstYear => Math.min(Math.max(year, 2024), lastEst) as EstYear
const svYear = (year: number): SvYear => Math.min(Math.max(year, 2025), 2027) as SvYear
/** § 34a Abs. 1 EStG in basis points; the tariff data end with 2027, the reductions from 2028 are law. */
export const retainedRate = (year: number): number => (year <= 2027 ? 2825 : year <= 2029 ? 2700 : year <= 2031 ? 2600 : 2500)

const positive = (n: number) => Math.max(0, n)

/** § 240 SGB V, §§ 55, 57 SGB XI: voluntary member, all income up to the ceiling, at least a third of the Bezugsgröße. */
function voluntaryInsurance(income: Cents, i: LegalFormInput, year: number): { health: Cents; care: Cents } {
  if (i.health === 'pkv') return { health: i.pkvPremium, care: 0 }
  const p = svParams(svYear(year))
  const base = Math.min(Math.max(income, minimumBase[svYear(year)]), p.bbgKvJahr)
  const care = p.pv + (i.children === 0 ? p.pvKinderlos : -p.pvAbschlagJeKind * positive(Math.min(i.children, 5) - 1))
  return { health: percentOf(base, p.kvErmaessigt + i.gkvExtra), care: percentOf(base, care) }
}
/** A third of the yearly Bezugsgröße (§ 240 Abs. 4 SGB V), § 2 SVRechGrV. */
const minimumBase: Record<SvYear, Cents> = { 2025: round(44_940_00 / 3), 2026: round(47_460_00 / 3), 2027: round(49_560_00 / 3) }

interface Private {
  /** Business income of one partner (taxable) with its trade tax. */
  business?: { profit: Cents; base: Cents; paid: Cents; retained?: Cents }
  freelance?: Cents
  salary?: Cents
  dividend?: Cents
}
interface PrivateResult {
  incomeTax: Cents
  soli: Cents
  churchTax: Cents
  /** Paid by the owner. */
  social: Cents
  employer: Cents
}

function employeeInsurance(salary: Cents, i: LegalFormInput, year: number) {
  const result = svBeitraege({ params: svParams(svYear(year)), personengruppe: '101', beitragsgruppe: i.health === 'pkv' ? '0110' : '1111', svTage: 30, laufend: round(salary / 12), zusatzbeitrag: i.gkvExtra, kinderlos: i.children === 0, kinder: i.children > 1 ? Math.min(5, i.children) : 0, sachsen: i.state === 'SN', u2: 0.3 })
  const of = (branches: string[], side: 'arbeitnehmer' | 'arbeitgeber') => 12 * sum(result.zeilen.filter((z) => branches.includes(z.branch)).map((z) => z[side]))
  return {
    pension: of(['rv'], 'arbeitnehmer'), pensionEmployer: of(['rv'], 'arbeitgeber'), health: of(['kv', 'kvZusatz'], 'arbeitnehmer'), care: of(['pv'], 'arbeitnehmer'), other: of(['alv'], 'arbeitnehmer'),
    employee: 12 * result.arbeitnehmer, employer: 12 * (result.arbeitgeber + result.umlagen),
  }
}

/** Taxes and insurance of one owner. The church tax paid is a deduction, so it is found in a few rounds. */
function ownerBurden(p: Private, i: LegalFormInput, year: number): PrivateResult {
  const dividend = p.dividend ?? 0
  const insured = Boolean(p.salary && i.gmbh.insured)
  const own = (p.business?.profit ?? 0) + (p.freelance ?? 0) + (p.salary ?? 0) + dividend
  const employee = insured ? employeeInsurance(p.salary!, i, year) : null
  const voluntary = employee ? null : voluntaryInsurance(own, i, year)
  const privatePremium = employee && i.health === 'pkv' ? i.pkvPremium : 0
  const church: ChurchMember | null = i.church ? { state: i.state, denomination: i.church } : null
  const persons = (partial: boolean): [EstPerson] | [EstPerson, EstPerson] => {
    const person: EstPerson = {
      church,
      business: p.business ? [{ profit: p.business.profit, tradeTaxBase: p.business.base, tradeTaxPaid: p.business.paid, retained: p.business.retained }] : undefined,
      selfEmployed: p.freelance === undefined ? undefined : [p.freelance],
      employment: p.salary ? { wages: p.salary } : undefined,
      // § 32d Abs. 2 Nr. 3 EStG: on request 60 % at the regular tariff instead of 25 % on everything.
      capital: dividend ? (partial ? { tariffIncome: percentOf(dividend, 60) } : { other: dividend }) : undefined,
      partialIncomeExempt: partial ? dividend - percentOf(dividend, 60) : undefined,
      rental: i.joint || !i.otherIncome ? undefined : [{ income: i.otherIncome, expenses: 0 }],
      insurance: employee
        ? { pensionOwn: employee.pension, pensionEmployer: employee.pensionEmployer, basicPension: i.pensionSaving, health: employee.health + privatePremium, sickPay: i.health === 'gkv', longTermCare: employee.care, other: employee.other }
        : { basicPension: i.pensionSaving, health: voluntary!.health, longTermCare: voluntary!.care, reducedMaximum: false },
    }
    return i.joint ? [person, { church, rental: i.otherIncome ? [{ income: i.otherIncome, expenses: 0 }] : undefined }] : [person]
  }
  const assess = (partial: boolean) => {
    let churchPaid = 0
    let result = computeEst({ year: estYear(year), persons: persons(partial), children: Array.from({ length: i.children }, () => ({})), deductions: { churchTaxPaid: 0 } })
    for (let round = 0; church && round < 3; round++) {
      churchPaid = positive(result.churchTax - percentOf(result.capitalTax, churchPercent(i.state)))
      result = computeEst({ year: estYear(year), persons: persons(partial), children: Array.from({ length: i.children }, () => ({})), deductions: { churchTaxPaid: churchPaid } })
    }
    const less = p.business?.retained && year > 2027 ? mulDiv(p.business.retained, 2825 - retainedRate(year), 10_000, 'down') : 0
    const base = result.incomeTax - result.childBenefitAdded
    const surcharge = (tax: Cents) => soli(tax, 0, estYear(year), i.joint)
    // Child benefit is paid out in any case; what the assessment adds is no burden of the business.
    return { incomeTax: base - less, soli: positive(result.soli - surcharge(base) + surcharge(base - less)), churchTax: result.churchTax - (church ? percentOf(less, churchPercent(i.state)) : 0) }
  }
  const all = (x: ReturnType<typeof assess>) => x.incomeTax + x.soli + x.churchTax
  const flat = assess(false)
  const partial = dividend && p.salary !== undefined ? assess(true) : flat
  return { ...(all(partial) < all(flat) ? partial : flat), social: employee ? employee.employee + privatePremium : voluntary!.health + voluntary!.care, employer: employee?.employer ?? 0 }
}
const churchPercent = (state: State): number => (state === 'BW' || state === 'BY' ? 8 : 9)

/** What the household pays without any business income, so that only the business is compared. */
function background(i: LegalFormInput, year: number): Cents {
  if (!i.otherIncome) return 0
  const r = computeEst({ year: estYear(year), persons: i.joint ? [{ rental: [{ income: i.otherIncome, expenses: 0 }] }, {}] : [{ rental: [{ income: i.otherIncome, expenses: 0 }] }], children: Array.from({ length: i.children }, () => ({})) })
  return r.incomeTax - r.childBenefitAdded + r.soli
}

const tradeTax = (profit: Cents, i: LegalFormInput, year: number, corporation: boolean) => {
  const r = computeGewst({ year, legalForm: corporation ? 'corporation' : i.partners > 1 ? 'partnership' : 'person', profit, financing: { interest: i.financing }, municipalities: [{ name: 'Gemeinde', multiplier: i.multiplier }] })
  return { tax: r.tax, base: r.base }
}

function finish(year: number, profit: Cents, i: LegalFormInput, x: Omit<VariantYear, 'year' | 'profit' | 'burden' | 'rate' | 'short'>): VariantYear {
  const burden = x.extraCosts + x.tradeTax + x.corporateTax + x.incomeTax + x.soli + x.churchTax + x.social
  return { year, profit, ...x, burden, rate: profit > 0 ? burden / profit : 0, short: positive(i.privateNeed * i.partners - x.privateNet) }
}

function personVariant(key: VariantKey, i: LegalFormInput, year: number, profit: Cents): VariantYear {
  const n = i.partners
  const extraCosts = key === 'coKg' ? i.coKgCosts : 0
  const taxable = profit - extraCosts
  const free = i.freelance && key !== 'coKg'
  const trade = free ? { tax: 0, base: 0 } : tradeTax(taxable, i, year, false)
  const share = round(taxable / n)
  const other = background(i, year)
  const solve = (retained: Cents) => {
    const p = ownerBurden(free ? { freelance: share } : { business: { profit: share, base: round(trade.base / n), paid: round(trade.tax / n), retained } }, i, year)
    const taxes = p.incomeTax + p.soli + p.churchTax - other
    return { ...p, taxes, left: share - round(trade.tax / n) - taxes - p.social - i.pensionSaving }
  }
  let retained = 0
  let owner = solve(0)
  if (key === 'retained' && !free) {
    // § 34a Abs. 2 EStG: profit incl. trade tax less withdrawals; the special tax itself does not count as a withdrawal.
    for (let round_ = 0; round_ < 12; round_++) {
      const special = mulDiv(mulDiv(retained, retainedRate(year), 10_000, 'down'), 10_550, 10_000, 'down')
      const withdrawals = i.privateNeed + i.pensionSaving + owner.social + positive(owner.taxes - special)
      const next = Math.min(positive(share), positive(euroDown(share - withdrawals)))
      if (Math.abs(next - retained) < 100) break
      retained = next
      owner = solve(retained)
    }
  }
  const kept = key === 'retained' ? positive(Math.min(owner.left, owner.left - i.privateNeed)) : 0
  const later = retained - mulDiv(mulDiv(retained, retainedRate(year), 10_000, 'down'), 10_550, 10_000, 'down')
  return finish(year, profit, i, {
    extraCosts, tradeTax: trade.tax, corporateTax: 0, incomeTax: n * (owner.incomeTax - other), soli: n * owner.soli, churchTax: n * owner.churchTax, social: n * owner.social,
    provision: n * i.pensionSaving, privateNet: profit - extraCosts - trade.tax - n * (owner.taxes + owner.social + i.pensionSaving + kept), kept: n * kept,
    latent: retained > 0 ? n * percentOf(positive(later), 26.375) : 0,
  })
}

function companyVariant(key: VariantKey, i: LegalFormInput, year: number, profit: Cents): VariantYear {
  const n = i.partners
  const extraCosts = key === 'option' ? 0 : i.gmbh.costs
  const salary = Math.min(i.gmbh.salary, positive(round((profit - extraCosts) / n)))
  const other = background(i, year)
  const employer = salary && i.gmbh.insured ? employeeInsurance(salary, i, year).employer : 0
  const pension = salary ? i.gmbh.pension : 0
  const before = profit - extraCosts - n * (salary + employer + pension)
  const trade = tradeTax(before, i, year, true)
  const kst = computeKst({ year, profit: before })
  const surplus = before - trade.tax - kst.corporateTax - kst.soli
  const solve = (dividend: Cents) => {
    const p = ownerBurden({ salary, dividend }, i, year)
    const taxes = p.incomeTax + p.soli + p.churchTax - other
    return { ...p, taxes, dividend, net: salary + dividend - taxes - p.social - i.pensionSaving }
  }
  const most = positive(Math.floor(surplus / n))
  let owner = solve(key === 'gmbhPay' ? most : 0)
  if (key !== 'gmbhPay' && owner.net < i.privateNeed && most > 0) {
    // The salary does not cover the living costs: pay out as little as needed.
    let low = 0
    let high = most
    for (let step = 0; step < 22; step++) {
      const middle = Math.floor((low + high) / 2)
      if (solve(middle).net < i.privateNeed) low = middle
      else high = middle
    }
    owner = solve(high)
  }
  const kept = surplus - n * owner.dividend
  return finish(year, profit, i, {
    extraCosts, tradeTax: trade.tax, corporateTax: kst.corporateTax, incomeTax: n * (owner.incomeTax - other), soli: kst.soli + n * owner.soli, churchTax: n * owner.churchTax, social: n * (owner.social + employer),
    provision: n * (i.pensionSaving + pension), privateNet: n * owner.net, kept, latent: percentOf(positive(kept), 26.375),
  })
}

export function computeVariantYear(key: VariantKey, i: LegalFormInput, year: number, profit: Cents): VariantYear {
  return key === 'option' || key === 'gmbhKeep' || key === 'gmbhPay' ? companyVariant(key, i, year, profit) : personVariant(key, i, year, profit)
}

/** Which forms make sense: a sole trader has no partners, § 34a and the option need a partnership or a trade. */
export function variantsFor(i: Pick<LegalFormInput, 'partners' | 'freelance'>): VariantKey[] {
  return variantKeys.filter((k) => (k === 'sole' ? i.partners === 1 : k === 'partnership' || k === 'option' ? i.partners > 1 : true) && !(k === 'retained' && i.freelance))
}
export const variantLabel = (key: VariantKey, i: Pick<LegalFormInput, 'partners' | 'freelance'>): string =>
  key === 'sole' && i.freelance ? 'Freiberufler' : key === 'retained' && i.partners === 1 ? 'Einzelunternehmen mit § 34a EStG' : key === 'partnership' && i.freelance ? 'Freiberufliche Gesellschaft' : variantNames[key]

export function compareLegalForms(i: LegalFormInput): Variant[] {
  return variantsFor(i).map((key) => {
    const years = Array.from({ length: i.years }, (_, n) => computeVariantYear(key, i, i.year + n, round(i.profit * (1 + i.growth / 100) ** n)))
    const total = sum(years.map((y) => y.burden))
    const latent = sum(years.map((y) => y.latent))
    return { key, years, total, latent, final: total + latent }
  })
}

export interface ProfitCurve {
  profits: Cents[]
  rows: { key: VariantKey; burden: Cents[] }[]
}
/** Burden of one year over a range of profits. */
export function profitCurve(i: LegalFormInput, year: number, points = 16): ProfitCurve {
  const top = Math.max(200_000_00, Math.ceil((i.profit * 2) / 50_000_00) * 50_000_00)
  const profits = Array.from({ length: points }, (_, n) => round((top * (n + 1)) / points))
  return { profits, rows: variantsFor(i).map((key) => ({ key, burden: profits.map((p) => computeVariantYear(key, i, year, p).burden) })) }
}

/** Profit from which the company variant costs less than the person variant, to 100 euro; null when it never happens in the range. */
export function breakEven(i: LegalFormInput, year: number, person: VariantKey, company: VariantKey, top = 1_000_000_00): Cents | null {
  const better = (profit: Cents) => computeVariantYear(company, i, year, profit).burden < computeVariantYear(person, i, year, profit).burden
  const grid = Array.from({ length: 40 }, (_, n) => round((top * (n + 1)) / 40))
  const at = grid.findIndex((p, n) => better(p) && (grid[n + 1] === undefined || better(grid[n + 1]!)))
  if (at < 0) return null
  let low = at === 0 ? 0 : grid[at - 1]!
  let high = grid[at]!
  while (high - low > 100_00) {
    const middle = Math.floor((low + high) / 2)
    if (better(middle)) high = middle
    else low = middle
  }
  return Math.ceil(high / 100_00) * 100_00
}

/** From which profit each company variant beats the first person variant. */
export function breakEvens(i: LegalFormInput, year: number): { person: VariantKey; company: VariantKey; profit: Cents | null }[] {
  const [person, ...rest] = variantsFor(i)
  return rest.filter((k) => k === 'gmbhKeep' || k === 'gmbhPay' || k === 'option').map((company) => ({ person: person!, company, profit: breakEven(i, year, person!, company) }))
}
