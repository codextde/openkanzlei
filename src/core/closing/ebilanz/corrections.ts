import { type Cents, round, sum } from '../../money.ts'
import type { Placement, PartnerLine } from './model.ts'

export const correctionIds = { nonDeductible: 'fpl.additions.nonDeductableExpEStG4_5EStG4_7', tradeTax: 'fpl.additions.tradeTaxEStG4_5b', personalTax: 'fpl.additions.otherPersonalTax', allowance: 'fpl.deductions.InvestmentDeductionEStG7g.currYear' } as const

type Booked = Pick<Placement, 'name' | 'hgb' | 'amount'> & { nonDeductible?: number }

/** 30 % of the entertainment costs, whether or not somebody moved them to their own account already (§ 4 Abs. 5 Nr. 2 EStG). */
export function refusedEntertainment(accounts: Booked[]): Cents {
  const total = (name: RegExp) => sum(accounts.filter((a) => name.test(a.name)).map((a) => a.amount))
  const refused = total(/^Nicht abzugsfähige Bewirtungskosten/)
  return Math.max(refused, round((total(/^Bewirtungskosten/) + refused) * 0.3))
}

/** Additions that follow from the accounts: non-deductible expenses (§ 4 Abs. 5, 7 EStG), trade tax (§ 4 Abs. 5b EStG), other taxes on income (§ 12 Nr. 3 EStG). */
export function bookedCorrections(accounts: Booked[]): Record<string, Cents> {
  const total = (test: (a: Booked) => boolean) => sum(accounts.filter((a) => a.nonDeductible === 1 && test(a)).map((a) => a.amount))
  const isTax = (a: Booked) => a.hgb === 'guv.14'
  const isTradeTax = (a: Booked) => isTax(a) && a.name.includes('Gewerbesteuer')
  const rows: [string, Cents][] = [
    [correctionIds.nonDeductible, total((a) => !isTax(a) && !/Bewirtungskosten/.test(a.name)) + refusedEntertainment(accounts)],
    [correctionIds.tradeTax, total(isTradeTax)],
    [correctionIds.personalTax, total((a) => isTax(a) && !isTradeTax(a))],
  ]
  return Object.fromEntries(rows.filter(([, amount]) => amount !== 0))
}

/** Kind of capital account in the reconciliation of the partners' capital. */
export function capitalKind(name: string, liability: 'unlimited' | 'limited'): PartnerLine['kind'] {
  if (/Verlust/.test(name)) return 'VVK'
  if (/Kommandit-?[Kk]apital/.test(name)) return liability === 'limited' ? 'KK' : 'FK'
  return /Festkapital/.test(name) ? 'FK' : 'VK'
}
