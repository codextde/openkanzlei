import { type Account, standardNr } from '../../../core/ledger/types.ts'
import { formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { balancesAt } from '../reports/data.ts'

/** Money on its way, passing items, cost centres, wages, other: they only pass amounts on and are empty when everything is booked. */
const standard = { skr03: ['1360', '1590', '1380', '1755', '1792'], skr04: ['1460', '1370', '1498', '3790', '3630'] } as const
/** Accounts a client added for the same purpose; what partners owe on theirs is a real claim. */
const isOwn = (a: Account) => Boolean(a.own) && /^(aktiva\.B\.II\.4|passiva\.C\.8)/.test(a.hgb ?? '') && /transit|verrechnungskonto|interimskonto|durchlauf|ungeklärt/i.test(a.name) && !/gesellschafter|geschäftsführer|inhaber/i.test(a.name)

/** Clearing accounts that are not zero at the end of the year, in words. */
export function openClearing(db: Db, client: Client, fy: FiscalYear): { nr: string; text: string }[] {
  const numbers: readonly string[] = standard[client.chart]
  return balancesAt(db, client, fy, fy.end)
    .list.filter((b) => b.amount !== 0 && (numbers.includes(standardNr(b.account)) || isOwn(b.account)))
    .map((b) => ({ nr: b.account.nr, text: `${b.account.nr} ${b.account.name} ${formatEuro(b.amount)}` }))
}
