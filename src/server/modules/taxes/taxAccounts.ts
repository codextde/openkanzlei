import type { Client } from '../../module.ts'
import type { Chart } from '../ledger/chart.ts'

type Pair = readonly [skr03: string, skr04: string]
/** Where a tax stands in the books. The first account of a list is the one this module books to. */
interface Places {
  /** Tax of the current year. */
  current: Pair
  /** Second account of the current year: the surcharge. */
  soli?: Pair
  /** Paid and refunded for earlier years without a provision or claim. */
  earlier: Pair[]
  soliEarlier?: Pair
  /** Refunds for earlier years, where they have accounts of their own. */
  refund?: Pair
  soliRefund?: Pair
  provision: Pair[]
  claim: Pair[]
}
const table = {
  kst: { current: ['2200', '7600'], soli: ['2208', '7608'], earlier: [['2203', '7603'], ['2204', '7604'], ['2209', '7609'], ['2210', '7607']], soliEarlier: ['2209', '7609'], refund: ['2204', '7604'], soliRefund: ['2210', '7607'], provision: [['0963', '3040']], claim: [['1549', '1450']] },
  gewst: { current: ['4320', '7610'], earlier: [['2281', '7641'], ['2280', '7640'], ['2282', '7642']], provision: [['0956', '3035'], ['0957', '3030']], claim: [['1540', '1435']] },
} as const satisfies Record<string, Places>
const single = {
  /** Withheld on a distribution and owed to the tax office. */
  withheld: ['1746', '3760'], payout: ['0755', '3519'], profitCarried: ['0860', '2970'], bank: ['1200', '1800'],
  /** § 233a AO and other charges, neither deductible (§ 4 Abs. 5b EStG, § 10 Nr. 2 KStG). */
  interest: ['2105', '7308'], fee: ['2104', '7304'], interestTrade: ['2102', '7302'],
  /** The same for VAT and wage tax, which are deductible. */
  interestBusiness: ['2107', '7305'], feeBusiness: ['2103', '7303'],
  wageTax: ['1741', '3730'],
  /** Interest the office pays is taxable (§ 20 Abs. 1 Nr. 7 Satz 3 EStG). */
  interestIncome: ['2657', '7105'],
  privateTax: ['1810', '2150'], paidAhead: ['2870', '7790'],
} as const satisfies Record<string, Pair>

export type LedgerTax = keyof typeof table
export interface TaxPlaces {
  current: string
  soli: string | null
  earlier: string[]
  soliEarlier: string | null
  refund: string
  soliRefund: string | null
  provision: string[]
  claim: string[]
}
export function taxPlaces(client: Pick<Client, 'chart'>, chart: Chart, tax: LedgerTax): TaxPlaces {
  const nr = (p: Pair) => chart.std(p[client.chart === 'skr03' ? 0 : 1])
  const t: Places = table[tax]
  return { current: nr(t.current), soli: t.soli ? nr(t.soli) : null, earlier: t.earlier.map(nr), soliEarlier: t.soliEarlier ? nr(t.soliEarlier) : null, refund: nr(t.refund ?? t.earlier[0]!), soliRefund: t.soliRefund ? nr(t.soliRefund) : null, provision: t.provision.map(nr), claim: t.claim.map(nr) }
}
export const taxAccount = (client: Pick<Client, 'chart'>, chart: Chart, key: keyof typeof single): string => chart.std(single[key][client.chart === 'skr03' ? 0 : 1])
