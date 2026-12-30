import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'
import { bankAccounts, ledgerBalance, reconcile } from './accounts.ts'
import { rateOn, toEuro } from './rates.ts'

export interface BankBalance {
  accounts: { id: number | null; name: string; balance: number; date: string }[]
  balance: number
}

/** Money on the accounts on a day, without trust accounts: by the last statement, and by the books where there is none. */
export function bankBalance(db: Db, client: Client, day: string): BankBalance {
  const own = bankAccounts(db, client.id).filter((a) => a.active)
  const accounts: BankBalance['accounts'] = own.filter((a) => !a.trust).map((a) => {
    const state = reconcile(db, a, day)
    const rate = rateOn(db, a.currency, day)
    const balance = rate ? toEuro(state.bank ?? state.ledger, rate.rate) : ledgerBalance(db, client.id, a.account, day)
    return { id: a.id, name: a.name, balance, date: state.date ?? day }
  })
  const covered = new Set(own.map((a) => a.account))
  for (const a of getChart(db, client).all().filter((x) => x.bank && !covered.has(x.nr))) {
    const balance = ledgerBalance(db, client.id, a.nr, day)
    if (balance !== 0) accounts.push({ id: null, name: a.name, balance, date: day })
  }
  return { accounts, balance: accounts.reduce((n, a) => n + a.balance, 0) }
}
