import { type Cents, sum } from '../../money.ts'
import { type BookAccount, bookAccount, type BookKind, bookNames, type PartnerBook } from '../partnerBook.ts'
import { type BookedAccount, buildEbilanz, type Ebilanz } from './model.ts'
import type { Taxonomy } from './taxonomy.ts'

const [tangible, receivable, revenue, cost] = ['bs.ass.fixAss.tan', 'bs.ass.currAss.receiv', 'is.netIncome.regular.operatingTC.otherOpRevenue', 'is.netIncome.regular.operatingTC.otherCost']
const depreciation = 'is.netIncome.regular.operatingTC.deprAmort.fixAss'
const buildings = `${tangible}.landBuildings.buildingsOnOwnLand`
/** Position of every account of the small charts in partnerBook.ts, core taxonomy. */
export const partnerElements: Record<BookKind, Record<string, string>> = {
  special: {
    '0100': `${buildings}.land`, '0200': `${buildings}.buildings`, '0300': `${tangible}.otherEquipm.misc`, '0400': 'bs.ass.fixAss.fin.particip.corporations', '0500': `${receivable}.colEntity`, '0600': `${receivable}.other.misc`,
    '3000': 'bs.eqLiab.accruals.other', '3100': 'bs.eqLiab.liab.bank.misc', '3200': 'bs.eqLiab.liab.other.other',
    '4000': `${revenue}.specialPurpose.services`, '4100': `${revenue}.specialPurpose.rent`, '4200': `${revenue}.specialPurpose.interest`, '4300': `${revenue}.specialPurpose.other`, '4700': `${revenue}.ownConsumption.privateUseVehicles`,
    '4800': `${revenue}.miscellaneous`, '4810': `${revenue}.miscellaneous`,
    '5000': `${depreciation}.tan.otherMisc`, '5100': 'is.netIncome.regular.fin.netInterest.expenses.regularInterest.other', '5200': `${cost}.misc`, '5300': `${cost}.businessTravelOwner`, '5400': `${cost}.insurance`,
    '5500': `${cost}.miscellaneous`, '5600': `${cost}.miscellaneous`, '5800': `${cost}.miscellaneous`, '5810': `${cost}.miscellaneous`,
  },
  supplement: {
    '0100': 'bs.ass.fixAss.intan.goodwill', '0200': `${buildings}.land`, '0300': `${buildings}.buildings`, '0400': `${tangible}.otherEquipm.misc`, '0500': 'bs.ass.currAss.inventory.other', '0600': `${receivable}.other.misc`,
    '3000': 'bs.eqLiab.liab.other.other', '4000': `${revenue}.miscellaneous`, '5000': `${depreciation}.tan.otherMisc`, '5500': `${cost}.misc`,
  },
}
/** Depreciation follows the asset it belongs to. */
const written: Record<BookKind, Record<string, string>> = {
  special: { '0200': `${depreciation}.tan.buildings` },
  supplement: { '0100': `${depreciation}.goodwill`, '0300': `${depreciation}.tan.buildings` },
}
const capital = 'bs.eqLiab.equity.subscribed.privateAccountSP'

export interface PartnerRecordInput {
  taxonomy: Taxonomy
  kind: BookKind
  book: PartnerBook
  /** Depreciation of the year by the account of the asset, and whether every movable asset is a car. */
  depreciation: { account: string; amount: Cents }[]
  carsOnly: boolean
}

/** A partner's own balance sheet as a record of its own (§ 5b Abs. 1 EStG): tax law only, capital as with a sole trader. */
export function buildPartnerRecord({ taxonomy, kind, book, depreciation: parts, carsOnly }: PartnerRecordInput): Ebilanz {
  const accounts: BookedAccount[] = []
  const add = ({ nr, name, hgb, side }: Pick<BookAccount, 'nr' | 'name' | 'hgb' | 'side'>, amount: Cents, element: string) => {
    if (amount) accounts.push({ nr, name, kind: ({ asset: 'asset', debt: 'liability', income: 'revenue', cost: 'expense', capital: 'equity' } as const)[side], hgb, amount, element })
  }
  const hasBuilding = book.rows.some((r) => r.nr === (kind === 'special' ? '0200' : '0300') && (r.start || r.end))
  for (const r of book.rows) {
    if (r.side === 'capital') continue
    const debit = r.side === 'asset' || r.side === 'cost' ? r.end : -r.end
    if (r.nr === '5000') {
      const known = parts.filter((p) => written[kind][p.account])
      for (const account of new Set(known.map((p) => p.account))) add(r, sum(known.filter((p) => p.account === account).map((p) => p.amount)), written[kind][account]!)
      add(r, debit - sum(known.map((p) => p.amount)), partnerElements[kind][r.nr]!)
      continue
    }
    const element = r.name === 'Grund und Boden' && !hasBuilding ? `${tangible}.landBuildings.landWithoutBuildings` : kind === 'special' && r.nr === '0300' && carsOnly ? `${tangible}.otherEquipm.passengerCars` : partnerElements[kind][r.nr]!
    add(r, debit, element)
  }
  // What was booked on the capital itself counts as put in or taken out.
  const c = book.capital
  const direct = c.closing - c.opening - c.deposits + c.withdrawals - c.result
  const [deposits, withdrawals] = [c.deposits + Math.max(0, direct), c.withdrawals + Math.max(0, -direct)]
  add(bookAccount(kind, '2000')!, -c.opening, `${capital}.beginYear`)
  add(bookAccount(kind, '2100')!, -deposits, `${capital}.incomeUseDeposits`)
  add(bookAccount(kind, '2200')!, withdrawals, `${capital}.incomeUseWithdrawals`)
  return buildEbilanz({
    taxonomy, form: 'MU', special: kind === 'special', standard: 'AO', accounts, exceptions: {}, balanceProfit: false, capital: { previous: c.opening, adjustment: 0, withdrawals, contributions: deposits }, partners: [], corrections: {}, matters: [],
  })
}
export const recordCode: Record<BookKind, 'SB' | 'EB'> = { special: 'SB', supplement: 'EB' }
export const recordTitle = (kind: BookKind, year: string, name: string): string => `${bookNames[kind]} ${year} ${name}`
