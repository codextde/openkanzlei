import { z } from 'zod'
import { bwaRow, costRows } from '../../../core/costing/bwa.ts'
import { overheadRates } from '../../../core/costing/overhead.ts'
import { monthsBetween } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { type Client, client, zDate } from '../../module.ts'
import { type FiscalYear, fiscalYear } from '../clients/index.ts'
import { balances } from '../ledger/service.ts'
import { runLines, runsBetween } from './allocation.ts'
import { type Center, centerList, type CostArea, costPlans, keyOf, monthRange, pathOf, periodBefore, productionCenters, zPeriod } from './centers.ts'
import { type CostLine, costLines, costView, directKind, entryParts, imputedAccounts } from './lines.ts'

type Values = Record<string, number>
interface Line {
  id: string
  label: string
  values: Values
  /** Cost without a cost centre. */
  open: number
  total: number
}
const add = (values: Values, nr: string, amount: number) => void (values[nr] = (values[nr] ?? 0) + amount)

export interface ClassifiedLine extends CostLine {
  name: string
  /** Row of the BWA. */
  row: string
  kind: ReturnType<typeof directKind>
}

/** Every cost of a period with its BWA row and whether it is direct cost, and the bridge from the BWA to all of it. */
export function classifiedCosts(db: Db, c: Client, fy: FiscalYear, from: string, to: string) {
  const view = costView(db, c, fy)
  const imputed = new Set(Object.values(imputedAccounts[c.chart]).map(([nr]) => view.chart.std(nr)))
  const production = productionCenters(db, c.id)
  const part = { booked: 0, replaced: 0, imputed: 0, interest: 0 }
  const lines: ClassifiedLine[] = []
  for (const l of costLines(db, c.id, fy, from, to)) {
    const account = view.chart.get(l.account)
    const inBwa = Boolean(account?.bwa && costRows.includes(account.bwa))
    if (inBwa && !imputed.has(account!.nr)) part.booked += l.amount
    if (inBwa && view.replaced(account)) part.replaced += l.amount
    const row = view.costRow(account)
    if (!row) continue
    if (imputed.has(account!.nr)) part.imputed += l.amount
    if (row === 'zinsaufwand') part.interest += l.amount
    lines.push({ ...l, name: account!.name, row, kind: directKind(view, production, row, l) })
  }
  const bwa = [...balances(db, c.id, fy, { from, to })].reduce((n, [nr, b]) => (costRows.includes(view.chart.get(nr)?.bwa ?? '') ? n + b.debit - b.credit : n), 0)
  return { view, production, lines, bridge: { bwa, onlyHgb: part.booked - bwa, replaced: -part.replaced, imputed: part.imputed, interest: part.interest } }
}

/** Betriebsabrechnungsbogen: overhead by cost type and centre, the allocations, and the rates on direct cost. */
export function bab(db: Db, c: Client, fy: FiscalYear, from: string, to: string, level = 5) {
  const { lines, bridge } = classifiedCosts(db, c, fy, from, to)
  const centers = new Map(centerList(db, c.id, 1).map((x) => [x.nr, x]))
  const areaOf = (nr: string): CostArea => centers.get(nr)?.area ?? 'none'
  const shown = (nr: string) => pathOf(centers, nr).slice(0, level).at(-1)!

  const types = new Map<string, Line & { accounts: Map<string, Line> }>()
  const line = (id: string, label: string): Line => ({ id, label, values: {}, open: 0, total: 0 })
  const direct = { material: 0, wages: line('wages', 'Fertigungslöhne'), other: line('other', 'Übrige Kosten auf Kostenträgern') }
  const areaTotals: Record<CostArea, number> = { general: 0, material: 0, production: 0, admin: 0, sales: 0, none: 0 }
  const used = new Set<string>()
  for (const { kind, row, name, cost1: nr, ...l } of lines) {
    if (kind === 'material') {
      direct.material += l.amount
      continue
    }
    const type = types.get(row) ?? { ...line(row, bwaRow(row)!.label), accounts: new Map<string, Line>() }
    if (!kind) types.set(row, type)
    const own = type.accounts.get(l.account) ?? line(l.account, name)
    if (!kind) type.accounts.set(l.account, own)
    for (const target of kind ? [direct[kind]] : [type, own]) {
      if (nr) add(target.values, shown(nr), l.amount)
      else target.open += l.amount
      target.total += l.amount
    }
    if (nr) used.add(shown(nr))
    if (nr && !kind) areaTotals[areaOf(nr)] += l.amount
  }
  const primary = line('primary', 'Primäre Gemeinkosten')
  for (const type of types.values()) {
    for (const [nr, v] of Object.entries(type.values)) add(primary.values, nr, v)
    primary.open += type.open
    primary.total += type.total
  }
  const allocations = new Map<string, Line>()
  const final = { ...primary, id: 'final', label: 'Gemeinkosten nach Umlage', values: { ...primary.values } }
  for (const l of runLines(db, c.id, from, to)) {
    const row = allocations.get(l.name) ?? line(l.name, l.name)
    allocations.set(l.name, row)
    for (const [nr, amount] of [[l.sender, -l.amount], [l.receiver, l.amount]] as const) {
      add(row.values, shown(nr), amount)
      add(final.values, shown(nr), amount)
      areaTotals[areaOf(nr)] += amount
      used.add(shown(nr))
    }
  }
  const { productionCost, rates } = overheadRates({
    material: direct.material, wages: direct.wages.total, otherDirect: direct.other.total, materialOverhead: areaTotals.material, productionOverhead: areaTotals.production, adminOverhead: areaTotals.admin, salesOverhead: areaTotals.sales,
  })
  const order = (nr: string) => ['general', 'material', 'production', 'admin', 'sales', 'none'].indexOf(areaOf(nr))
  const columns = [...new Set([...[...centers.values()].filter((x) => x.active).map((x) => shown(x.nr)), ...used])].sort((a, b) => order(a) - order(b) || a.localeCompare(b, 'de', { numeric: true }))
  return {
    columns: columns.map((nr) => ({ nr, name: centers.get(nr)?.name ?? 'Nicht angelegt', area: areaOf(nr) })),
    rows: costRows.concat('zinsaufwand').flatMap((id) => (types.has(id) ? [{ ...types.get(id)!, accounts: [...types.get(id)!.accounts.values()].sort((a, b) => a.id.localeCompare(b.id)) }] : [])),
    primary,
    allocations: [...allocations.values()],
    final,
    direct,
    areas: areaTotals,
    productionCost,
    rates,
    monthsWithRun: runsBetween(db, c.id, from, to).length,
    months: monthsBetween(from, to) + 1,
    /** Bridge from the BWA to the cost shown here. */
    check: { ...bridge, total: primary.total + direct.material + direct.wages.total + direct.other.total },
  }
}
export type Bab = ReturnType<typeof bab>

export interface SheetRow {
  id: string
  label: string
  kind: 'row' | 'account' | 'sum'
  actual: number
  plan: number | null
  before: number
}

/** Kostenstellenblatt: one centre with everything below it, against plan and last year. */
export function centerSheet(db: Db, c: Client, fy: FiscalYear, dimension: 1 | 2, nr: string, from: string, to: string) {
  const all = new Map(centerList(db, c.id, dimension).map((x) => [x.nr, x]))
  const members = new Set([nr, ...[...all.keys()].filter((x) => pathOf(all, x).includes(nr))])
  const collect = (year: FiscalYear, a: string, b: string) => {
    const view = costView(db, c, year)
    const accounts = new Map<string, { row: string; name: string; amount: number }>()
    const months: Values = {}
    for (const l of costLines(db, c.id, year, a, b)) {
      const account = view.chart.get(l.account)
      const cost = view.costRow(account)
      const row = cost ?? view.outputRow(account)
      if (!row || !members.has(keyOf(l, dimension) ?? '')) continue
      const amount = cost ? l.amount : -l.amount
      const entry = accounts.get(l.account) ?? { row, name: account!.name, amount: 0 }
      entry.amount += amount
      accounts.set(l.account, entry)
      if (cost) add(months, l.month, amount)
    }
    return { accounts, months }
  }
  const now = collect(fy, from, to)
  const last = periodBefore(db, c.id, fy, from, to)
  const before = last ? collect(last.fy, last.from, last.to) : { accounts: new Map<string, { row: string; name: string; amount: number }>(), months: {} }
  const range = monthRange(fy, from, to)
  const plans = costPlans(db, c.id, fy.id, dimension).filter((p) => members.has(p.nr))
  const planOf = (row: string) => sum(plans.filter((p) => p.row === row).map((p) => sum(p.months.slice(range.first, range.last + 1))))
  const part = (ids: string[]) =>
    ids.flatMap((id): SheetRow[] => {
      const numbers = [...new Set([...now.accounts, ...before.accounts].filter(([, a]) => a.row === id).map(([a]) => a))].sort()
      const total = (from_: typeof now) => sum([...from_.accounts.values()].filter((a) => a.row === id).map((a) => a.amount))
      const plan = planOf(id)
      if (numbers.length === 0 && plan === 0) return []
      return [
        { id, label: bwaRow(id)!.label, kind: 'row', actual: total(now), plan, before: total(before) },
        ...numbers.map((a): SheetRow => ({ id: a, label: (now.accounts.get(a) ?? before.accounts.get(a))!.name, kind: 'account', actual: now.accounts.get(a)?.amount ?? 0, plan: null, before: before.accounts.get(a)?.amount ?? 0 })),
      ]
    })
  const totalOf = (rows: SheetRow[], id: string, label: string): SheetRow => {
    const own = rows.filter((r) => r.kind === 'row')
    return { id, label, kind: 'sum', actual: sum(own.map((r) => r.actual)), plan: sum(own.map((r) => r.plan ?? 0)), before: sum(own.map((r) => r.before)) }
  }
  const output = part(['umsatz', 'bestand', 'eigenleistungen', 'sonst_erloese'])
  const cost = part([...costRows, 'zinsaufwand'])
  const allocated = dimension === 1 ? runLines(db, c.id, from, to).filter((l) => members.has(l.sender) !== members.has(l.receiver)) : []
  const moves = new Map<string, number>()
  for (const l of allocated) {
    const label = members.has(l.sender) ? `Abgegeben an ${l.receiver} (${l.name})` : `Erhalten von ${l.sender} (${l.name})`
    moves.set(label, (moves.get(label) ?? 0) + (members.has(l.sender) ? -l.amount : l.amount))
  }
  const months = Array.from({ length: monthsBetween(fy.start, fy.end) + 1 }, (_, i) => i)
  const year = collect(fy, fy.start, fy.end).months
  const monthName = (i: number) => new Date(Date.UTC(Number(fy.start.slice(0, 4)), Number(fy.start.slice(5, 7)) - 1 + i, 1)).toISOString().slice(0, 7)
  return {
    center: (all.get(nr) ?? { nr, name: 'Nicht angelegt' }) as Pick<Center, 'nr' | 'name'> & Partial<Center>,
    members: [...members].sort(),
    output,
    outputTotal: totalOf(output, 'output', 'Erlöse'),
    cost,
    costTotal: totalOf(cost, 'cost', dimension === 1 ? 'Kosten' : 'Direkte Kosten'),
    allocations: [...moves].map(([label, amount]) => ({ label, amount })),
    months: months.map((i) => ({ month: monthName(i), actual: year[monthName(i)] ?? 0, plan: sum(plans.filter((p) => costRows.includes(p.row)).map((p) => p.months[i] ?? 0)) })),
    planRows: Object.fromEntries(costPlans(db, c.id, fy.id, dimension).filter((p) => p.nr === nr).map((p) => [p.row, p.months])),
  }
}
export type CenterSheet = ReturnType<typeof centerSheet>

export interface CenterEntry {
  id: number
  date: string
  account: string
  accountName: string
  text: string | null
  doc1: string | null
  cost: string | null
  amount: number
  /** Part of the entry in percent when it is split. */
  share: number | null
}

export function centerEntries(db: Db, c: Client, fy: FiscalYear, dimension: 1 | 2, nr: string, from: string, to: string, account?: string): CenterEntry[] {
  const view = costView(db, c, fy)
  const all = new Map(centerList(db, c.id, dimension).map((x) => [x.nr, x]))
  const members = [nr, ...[...all.keys()].filter((x) => x !== nr && pathOf(all, x).includes(nr))]
  const entries = entryParts(db, c.id, fy, from, to, (l) => keyOf(l, dimension)).flatMap((r) => {
    const key = keyOf(r, dimension)
    const info = view.chart.get(r.account)
    const cost = view.costRow(info)
    if (!key || !members.includes(key) || (account && r.account !== account) || (!cost && !view.outputRow(info))) return []
    return [{ id: r.id, date: r.date, account: r.account, accountName: info!.name, text: r.text, doc1: r.doc1, cost: key, amount: r.amount, share: r.share < 0.9999 ? Math.round(r.share * 1000) / 10 : null, income: !cost }]
  })
  // Costs alone read as positive figures. Next to income they are taken off, so that the sum is the result.
  const mixed = entries.some((e) => e.income) ? -1 : 1
  return entries.map(({ income, ...e }) => ({ ...e, amount: mixed * e.amount }))
}

const one = { dimension: z.union([z.literal(1), z.literal(2)]), nr: z.string(), ...zPeriod }
export const babApi = {
  bab: client('rewe:read', { ...zPeriod, level: z.number().int().min(1).max(5).default(5) }, (c, i) => bab(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), i.from, i.to, i.level)),
  sheet: client('rewe:read', one, (c, i) => centerSheet(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), i.dimension, i.nr, i.from, i.to)),
  sheetEntries: client('rewe:read', { ...one, account: z.string().optional() }, (c, i) => centerEntries(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), i.dimension, i.nr, i.from, i.to, i.account)),
}
export const reportQuery = z.object({ fy: z.coerce.number().int(), from: zDate, to: zDate })
