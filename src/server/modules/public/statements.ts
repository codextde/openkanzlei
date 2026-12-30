import { z } from 'zod'
import { type Side, under } from '../../../core/public/accounts.ts'
import { byPrefix, placeOf, type Position, type Settling } from '../../../core/public/state.ts'
import { type Amounts, fillPositions, topSum } from '../../../core/public/statements.ts'
import { AppError, zDate, zId } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { type EntryRow, updateEntry } from '../ledger/service.ts'
import { accountName, begins, body, type Books, fiscalYearOf, products, requireAccount, requireProduct } from './base.ts'
import { bySelf } from './follow.ts'
import { type Cell, financeValues, inScope, resultValues, rowSum, type Scope, updatedPlan, withPayments } from './plan.ts'

const sides = (b: Books, ...names: Side[]) => begins('p.account', names.flatMap((n) => b.profile.classes[n]))
/** Income, expenses, receipts and payments booked, by product and measure. */
export function booked(b: Books, fy: FiscalYear, to = fy.end): Cell[] {
  return b.db.all<Cell>(
    `SELECT COALESCE(e.cost1, '') AS product, p.account, COALESCE(e.cost2, '') AS measure, SUM(CASE WHEN ${sides(b, 'income', 'payment')} THEN p.credit - p.debit ELSE p.debit - p.credit END) AS amount
     FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND p.fiscalYearId = ? AND p.date <= ? AND p.phase <> 'open' AND ${sides(b, 'income', 'expense', 'receipt', 'payment')} GROUP BY 1, 2, 3 HAVING amount <> 0`,
    [b.clientId, fy.id, to],
  )
}
/** Debit minus credit of the accounts of the balance sheet, opening balances included. */
export function balanceAmounts(b: Books, fy: FiscalYear, to = fy.end): Amounts {
  return new Map(b.db.all<{ account: string; amount: number }>(`SELECT account, SUM(debit - credit) AS amount FROM postings p WHERE clientId = ? AND fiscalYearId = ? AND date <= ? AND ${sides(b, 'asset', 'liability')} GROUP BY account HAVING amount <> 0`, [b.clientId, fy.id, to]).map((r) => [r.account, r.amount]))
}
export function openingAmounts(b: Books, fy: FiscalYear): Amounts {
  return new Map(b.db.all<{ account: string; amount: number }>(`SELECT account, SUM(debit - credit) AS amount FROM postings p WHERE clientId = ? AND fiscalYearId = ? AND phase = 'open' AND ${sides(b, 'asset', 'liability')} GROUP BY account HAVING amount <> 0`, [b.clientId, fy.id]).map((r) => [r.account, r.amount]))
}
const liquidSum = (b: Books, a: Amounts) => [...a].reduce((n, [nr, amount]) => n + (under(b.profile.liquid, nr) ? amount : 0), 0)

/** A column is a year as booked, or cells of a plan. */
export type StatementColumn = { fy: FiscalYear; to?: string } | { cells: Cell[]; /** Payments follow the income and expenses. */ derive: boolean }
export interface StatementRow {
  nr: string
  label: string
  kind: 'in' | 'out' | 'sum'
  values: number[]
}

/** Number of the k-th row after a row, also for sums like "S13". */
const follow = (nr: string, k: number) => nr.replace(/\d+$/, (n) => String(Number(n) + k))
/** Rows of the income or finance statement with any number of columns; parts of the municipality also show their internal charges. */
export function statementRows(b: Books, kind: 'result' | 'finance', scope: Scope, columns: StatementColumn[]): StatementRow[] {
  const { profile } = b
  const finance = kind === 'finance'
  const test = inScope(b, scope)
  const all = columns.map((c) => ('fy' in c ? booked(b, c.fy, c.to) : c.derive && finance ? withPayments(b, c.cells) : c.cells).filter((x) => test(x.product)))
  const values = all.map((cells) => (finance ? financeValues : resultValues)(b, cells))
  const filled = (rows: typeof profile.result) => rows.map((r) => ({ nr: r.nr, label: r.label, kind: r.kind, values: values.map((v) => v[r.nr]!) }))
  const main = filled(finance ? profile.finance : profile.result)
  if (finance || !scope.product || !profile.internal.length) return main
  const [income, expense] = filled(profile.internal)
  const result = main.at(-1)!
  const nr = (k: number) => follow(result.nr, k)
  return [...main.slice(0, -1), { ...result, label: 'Ergebnis vor Berücksichtigung der internen Leistungsbeziehungen' }, { ...income!, nr: nr(1) }, { ...expense!, nr: nr(2) }, { nr: nr(3), label: 'Teilergebnis', kind: 'sum', values: result.values.map((v, k) => v + income!.values[k]! - expense!.values[k]!) }]
}

export interface Report {
  heads: string[]
  rows: StatementRow[]
  /** Below the sum: transfers to equity, or the way to the liquid funds. */
  notes: StatementRow[]
}
/** Ergebnis- and Finanzrechnung with the six columns of the official form. */
export function report(b: Books, kind: 'result' | 'finance', fy: FiscalYear, scope: Scope = {}, to = fy.end): Report {
  const year = Number(fy.start.slice(0, 4))
  const before = fiscalYearOf(b, year - 1)
  const plan = updatedPlan(b, fy, fiscalYearOf(b, year + 1))
  const columns: StatementColumn[] = [before ? { fy: before } : { cells: [], derive: false }, { cells: plan.cells, derive: true }, { cells: plan.carriedIn, derive: true }, { fy, to }, { cells: plan.carriedOut, derive: true }]
  const arrange = (v: number[]) => [v[0]!, v[1]!, v[2]!, v[3]!, v[3]! - v[1]!, v[4]!]
  const rows = statementRows(b, kind, scope, columns).map((r) => ({ ...r, values: arrange(r.values) }))
  const heads = [`Ergebnis ${year - 1}`, `Fortgeschriebener Ansatz ${year}`, 'davon aus dem Vorjahr übertragen', `Ist ${year}`, 'Vergleich Ansatz und Ist', `Übertragen nach ${year + 1}`]
  if (kind === 'result') {
    if (scope.product) return { heads, rows, notes: [] }
    const own = columns.map((c) => resultValues(b, 'fy' in c ? booked(b, c.fy, c.to) : c.cells))
    return { heads, rows, notes: b.profile.resultNotes.map((r) => ({ nr: r.nr, label: r.label, kind: r.kind, values: arrange(own.map((v) => v[r.nr]!)) })) }
  }
  if (scope.product) return { heads, rows, notes: [] }
  const only = (now: number, last: number) => [last, 0, 0, now, 0, 0]
  const now = liquidity(b, fy, to)
  const last = before ? liquidity(b, before) : null
  const nr = b.profile.finance.at(-1)!.nr
  const notes: StatementRow[] = [
    { nr: follow(nr, 1), label: 'Anfangsbestand an Finanzmitteln', kind: 'in', values: only(now.opening, last?.opening ?? 0) },
    ...(b.profile.foreign.in.some((p) => placeOf(b.profile.finance, p) < 0) ? [{ nr: follow(nr, 2), label: 'Änderung des Bestandes an fremden Finanzmitteln', kind: 'in' as const, values: only(now.foreign, last?.foreign ?? 0) }] : []),
    ...(now.unclear || last?.unclear ? [{ nr: `${follow(nr, 2)}a`, label: 'Noch nicht zugeordnete Zahlungen', kind: 'in' as const, values: only(now.unclear, last?.unclear ?? 0) }] : []),
    { nr: follow(nr, 3), label: 'Liquide Mittel', kind: 'sum', values: only(now.opening + now.own + now.foreign + now.unclear, last ? last.opening + last.own + last.foreign + last.unclear : 0) },
  ]
  return { heads, rows, notes }
}
/** The finance statement as a chain from the opening to the closing balance of the liquid funds. */
export function liquidity(b: Books, fy: FiscalYear, to = fy.end) {
  const cells = booked(b, fy, to)
  // Some states give foreign money rows of its own inside the statement.
  const outside = cells.filter((c) => placeOf(b.profile.finance, c.account) < 0)
  const sum = (starts: string[]) => outside.filter((c) => starts.some((s) => c.account.startsWith(s))).reduce((n, c) => n + c.amount, 0)
  const { foreign, unclear } = b.profile
  return { opening: liquidSum(b, openingAmounts(b, fy)), own: rowSum(financeValues(b, cells), b.profile.rows.change), foreign: sum(foreign.in) - sum(foreign.out), unclear: sum(unclear.in) - sum(unclear.out), closing: liquidSum(b, balanceAmounts(b, fy, to)) }
}

export interface BalanceSheet {
  assets: (Position & { value: number; before: number })[]
  liabilities: (Position & { value: number; before: number })[]
  total: [number, number]
  /** Assets less liabilities; anything but zero is an error in the books. */
  gap: number
  result: number
  /** Gains and losses that go straight to the general reserve. */
  direct: number
}
/** Result of the year and the equity accounts it belongs to, gains positive. */
export function yearResult(b: Books, fy: FiscalYear, cells: Cell[]): { result: number; direct: number; target: [account: string, amount: number][] } {
  const { rows, resultRule: rule, accounts } = b.profile
  const values = resultValues(b, cells)
  const result = values[rows.result]!
  const direct = rows.direct ? values[rows.direct]! : 0
  const target = new Map<string, number>()
  const add = (account: string, amount: number) => amount && target.set(account, (target.get(account) ?? 0) + amount)
  if (rule.kind === 'waits') add(accounts.result, result)
  else {
    const before = balanceAmounts(b, fy)
    const balance = (account: string) => (target.get(account) ?? 0) - (before.get(account) ?? 0)
    // A gain first makes up for older losses, a loss first uses the reserves.
    const settle = ([amount, [reserves, loss]]: [number, Settling]) => {
      let left = amount
      const move = (account: string, most: number) => {
        const part = amount > 0 ? Math.min(left, Math.max(0, most)) : Math.max(left, Math.min(0, -most))
        add(account, part)
        left -= part
      }
      if (amount > 0) move(loss, -balance(loss))
      else for (const reserve of reserves) move(reserve, balance(reserve))
      add(amount > 0 ? reserves[0]! : loss, left)
    }
    const parts: [number, Settling][] = rule.total && Number(fy.start.slice(0, 4)) >= rule.total.from ? [[result, rule.total.accounts]] : [[values[rows.ordinary!]!, rule.ordinary], [values[rows.extraordinary!]!, rule.extraordinary]]
    // What one part of the result gains in this year may cover the loss of the other.
    parts.sort(([a], [b]) => b - a).forEach(settle)
  }
  add(accounts.generalReserve, direct)
  return { result, direct, target: [...target].filter(([, amount]) => amount) }
}
function side(b: Books, fy: FiscalYear, to?: string, opening = false) {
  const { balance, reclassNegative } = b.profile
  const assets: Amounts = new Map()
  const liabilities: Amounts = new Map()
  const extra = new Map<string, number>()
  const amounts = opening ? openingAmounts(b, fy) : balanceAmounts(b, fy, to)
  for (const [nr, amount] of amounts) {
    const target = amount < 0 ? byPrefix(reclassNegative, nr) : undefined
    // An overdrawn account is a loan.
    if (target) extra.set(target, (extra.get(target) ?? 0) - amount)
    else (placeOf(balance.assets, nr) >= 0 ? assets : liabilities).set(nr, amount)
  }
  const { result, direct, target } = opening ? { result: 0, direct: 0, target: [] } : yearResult(b, fy, booked(b, fy, to))
  for (const [nr, amount] of target) liabilities.set(nr, (liabilities.get(nr) ?? 0) - amount)
  const left = fillPositions(balance.assets, assets, 1)
  const right = fillPositions(balance.liabilities, liabilities, -1)
  for (const [id, amount] of extra) for (let part = id; part; part = part.includes('.') ? part.slice(0, part.lastIndexOf('.')) : '') if (part in right) right[part]! += amount
  // More debt than assets: the gap stands on the left.
  const { equity, deficit: place } = b.profile.places
  const deficit = place ? Math.max(0, -right[equity]!) : 0
  if (deficit) right[equity] = 0
  return { left, right, result, direct, deficit, total: [topSum(balance.assets, left) + deficit, topSum(balance.liabilities, right)] as [number, number] }
}
export function balanceSheet(b: Books, fy: FiscalYear, to = fy.end): BalanceSheet {
  const now = side(b, fy, to)
  const eve = fiscalYearOf(b, Number(fy.start.slice(0, 4)) - 1)
  // The first year compares with its opening balance.
  const last = eve ? side(b, eve) : side(b, fy, undefined, true)
  const { balance, deficit, places } = b.profile
  const assets = balance.assets.map((p) => ({ ...p, value: now.left[p.id]!, before: last.left[p.id]! }))
  if (now.deficit || last.deficit) assets.push({ id: places.deficit!, label: deficit!, value: now.deficit, before: last.deficit })
  return { assets, liabilities: balance.liabilities.map((p) => ({ ...p, value: now.right[p.id]!, before: last.right[p.id]! })), total: now.total, gap: now.total[0] - now.total[1], result: now.result, direct: now.direct }
}

export const requireYear = (b: Books, year: number): FiscalYear => {
  const fy = fiscalYearOf(b, year)
  if (!fy) throw new AppError(`Das Haushaltsjahr ${year} ist noch nicht angelegt.`)
  return fy
}

export const statementsApi = {
  report: body('rewe:read', { year: z.number().int(), kind: z.enum(['result', 'finance']), product: z.string().default(''), to: zDate.optional() }, (c, i) => {
    if (i.product.length > 2) requireProduct(c, i.product)
    return report(c, i.kind, requireYear(c, i.year), { product: i.product }, i.to)
  }),
  balanceSheet: body('rewe:read', { year: z.number().int(), to: zDate.optional() }, (c, i) => balanceSheet(c, requireYear(c, i.year), i.to)),
  /** Accounts behind a row. */
  rowAccounts: body('rewe:read', { year: z.number().int(), kind: z.enum(['result', 'finance', 'balance']), nr: z.string(), product: z.string().default(''), to: zDate.optional() }, (c, i) => {
    const fy = requireYear(c, i.year)
    const { profile } = c
    if (i.kind === 'balance') {
      const positions = [...profile.balance.assets.map((p) => ({ ...p, id: `a${p.id}` })), ...profile.balance.liabilities.map((p) => ({ ...p, id: `p${p.id}` }))]
      const sides = [positions.slice(0, profile.balance.assets.length), positions.slice(profile.balance.assets.length)]
      return [...balanceAmounts(c, fy, i.to)].map(([account, amount]) => {
        const k = placeOf(sides[0]!, account) >= 0 ? 0 : 1
        return { account, name: accountName(c, account), amount: k ? -amount : amount, id: sides[k]![placeOf(sides[k]!, account)]?.id ?? '' }
      }).filter((r) => r.id === i.nr || r.id.startsWith(`${i.nr}.`)).sort((x, y) => x.account.localeCompare(y.account)).map(({ id: _, ...r }) => ({ ...r, plan: 0 }))
    }
    const rows = i.kind === 'finance' ? profile.finance : [...profile.result, ...profile.resultNotes, ...profile.internal]
    const test = inScope(c, { product: i.product })
    const plan = withPayments(c, updatedPlan(c, fy, null).cells)
    const found = new Map<string, { amount: number; plan: number }>()
    for (const [field, cells] of [['amount', booked(c, fy, i.to)], ['plan', plan]] as const) for (const x of cells) {
      if (!test(x.product) || rows[placeOf(rows, x.account)]?.nr !== i.nr) continue
      const f = found.get(x.account) ?? { amount: 0, plan: 0 }
      f[field] += x.amount
      found.set(x.account, f)
    }
    return [...found].map(([account, f]) => ({ account, name: accountName(c, account), ...f })).sort((x, y) => x.account.localeCompare(y.account))
  }),
  /** Results of every product, which add up to the whole. */
  parts: body('rewe:read', { year: z.number().int(), to: zDate.optional() }, (c, i) => {
    const fy = requireYear(c, i.year)
    const cells = booked(c, fy, i.to)
    const plan = updatedPlan(c, fy, null).cells
    return products(c).map((p) => {
      const [now, planned] = [cells, plan].map((list) => list.filter((x) => x.product === p.nr))
      const [r, q] = [resultValues(c, now!), resultValues(c, planned!)]
      const { runningIncome, runningExpenses, result } = c.profile.rows
      return { nr: p.nr, name: p.name, area: p.area, income: rowSum(r!, runningIncome), expenses: rowSum(r!, runningExpenses), result: r![result]!, plan: q![result]!, difference: r![result]! - q![result]! }
    }).filter((p) => p.income || p.expenses || p.plan)
  }),
  /** Payments whose place in the finance statement nobody has named yet. */
  unclearFlows: body('rewe:read', { year: z.number().int() }, (c, i) => {
    const { unclearIn, unclearOut } = c.profile.accounts
    return c.db.all<{ id: number; date: string; text: string | null; account: string; amount: number; origin: string }>('SELECT id, date, text, account, amount, origin FROM entries WHERE clientId = ? AND fiscalYearId = ? AND account IN (?, ?) ORDER BY date, id', [c.clientId, requireYear(c, i.year).id, unclearIn, unclearOut]).map((e) => {
      const source = c.db.one<{ account: string; contra: string }>('SELECT account, contra FROM entries WHERE id = ?', [Number(e.origin.split(':')[1])])
      return { id: e.id, date: e.date, text: e.text, amount: e.amount, direction: e.account === unclearIn ? 'in' as const : 'out' as const, against: [source?.account, source?.contra].filter((a): a is string => Boolean(a && !under(c.profile.liquid, a))).map((a) => `${a} ${accountName(c, a)}`).join(', ') }
    })
  }),
  assignFlow: body('rewe:write', { entryId: zId, account: z.string(), product: z.string().default('') }, (c, i) => {
    const e = c.db.one<EntryRow>("SELECT * FROM entries WHERE id = ? AND clientId = ? AND origin LIKE 'finance:%'", [i.entryId, c.clientId])
    if (!e) throw new AppError('Diese Zahlung gibt es nicht.')
    if (![c.profile.accounts.unclearIn, c.profile.accounts.unclearOut].includes(e.account)) throw new AppError('Diese Zahlung ist schon zugeordnet.')
    if (e.journalNo !== null) throw new AppError('Diese Zahlung ist festgeschrieben und lässt sich nicht mehr zuordnen. Bitte buchen Sie sie um.')
    const account = requireAccount(c, i.account, [e.account === c.profile.accounts.unclearIn ? 'receipt' : 'payment'])
    if (i.product) requireProduct(c, i.product)
    bySelf(() => updateEntry(c.db, c.clientId, e.id, { date: e.date, amount: e.amount, side: e.side, account, contra: e.contra, cost1: i.product || e.cost1, cost2: e.cost2, doc1: e.doc1, text: e.text, origin: e.origin }, c.userId))
    return true
  }),
}
