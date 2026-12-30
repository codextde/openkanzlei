import { formatEuro } from '../money.ts'
import type { BalanceLine } from './csvTable.ts'

export interface Difference {
  account: string
  name: string
  theirs: number
  ours: number
  difference: number
}

/** Where personal accounts are listed one by one, the collective account repeats their sum and must not count twice. */
export function withoutCollective(lines: BalanceLine[], isPersonal: (nr: string) => 'customer' | 'supplier' | null, collective: { customer: string; supplier: string }): { lines: BalanceLine[]; dropped: string[]; notes: string[] } {
  const notes: string[] = []
  const dropped: string[] = []
  for (const kind of ['customer', 'supplier'] as const) {
    const persons = lines.filter((l) => isPersonal(l.account) === kind)
    const total = lines.find((l) => l.account === collective[kind])
    if (!persons.length || !total || total.balance === 0) continue
    const sum = persons.reduce((n, l) => n + l.balance, 0)
    if (sum === total.balance) dropped.push(total.account)
    else notes.push(`Das Sammelkonto ${total.account} (${formatEuro(total.balance)}) und die ${kind === 'customer' ? 'Debitoren' : 'Kreditoren'} (${formatEuro(sum)}) weichen voneinander ab. Beide bleiben stehen.`)
  }
  return { lines: lines.filter((l) => !dropped.includes(l.account)), dropped, notes }
}

/** Balance by balance; accounts that are zero on both sides say nothing. */
export function compareBalances(theirs: { account: string; name: string; balance: number }[], ours: Map<string, { name: string; balance: number }>): { differences: Difference[]; same: number } {
  const rows = new Map<string, Difference>()
  for (const t of theirs) {
    const row = rows.get(t.account) ?? { account: t.account, name: t.name, theirs: 0, ours: 0, difference: 0 }
    row.theirs += t.balance
    rows.set(t.account, row)
  }
  for (const [account, o] of ours) {
    const row = rows.get(account) ?? { account, name: o.name, theirs: 0, ours: 0, difference: 0 }
    row.ours = o.balance
    row.name ||= o.name
    rows.set(account, row)
  }
  const all = [...rows.values()].map((r) => ({ ...r, difference: r.ours - r.theirs })).filter((r) => r.ours !== 0 || r.theirs !== 0)
  return { differences: all.filter((r) => r.difference !== 0).sort((a, b) => a.account.length - b.account.length || a.account.localeCompare(b.account)), same: all.filter((r) => r.difference === 0).length }
}
