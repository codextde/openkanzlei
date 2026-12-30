import { type Item, type Layer, layersOf, layerSample, projectLayers, projectRandom, projectUnits, randomSample, unitPlan, unitSample } from '../../../core/audit/sampling.ts'
import type { Account } from '../../../core/ledger/types.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { balancesAt } from '../reports/data.ts'

/** Where a sample is taken from. */
export const sampleSources = {
  sales: 'Umsatzerlöse', purchases: 'Aufwendungen', additions: 'Zugänge im Anlagevermögen', customers: 'Salden der Debitoren', suppliers: 'Salden der Kreditoren', account: 'Ein Konto', entries: 'Alle Buchungen',
} as const
export type SampleSource = keyof typeof sampleSources

export interface Pick extends Item {
  account: string | null
  date: string | null
  doc: string | null
  text: string | null
}
/** Everything the sample is drawn from: one line per booking or per customer. */
export function population(db: Db, client: Client, fy: FiscalYear, source: SampleSource, account?: string | null): Pick[] {
  const chart = getChart(db, client)
  if (source === 'customers' || source === 'suppliers') {
    const kind = source === 'customers' ? 'customer' : 'supplier'
    return balancesAt(db, client, fy, fy.end).list.filter((r) => r.account.kind === kind && r.amount * (kind === 'customer' ? 1 : -1) > 0)
      .map((r) => ({ id: r.account.partnerId ?? Number(r.account.nr), amount: Math.abs(r.amount), account: r.account.nr, date: fy.end, doc: null, text: r.account.name }))
  }
  if (source === 'account' && !chart.get(account ?? '')) throw new AppError('Bitte ein Konto wählen.', 'account')
  const wanted: Record<Exclude<SampleSource, 'customers' | 'suppliers'>, (a: Account | undefined, nr: string) => boolean> = {
    sales: (a) => a?.bwa === 'umsatz', purchases: (a) => a?.kind === 'expense' && !['personal', 'abschreibung', 'steuern_ee'].includes(a.bwa ?? ''), additions: (a) => a?.asset === true, account: (_, nr) => nr === chart.get(account!)!.nr, entries: () => true,
  }
  // Net amount on the accounts in question; both sides count for a single account and for the whole journal.
  const sign = { sales: 'credit - debit', purchases: 'debit - credit', additions: 'debit - credit', account: 'ABS(debit - credit)', entries: 'debit' }[source]
  const rows = db.all<Pick & { account: string }>(
    `SELECT e.id, p.account, e.date, e.doc1 AS doc, e.text, SUM(${sign}) AS amount FROM postings p JOIN entries e ON e.id = p.entryId
     WHERE p.clientId = ? AND p.fiscalYearId = ? AND p.phase = 'run' AND p.book IN ('all','hgb') GROUP BY e.id, p.account ORDER BY e.id`, [client.id, fy.id])
  const items = new Map<number, Pick>()
  for (const r of rows) {
    if (!wanted[source](chart.get(r.account), r.account) || r.amount === 0) continue
    const known = items.get(r.id)
    if (known) known.amount += r.amount
    else items.set(r.id, { ...r })
  }
  return [...items.values()].filter((i) => i.amount > 0)
}

export type SampleMethod = 'random' | 'units' | 'layers'
export interface SampleInput {
  name: string
  source: SampleSource
  account?: string | null
  method: SampleMethod
  /** For random samples and layers. */
  size?: number
  /** Where the layers begin, in cents; from the last one on everything is looked at. */
  limits?: number[]
  confidence: number
  tolerable: number
  expected?: number
  seed?: number
}
export function planSample(items: Item[], i: Pick2) {
  const total = items.reduce((n, x) => n + x.amount, 0)
  const units = unitPlan(total, i.tolerable, i.confidence, i.expected ?? 0)
  const layers = i.method === 'layers' ? layersOf(items, [...new Set([0, ...(i.limits?.length ? i.limits : [Math.round(i.tolerable / 10), i.tolerable])])].sort((a, b) => a - b), i.size ?? 25) : null
  if (layers) return { count: items.length, total, interval: units.interval, size: layers.reduce((n, l) => n + l.size, 0), layers }
  return { count: items.length, total, interval: units.interval, layers, size: i.method === 'units' ? Math.min(units.size, items.length) : Math.min(i.size ?? 25, items.length) }
}
type Pick2 = Omit<SampleInput, 'name' | 'source'>

export function drawSample(db: Db, client: Client, fy: FiscalYear, fileId: number, i: SampleInput, userId: number | null): number {
  const items = population(db, client, fy, i.source, i.account)
  if (!items.length) throw new AppError('In dieser Auswahl gibt es keine Beträge.')
  if (i.method === 'units' && i.tolerable <= (i.expected ?? 0) * 1.6) throw new AppError('Der erwartete Fehler ist für diese Grenze zu groß. Bitte die ganze Menge prüfen oder die Grenze anheben.', 'expected')
  const seed = i.seed ?? crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000
  const plan = planSample(items, i)
  const id = db.insert('auditSamples', { fileId, clientId: client.id, name: i.name.trim() || sampleSources[i.source], source: i.source, account: i.source === 'account' ? i.account! : null, method: i.method === 'layers' ? 'random' : i.method, layers: plan.layers && JSON.stringify(plan.layers), seed, confidence: i.confidence, tolerable: i.tolerable, interval: i.method === 'units' ? plan.interval : null, count: plan.count, total: plan.total, createdAt: new Date().toISOString(), createdBy: userId })
  const drawn: { item: Pick; hits: number; certain: boolean; layer?: number }[] = plan.layers ? layerSample(items, plan.layers, seed) : i.method === 'units' ? unitSample(items, plan.interval, seed) : randomSample(items, plan.size, seed).map((item) => ({ item, hits: 1, certain: false }))
  for (const { item, hits, certain, layer } of drawn) db.insert('auditSampleItems', { sampleId: id, ref: item.id, account: item.account, date: item.date, doc: item.doc, text: item.text, amount: item.amount, hits, certain, layer })
  return id
}

interface SampleRow {
  id: number
  fileId: number
  name: string
  source: SampleSource
  account: string | null
  method: 'random' | 'units'
  /** Set for a sample in layers. */
  layers: string | null
  seed: number
  confidence: number
  tolerable: number
  interval: number | null
  /** Size of the population. */
  count: number
  total: number
  note: string | null
  createdAt: string
}
export interface SampleItem extends Pick {
  ref: number
  hits: number
  certain: number
  layer: number | null
  audited: number | null
  note: string | null
}
const itemsOf = (db: Db, id: number) => db.all<SampleItem>('SELECT * FROM auditSampleItems WHERE sampleId = ? ORDER BY id', [id])
function result(s: SampleRow, items: SampleItem[]) {
  const checked = items.filter((i) => i.audited !== null).map((i) => ({ book: i.amount, audited: i.audited!, certain: i.certain === 1, layer: i.layer ?? 0 }))
  const projection = s.layers ? { ...projectLayers(checked, json<Layer[]>(s.layers, [])), upper: null } : s.method === 'units' ? projectUnits(checked, s.interval!, s.confidence) : { ...projectRandom(checked, s.total), upper: null }
  return { ...projection, checked: checked.length, drawn: items.reduce((n, i) => n + i.amount, 0), accept: checked.length < items.length ? null : (projection.upper ?? Math.abs(projection.likely)) <= s.tolerable }
}
export const listSamples = (db: Db, fileId: number) => db.all<SampleRow>('SELECT * FROM auditSamples WHERE fileId = ? ORDER BY id', [fileId]).map((s) => {
  const items = itemsOf(db, s.id)
  const { checked, ...rest } = result(s, items)
  return { id: s.id, name: s.name, source: s.source, account: s.account, method: (s.layers ? 'layers' : s.method) as SampleMethod, layers: json<Layer[] | null>(s.layers, null), seed: s.seed, confidence: s.confidence, tolerable: s.tolerable, interval: s.interval, population: s.count, total: s.total, note: s.note, createdAt: s.createdAt, count: items.length, checked, ...rest }
})
export function getSample(db: Db, client: Client, fy: FiscalYear, id: number) {
  const row = db.one<SampleRow>('SELECT s.* FROM auditSamples s JOIN auditFiles f ON f.id = s.fileId WHERE s.id = ? AND s.clientId = ? AND f.fiscalYearId = ?', [id, client.id, fy.id])
  if (!row) throw new AppError('Diese Stichprobe gibt es nicht.', undefined, 404)
  const items = itemsOf(db, id)
  const now = population(db, client, fy, row.source, row.account)
  const byBooking = !['customers', 'suppliers'].includes(row.source)
  return {
    ...listSamples(db, row.fileId).find((s) => s.id === id)!, items: items.map((i) => ({ ...i, entryId: byBooking ? i.ref : null })),
    /** Bookings came or went since the draw, so the same seed would hit others today. */
    moved: now.length !== row.count || now.reduce((n, i) => n + i.amount, 0) !== row.total,
  }
}
