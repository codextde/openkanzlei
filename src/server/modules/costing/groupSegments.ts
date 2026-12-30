import { z } from 'zod'
import { leafOf, type Positions } from '../../../core/costing/consolidation.ts'
import { addFigures, figuresOf, noFigures, noSegments, type ReconciliationStep, reconcile, reconciled, type Segment, type SegmentFigures, type SegmentLine, segmentLines, type SegmentPlan, type SegmentTest, shownSegments, testSegments } from '../../../core/costing/segments.ts'
import { isSummed } from '../../../core/costing/stake.ts'
import { formatDate } from '../../../core/dates.ts'
import { allocate, round, sum } from '../../../core/money.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, firm, zId } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'
import type { Section } from '../reports/render.ts'
import { centerList, keyOf } from './centers.ts'
import type { Company } from './consolidation.ts'
import { additionsOf } from './groupSchedules.ts'
import type { YearStatements } from './groupStatements.ts'
import { costLines, imputedAccounts } from './lines.ts'
import { memberList, requireGroup } from './members.ts'

export function segmentPlan(db: Db, groupId: number): SegmentPlan {
  const stored = db.value<string>('SELECT segments FROM consolidationGroups WHERE id = ?', [groupId])
  return { ...noSegments(), ...(stored ? (JSON.parse(stored) as Partial<SegmentPlan>) : {}) }
}

export interface SegmentYear {
  end: string
  segments: Segment[]
  tested: SegmentTest[]
  group: SegmentFigures
  steps: ReconciliationStep[]
  /** Companies no segment claims. */
  open: string[]
}
const labels = { capital: 'Kapitalkonsolidierung: Anteile, Firmenwerte, stille Reserven', debts: 'Forderungen und Schulden zwischen den Segmenten', income: 'Umsätze zwischen den Segmenten', interim: 'Zwischenergebnisse', equity: 'Bewertung at equity', other: 'Sonstige Anpassungen' } as const

/** Income of a company by segment, from the cost centres of its postings; what has none or an unassigned one goes under "". */
function incomeByCenter(db: Db, c: Company, end: string, plan: SegmentPlan['centers'][string]): Map<string, Positions> {
  const client = getClient(db, c.id)
  const chart = getChart(db, client)
  const imputed = new Set<string>(Object.values(imputedAccounts[client.chart === 'skr04' ? 'skr04' : 'skr03']).flat())
  const result = new Map<string, Positions>()
  const left: Positions = Object.fromEntries(Object.entries(c.positions).filter(([id]) => id.startsWith('guv.')))
  const spans = c.member ? c.spans.map((s) => ({ fy: s.books.fy, from: s.from, to: s.to, factor: s.quota / s.books.average })) : [{ fy: c.fy, from: c.fy?.start ?? end, to: end, factor: 1 }]
  const exact = new Map<string, Record<string, number>>()
  for (const { fy, from, to, factor } of spans) {
    if (!fy) continue
    for (const line of costLines(db, c.id, fy, from, to)) {
      const [segment, hgb] = [plan.of[keyOf(line, plan.dimension) ?? ''], chart.get(line.account)?.hgb]
      if (!segment || !hgb?.startsWith('guv.') || imputed.has(line.account)) continue
      const sums = exact.get(segment) ?? exact.set(segment, {}).get(segment)!
      sums[leafOf(hgb)] = (sums[leafOf(hgb)] ?? 0) + line.amount * factor
    }
  }
  for (const [segment, sums] of exact) {
    const rounded = Object.fromEntries(Object.entries(sums).map(([id, amount]) => [id, round(amount)]))
    for (const [id, amount] of Object.entries(rounded)) left[id] = (left[id] ?? 0) - amount
    result.set(segment, rounded)
  }
  return result.set('', left)
}

/** Figures of each segment for a year, and the way from their sum to the group. */
export function segmentsOf(db: Db, y: YearStatements, plan: SegmentPlan): SegmentYear {
  const figures = new Map<string, SegmentFigures>([['', noFigures()], ...plan.segments.map((s) => [s.id, noFigures()] as const)])
  const known = (id: string | undefined) => (id && figures.has(id) ? id : '')
  const put = (segment: string, line: SegmentLine, amount: number) => void (figures.get(segment)![line] += amount)
  const group = { ...figuresOf(y.now.group), additions: 0 }
  /** Parts of a company by segment, for what no posting assigns. */
  const parts = new Map<number, { segment: string; assets: number; sales: number }[]>()
  for (const c of y.now.companies) {
    const divided = plan.centers[c.id]
    const own = { ...figuresOf(c.positions), additions: additionsOf(db, c, y.end) }
    group.additions += own.additions
    if (!divided) {
      const segment = known(plan.companies[c.id])
      addFigures(figures.get(segment)!, own)
      parts.set(c.id, [{ segment, assets: 1, sales: 1 }])
      continue
    }
    const income = [...incomeByCenter(db, c, y.end, { ...divided, of: Object.fromEntries(Object.entries(divided.of).filter(([, s]) => known(s))) })].map(([segment, p]) => ({ segment, figures: figuresOf(p) }))
    for (const i of income) addFigures(figures.get(i.segment)!, i.figures)
    const sales = new Map(income.map((i) => [i.segment, Math.max(0, i.figures.revenue)]))
    // Assets and debts follow the percentages entered for them, otherwise the sales.
    const entered = Object.entries(divided.assets).filter(([segment, percent]) => known(segment) && percent > 0)
    const assets = entered.length ? new Map([...entered, ['', Math.max(0, 100 - sum(entered.map(([, percent]) => percent)))]]) : sales
    const share = (of: Map<string, number>, segment: string) => { const all = sum(of.values()); return all ? (of.get(segment) ?? 0) / all : Number(segment === '') }
    const split = [...new Set(['', ...assets.keys(), ...sales.keys()])].map((segment) => ({ segment, assets: share(assets, segment), sales: share(sales, segment) }))
    parts.set(c.id, split)
    for (const line of ['assets', 'debts', 'additions'] as const) allocate(own[line], split.map((s) => s.assets)).forEach((amount, i) => put(split[i]!.segment, line, amount))
  }
  /** Taken off or added in a segment instead of in the column of the work sheet that does it for the group. */
  const early = Object.fromEntries(Object.keys(labels).map((id) => [id, noFigures()])) as Record<keyof typeof labels, SegmentFigures>
  const change = (segment: string, column: keyof typeof labels, line: SegmentLine, amount: number) => (put(segment, line, amount), (early[column][line] += amount))
  // Shares in companies of the group are no assets of a segment, their assets are.
  for (const { stake } of y.now.stories) {
    if (!stake || stake.method === 'cost') continue
    const list = parts.get(y.now.companies.find((c) => !c.member)?.id ?? 0) ?? []
    allocate(stake.cost, list.map((p) => p.assets)).forEach((amount, i) => change(list[i]!.segment, stake.method === 'equity' ? 'equity' : 'capital', 'assets', -amount))
  }
  /** The segment of a company, when it has only one. */
  const only = (id: number) => { const list = parts.get(id); return list?.length === 1 ? list[0]!.segment : undefined }
  // What two companies of the same segment owe or sell each other falls away inside it; sales to other segments are shown apart.
  for (const c of y.now.checks) {
    const [seller, buyer] = [only(c.creditor), only(c.debtor)]
    const same = seller !== undefined && seller === buyer && seller !== ''
    if (c.group === 'debts' && same) for (const line of ['assets', 'debts'] as const) change(seller, 'debts', line, -c.eliminated)
    if (c.group === 'financial' && same) for (const line of ['interestIncome', 'interestExpense'] as const) change(seller, 'income', line, -c.eliminated)
    if (c.group !== 'operating' || !c.sales) continue
    if (same) for (const line of ['external', 'revenue'] as const) change(seller, 'income', line, -c.sales)
    else {
      const list = parts.get(c.creditor) ?? []
      allocate(c.sales, list.map((p) => p.sales)).forEach((amount, i) => (put(list[i]!.segment, 'external', -amount), put(list[i]!.segment, 'internal', amount)))
    }
  }
  for (const a of y.now.associates) {
    const segment = known(plan.companies[a.clientId])
    if (!segment) continue
    put(segment, 'associates', a.income)
    put(segment, 'holdings', a.value)
    change(segment, 'equity', 'assets', a.value)
  }
  const tested = testSegments(plan, figures)
  const columns = y.now.columns.map(({ id, positions }) => {
    const f = figuresOf(positions)
    for (const line of Object.keys(segmentLines) as SegmentLine[]) f[line] -= early[id][line]
    return { label: labels[id], figures: f }
  })
  const claimed = new Set([...Object.entries(plan.companies).filter(([, s]) => known(s)).map(([id]) => Number(id)), ...Object.keys(plan.centers).map(Number)])
  return {
    end: y.end, segments: shownSegments(tested), tested, group, open: y.now.companies.filter((c) => !claimed.has(c.id)).map((c) => c.name),
    steps: reconcile([{ label: 'Summe der Segmente', figures: tested.reduce((sums, s) => addFigures(sums, s.figures), noFigures()) }, { label: 'Keinem Segment zugeordnet', figures: figures.get('')! }, ...columns], y.now.group),
  }
}

const money = (labels: string[]) => labels.map((label) => ({ label, type: 'money' as const }))
/** The segments side by side with the group; between them what the reconciliation explains. */
export function segmentTable({ segments, group, end }: SegmentYear): Section {
  const lines = (Object.keys(segmentLines) as SegmentLine[]).filter((line) => group[line] || segments.some((s) => s.figures[line]))
  return {
    heading: `Segmente ${formatDate(end)}`, columns: [{ label: 'In Euro', width: '*' }, ...money([...segments.map((s) => s.name), 'Überleitung', 'Konzern'])],
    rows: lines.map((line) => {
      const own = segments.map((s) => s.figures[line])
      return { cells: [segmentLines[line], ...own, group[line] - sum(own), group[line]], look: line === 'revenue' || line === 'result' || line === 'assets' || line === 'debts' ? 'sum' as const : 'plain' as const }
    }),
  }
}
export const stepTable = ({ steps }: SegmentYear): Section => ({
  heading: 'Überleitung zu den Zahlen des Konzerns', columns: [{ label: 'In Euro', width: '*' }, ...money(Object.values(reconciled))],
  rows: steps.map((s) => ({ cells: [s.label, ...(Object.keys(reconciled) as (keyof typeof reconciled)[]).map((key) => s.values[key] ?? '')], look: s.sum ? 'sum' as const : 'plain' as const })),
})
const reasons = { size: 'eigenes Segment, ein Zehntel erreicht', coverage: 'eigenes Segment, damit drei Viertel des Umsatzes gezeigt sind', wish: 'eigenes Segment auf Wunsch', rest: 'in „Alle sonstigen Segmente“' }
export const testTable = ({ tested }: SegmentYear): Section => ({
  heading: 'Welche Segmente einzeln stehen', columns: [{ label: 'Segment', width: '*' }, ...['Umsatz in %', 'Ergebnis in %', 'Vermögen in %'].map((label) => ({ label, type: 'number' as const })), { label: 'Folge' }],
  rows: tested.map((s) => ({ cells: [s.name, ...[s.sales, s.result, s.assets].map((p) => p.toLocaleString('de-DE', { maximumFractionDigits: 1 })), reasons[s.reason ?? 'rest']] })),
})
/** What the figures mean; the same words for every group, because they are computed the same way. */
export function segmentTexts(db: Db, plan: SegmentPlan): string[] {
  const divided = Object.entries(plan.centers).map(([id, c]) => ({ name: getClient(db, Number(id)).name, keyed: Object.values(c.assets).some((p) => p > 0) }))
  const names = (list: typeof divided) => list.map((c) => c.name).join(', ')
  return [
    ...plan.segments.filter((s) => s.text).map((s) => `${s.name}: ${s.text}`),
    ...(plan.pricing ? [`Preise zwischen den Segmenten: ${plan.pricing}`] : []),
    'Das Segmentergebnis ist das Ergebnis vor Beteiligungen, Zinsen und Steuern. Es beruht auf den Einzelabschlüssen der Unternehmen, vor Abschreibungen auf Firmenwerte und stille Reserven und vor dem Herausrechnen von Zwischenergebnissen. Zum Vermögen zählt die ganze Aktivseite ohne Anteile an Unternehmen des Konzerns, zu den Schulden zählen Rückstellungen, Verbindlichkeiten, Rechnungsabgrenzung und latente Steuern.',
    ...(divided.length ? [`Erträge und Aufwendungen von ${names(divided)} sind nach Kostenstellen geteilt.`] : []),
    ...[[true, 'nach festen Anteilen'], [false, 'nach dem Umsatz']].flatMap(([keyed, how]) => { const list = divided.filter((c) => c.keyed === keyed); return list.length ? [`Vermögen und Schulden von ${names(list)} sind ${how} verteilt.`] : [] }),
  ]
}
/** Descriptions the standard asks for and nobody has written yet. */
export const segmentGaps = (plan: SegmentPlan): string[] => [...plan.segments.filter((s) => !s.text).map((s) => `Beschreibung des Segments ${s.name}`), ...(plan.pricing ? [] : ['Preise zwischen den Segmenten'])]

const zSegment = z.string().regex(/^s\d{1,3}$/)
const zPlan = z.object({
  on: z.boolean(), segments: z.array(z.object({ id: zSegment, name: z.string().trim().min(2).max(60), text: z.string().trim().max(1000), always: z.boolean() })).max(12), companies: z.record(z.string().regex(/^\d+$/), zSegment),
  centers: z.record(z.string().regex(/^\d+$/), z.object({ dimension: z.union([z.literal(1), z.literal(2)]), of: z.record(z.string().max(40), zSegment), assets: z.record(zSegment, z.number().min(0).max(100)) })), pricing: z.string().trim().max(1000),
})
export const segmentApi = {
  /** The assignment, and what there is to assign. */
  segmentPlan: firm('abschluss:read', { id: zId }, (c, i) => {
    const group = requireGroup(c, i.id, 'read')
    const members = memberList(c.db, i.id)
    const companies = [group.parentId, ...members.map((m) => m.clientId)].map((id) => {
      const member = members.find((m) => m.clientId === id)
      const summed = !member || [member, ...member.steps].some((s) => isSummed(s.method))
      return { id, name: getClient(c.db, id).name, centers: summed ? ([1, 2] as const).map((dimension) => ({ dimension, list: centerList(c.db, id, dimension).map(({ nr, name }) => ({ nr, name })) })).filter((d) => d.list.length) : [] }
    })
    return { plan: segmentPlan(c.db, i.id), companies }
  }),
  saveSegments: firm('abschluss:write', { id: zId, plan: zPlan }, (c, i) => {
    const group = requireGroup(c, i.id, 'write')
    const allowed = new Set([group.parentId, ...memberList(c.db, i.id).map((m) => m.clientId)].map(String))
    const { plan } = i
    if ([...Object.keys(plan.companies), ...Object.keys(plan.centers)].some((id) => !allowed.has(id))) throw new AppError('Dieses Unternehmen gehört nicht zum Konzern.')
    if (plan.on && plan.segments.length < 2) throw new AppError('Ein Segmentbericht braucht mindestens zwei Segmente.')
    if (Object.values(plan.centers).some((d) => sum(Object.values(d.assets)) > 100)) throw new AppError('Die Anteile am Vermögen ergeben zusammen mehr als 100 %.')
    c.db.update('consolidationGroups', i.id, { segments: JSON.stringify(plan) })
    c.audit('save', 'groupSegments', i.id, plan)
    return true
  }),
}
