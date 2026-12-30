import type { ChartName } from '../../../core/ledger/types.ts'

/**
 * Income that neither corporation tax nor income tax reaches, by number of the standard chart. Exempt from VAT is another
 * matter and not meant here; shares in companies are below.
 */
export const exemptAccounts: Record<ChartName, readonly string[]> = {
  // Investment grants, reserves released tax-free, other exempt income, unwinding of § 37 KStG, interest on refunds of trade tax and corporation tax, discount of provisions.
  skr03: ['2744', '2746', '2747', '2652', '2653', '2658', '2682'],
  skr04: ['4980', '4981', '4982', '7107', '7106', '7140'],
}

/** Results from shares in corporations: 95 % exempt or not deductible for corporations (§ 8b KStG), 60 % taxable for people (§ 3 Nr. 40, § 3c Abs. 2 EStG). */
export type ShareKind = 'dividend' | 'smallDividend' | 'gain' | 'writeUp' | 'loss' | 'cost'
export const shareAccounts: Record<ChartName, Record<ShareKind, readonly string[]>> = {
  skr03: {
    dividend: ['2615', '2616', '2617', '2626', '2656'],
    // The chart points to § 8b Abs. 4 KStG here: exempt only from a holding of 10 %.
    smallDividend: ['2625', '2655'],
    // Proceeds, less book value and costs of the sale.
    gain: ['2723', '2726', '2714', '8839', '8852', '2318', '4976'],
    // After a write-down that did not count: exempt in full (§ 8b Abs. 3 Satz 8 KStG).
    writeUp: ['2713', '2716'],
    loss: ['8819', '2313', '4977', '2323', '2326', '2328', '2440', '2441', '4871', '4873', '4876'],
    // Corporations deduct these in full (§ 8b Abs. 5 Satz 2 KStG).
    cost: ['2115', '2116', '4975'],
  },
  skr04: {
    dividend: ['7005', '7006', '7007', '7015', '7104'], smallDividend: ['7014', '7103'], gain: ['4901', '4906', '4914', '4852', '4867', '4858', '6857'], writeUp: ['4913', '4916'],
    loss: ['6892', '6898', '6858', '6903', '6906', '6908', '6290', '6291', '7204', '7255', '7214'], cost: ['7350', '7351', '6856'],
  },
}
export const shareKinds = Object.keys(shareAccounts.skr03) as ShareKind[]
