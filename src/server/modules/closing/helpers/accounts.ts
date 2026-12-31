import type { Chart } from '../../ledger/chart.ts'
import type { Client } from '../../../module.ts'

/** Accounts the year-end helpers post to, by meaning: [SKR03, SKR04]. */
const table = {
  prepaid: ['0980', '1900'], deferredIncome: ['0990', '3900'], disagio: ['0986', '1940'],
  deferredTaxAsset: ['0983', '1950'], deferredTaxLiability: ['0968', '3065'], deferredTaxExpense: ['2250', '7645'], deferredTaxIncome: ['2255', '7649'],
  tradeTaxProvision: ['0956', '3035'], corporateTaxProvision: ['0963', '3040'], corporateTax: ['2200', '7600'], soli: ['2208', '7608'], tradeTax: ['4320', '7610'], tradeTaxClaim: ['1540', '1435'], corporateTaxClaim: ['1549', '1450'],
  provisionOther: ['0970', '3070'], provisionStaff: ['0965', '3074'], provisionHolidays: ['0961', '3079'], provisionAccounts: ['0977', '3095'], provisionArchive: ['0966', '3096'], provisionWarranty: ['0974', '3090'],
  provisionReleased: ['2735', '4930'], provisionInterest: ['2144', '7362'], provisionDiscount: ['2684', '7142'],
  rawStock: ['3970', '1000'], goodsStock: ['3980', '1140'], unfinishedStock: ['7050', '1050'], unfinishedServiceStock: ['7080', '1080'], finishedStock: ['7110', '1110'],
  rawChange: ['3955', '5885'], goodsChange: ['3950', '5881'], unfinishedChange: ['8960', '4810'], unfinishedServiceChange: ['8970', '4815'], finishedChange: ['8980', '4800'],
  privateUse: ['1880', '2130'], carVat: ['8921', '4645'], carFree: ['8924', '4639'], commuteRefused: ['4679', '6689'], commuteContra: ['4680', '6690'],
  entertainment: ['4650', '6640'], entertainmentRefused: ['4654', '6644'], otherRefused: ['2308', '6968'],
  legalReserveIn: ['2496', '7765'], legalReserve: ['0846', '2930'], reserveIn: ['2499', '7780'], reserve: ['0855', '2960'],
  profitCarried: ['0860', '2970'], profitUsed: ['2860', '7700'], lossCarried: ['0868', '2978'], lossUsed: ['2868', '7720'], paidOut: ['2870', '7790'], payoutLiability: ['0755', '3519'], capitalTaxLiability: ['1746', '3760'],
  currencyLoss: ['2150', '6880'], currencyGain: ['2660', '4840'], currencyReceivables: ['1499', '1259'], currencyPayables: ['1659', '3349'],
  goodsReduced: ['8915', '4610'], goodsFull: ['8910', '4620'], goodsFree: ['8919', '4619'], interestIncome: ['2650', '7100'], interestPartner: ['2114', '7316'],
  interestLiability: ['1700', '3500'], accountsCost: ['4957', '6827'], legalCost: ['4950', '6825'], warrantyCost: ['4790', '6790'], staffCost: ['4120', '6020'], otherCost: ['4900', '6300'],
} as const satisfies Record<string, readonly [string, string]>
export type AccountKey = keyof typeof table

export const closingAccount = (client: Pick<Client, 'chart'>, chart: Chart, key: AccountKey): string => chart.std(table[key][client.chart === 'skr03' ? 0 : 1])
export const accountKeys = Object.keys(table) as AccountKey[]
