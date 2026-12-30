import { readAmazon } from './amazon.ts'
import { readEbay } from './ebay.ts'
import { readPaypal } from './paypal.ts'
import { readShopify } from './shopify.ts'
import { detect } from './table.ts'
import { type ReadResult, SettlementError } from './types.ts'

/** Finds the platform by the heading of the file and sorts its lines by payout. */
export function readSettlements(text: string): ReadResult {
  const { platform, head, rows } = detect(text)
  const result = { amazon: readAmazon, ebay: readEbay, paypal: readPaypal, shopify: readShopify }[platform](head, rows)
  const skipped = result.skipped.filter((s) => s.count > 0)
  if (result.settlements.length === 0) throw new SettlementError(skipped.some((s) => s.reason === 'open') ? 'In dieser Datei ist noch nichts ausgezahlt. Bitte laden Sie sie nach der Auszahlung noch einmal herunter.' : 'In dieser Datei stehen keine Umsätze.')
  return { platform, settlements: result.settlements, skipped }
}
