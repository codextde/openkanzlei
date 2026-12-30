import blz from '../../data/bank/blz.json' with { type: 'json' }
import { isIban } from '../checks.ts'
import { cleanIban, isSepaIban } from '../einvoice/ids.ts'

const banks = blz as unknown as Record<string, [name: string, bic: string]>

export interface BankInfo {
  name: string
  bic: string | null
}

/** Name and BIC of a German bank from its IBAN or its Bankleitzahl (list of the Bundesbank, src/data/bank/blz.json). */
export function bankOf(text: string | null | undefined): BankInfo | null {
  const code = cleanIban(text ?? '')
  const found = banks[code.startsWith('DE') ? code.slice(4, 12) : code]
  return found ? { name: found[0], bic: found[1] || null } : null
}

/** What is wrong with an IBAN for a SEPA payment, or null. */
export function ibanProblem(text: string | null | undefined): string | null {
  const iban = cleanIban(text ?? '')
  if (!iban) return 'Die IBAN fehlt.'
  if (!isIban(iban)) return 'Die IBAN stimmt nicht. Bitte die Ziffern vergleichen.'
  if (!isSepaIban(iban)) return 'In dieses Land geht keine SEPA-Zahlung.'
  if (iban.startsWith('DE') && !bankOf(iban)) return `Zur Bankleitzahl ${iban.slice(4, 12)} gibt es keine Bank.`
  return null
}

/** IBAN from Bankleitzahl and account number, as old MT940 files name the account. */
export function germanIban(code: string, account: string): string | null {
  if (!/^\d{8}$/.test(code) || !/^\d{1,10}$/.test(account)) return null
  const bban = code + account.padStart(10, '0')
  return `DE${String(98 - Number(BigInt(`${bban}131400`) % 97n)).padStart(2, '0')}${bban}`
}
