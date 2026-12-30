import type { ChartName } from '../../ledger/types.ts'
import type { RetailAccounts } from './proposal.ts'
import type { Platform } from './types.ts'

export const retailAccounts: Record<ChartName, RetailAccounts> = {
  skr03: { sale19: '8400', sale7: '8300', small: '8195', oss: '8320', export: '8120', deemed: '6760', fee: '6770', shipping: '6771', ads: '6772', payment: '6773', feeVat: '6776', shippingVat: '6777', adsVat: '6778', paymentReverse: '6779', reserve: '6755', tax: '6756', other: null },
  skr04: { sale19: '4400', sale7: '4300', small: '4185', oss: '4320', export: '4120', deemed: '8885', fee: '8895', shipping: '8896', ads: '8897', payment: '8898', feeVat: '8901', shippingVat: '8902', adsVat: '8903', paymentReverse: '8904', reserve: '8880', tax: '8881', other: null },
}
/** Accounts on which a settlement runs to zero, and where its payout waits for the bank statement. */
export const clearingAccounts: Record<ChartName, Record<Platform, string>> = {
  skr03: { amazon: '6750', ebay: '6751', paypal: '6752', shopify: '6753' },
  skr04: { amazon: '8875', ebay: '8876', paypal: '8877', shopify: '8878' },
}
export const transitAccount: Record<ChartName, string> = { skr03: '1360', skr04: '1460' }

export interface GoodsGroup {
  id: string
  name: string
  revenue: string[]
  goods: string[]
  /** Stock account, for the opening value of the year. */
  stock: string | null
  /** Category of the articles in the invoicing, to read the stock from there. */
  category: string | null
}
export const goodsGroups: Record<ChartName, GoodsGroup[]> = {
  skr03: [{ id: 'g19', name: 'Waren 19 %', revenue: ['8400'], goods: ['3400'], stock: '3980', category: null }, { id: 'g7', name: 'Waren 7 %', revenue: ['8300'], goods: ['3300'], stock: null, category: null }],
  skr04: [{ id: 'g19', name: 'Waren 19 %', revenue: ['4400'], goods: ['5400'], stock: '1140', category: null }, { id: 'g7', name: 'Waren 7 %', revenue: ['4300'], goods: ['5300'], stock: null, category: null }],
}
