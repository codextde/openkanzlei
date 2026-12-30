import { addDays, addMonths, type IsoDate, today, year } from '../dates.ts'
import { type Cents, percentOf } from '../money.ts'
import type { CrisisInput } from './crisis.ts'
import type { InvestmentInput, LeaseInput, LoanOffer } from './financing.ts'
import type { Transfer } from './giftTax.ts'
import type { LegalFormInput } from './legalForm.ts'
import { compulsoryShares, type Family, giftStillCounted, type Heir, portion, statutoryHeirs } from './succession.ts'
import { valuationSources, type ValuationInput } from './valuation.ts'
import type { WealthInput } from './wealth.ts'

export interface GiftCase {
  scenarios: { id: string; name: string; transfers: Transfer[] }[]
}
export interface SuccessionCase {
  /** Day of the death that is assumed. */
  date: IsoDate
  estate: Cents
  debts: Cents
  family: Family
  /** The spouse takes the higher share instead of the exact gains (§ 1371 Abs. 1 BGB). */
  gainsQuarter: boolean
  gifts: { receiver: string; date: IsoDate; value: Cents; toSpouse: boolean }[]
}
export interface LoanCase {
  amount: Cents
  offers: LoanOffer[]
}
export interface CaseInputs {
  legalForm: LegalFormInput
  valuation: ValuationInput
  gift: GiftCase
  succession: SuccessionCase
  wealth: WealthInput
  loans: LoanCase
  lease: LeaseInput
  investment: InvestmentInput
  crisis: CrisisInput
}
export type CaseKind = keyof CaseInputs
export const caseKinds: Record<CaseKind, string> = {
  legalForm: 'Rechtsformvergleich', valuation: 'Unternehmensbewertung', gift: 'Schenkung und Erbschaft', succession: 'Gesetzliche Erbfolge', wealth: 'Privatvermögen und Ruhestand',
  loans: 'Kreditvergleich', lease: 'Leasing oder Kauf', investment: 'Investitionsrechnung', crisis: 'Krisencheck',
}

export interface SuccessionResult {
  heirs: (Heir & { amount: Cents })[]
  compulsory: (Heir & { amount: Cents; supplement: Cents })[]
  net: Cents
  gifts: { counted: number; amount: Cents }[]
}
export function assessSuccession(c: SuccessionCase): SuccessionResult {
  const net = Math.max(0, c.estate - c.debts)
  const gifts = c.gifts.map((g) => {
    let years = 0
    while (years < 10 && addMonths(g.date, 12 * (years + 1)) <= c.date) years++
    const counted = g.date > c.date ? 0 : giftStillCounted(years, g.toSpouse)
    return { counted, amount: percentOf(g.value, counted * 100) }
  })
  const added = gifts.reduce((n, g) => n + g.amount, 0)
  return {
    heirs: statutoryHeirs(c.family, c.gainsQuarter).map((h) => ({ ...h, amount: portion(net, h.share) })),
    compulsory: compulsoryShares(c.family, c.gainsQuarter).map((h) => ({ ...h, amount: portion(net, h.share), supplement: portion(added, h.share) })),
    net, gifts,
  }
}

const relative = (name: string) => ({ name, alive: true, children: [] })
export const emptyTransfer = (id: string, day = today()): Transfer => ({ id, date: day, kind: 'gift', giver: '', receiver: '', relation: 'child', items: [], taxPaidByGiver: false, accruedGains: 0, estateDebts: 0, estateCosts: 0, receiverBirthDate: null, pensionValue: 0 })
export const defaultGift = (): GiftCase => ({ scenarios: [{ id: 'a', name: 'Szenario 1', transfers: [{ ...emptyTransfer('1'), giver: 'Schenker', receiver: 'Beschenkter', items: [{ id: '1', label: 'Vermögen', kind: 'money', value: 500_000_00, debts: 0 }] }] }] })
export const defaultSuccession = (): SuccessionCase => ({
  date: today(), estate: 500_000_00, debts: 0, gainsQuarter: true, gifts: [],
  family: { spouse: 'Ehegatte', regime: 'gains', children: [relative('Kind 1'), relative('Kind 2')], mother: { ...relative('Mutter') }, father: { ...relative('Vater') }, grandparents: { mother: 0, father: 0 } },
})
export const defaultLoans = (): LoanCase => ({
  amount: 200_000_00,
  offers: [
    { id: '1', name: 'Hausbank', amount: 200_000_00, rate: 4.4, kind: 'annuity', months: 120, grace: 0, payout: 100, fees: 0, grant: 0, fixed: 0 },
    { id: '2', name: 'Förderkredit', amount: 200_000_00, rate: 3.9, kind: 'linear', months: 120, grace: 24, payout: 100, fees: 0, grant: 0, fixed: 0 },
  ],
})
export const defaultLease = (tax = 30): LeaseInput => ({
  price: 60_000_00, months: 48, life: 6, declining: 0, tax, rate: 4, residual: 20_000_00,
  lease: { special: 5_000_00, monthly: 890_00, months: 48, buyout: null }, loan: { down: 10_000_00, rate: 4.9, months: 48, final: 0 },
})
export const defaultInvestment = (tax = 30): InvestmentInput => ({ amount: 100_000_00, flows: [22_000_00, 25_000_00, 25_000_00, 25_000_00, 25_000_00, 22_000_00], residual: 5_000_00, rate: 6, tax, life: 6 })
export const defaultWealth = (): WealthInput => ({
  date: addDays(`${year(today())}-01-01`, -1), persons: [{ name: 'Person 1', birthDate: null }], assets: [], debts: [], income: [], expenses: [], insurance: [], pensions: [],
  goal: { retireAge: 67, untilAge: 90, need: 3_000_00, inflation: 2, returnBefore: 4, returnAfter: 2.5, saving: 0, savingRise: 0, use: ['cash', 'securities', 'insurance'] },
})
export const defaultDiscount = (): ValuationInput['discount'] => ({
  years: [], taxRate: valuationSources.simplified.taxPercent, baseRate: valuationSources.baseRate.value, marketRisk: valuationSources.marketRisk.value, beta: 1, gearing: 30, extra: 3, growth: 1, debtRate: 4.5, debt: 0, cash: 0, outside: 0,
})
