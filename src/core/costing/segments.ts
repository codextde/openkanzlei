import { type Cents, sum } from '../money.ts'
import type { Positions } from './consolidation.ts'

/** Which parts of the group are reported as segments (§ 297 Abs. 1 Satz 2 HGB, DRS 28 of 2020, BAnz AT 05.08.2020 B2). */
export interface SegmentPlan {
  /** Part of the group accounts; the report is voluntary. */
  on: boolean
  segments: { id: string; name: string; text: string; always: boolean }[]
  /** Companies that belong to one segment. */
  companies: Record<string, string>
  /** Companies divided by cost centre: segment of each centre, and the part of assets and debts in percent. */
  centers: Record<string, { dimension: 1 | 2; of: Record<string, string>; assets: Record<string, number> }>
  /** How prices between segments are set. */
  pricing: string
}
export const noSegments = (): SegmentPlan => ({ on: false, segments: [], companies: {}, centers: {}, pricing: '' })

export const segmentLines = {
  external: 'Umsatz mit Dritten', internal: 'Umsatz mit anderen Segmenten', revenue: 'Umsatz gesamt', result: 'Segmentergebnis', depreciation: 'darin Abschreibungen', associates: 'Ergebnis aus assoziierten Unternehmen', interestIncome: 'Zinserträge', interestExpense: 'Zinsaufwendungen', tax: 'Ertragsteuern',
  assets: 'Vermögen', holdings: 'davon Beteiligungen an assoziierten Unternehmen', additions: 'Investitionen in Sachanlagen und immaterielles Vermögen', debts: 'Schulden',
} as const
export type SegmentLine = keyof typeof segmentLines
export type SegmentFigures = Record<SegmentLine, Cents>
export const noFigures = (): SegmentFigures => Object.fromEntries(Object.keys(segmentLines).map((id) => [id, 0])) as SegmentFigures
export const addFigures = (into: SegmentFigures, more: SegmentFigures): SegmentFigures => {
  for (const id of Object.keys(segmentLines) as SegmentLine[]) into[id] += more[id]
  return into
}

const total = (p: Positions, test: RegExp) => sum(Object.entries(p).filter(([id]) => test.test(id)).map(([, v]) => v)) || 0
/** What a list of positions means for the segments: result before interest, holdings and income tax; assets are the whole active side, debts everything on the passive side that is no equity. */
export const figuresOf = (p: Positions): SegmentFigures => ({
  ...noFigures(), revenue: -total(p, /^guv\.1$/) || 0, external: -total(p, /^guv\.1$/) || 0, result: -total(p, /^guv\.[1-8](?!\d)/) || 0, depreciation: total(p, /^guv\.7/), associates: -total(p, /^guv\.9b$/) || 0,
  interestIncome: -total(p, /^guv\.1[01](\.|$)/) || 0, interestExpense: total(p, /^guv\.13(\.|$)/), tax: total(p, /^guv\.14$/), assets: total(p, /^aktiva\./), holdings: total(p, /^aktiva\.A\.III\.2a$/), debts: -total(p, /^passiva\.[B-E](\.|$)/) || 0,
})

export interface Segment {
  id: string
  name: string
  text: string
  figures: SegmentFigures
}
export interface SegmentTest extends Segment {
  /** Shares in percent of all segments: sales, result against all profits or all losses, assets. */
  sales: number
  result: number
  assets: number
  /** Why it is shown on its own; null when it goes into the rest. */
  reason: 'size' | 'coverage' | 'wish' | null
}
const share = (part: Cents, whole: Cents) => (whole ? Math.abs(part / whole) * 100 : 0)
/** A tenth of sales, result or assets makes a segment reportable; those that are must reach three quarters of the sales with others, or more are added. */
export function testSegments(plan: SegmentPlan, figures: Map<string, SegmentFigures>): SegmentTest[] {
  const all = plan.segments.map(({ id, name, text, always }) => ({ id, name, text, always, figures: figures.get(id) ?? noFigures() }))
  const of = (line: SegmentLine, test: (v: Cents) => boolean = () => true) => sum(all.map((s) => s.figures[line]).filter(test))
  const results = Math.max(of('result', (v) => v > 0), -of('result', (v) => v < 0))
  const tested = all.map(({ always, ...s }): SegmentTest => {
    const parts = { sales: share(s.figures.revenue, of('revenue')), result: share(s.figures.result, results), assets: share(s.figures.assets, of('assets')) }
    return { ...s, ...parts, reason: Object.values(parts).some((p) => p >= 10) ? 'size' : always ? 'wish' : null }
  })
  const enough = () => sum(tested.filter((s) => s.reason).map((s) => s.figures.external)) >= 0.75 * of('external')
  for (const s of tested.filter((x) => !x.reason).sort((a, b) => b.figures.external - a.figures.external)) if (!enough()) s.reason = 'coverage'
  return tested
}
/** Columns of the report: the segments shown on their own, and the rest in one. */
export function shownSegments(tested: SegmentTest[]): Segment[] {
  const rest = tested.filter((s) => !s.reason)
  const own = tested.filter((s) => s.reason).map(({ id, name, text, figures }) => ({ id, name, text, figures }))
  return rest.length ? [...own, { id: 'rest', name: 'Alle sonstigen Segmente', text: rest.map((s) => s.name).join(', '), figures: rest.reduce((sums, s) => addFigures(sums, s.figures), noFigures()) }] : own
}

/** From the sum of the segments to the group (DRS 28 Tz. 39 to 41): each step says what it takes off or adds. Below the group's result before interest only the result goes on. */
export const reconciled = { revenue: 'Umsatz', result: 'Ergebnis', assets: 'Vermögen', debts: 'Schulden' } as const
export interface ReconciliationStep {
  label: string
  values: Record<keyof typeof reconciled, Cents | null>
  sum?: boolean
}
export function reconcile(steps: { label: string; figures: SegmentFigures }[], group: Positions): ReconciliationStep[] {
  const pick = ({ revenue, result, assets, debts }: SegmentFigures) => ({ revenue, result, assets, debts })
  const last = figuresOf(group)
  const below = [['Beteiligungen und Zinsen', -total(group, /^guv\.(9|1[0-3])/)], ['Steuern', -total(group, /^guv\.1[46]/)]] as const
  const only = (label: string, result: Cents, sum = false): ReconciliationStep => ({ label, values: { revenue: null, result, assets: null, debts: null }, sum })
  return [
    ...steps.map((s, i) => ({ label: s.label, values: pick(s.figures), sum: i === 0 })).filter((s) => s.sum || Object.values(s.values).some((v) => v !== 0)),
    { label: 'Konzern, Ergebnis vor Beteiligungen, Zinsen und Steuern', values: pick(last), sum: true },
    ...below.filter(([, v]) => v).map(([label, v]) => only(label, v)), only('Konzernjahresergebnis', last.result + below[0][1] + below[1][1], true),
  ]
}
