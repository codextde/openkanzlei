import type { Positions } from '../../../core/costing/consolidation.ts'
import type { EquityMove, EquityRow } from '../../../core/costing/groupEquity.ts'
import type { GroupCashRow } from '../../../core/costing/groupFlow.ts'
import { quotaOf } from '../../../core/costing/methods.ts'
import { isSummed } from '../../../core/costing/stake.ts'
import { formatDate } from '../../../core/dates.ts'
import { formatCents, sum } from '../../../core/money.ts'
import { byRow, figuresOf, type GroupLine, homeOf, kindOf, type Layout, layoutOf, positionOf, sideTotal, tagged } from '../../../core/public/groupRows.ts'
import { getClient } from '../../access.ts'
import { AppError } from '../../module.ts'
import { type FiscalYear, fiscalYearAt } from '../clients/index.ts'
import { liabilitySchedule } from '../closing/schedules.ts'
import { type Company, type Consolidation, consolidate } from '../costing/consolidation.ts'
import { groupAssets } from '../costing/groupSchedules.ts'
import { roundingOf, type YearStatements, yearStatements } from '../costing/groupStatements.ts'
import { type Group, yearEarlier } from '../costing/members.ts'
import { getChart } from '../ledger/chart.ts'
import { hgbStatement } from '../reports/service.ts'
import { terms } from './annexes.ts'
import { assetMovements } from './assets.ts'
import { type Books, booksOf } from './base.ts'
import { groupSetting } from './bodies.ts'
import { adjustedAssets, adjustmentsOf, bodiesOf, type Body, groupReader, heldThrough, isOwn, townFlows } from './groupBooks.ts'
import { balanceAmounts, requireYear } from './statements.ts'

export interface TownGroup {
  b: Books
  group: Group
  bodies: Body[]
  layout: Layout
}
export function townGroup(b: Books): TownGroup | null {
  const group = b.db.one<Group>('SELECT id, name, parentId, taxRate, shareView FROM consolidationGroups WHERE parentId = ? AND municipal = 1 ORDER BY id LIMIT 1', [b.clientId])
  return group && { b, group: { ...group, books: groupReader(b, group.id) }, bodies: bodiesOf(b.db, b.clientId), layout: layoutOf(b.profile, groupSetting(b).rows) }
}

/** Money and shares go through the consolidation under one name; here they come back to the rows of the town. */
const pooled = ['aktiva.A.III.1', 'aktiva.A.III.3', 'aktiva.B.IV'] as const
function pooledRows(b: Books, fy: FiscalYear | null): Map<string, Map<string, number>> {
  const result = new Map<string, Map<string, number>>(pooled.map((id) => [id, new Map()]))
  if (!fy) return result
  const chart = getChart(b.db, b.client)
  for (const [account, amount] of balanceAmounts(b, fy)) {
    const id = positionOf(b.profile, account, chart.get(account)?.name ?? '', amount)
    const row = id && result.get(id)
    if (!row) continue
    const place = b.profile.balance.assets.filter((p) => p.accounts?.some((s) => account.startsWith(s))).sort((x, y) => longest(y.accounts!, account) - longest(x.accounts!, account))[0]
    if (place) row.set(`a:${place.id}`, (row.get(`a:${place.id}`) ?? 0) + amount)
  }
  return result
}
const longest = (starts: string[], nr: string) => Math.max(...starts.filter((s) => nr.startsWith(s)).map((s) => s.length))

/** Every column of the work sheet by row. The shares that fall away leave the row in which the town shows them. */
function columnsOf(t: TownGroup, c: Consolidation): { companies: Map<string, number>[]; columns: Map<string, number>[]; group: Map<string, number> } {
  const { layout, b, bodies } = t
  const companies = c.companies.map((x) => byRow(layout, x.positions))
  const columns = c.columns.map((x) => byRow(layout, x.positions))
  const move = (into: Map<string, number>, from: string, to: string, amount: number) => {
    into.set(from, (into.get(from) ?? 0) - amount)
    into.set(to, (into.get(to) ?? 0) + amount)
  }
  const town = c.companies[0]
  const rows = pooledRows(b, town?.fy ?? null)
  if (town && !town.member) for (const id of pooled) for (const [key, amount] of rows.get(id)!) move(companies[0]!, homeOf(layout, id), key, amount)
  for (const { member, stake } of c.stories) {
    const body = bodies.find((x) => x.bodyId === member.clientId)
    if (!stake || stake.method === 'cost' || body?.via) continue
    const id = c.holdings.get(member.clientId)!
    const left = rows.get(id)!
    const special = [...left.keys()].find((key) => /Sondervermögen|Eigenbetrieb/.test(layout.lines.find((l) => l.key === key)?.label ?? ''))
    const usual = homeOf(layout, id)
    const order = [body && isOwn(body.kind) ? special : undefined, usual, ...left.keys()].filter((key) => key !== undefined)
    const key = order.find((k) => (left.get(k) ?? 0) >= stake.cost) ?? usual
    left.set(key, (left.get(key) ?? 0) - stake.cost)
    move(columns[c.columns.findIndex((x) => x.id === (stake.method === 'equity' ? 'equity' : 'capital'))]!, usual, key, -stake.cost)
  }
  const group = new Map<string, number>()
  for (const part of [...companies, ...columns]) for (const [key, amount] of part) group.set(key, (group.get(key) ?? 0) + amount)
  return { companies, columns, group }
}

export interface SheetRow extends Pick<GroupLine, 'key' | 'nr' | 'label' | 'side' | 'level'> {
  bold: boolean
  companies: number[]
  total: number
  columns: number[]
  group: number
  previous: number
}
export interface GroupCheck {
  id: string
  label: string
  ok: boolean
  detail: string
  /** The group accounts cannot be final while this is open. */
  hard: boolean
}
export interface TermRow {
  key: string
  label: string
  level: number
  total: number
  one: number
  five: number
  more: number
  previous: number
}
export interface AssetClassRow {
  label: string
  /** Cost at the start, scope, additions, disposals, transfers, at equity, cost at the end, wear at the start, of the year, taken off, at the end, book value, last year. */
  values: number[]
}
export interface GroupAccounts extends TownGroup {
  year: number
  end: string
  /** Null when the year before is not kept here. */
  previousEnd: string | null
  now: Consolidation
  before: Consolidation
  y: YearStatements
  rows: SheetRow[]
  figures: Record<string, number>
  previous: Record<string, number> | null
  cash: GroupCashRow[]
  equity: { columns: { id: string; label: string; total?: boolean }[]; rows: { id: EquityRow; label: string; values: Record<string, number> }[] }
  reserves: { label: string; before: number; change: number; now: number }[]
  debts: TermRow[]
  claims: TermRow[]
  assets: AssetClassRow[]
  checks: GroupCheck[]
}

/** The group accounts of a town for a year. */
export function groupAccounts(t: TownGroup, year: number): GroupAccounts {
  const { b, group, layout } = t
  const fy = requireYear(b, year)
  const end = fy.end
  const last = fiscalYearAt(b.db, b.clientId, yearEarlier(end))
  const [now, before] = [consolidate(b.db, group, end), consolidate(b.db, group, yearEarlier(end))]
  if (!now.companies.length) throw new AppError(`Für ${year} gibt es noch keine Zahlen der Kommune.`)
  const y = statements(t, fy, now, before)
  const sheet = columnsOf(t, now)
  const old = columnsOf(t, before)
  const figures = figuresOf(layout, sheet.group)
  const previous = before.companies.length ? figuresOf(layout, old.group) : null
  const parts = sheet.companies.map((m) => figuresOf(layout, m, false))
  const columns = sheet.columns.map((m) => figuresOf(layout, m, false))
  const rows = layout.lines.flatMap((l): SheetRow[] => {
    const companies = parts.map((p) => p[l.key]!)
    const adjusted = columns.map((p) => p[l.key]!)
    const values = [...companies, ...adjusted, figures[l.key]!, previous?.[l.key] ?? 0]
    if (!l.key.endsWith(':x.town') && l.kind !== 'sum' && values.every((v) => v === 0)) return []
    return [{ key: l.key, nr: l.nr, label: l.label, side: l.side, level: l.level, bold: l.side === 'r' ? l.kind === 'sum' : l.level === 0, companies, total: sum(companies), columns: adjusted, group: figures[l.key]!, previous: previous?.[l.key] ?? 0 }]
  })
  const result = {
    ...t, year, end, previousEnd: last ? last.end : null, now, before, y, rows, figures, previous, cash: y.cash, equity: equityOf(t, y), reserves: reservesOf(layout, figures, previous),
    debts: termRows(t, now, fy, figures, previous, 'debts'), claims: termRows(t, now, fy, figures, previous, 'claims'), assets: assetRows(t, y, fy),
  }
  return { ...result, checks: checksOf(result) }
}

/** The engine counts what the books do not explain as a payout or new capital; a town has neither, its direct bookings on the reserve are no payments. */
function statements(t: TownGroup, fy: FiscalYear, now: Consolidation, before: Consolidation): YearStatements {
  const { b, group } = t
  const flows = townFlows(b, fy, fy.end)
  const special = (c: Consolidation) => -sum(Object.entries(c.group).filter(([id]) => id.startsWith('passiva.SP')).map(([, v]) => v))
  const grown = special(now) - special(before)
  // Grants received are a payment, what of them is released is income without one.
  const cash = [
    ...(flows.released ? [{ from: 'nonCash' as const, to: 'grants' as const, amount: grown > 0 ? flows.released : flows.released + grown, text: 'Auflösung von Sonderposten' }] : []),
    ...(flows.direct ? [{ from: 'nonCash' as const, to: 'disposalGain' as const, amount: flows.direct, text: 'Unmittelbar mit der Rücklage verrechnet' }] : []),
  ]
  const run = (equity: (EquityMove & { text: string })[]) => yearStatements(b.db, group, fy.end, { cash, equity }, now, before)
  const y = run([])
  const paid = y.equity.rows.find((r) => r.id === 'dividends')!.values.retained!
  return paid ? run([{ column: 'retained', from: 'dividends', to: 'other', amount: paid, text: 'Unmittelbare Verrechnung' }]) : y
}

const equityNames: Partial<Record<EquityRow, string>> = { transfer: 'Einstellung in Rücklagen, Entnahme', other: 'Unmittelbare Verrechnungen und sonstige Veränderungen', carry: 'Vortrag des Vorjahresergebnisses', result: 'Gesamtjahresergebnis' }
function equityOf(t: TownGroup, y: YearStatements): GroupAccounts['equity'] {
  const reserves = ['capital', 'partners', 'premium', 'reserves']
  const read = (v: Record<string, number>) => {
    const values: Record<string, number> = { reserves: sum(reserves.map((id) => v[id] ?? 0)), retained: v.retained!, currency: v.currency!, result: v.result!, town: 0, minority: v.minority! + v.minorityCurrency! + v.minorityResult!, total: 0 }
    values.town = values.reserves! + values.retained! + values.currency! + values.result!
    values.total = values.town + values.minority!
    return values
  }
  const rows = y.equity.rows.map((r) => ({ id: r.id, label: r.id === 'opening' ? `Stand am ${formatDate(y.before.end)}` : r.id === 'closing' ? `Stand am ${formatDate(y.end)}` : (equityNames[r.id] ?? r.label), values: read(r.values) }))
  const used = (id: string) => rows.some((r) => r.values[id] !== 0)
  return {
    columns: [
      { id: 'reserves', label: 'Rücklagen' }, { id: 'retained', label: 'Ergebnisvorträge' }, ...(used('currency') ? [{ id: 'currency', label: 'Währungsumrechnung' }] : []), { id: 'result', label: 'Gesamtjahresergebnis' },
      { id: 'town', label: 'Summe der Kommune', total: true }, ...(used('minority') ? [{ id: 'minority', label: 'Andere Gesellschafter' }, { id: 'total', label: 'Gesamteigenkapital', total: true }] : []),
    ],
    rows: rows.filter((r) => ['opening', 'result', 'closing'].includes(r.id) || Object.values(r.values).some(Boolean)),
  }
}
/** Equity by the rows of the state. */
function reservesOf(layout: Layout, figures: Record<string, number>, previous: Record<string, number> | null): GroupAccounts['reserves'] {
  return layout.lines.filter((l) => l.side === 'p' && l.open && within(layout, l, layout.equity) && (figures[l.key] || previous?.[l.key])).map((l) => ({ label: l.label, before: previous?.[l.key] ?? 0, change: figures[l.key]! - (previous?.[l.key] ?? 0), now: figures[l.key]! }))
}
const within = (layout: Layout, l: GroupLine, top: string): boolean => l.key === top || (l.parent !== null && within(layout, layout.lines.find((x) => x.key === l.parent)!, top))

/** Debts and claims by remaining term: long terms come from the schedules of the town and of the companies, the rest is short. */
function termRows(t: TownGroup, now: Consolidation, fy: FiscalYear, figures: Record<string, number>, previous: Record<string, number> | null, what: 'debts' | 'claims'): TermRow[] {
  const { b, layout } = t
  const { places } = b.profile
  const tops = what === 'debts' ? [`p:${places.debts}`] : places.claims.map((id) => `a:${id}`)
  const lines = layout.lines.filter((l) => tops.some((top) => within(layout, l, top)))
  const long = new Map<string, { five: number; more: number }>(lines.map((l) => [l.key, { five: 0, more: 0 }]))
  const put = (key: string, five: number, more: number) => {
    for (let k: string | null = key; k && long.has(k); k = layout.lines.find((l) => l.key === k)!.parent) {
      long.get(k)!.five += five
      long.get(k)!.more += more
    }
  }
  const own = terms(b, fy, what).map((r) => ({ ...r, key: `${what === 'debts' ? 'p' : 'a'}:${r.id}` }))
  for (const r of own) if (!own.some((x) => x.id.startsWith(`${r.id}.`))) put(r.key, r.five, r.more)
  const linked = new Set(b.db.all<{ clientId: number; account: string }>('SELECT clientId, account FROM groupLinks WHERE groupId = ?', [t.group.id]).map((l) => `${l.clientId}:${l.account}`))
  if (what === 'debts') for (const c of now.companies) {
    if (!c.member || !c.fy || c.until !== now.end) continue
    const rowsOf = t.bodies.find((x) => x.bodyId === c.id)?.rows ?? {}
    const quota = quotaOf(c.member)
    for (const l of liabilitySchedule(b.db, getClient(b.db, c.id), c.fy, hgbStatement(b.db, c.id, c.fy, { to: now.end, size: 'gross' }))) {
      if (linked.has(`${c.id}:${l.nr}`)) continue
      put(homeOf(layout, rowsOf[l.position] ? tagged(l.position, rowsOf[l.position]!) : l.position), Math.round(l.from1To5 * quota), Math.round(l.over5 * quota))
    }
  }
  return lines.flatMap((l) => {
    const [total, was, { five, more }] = [figures[l.key]!, previous?.[l.key] ?? 0, long.get(l.key)!]
    return total || was ? [{ key: l.key, label: l.label, level: l.level, total, one: total - five - more, five, more, previous: was }] : []
  })
}

const classNames = [['Immaterielles Vermögen', 'aktiva.A.I.', 'intangible'], ['Sachanlagen', 'aktiva.A.II.', 'tangible'], ['Finanzanlagen', 'aktiva.A.III.', 'financial']] as const
/** Fixed assets of the group by class. */
function assetRows(t: TownGroup, y: YearStatements, fy: FiscalYear): AssetClassRow[] {
  const { b } = t
  const bodies = groupAssets(b.db, y)
  const { fixed } = b.profile.places
  const own = assetMovements(b, fy).filter((r) => r.id && b.profile.balance.assets.some((p) => p.id === r.id && p.accounts) && fixed.some((top) => r.id === top || r.id.startsWith(`${top}.`)))
  // The town and bodies with municipal books: what is not in a register comes from the ledger at book value.
  const byLedger = (x: Company) => !x.member || getClient(b.db, x.id).legalForm === 'kommune'
  const inClass = (positions: Positions, prefix: string) => sum(Object.entries(positions).filter(([id]) => `${id}.`.startsWith(prefix)).map(([, v]) => v))
  const bookValue = (list: Company[], prefix: string) => sum(list.filter(byLedger).map((x) => inClass(x.positions, prefix)))
  const joined = y.now.companies.filter((x) => byLedger(x) && x.member && x.member.acquired >= fy.start)
  const depreciation = y.now.companies.filter((x) => byLedger(x) && x.fy).map((x) => townFlows(x.member ? booksOf(b.db, getClient(b.db, x.id)) : b, x.fy!, y.end).written)
  const adjustments = adjustmentsOf(b, t.group.id)
  const adjusted = y.now.companies.filter((x) => x.until === y.end).flatMap((x) => {
    const [quota, fresh] = [quotaOf(x.member), x.member !== null && x.member.acquired >= fy.start]
    return adjustedAssets(b.profile, adjustments.filter((v) => v.bodyId === x.id), fy.start, y.end).map((r) => ({ id: r.id, ledger: byLedger(x), scope: fresh ? r.opening * quota : 0, opening: fresh ? 0 : r.opening * quota, added: r.added * quota, removed: r.removed * quota, wornBefore: r.wornBefore * quota, worn: r.worn * quota }))
  })
  const [restBefore, restNow] = [y.before, y.now].map((c) => sum(heldThrough(t.bodies, c.stories, c.companies).map((x) => x.rest))) as [number, number]
  const rows = classNames.map(([label, prefix, name]): AssetClassRow => {
    const list = bodies.filter((r) => `${r.position}.`.startsWith(prefix))
    const of = (read: (r: (typeof list)[number]) => number) => sum(list.map(read))
    const mine = own.filter((r) => `${kindOf(b.profile, 'a', r.id)}.`.startsWith(prefix)).map((r) => r.values)
    const at = (k: number) => sum(mine.map((v) => v[k]!))
    const inside = adjusted.filter((r) => `${r.id}.`.startsWith(prefix))
    const more = (key: 'opening' | 'scope' | 'added' | 'removed' | 'wornBefore' | 'worn', rows = inside) => Math.round(sum(rows.map((r) => r[key])))
    const kept = inside.filter((r) => r.ledger)
    const adjustedBefore = more('opening', kept) - more('wornBefore', kept)
    const came = sum(joined.map((x) => inClass(x.spans[0]?.startBooks?.euro.positions ?? {}, prefix)))
    const missing = bookValue(y.before.companies, prefix) - at(10) - adjustedBefore
    const now = bookValue(y.now.companies, prefix) - at(9) - (adjustedBefore + more('scope', kept) + more('added', kept) - more('removed', kept) - more('worn', kept))
    const written = sum(depreciation.map((d) => d[name])) - at(6)
    const change = now - missing - came + written
    // Profits inside the group make an asset cheaper; they come back with its depreciation.
    const [profitBefore, profitNow] = [y.before, y.now].map((c) => inClass(c.columns.find((x) => x.id === 'interim')?.positions ?? {}, prefix)) as [number, number]
    const profit = profitNow - profitBefore
    const values = [
      of((r) => r.costOpening) + at(0) + missing + more('opening') + profitBefore, of((r) => r.scope - r.writtenScope) + came + more('scope'), of((r) => r.additions) + at(1) + Math.max(0, change) + more('added') + Math.min(0, profit), of((r) => r.disposals) + at(2) + Math.max(0, -change) + more('removed'), of((r) => r.transfers) + at(3), of((r) => r.atEquity),
      0, of((r) => r.writtenOpening) + at(5) + more('wornBefore'), of((r) => r.written - r.writeUps) + at(6) + written + more('worn') - Math.max(0, profit), of((r) => r.writtenDisposals - r.writtenTransfers) + at(7), 0, 0, of((r) => r.previous) + at(10) + missing + more('opening') - more('wornBefore') + profitBefore,
    ]
    if (name === 'financial') (values[0]! -= restBefore, values[1]! -= restNow - restBefore, values[12]! -= restBefore)
    values[6] = values[0]! + values[1]! + values[2]! - values[3]! + values[4]! + values[5]! + of((r) => r.costCurrency)
    values[10] = values[7]! + values[8]! - values[9]! + of((r) => r.writtenCurrency)
    values[11] = values[6]! - values[10]!
    return { label, values }
  })
  return [...rows, { label: 'Summe', values: rows[0]!.values.map((_, k) => sum(rows.map((r) => r.values[k]!))) }]
}

const euro = (cents: number) => `${formatCents(cents)} €`
/** The town books an invoice with the VAT it cannot deduct, the company its price without. */
export const isTax = (b: Books, c: Pick<Consolidation['checks'][number], 'group' | 'debtor' | 'claim' | 'difference'>): boolean => c.group === 'operating' && c.debtor === b.clientId && c.difference < 0 && -c.difference <= Math.ceil(c.claim * 0.19) + 1_00
function checksOf(r: Omit<GroupAccounts, 'checks'>): GroupCheck[] {
  const { now, y, layout, figures, previous } = r
  const cents = roundingOf(now)
  const cash = (id: string) => y.cash.find((x) => x.id === id)!.amount
  const same = (id: string, label: string, a: number, z: number, wrong: string, slack = 0, hard = true): GroupCheck => ({ id, label, hard, ok: Math.abs(a - z) <= slack, detail: Math.abs(a - z) <= slack ? `Beide Seiten ergeben ${euro(a)}.` : `${euro(a)} gegen ${euro(z)}. ${wrong}` })
  const [left, right] = [sideTotal(layout, figures, 'a'), sideTotal(layout, figures, 'p')]
  const equity = figures[layout.equity]! - figures[layout.deficit]!
  const closing = r.equity.rows.find((x) => x.id === 'closing')!.values.total!
  const fixed = sum(Object.entries(now.group).filter(([id]) => id.startsWith('aktiva.A.')).map(([, v]) => v))
  const apart = now.checks.filter((c) => Math.abs(c.difference) > cents)
  const open = apart.filter((c) => !isTax(r.b, c))
  const tax = sum(apart.filter((c) => isTax(r.b, c)).map((c) => -c.difference))
  const flows = townFlows(r.b, requireYear(r.b, r.year), r.end)
  const strange = sum(Object.values(y.equity.unexplained)) - flows.direct
  const homeless = [...new Set(now.companies.flatMap((c) => Object.keys(c.positions)).filter((id) => !homeOf(layout, id)))]
  const shares = sharesCheck(r)
  return [
    same('balance', 'Aktiva und Passiva', left, right, 'Meist fehlt in einem Einzelabschluss eine Buchung.'),
    same('fund', 'Kapitalflussrechnung und liquide Mittel', cash('closing'), y.fund.bank + y.fund.overdraft, 'Die Kapitalflussrechnung führt nicht zum Bestand der Gesamtbilanz.'),
    same('equity', 'Eigenkapitalspiegel und Gesamtbilanz', closing, equity, 'Der Eigenkapitalspiegel führt nicht zum Eigenkapital der Gesamtbilanz.'),
    same('result', 'Gesamtergebnis', cash('result'), figures[layout.total]!, 'Kapitalflussrechnung und Gesamtergebnisrechnung zeigen ein anderes Ergebnis.'),
    same('assets', 'Anlagenübersicht und Gesamtbilanz', r.assets.at(-1)!.values[11]!, fixed, 'Prüfen Sie die Anlagenverzeichnisse und die Anpassungen des Jahres.', cents, false),
    ...(previous ? [same('opening', 'Eigenkapital des Vorjahres', r.equity.rows.find((x) => x.id === 'opening')!.values.total!, previous[layout.equity]! - previous[layout.deficit]!, 'Der Anfangsstand weicht vom Vorjahr ab.')] : []),
    { id: 'mutual', label: 'Abstimmung untereinander', hard: false, ok: open.length === 0, detail: open.length ? `${open.length === 1 ? 'Ein Unterschied ist' : `${open.length} Unterschiede sind`} offen, zusammen ${euro(sum(open.map((c) => Math.abs(c.difference))))}. Sie stehen unter „Abstimmung“.` : `Was die Kommune und ihre Aufgabenträger einander schulden und berechnen, stimmt überein.${tax ? ` ${euro(tax)} hat die Kommune mehr gebucht als berechnet: Das liegt im Rahmen der Umsatzsteuer, die sie nicht abziehen kann, und bleibt Aufwand.` : ''}` },
    ...shares,
    ...now.problems.map((p) => ({ id: 'method', label: `Einbeziehung von ${p.name}`, hard: true, ok: false, detail: `${p.text.replace('das Mutterunternehmen', 'die Kommune')} Ändern Sie Einfluss oder Einbeziehung unter „Aufgabenträger“.` })),
    ...now.stories.filter((s) => s.unknown.length).map((s) => ({ id: 'figures', label: `Zahlen von ${s.member.name}`, hard: true, ok: false, detail: `Für den ${formatDate(s.unknown.at(-1)!)} fehlen Eigenkapital und Ergebnis. Tragen Sie beides unter „Aufgabenträger“ ein.` })),
    ...y.acquired.filter((a) => Math.abs(a.booked - a.entered) > 1).map((a) => ({ id: `purchase${a.id}`, label: `Erste Einbeziehung von ${a.name}`, hard: false, ok: false, detail: `Die Bücher zeigen am Tag davor mit den Anpassungen ein Eigenkapital von ${euro(a.booked)}, eingetragen sind ${euro(a.entered)}.` })),
    ...(Math.abs(strange) > cents ? [{ id: 'other', label: 'Sonstige Veränderungen im Eigenkapital', hard: false, ok: false, detail: `${euro(strange)} sind aus den Buchungen nicht erklärt. Häufig wurde in einem Einzelabschluss unmittelbar gegen das Eigenkapital gebucht.` }] : []),
    ...(homeless.length ? [{ id: 'homes', label: 'Zuordnung der Positionen', hard: true, ok: false, detail: `${homeless.length} Positionen haben noch keine Zeile. Wählen Sie sie unter „Zuordnung“.` }] : []),
    ...now.notes.map((text, i) => ({ id: `note${i}`, label: 'Hinweis', hard: /ohne Bilanzposition|kein Wirtschaftsjahr/.test(text), ok: false, detail: text })),
  ]
}
/** The town shows as shares what was entered for its bodies. */
function sharesCheck(r: Omit<GroupAccounts, 'checks'>): GroupCheck[] {
  const { now, bodies } = r
  const booked = (id: string) => sum(now.companies.filter((c) => !c.member || isSummed(c.member.method)).map((c) => c.positions[id] ?? 0))
  const through = new Map(bodies.map((x) => [x.bodyId, x]))
  const entered = (id: string) => sum(now.stories.filter((s) => s.stake && s.stake.method !== 'cost' && now.holdings.get(s.member.clientId) === id).map((s) => (through.get(s.member.clientId)?.via ? through.get(s.member.clientId)!.price : s.stake!.cost)))
  const wrong = [...new Set(now.holdings.values())].filter((id) => booked(id) < entered(id))
  return [{ id: 'shares', label: 'Buchwerte der Beteiligungen', hard: false, ok: wrong.length === 0, detail: wrong.length ? `Eingetragen sind Anschaffungskosten von ${euro(sum(wrong.map(entered)))}, gebucht sind nur ${euro(sum(wrong.map(booked)))}. Der Unterschied steht mit Minus in der Gesamtbilanz.` : 'Die eingetragenen Anschaffungskosten sind in den Büchern vorhanden.' }]
}
