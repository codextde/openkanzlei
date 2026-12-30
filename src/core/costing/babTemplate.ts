import { type Cents, round, sum } from '../money.ts'
import { type AllocationStep, runAllocations } from './allocation.ts'
import { bwaRow } from './bwa.ts'

export interface TemplateRow {
  id: string
  label: string
  /** sum: everything since the sum before it. */
  kind: 'cost' | 'sum'
  /** Rows of the BWA whose accounts belong here. An account named in a row goes there first. */
  bwa: string[]
  /** "4210" or "4500-4599". */
  accounts: string[]
}
export interface TemplateColumn {
  id: string
  label: string
  /** Cost centres with everything below them. */
  centers: string[]
}
export interface TemplateStep {
  name: string
  column: string
  keyId: number
  /** null passes on everything. */
  percent: number | null
}
export const rateBases = { material: 'Fertigungsmaterial', wages: 'Fertigungslöhne', materialWages: 'Material und Fertigungslöhne', productionCost: 'Herstellkosten', key: 'Menge eines Schlüssels' } as const
export type RateBase = keyof typeof rateBases
export interface TemplateRate {
  id: string
  label: string
  columns: string[]
  base: RateBase
  keyId: number | null
  /** The quantity of the key is that of one month. */
  perMonth: boolean
  /** Rate of the price calculation that takes it over. */
  use: 'material' | 'production' | 'admin' | 'sales' | null
}
export interface TemplateData {
  rows: TemplateRow[]
  columns: TemplateColumn[]
  allocation: { source: 'runs' } | { source: 'own'; steps: TemplateStep[] }
  rates: TemplateRate[]
}

/** Row and column for what the template does not name. */
export const rest = 'rest'
const restNames = { row: 'Nicht zugeordnete Konten', column: 'Übrige Kostenstellen' }

/** A number stands for all accounts that start with it, so a template fits clients with longer numbers too. */
const span = (text: string): [from: string, to: string] => {
  const [from, to = from] = text.split('-') as [string, string?]
  return [from.padEnd(9, '0'), to.padEnd(9, '9')]
}
export const inSpan = (nr: string, text: string): boolean => {
  const [from, to] = span(text)
  return nr.padEnd(9, '0') >= from && nr.padEnd(9, '0') <= to
}

/** First reason why a template cannot work, in German; null when it can. */
export function templateProblem(t: TemplateData): string | null {
  const bwa = new Map<string, string>()
  const spans: { text: string; from: string; to: string; row: string }[] = []
  for (const row of t.rows) {
    if (row.kind === 'sum') continue
    if (row.bwa.length + row.accounts.length === 0) return `Die Zeile „${row.label}“ hat noch keine Konten.`
    for (const id of row.bwa) {
      if (bwa.has(id)) return `„${bwaRow(id)?.label ?? id}“ steht in zwei Zeilen: „${bwa.get(id)}“ und „${row.label}“.`
      bwa.set(id, row.label)
    }
    for (const text of row.accounts) {
      const [from, to] = span(text)
      if (from > to) return `Der Kontenbereich ${text} läuft rückwärts.`
      const twice = spans.find((s) => s.from <= to && from <= s.to)
      if (twice) return `${text} steht in zwei Zeilen: „${twice.row}“ (${twice.text}) und „${row.label}“.`
      spans.push({ text, from, to, row: row.label })
    }
  }
  if (t.rows.every((r) => r.kind === 'sum')) return 'Die Vorlage braucht mindestens eine Zeile mit Konten.'
  const centers = new Map<string, string>()
  for (const column of t.columns) {
    if (column.centers.length === 0) return `Die Spalte „${column.label}“ hat noch keine Kostenstelle.`
    for (const nr of column.centers) {
      if (centers.has(nr)) return `Die Kostenstelle ${nr} steht in zwei Spalten: „${centers.get(nr)}“ und „${column.label}“.`
      centers.set(nr, column.label)
    }
  }
  const nameOf = new Map(t.columns.map((c) => [c.id, c.label]))
  const closed = new Set<string>()
  for (const step of t.allocation.source === 'own' ? t.allocation.steps : []) {
    if (!nameOf.has(step.column)) return `Die Umlage „${step.name}“ nennt eine Spalte, die es nicht gibt.`
    if (closed.has(step.column)) return `„${step.name}“: Die Spalte „${nameOf.get(step.column)}“ ist schon ganz umgelegt.`
    if (step.percent === null) closed.add(step.column)
  }
  for (const rate of t.rates) {
    if (rate.columns.length === 0 || rate.columns.some((c) => !nameOf.has(c))) return `Der Satz „${rate.label}“ braucht eine Spalte der Vorlage.`
    if (rate.base === 'key' && rate.keyId === null) return `Der Satz „${rate.label}“ braucht einen Schlüssel mit Mengen.`
  }
  const uses = t.rates.flatMap((r) => (r.use ? [r.use] : []))
  if (new Set(uses).size < uses.length) return 'Für die Kalkulation kann jeder Satz nur einmal stehen.'
  return null
}

export interface TemplateCost {
  account: string
  name: string
  bwa: string
  center: string | null
  /** Direct cost, or null for overhead. */
  kind: 'material' | 'wages' | 'other' | null
  amount: Cents
}
export interface TemplateLine {
  id: string
  label: string
  values: Record<string, Cents>
  /** Cost without a cost centre. */
  open: Cents
  total: Cents
}
export interface TemplateSources {
  costs: TemplateCost[]
  /** Chain of a centre from the top down to itself. */
  path: (nr: string) => string[]
  /** What the monthly runs passed on. */
  runs: { name: string; sender: string; receiver: string; amount: Cents }[]
  /** Reference quantities per centre over the period, null when the key is gone. */
  weights: (keyId: number) => Record<string, number> | 'costs' | null
  months: number
}

/** Column a centre belongs to: the one that names it, or the nearest centre above it. */
export function columnFinder(columns: TemplateColumn[], path: TemplateSources['path']): (nr: string) => string {
  const named = new Map(columns.flatMap((c) => c.centers.map((nr) => [nr, c.id] as const)))
  return (nr) => named.get(path(nr).findLast((p) => named.has(p)) ?? '') ?? rest
}

/** The overhead sheet in the form of a template. What the template leaves out lands in a row and a column of its own. */
export function buildTemplateSheet(t: TemplateData, s: TemplateSources) {
  const columnOf = columnFinder(t.columns, s.path)
  const named = t.rows.flatMap((r) => r.accounts.map((text) => ({ text, id: r.id })))
  const byBwa = new Map(t.rows.flatMap((r) => r.bwa.map((b) => [b, r.id] as const)))
  const rowOf = (account: string, bwa: string) => named.find((n) => inSpan(account, n.text))?.id ?? byBwa.get(bwa) ?? rest
  const line = (id: string, label: string): TemplateLine => ({ id, label, values: {}, open: 0, total: 0 })
  const add = (target: TemplateLine, column: string | null, amount: Cents) => {
    if (column) target.values[column] = (target.values[column] ?? 0) + amount
    else target.open += amount
    target.total += amount
  }
  const addLine = (target: TemplateLine, more: TemplateLine) => {
    for (const [column, amount] of Object.entries(more.values)) target.values[column] = (target.values[column] ?? 0) + amount
    target.open += more.open
    target.total += more.total
  }

  const primary = line('primary', 'Primäre Gemeinkosten')
  const direct = { material: 0, wages: line('wages', 'Fertigungslöhne'), other: line('other', 'Übrige Kosten auf Kostenträgern') }
  const costRows = new Map([...t.rows.filter((r) => r.kind === 'cost'), { id: rest, label: restNames.row }].map((r) => [r.id, { ...line(r.id, r.label), accounts: new Map<string, TemplateLine>() }]))
  for (const c of s.costs) {
    if (c.kind === 'material') {
      direct.material += c.amount
      continue
    }
    const column = c.center && columnOf(c.center)
    if (c.kind) {
      add(direct[c.kind], column, c.amount)
      continue
    }
    const row = costRows.get(rowOf(c.account, c.bwa))!
    if (!row.accounts.has(c.account)) row.accounts.set(c.account, line(c.account, c.name))
    for (const target of [row, row.accounts.get(c.account)!, primary]) add(target, column, c.amount)
  }

  const rows: (TemplateLine & { kind: 'cost' | 'sum'; accounts: TemplateLine[] })[] = []
  let running = line('', '')
  for (const r of [...t.rows, ...(costRows.get(rest)!.accounts.size ? [{ id: rest, kind: 'cost' as const, label: '' }] : [])]) {
    if (r.kind === 'sum') {
      rows.push({ ...running, id: r.id, label: r.label, kind: 'sum', accounts: [] })
      running = line('', '')
      continue
    }
    const row = costRows.get(r.id)!
    addLine(running, row)
    rows.push({ ...row, kind: 'cost', accounts: [...row.accounts.values()].sort((a, b) => a.id.localeCompare(b.id)) })
  }

  const problems: string[] = []
  const moves: { name: string; sender: string; receiver: string; amount: Cents }[] = []
  const inColumns = (weights: Record<string, number>) => {
    const result: Record<string, number> = {}
    for (const [nr, weight] of Object.entries(weights)) result[columnOf(nr)] = (result[columnOf(nr)] ?? 0) + weight
    return result
  }
  if (t.allocation.source === 'runs') moves.push(...s.runs.map((r) => ({ ...r, sender: columnOf(r.sender), receiver: columnOf(r.receiver) })))
  else {
    const steps = t.allocation.steps.flatMap((step): AllocationStep[] => {
      const weights = s.weights(step.keyId)
      if (weights) return [{ name: step.name, sender: step.column, method: step.percent === null ? 'step' : 'percent', percent: step.percent, weights: weights === 'costs' ? weights : inColumns(weights) }]
      problems.push(`„${step.name}“: Den Schlüssel gibt es nicht mehr.`)
      return []
    })
    const run = runAllocations(primary.values, steps)
    moves.push(...run.lines)
    problems.push(...run.problems)
  }
  const allocations = new Map<string, TemplateLine>()
  const final: TemplateLine = { ...primary, id: 'final', label: 'Gemeinkosten nach Umlage', values: { ...primary.values } }
  for (const m of moves) {
    if (!allocations.has(m.name)) allocations.set(m.name, line(m.name, m.name))
    for (const target of [allocations.get(m.name)!, final]) (add(target, m.sender, -m.amount), add(target, m.receiver, m.amount))
  }

  const overhead = (columns: Iterable<string>) => sum([...new Set(columns)].map((c) => final.values[c] ?? 0))
  const production = t.rates.filter((r) => r.base !== 'productionCost').flatMap((r) => r.columns)
  const productionCost = direct.material + direct.wages.total + direct.other.total + overhead(production)
  const bases = { material: direct.material, wages: direct.wages.total, materialWages: direct.material + direct.wages.total, productionCost }
  const rates = t.rates.map((r) => {
    const own = overhead(r.columns)
    const common = { id: r.id, label: r.label, use: r.use, on: r.base, keyId: r.keyId, overhead: own }
    if (r.base !== 'key') return { ...common, base: bases[r.base], rate: bases[r.base] > 0 ? round((own * 100) / bases[r.base], 2) : null, quantity: null, unitCost: null }
    const weights = s.weights(r.keyId!)
    const quantity = weights && weights !== 'costs' ? r.columns.reduce((n, c) => n + (inColumns(weights)[c] ?? 0), 0) * (r.perMonth ? s.months : 1) : 0
    return { ...common, base: null, rate: null, quantity, unitCost: quantity > 0 ? round(own / quantity) : null }
  })
  const used = [...rows, final, direct.wages, direct.other, ...allocations.values()].some((l) => l.values[rest])
  return {
    columns: [...t.columns, ...(used ? [{ id: rest, label: restNames.column, centers: [] }] : [])],
    rows, primary, allocations: [...allocations.values()], final, direct, productionCost, rates, problems,
    /** Overhead that no rate brings into the prices. */
    unrated: final.total - overhead(t.rates.flatMap((r) => r.columns)),
  }
}
