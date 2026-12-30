import { z } from 'zod'
import { addMonths } from '../../../core/dates.ts'
import { json } from '../../db.ts'
import type { FiscalYear } from '../clients/index.ts'
import { assetMovements, assets, grants, grantWear } from './assets.ts'
import { under } from '../../../core/public/accounts.ts'
import { wornBy } from '../../../core/public/assets.ts'
import { placeOf } from '../../../core/public/state.ts'
import { accountName, body, type Books, fiscalYearOf, nameOf } from './base.ts'
import { texts } from './closing.ts'
import type { ChangeRow } from './funds.ts'
import { isOthers, items } from './items.ts'
import { commitments } from './reservations.ts'
import { balanceAmounts, balanceSheet, openingAmounts, requireYear } from './statements.ts'

export interface Term {
  id: string
  label: string
  total: number
  /** Up to one year, one to five, more than five. */
  one: number
  five: number
  more: number
  before: number
}
const starts = (id: string, prefix: string) => id === prefix || id.startsWith(`${prefix}.`)

/** Forderungsspiegel and Verbindlichkeitenspiegel: what is due when. Loans take the terms typed for them, everything else its open items. */
export function terms(b: Books, fy: FiscalYear, side: 'claims' | 'debts'): Term[] {
  const sheet = balanceSheet(b, fy)
  const claims = side === 'claims'
  const tops = claims ? b.profile.places.claims : [b.profile.places.debts]
  const positions = (claims ? sheet.assets : sheet.liabilities).filter((p) => tops.some((top) => starts(p.id, top)))
  const rows = new Map(positions.map((p) => [p.id, { id: p.id, label: p.label, total: p.value, one: 0, five: 0, more: 0, before: p.before }]))
  const own = texts(b, fy)
  const list = claims ? b.profile.balance.assets : b.profile.balance.liabilities
  const longest = (nr: string) => list[placeOf(list, nr)]?.id
  const [year, fifth] = [addMonths(fy.end, 12), addMonths(fy.end, 60)]
  const add = (id: string | undefined, field: 'five' | 'more', amount: number) => {
    for (let part = id ?? ''; part; part = part.includes('.') ? part.slice(0, part.lastIndexOf('.')) : '') if (rows.has(part)) rows.get(part)![field] += amount
  }
  for (const i of items(b, { day: fy.end, direction: claims ? 'in' : 'out' })) if (i.due > year && !isOthers(i)) add(longest(i.counter), i.due > fifth ? 'more' : 'five', i.open)
  if (!claims) for (const [nr] of balanceAmounts(b, fy)) {
    const loan = json<{ five: number; more: number } | null>(own[`loan:${nr}`], null)
    if (loan) add(longest(nr), 'five', loan.five), add(longest(nr), 'more', loan.more)
  }
  for (const r of rows.values()) r.one = r.total - r.five - r.more
  return [...rows.values()].filter((r) => r.total || r.before || tops.includes(r.id))
}
/** Loan accounts with their balance, for typing in when they are due. */
export function loans(b: Books, fy: FiscalYear) {
  const own = texts(b, fy)
  return [...balanceAmounts(b, fy)].filter(([nr]) => under(b.profile.loans, nr)).map(([account, amount]) => ({ account, name: accountName(b, account), total: -amount, ...(json<{ five: number; more: number } | null>(own[`loan:${account}`], null) ?? { five: 0, more: 0 }) }))
}

export interface EquityRow {
  id: string
  label: string
  /** Last year, use of the last result, direct gains and losses, other changes with the result of the year, this year. */
  values: [number, number, number, number, number]
}
export function equity(b: Books, fy: FiscalYear): EquityRow[] {
  const sheet = balanceSheet(b, fy)
  const opening = openingAmounts(b, fy)
  const used = new Map(b.db.all<{ contra: string; amount: number }>("SELECT contra, SUM(CASE WHEN side = 'S' THEN amount ELSE -amount END * CASE WHEN reversal THEN -1 ELSE 1 END) AS amount FROM entries WHERE clientId = ? AND fiscalYearId = ? AND origin = 'public:result' GROUP BY contra", [b.clientId, fy.id]).map((r) => [r.contra, r.amount]))
  const { places, accounts, resultRule } = b.profile
  const positions = sheet.liabilities.filter((p) => p.id.startsWith(`${places.equity}.`) && p.accounts)
  const place = (nr: string) => positions[placeOf(positions, nr)]?.id
  const [waiting, general] = [resultRule.kind === 'waits' ? place(accounts.result) : undefined, place(accounts.generalReserve)]
  const total = [...used.values()].reduce((n, x) => n + x, 0)
  const rows = positions.map((p): EquityRow => {
    const before = [...opening].filter(([nr]) => place(nr) === p.id).reduce((n, [, amount]) => n - amount, 0)
    const use = p.id === waiting ? -total : [...used].filter(([nr]) => place(nr) === p.id).reduce((n, [, amount]) => n + amount, 0)
    const direct = p.id === general ? sheet.direct : 0
    return { id: p.id, label: p.label, values: [before, use, direct, p.value - before - use - direct, p.value] }
  })
  const sum = rows.reduce((n, r) => n.map((x, k) => x + r.values[k]!) as EquityRow['values'], [0, 0, 0, 0, 0] as EquityRow['values'])
  return [...rows, { id: places.equity, label: b.profile.balance.liabilities.find((p) => p.id === places.equity)!.label, values: sum }]
}

/** Sonderposten: grants and contributions still to be released. */
export function grantRows(b: Books, fy: FiscalYear) {
  const list = new Map(assets(b).map((a) => [a.id, a]))
  const rows = new Map<string, { account: string; name: string; amount: number; released: number; value: number }>()
  for (const g of grants(b)) {
    const a = list.get(g.assetId)!
    if (g.start > fy.end || (a.disposedOn && a.disposedOn <= fy.end)) continue
    const row = rows.get(g.account) ?? { account: g.account, name: accountName(b, g.account), amount: 0, released: 0, value: 0 }
    const worn = wornBy(grantWear(a, g), fy.end)
    row.amount += g.amount
    row.released += worn
    row.value += g.amount - worn
    rows.set(g.account, row)
  }
  return [...rows.values()]
}
export function carriedOver(b: Books, fy: FiscalYear) {
  const next = fiscalYearOf(b, Number(fy.start.slice(0, 4)) + 1)
  return next ? b.db.all<ChangeRow>("SELECT * FROM publicBudgetChanges WHERE clientId = ? AND fiscalYearId = ? AND kind = 'carry' AND status = 'approved' ORDER BY product, account", [b.clientId, next.id]).map((c) => ({ id: c.id, product: c.product, account: c.account, name: accountName(b, c.account), measure: c.measure, amount: c.amount, reason: c.reason, approved: nameOf(b.db, c.decidedBy) })) : []
}

export const annexesApi = {
  annexes: body('rewe:read', { year: z.number().int() }, (c, i) => {
    const fy = requireYear(c, i.year)
    return { assets: assetMovements(c, fy), claims: terms(c, fy, 'claims'), debts: terms(c, fy, 'debts'), loans: loans(c, fy), equity: equity(c, fy), grants: grantRows(c, fy), carried: carriedOver(c, fy), commitments: commitments(c, i.year, fy.id).filter((x) => x.used).map((x) => ({ ...x, name: accountName(c, x.account) })) }
  }),
}
