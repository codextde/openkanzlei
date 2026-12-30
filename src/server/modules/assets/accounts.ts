import type { ChartName } from '../../../core/ledger/types.ts'
import { AppError } from '../../module.ts'
import type { Chart } from '../ledger/chart.ts'
import type { Asset } from './types.ts'

type Pair = Record<ChartName, string>
const a = (skr03: string, skr04: string): Pair => ({ skr03, skr04 })

/** Standard accounts of everything the register books. */
const table = {
  depreciation: a('4830', '6220'),
  building: a('4831', '6221'),
  vehicle: a('4832', '6222'),
  intangible: a('4822', '6200'),
  lowValue: a('4855', '6260'),
  pool: a('4862', '6264'),
  special: a('4851', '6241'),
  specialVehicle: a('4852', '6242'),
  specialHousing: a('4856', '6245'),
  specialOther: a('4850', '6240'),
  reduction: a('4853', '6243'),
  reductionVehicle: a('4854', '6244'),
  down: a('4840', '6230'),
  downIntangible: a('4826', '6210'),
  downOwn: a('4827', '6211'),
  downGoodwill: a('4825', '6209'),
  downFinancial: a('4870', '7200'),
  downShares: a('4871', '7204'),
  up: a('2710', '4910'),
  upIntangible: a('2711', '4911'),
  upFinancial: a('2712', '4912'),
  upShares: a('2713', '4913'),
  calc: a('4993', '6976'),
  calcContra: a('2893', '6986'),
  outGain: a('2315', '4855'),
  outGainIntangible: a('2316', '4856'),
  outGainFinancial: a('2317', '4857'),
  outGainShares: a('2318', '4858'),
  outLoss: a('2310', '6895'),
  outLossIntangible: a('2311', '6896'),
  outLossFinancial: a('2312', '6897'),
  outLossShares: a('2313', '6898'),
  saleGain: a('8820', '4845'),
  saleLoss: a('8801', '6885'),
  saleGainFree: a('8829', '4849'),
  saleLossFree: a('8800', '6889'),
  saleGainExport: a('8827', '4844'),
  saleLossExport: a('8807', '6884'),
  saleGainEu: a('8828', '4848'),
  saleLossEu: a('8808', '6888'),
  saleGainFinancial: a('8838', '4851'),
  saleLossFinancial: a('8818', '6891'),
  saleGainShares: a('8839', '4852'),
  saleLossShares: a('8819', '6892'),
  withdrawal: a('8910', '4620'),
  withdrawalFree: a('8905', '4605'),
  private: a('1880', '2130'),
  insurance: a('2742', '4970'),
  receivable: a('1500', '1300'),
  bank: a('1200', '1800'),
  grant: a('0948', '2998'),
  grantIncome: a('2743', '4975'),
  accrual: a('0980', '1900'),
  disagio: a('0986', '1940'),
  disagioCost: a('2123', '7323'),
  interest: a('2120', '7320'),
  fee: a('4970', '6855'),
  loan: a('0630', '3150'),
  leaseVehicle: a('4570', '6560'),
  leaseMachine: a('4810', '6498'),
  leaseEquipment: a('4965', '6840'),
  leaseProperty: a('4215', '6316'),
  leaseDebt: a('0660', '3180'),
  reserve: a('0931', '2981'),
  reserveReplacement: a('0932', '2982'),
  toReserve: a('2342', '6922'),
  toReserveShares: a('2343', '6924'),
  toReserveReplacement: a('2344', '6928'),
  fromReserve: a('2727', '4927'),
  fromReserveShares: a('2728', '4928'),
  fromReserveReplacement: a('2729', '4929'),
  reserveCost: a('4859', '6249'),
  surcharge: a('9891', '9891'),
  surchargeContra: a('9890', '9890'),
  lowValueAssets: a('0480', '0670'),
  poolAssets: a('0485', '0675'),
} as const
export type AccountKey = keyof typeof table

/** Number of a standard account in the chart of the client. */
export function standardAccount(chart: Chart, key: AccountKey): string {
  const nr = chart.std(table[key][chart.name])
  if (!chart.get(nr)) throw new AppError(`Das Konto ${nr} fehlt im Kontenplan.`)
  return nr
}

const family = (position: string | undefined): 'intangible' | 'financial' | 'tangible' => (position?.startsWith('aktiva.A.I.') ? 'intangible' : position?.startsWith('aktiva.A.III') ? 'financial' : 'tangible')
export const familyOf = (chart: Chart, account: string) => family(chart.get(account)?.hgb)
/** Accounts of shares in corporations: their gains and losses have accounts of their own for § 3 Nr. 40 EStG and § 8b KStG. */
const shares: Record<ChartName, string[]> = { skr03: ['0502', '0503', '0517', '0519', '0530', '0538'], skr04: ['0804', '0806', '0808', '0829', '0850', '0910'] }
export const isShare = (chart: Chart, account: string) => shares[chart.name].some((nr) => chart.std(nr) === account)
const isVehicle = (chart: Chart, account: string) => chart.get(account)?.afa === table.vehicle[chart.name]

/** Accounts for down payments and assets under construction: the fourth position of tangible, the last of intangible assets. */
export const underConstruction = (chart: Chart, account: string): boolean => /^aktiva\.A\.(II|I)\.4$/.test(chart.get(account)?.hgb ?? '')

export type DueKind = 'plan' | 'special' | 'reduction' | 'down' | 'up' | 'grant' | 'lease' | 'disagio'

/** Expense (or income) account of a depreciation. */
export function expenseAccount(chart: Chart, asset: Pick<Asset, 'account' | 'type' | 'plans'>, kind: DueKind, method: string, special?: string): string {
  const position = chart.get(asset.account)?.hgb
  const kindOf = family(position)
  const vehicle = isVehicle(chart, asset.account)
  if (kind === 'special') return standardAccount(chart, special === 'rentalHousing' ? 'specialHousing' : special === 'other' ? 'specialOther' : vehicle ? 'specialVehicle' : 'special')
  if (kind === 'reduction') return standardAccount(chart, vehicle ? 'reductionVehicle' : 'reduction')
  if (kind === 'down') return standardAccount(chart, asset.type === 'goodwill' ? 'downGoodwill' : isShare(chart, asset.account) ? 'downShares' : kindOf === 'financial' ? 'downFinancial' : position === 'aktiva.A.I.1' ? 'downOwn' : kindOf === 'intangible' ? 'downIntangible' : 'down')
  if (kind === 'up') return standardAccount(chart, isShare(chart, asset.account) ? 'upShares' : kindOf === 'financial' ? 'upFinancial' : kindOf === 'intangible' ? 'upIntangible' : 'up')
  if (method === 'immediate') return standardAccount(chart, 'lowValue')
  if (method === 'pool') return standardAccount(chart, 'pool')
  const own = chart.get(asset.account)?.afa
  if (own && chart.get(chart.std(own))) return chart.std(own)
  return standardAccount(chart, asset.type === 'building' ? 'building' : kindOf === 'intangible' ? 'intangible' : 'depreciation')
}

/** Accounts of a disposal: remaining book value and proceeds, each by profit or loss (§ 275 HGB shows the net amount). */
export function disposalAccounts(chart: Chart, account: string, gain: boolean, vat: 'vat' | 'free' | 'export' | 'eu'): { out: string; sale: string } {
  const kind = familyOf(chart, account)
  const suffix = isShare(chart, account) ? 'Shares' : kind === 'intangible' ? 'Intangible' : kind === 'financial' ? 'Financial' : ''
  const side = gain ? 'Gain' : 'Loss'
  const sale = kind === 'financial' ? suffix : { vat: '', free: 'Free', export: 'Export', eu: 'Eu' }[vat]
  return { out: standardAccount(chart, `out${side}${suffix}` as AccountKey), sale: standardAccount(chart, `sale${side}${sale}` as AccountKey) }
}
