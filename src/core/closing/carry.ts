import { type Account, standardNr } from '../ledger/types.ts'
import type { Cents } from '../money.ts'
import type { LegalGroup } from '../reports/statements.ts'

/** Closing balance of an account, debit minus credit. */
export interface ClosingBalance {
  account: Account
  amount: Cents
}
export interface CarryRules {
  legal: LegalGroup
  /** Where things go in the new year, in the account length of the client. */
  accounts: { profit: string; loss: string; capital: string; vatPrior: string; vatOlder: string }
  /** VAT accounts that are settled with the annual return and start the new year empty. */
  settledVat: ReadonlySet<string>
  /** Partnerships: capital account per partner with the private accounts that end up there. */
  partners: { capital: string; privateAccounts: string[] }[]
  /** Splits the result over the partners, credit positive, in the order of `partners`. */
  split: (result: Cents) => Cents[]
}

const isResult = (a: Account) => a.hgb?.startsWith('guv.') || a.kind === 'revenue' || a.kind === 'expense'
export const isPrivate = (a: Account) => a.eur?.startsWith('priv.') || (a.kind === 'equity' && /^94[0-9]\d/.test(standardNr(a)))

/**
 * Opening balances of the next year (§ 252 Abs. 1 Nr. 1 HGB): balance sheet accounts as they stand, the result in
 * the equity of the legal form, private accounts in the capital, settled VAT in one account.
 */
export function openingBalances(closing: ClosingBalance[], rules: CarryRules): Map<string, Cents> {
  const opening = new Map<string, Cents>()
  const add = (nr: string, amount: Cents) => void opening.set(nr, (opening.get(nr) ?? 0) + amount)
  const { accounts, partners } = rules
  let result = 0
  for (const { account, amount } of closing) {
    if (amount === 0 || account.kind === 'carry' || account.kind === 'stat') continue
    if (isResult(account)) result += amount
    else if (rules.legal !== 'kapges' && isPrivate(account)) {
      const owner = partners.find((p) => p.privateAccounts.includes(account.nr))
      if (owner) add(owner.capital, amount)
      else if (partners.length > 1) rules.split(-amount).forEach((part, i) => add(partners[i]!.capital, -part))
      else add(partners[0]?.capital ?? accounts.capital, amount)
    } else if (account.nr === accounts.vatPrior) add(accounts.vatOlder, amount)
    else add(rules.settledVat.has(account.nr) ? accounts.vatPrior : account.nr, amount)
  }
  if (rules.legal === 'kapges') {
    // One account for the result brought forward, on the side where it belongs.
    const total = result + (opening.get(accounts.profit) ?? 0) + (opening.get(accounts.loss) ?? 0)
    opening.delete(accounts.profit)
    opening.delete(accounts.loss)
    add(total > 0 ? accounts.loss : accounts.profit, total)
  } else if (partners.length) rules.split(-result).forEach((part, i) => add(partners[i]!.capital, -part))
  else add(accounts.capital, result)
  for (const [nr, amount] of opening) if (amount === 0) opening.delete(nr)
  return opening
}
