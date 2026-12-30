import { formatDate, formatMonth, monthNames } from '../dates.ts'
import { type Cents, formatWhole, round, sum } from '../money.ts'
import type { ChartSpec } from './chart.ts'
import { type ComparisonRow, comparisonTitle } from './comparison.ts'

export const slideKinds = {
  title: 'Titel', result: 'Ergebnis', revenue: 'Umsatz', costs: 'Kosten', liquidity: 'Liquidität', tax: 'Steuern', comparison: 'Mehrere Jahre', industry: 'Branchenvergleich', measures: 'Maßnahmen', text: 'Eigene Folie',
} as const
export type SlideKind = keyof typeof slideKinds
export interface Measure {
  what: string
  who: string
  until: string | null
}
/** What the firm decided about a slide. The figures come fresh from the books. */
export interface SlidePlan {
  id: string
  kind: SlideKind
  hidden: boolean
  /** Own headline; empty: made from the figures. */
  title: string
  /** Shown on the slide. */
  text: string
  /** Only for the person who presents. */
  note: string
  measures?: Measure[]
}
export interface Pair {
  now: Cents
  before: Cents | null
}
export interface TalkFacts {
  client: string
  firm: string
  day: string
  year: string
  /** Name of the year before when there are figures. */
  before: string | null
  /** Last month in the figures. */
  until: string
  complete: boolean
  turnover: Pair
  result: Pair
  costs: { label: string; now: Cents; before: Cents }[]
  money: { start: Cents; end: Cents }
  flow: { operating: Cents; investing: Cents; financing: Cents }
  taxes: { label: string; amount: Cents }[]
  /** Income tax of the owners is not in the books of the business. */
  ownersPay: boolean
  vat: Cents
  years: { name: string; turnover: Cents; result: Cents }[]
  /** Beside a comparison group, when one is chosen and large enough. */
  others: { source: string; rows: ComparisonRow[] } | null
  charts: { result: ChartSpec; revenue: ChartSpec; costs: ChartSpec; liquidity: ChartSpec }
}
export interface Slide {
  id: string
  kind: SlideKind
  title: string
  /** Small line above the headline. */
  eyebrow: string
  figures: { label: string; value: string; hint?: string }[]
  chart?: ChartSpec
  measures?: Measure[]
  text: string
  note: string
}

const slide = (kind: SlideKind): SlidePlan => ({ id: kind, kind, hidden: false, title: '', text: '', note: '' })
export const defaultPlan = (): SlidePlan[] => (['title', 'result', 'revenue', 'costs', 'liquidity', 'tax', 'comparison', 'industry', 'measures'] as const).map(slide)

const euro = (n: Cents) => `${formatWhole(n)} €`
const percent = (n: number) => `${n.toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`
const change = (p: Pair) => (p.before && p.before > 0 ? round(((p.now - p.before) / p.before) * 100, 1) : null)
const versus = (p: Pair, name: string | null) => {
  if (p.before === null || name === null) return ''
  const gap = p.now - p.before
  return gap === 0 ? `, so viel wie ${name}` : `, ${euro(Math.abs(gap))} ${gap > 0 ? 'mehr' : 'weniger'} als ${name}`
}

type Body = Pick<Slide, 'title' | 'figures' | 'chart'> & { text?: string }
const bodies: Record<Exclude<SlideKind, 'measures' | 'text'>, (f: TalkFacts) => Body> = {
  title: (f) => ({ title: f.client, figures: [] }),
  result: (f) => {
    const when = f.complete ? f.year : `Bis ${formatMonth(f.until)}`
    const margin = f.turnover.now > 0 ? percent(round((f.result.now / f.turnover.now) * 100, 1)) : '–'
    return {
      title: f.result.now >= 0 ? `${when} blieben ${euro(f.result.now)} übrig${versus(f.result, f.before)}` : `${when} entstand ein Verlust von ${euro(-f.result.now)}`,
      figures: [
        { label: 'Umsatz', value: euro(f.turnover.now), ...(f.turnover.before === null ? {} : { hint: `${f.before}: ${euro(f.turnover.before)}` }) },
        { label: 'Ergebnis', value: euro(f.result.now), ...(f.result.before === null ? {} : { hint: `${f.before}: ${euro(f.result.before)}` }) },
        { label: 'Von 100 € Umsatz bleiben', value: margin.replace(' %', ' €') },
      ],
      chart: f.charts.result,
    }
  },
  revenue: (f) => {
    const rate = change(f.turnover)
    const months = f.charts.revenue.series[0]!.values
    const best = months.reduce<number>((top, v, i) => ((v ?? 0) > (months[top] ?? 0) ? i : top), 0)
    return {
      title: rate === null ? `Der Umsatz liegt bei ${euro(f.turnover.now)}` : rate === 0 ? 'Der Umsatz ist gleich geblieben' : `Der Umsatz ist um ${percent(Math.abs(rate))} ${rate > 0 ? 'gestiegen' : 'gesunken'}`,
      figures: [{ label: f.complete ? `Umsatz ${f.year}` : `Umsatz bis ${formatMonth(f.until)}`, value: euro(f.turnover.now) }, ...(f.turnover.before === null ? [] : [{ label: f.complete ? `Umsatz ${f.before}` : `${f.before} im selben Zeitraum`, value: euro(f.turnover.before) }]), ...(months[best] ? [{ label: 'Stärkster Monat', value: euro(months[best]!), hint: monthNames.find((n) => n.startsWith(f.charts.revenue.labels[best]!.slice(0, 3))) ?? '' }] : [])],
      chart: f.charts.revenue,
    }
  },
  costs: (f) => {
    const total: Pair = { now: sum(f.costs.map((c) => c.now)), before: f.before === null ? null : sum(f.costs.map((c) => c.before)) }
    const top = [...f.costs].sort((a, b) => b.now - a.now)[0]
    return {
      title: top && top.now > 0 ? `Größter Posten: ${top.label} mit ${euro(top.now)}` : 'Es sind keine Kosten gebucht',
      figures: [{ label: 'Kosten zusammen', value: euro(total.now), ...(total.before === null ? {} : { hint: `${f.before}: ${euro(total.before)}` }) }, ...(f.turnover.now > 0 ? [{ label: 'Von 100 € Umsatz', value: `${round((total.now / f.turnover.now) * 100)} €` }] : [])],
      chart: f.charts.costs,
    }
  },
  liquidity: (f) => ({
    title: `${f.complete ? 'Am Jahresende' : `Ende ${monthNames[Number(f.until.slice(5)) - 1]}`} ${f.money.end < 0 ? `waren Bank und Kasse mit ${euro(-f.money.end)} im Minus` : `waren ${euro(f.money.end)} auf Bank und Kasse`}`,
    figures: [{ label: 'Am Jahresanfang', value: euro(f.money.start) }, { label: 'Laufendes Geschäft', value: euro(f.flow.operating) }, { label: 'Investitionen', value: euro(f.flow.investing) }, { label: 'Kredite, Einlagen, Entnahmen', value: euro(f.flow.financing) }],
    chart: f.charts.liquidity,
  }),
  tax: (f) => {
    const total = sum(f.taxes.map((t) => t.amount))
    return {
      title: total > 0 ? `${f.complete ? 'Auf das Ergebnis entfallen' : 'Nach heutigem Stand entfallen auf das Jahr'} ${euro(total)} Steuern` : f.taxes.length ? 'Auf das Ergebnis fallen keine Steuern an' : 'Das Ergebnis versteuern die Inhaber selbst',
      figures: f.taxes.map((t) => ({ label: t.label, value: euro(t.amount) })),
      text: [f.ownersPay && 'Die Einkommensteuer kommt dazu. Sie hängt von allen Einkünften der Inhaber ab.', f.vat > 0 && `Umsatzsteuer: ${euro(f.vat)} gehen an das Finanzamt. Sie läuft nur durch und mindert das Ergebnis nicht.`].filter(Boolean).join('\n'),
    }
  },
  industry: (f) => {
    if (!f.others) return { title: 'Branchenvergleich', figures: [], text: 'Die Folie erscheint, sobald unter Kennzahlen eine Vergleichsgruppe gewählt ist, die genug Zahlen hat.' }
    const rows = f.others.rows.filter((r) => r.unit === 'percent' && r.value !== null).slice(0, 7)
    return {
      title: comparisonTitle(f.others.rows), figures: [], text: f.others.source,
      chart: { kind: 'bars', unit: 'percent', labels: rows.map((r) => r.label), series: [{ label: f.client, values: rows.map((r) => r.value) }, { label: 'Mitte der Gruppe', values: rows.map((r) => r.mid), tone: 'compare' }] },
    }
  },
  comparison: (f) => {
    // A running year is no measure for a full one.
    const full = f.complete ? f.years : f.years.slice(0, -1)
    const [first, last] = [full[0], full.at(-1)]
    const growth = first && last && full.length > 1 ? change({ now: last.turnover, before: first.turnover }) : null
    const span = `Von ${first?.name} bis ${last?.name}`
    return {
      title: growth === null ? 'Die Jahre im Vergleich' : growth === 0 ? `${span} ist der Umsatz gleich geblieben` : `${span} ist der Umsatz um ${percent(Math.abs(growth))} ${growth > 0 ? 'gestiegen' : 'gesunken'}`,
      figures: [],
      chart: { kind: 'columns', labels: f.years.map((y) => y.name), series: [{ label: 'Umsatz', values: f.years.map((y) => y.turnover) }, { label: 'Ergebnis', values: f.years.map((y) => y.result), tone: 'second' }] },
      ...(f.years.length < 2 ? { text: 'Die Folie erscheint, sobald es Zahlen aus zwei Jahren gibt.' } : f.complete ? {} : { text: `${f.year} nur bis ${monthNames[Number(f.until.slice(5)) - 1]}.` }),
    }
  },
}

const possible = (kind: SlideKind, f: TalkFacts) => (kind === 'comparison' ? f.years.length > 1 : kind === 'industry' ? f.others !== null : true)
const ofOneYear = new Set<SlideKind>(['industry', 'result', 'revenue', 'costs', 'liquidity', 'tax'])
/** The slides that are shown, in the order of the plan. */
export function buildSlides(plan: SlidePlan[], f: TalkFacts, withHidden = false): Slide[] {
  return plan.filter((s) => withHidden || (!s.hidden && possible(s.kind, f))).map((s) => {
    const body: Body = s.kind === 'measures' ? { title: 'Was wir uns vornehmen', figures: [] } : s.kind === 'text' ? { title: 'Eigene Folie', figures: [] } : bodies[s.kind](f)
    return {
      id: s.id, kind: s.kind, figures: body.figures, ...(body.chart ? { chart: body.chart } : {}), note: s.note,
      title: s.title.trim() || body.title,
      eyebrow: s.kind === 'title' ? `Jahresgespräch ${f.year}` : ofOneYear.has(s.kind) ? `${slideKinds[s.kind]} ${f.year}` : f.client,
      text: [body.text, s.kind === 'title' && !s.text.trim() ? `${f.firm}\n${formatDate(f.day)}` : s.text.trim()].filter(Boolean).join('\n'),
      ...(s.kind === 'measures' ? { measures: (s.measures ?? []).filter((m) => m.what.trim()) } : {}),
    }
  })
}
