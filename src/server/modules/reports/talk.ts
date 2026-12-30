import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { endOfMonth, formatDate, today } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import { bwaRow } from '../../../core/reports/bwa.ts'
import type { ChartSpec } from '../../../core/reports/chart.ts'
import { incomeReturn } from '../../../core/tax/incomeReturn.ts'
import { buildSlides, defaultPlan, type Measure, type Pair, type Slide, slideKinds, type SlidePlan, type TalkFacts } from '../../../core/reports/talk.ts'
import { chart, type PdfChart } from '../../charts.ts'
import { type Db, json } from '../../db.ts'
import { type Client, client, corporations, fileResponse, type Module, zDate, zId } from '../../module.ts'
import { ink, renderPdf } from '../../pdf.ts'
import { type FiscalYear, fiscalYear, fiscalYears } from '../clients/index.ts'
import { requireStaff } from '../portal/service.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { taxesOfFiscalYear } from '../taxes/service.ts'
import { vatOf } from '../vat/service.ts'
import { comparisonOf, groupNote } from './groups.ts'
import { costChart, moneyChart, moneyMonths, turnoverChart } from './figures.ts'
import { bwa, cashflow, lastMonth } from './service.ts'

/** The way from turnover to result as bars. */
function resultWay(b: ReturnType<typeof bwa>, names: [string, string | null]): ChartSpec {
  const at = (id: string): [number, number] => [bwaRow(b, id).cumulated, bwaRow(b, id).previousCumulated]
  const join = (...parts: [sign: number, id: string][]): [number, number] => parts.reduce<[number, number]>((t, [sign, id]) => [t[0] + sign * at(id)[0], t[1] + sign * at(id)[1]], [0, 0])
  const rows: [string, [number, number]][] = [
    ['Leistung und sonstige Erlöse', join([1, 'gesamtleistung'], [1, 'sonst_erloese'])], ['Material und Waren', at('material')], ['Personal', at('personal')],
    ['Übrige Kosten', join([1, 'gesamtkosten'], [-1, 'personal'])], ['Zinsen, Steuern, Sonstiges', join([1, 'steuern_ee'], [-1, 'neutr_ergebnis'])], ['Ergebnis', at('vorl_ergebnis')],
  ]
  const shown = rows.filter(([, [now, before]]) => now !== 0 || before !== 0)
  return { kind: 'bars', labels: shown.map(([label]) => label), series: [{ label: names[0], values: shown.map(([, v]) => v[0]) }, ...(names[1] ? [{ label: names[1], values: shown.map(([, v]) => v[1]), tone: 'compare' as const }] : [])] }
}

/** A slide has its own headline. */
const plain = ({ title: _title, note: _note, ...spec }: PdfChart): ChartSpec => spec

/** Everything the slides show about a year, fresh from the books. */
export function talkFacts(db: Db, c: Client, fy: FiscalYear, day = today()): TalkFacts {
  const complete = fy.end < day
  const until = complete ? fy.end.slice(0, 7) : lastMonth(db, fy)
  const b = bwa(db, c.id, fy, { month: until })
  const index = b.months.indexOf(until)
  const earlier = fiscalYears(db, c.id).filter((y) => y.start < fy.start).slice(0, 4).reverse()
  const years = earlier.map((y) => ({ y, b: bwa(db, c.id, y, { month: y.end.slice(0, 7) }) })).filter((x) => x.b.rows.some((r) => r.accounts.length))
  const before = years.at(-1)?.y.name ?? null
  const pair = (id: string): Pair => ({ now: bwaRow(b, id).cumulated, before: before ? bwaRow(b, id).previousCumulated : null })
  const flow = cashflow(db, c.id, fy, { to: endOfMonth(`${until}-01`) })
  const flowOf = (id: string) => flow.rows.find((r) => r.id === id)?.amount ?? 0
  const costs = costChart(b, 5)
  const beside = comparisonOf(db, c, fy, { month: until })
  const taxes = corporations.includes(c.legalForm) || c.profitMethod === 'bilanz' ? taxesOfFiscalYear(db, c.id, fy) : { kst: null, gewst: null }
  return {
    client: c.name, firm: getSetting<FirmProfile>(db, 'firm', { name: '' }).name, day, year: fy.name, before, until, complete,
    turnover: pair('umsatz'), result: pair('vorl_ergebnis'),
    costs: costs.labels.map((label, i) => ({ label, now: costs.series[0]!.values[i]!, before: costs.series[1]?.values[i] ?? 0 })),
    money: { start: flowOf('opening'), end: moneyMonths(db, c, fy)[index]! },
    flow: { operating: flowOf('operating'), investing: flowOf('investing'), financing: flowOf('financing') },
    taxes: [...(taxes.kst ? [{ label: 'Körperschaftsteuer und Soli', amount: taxes.kst.corporateTax + taxes.kst.soli }] : []), ...(taxes.gewst ? [{ label: 'Gewerbesteuer', amount: taxes.gewst.tax }] : [])],
    ownersPay: ['est', 'fest'].includes(incomeReturn(c.legalForm) ?? ''),
    vat: c.vatMethod === 'none' ? 0 : sum(b.months.slice(0, index + 1).map((m) => vatOf(db, c, m).lines.before)),
    years: [...years.map(({ y, b: x }) => ({ name: y.name, turnover: bwaRow(x, 'umsatz').cumulated, result: bwaRow(x, 'vorl_ergebnis').cumulated })), { name: fy.name, turnover: bwaRow(b, 'umsatz').cumulated, result: bwaRow(b, 'vorl_ergebnis').cumulated }],
    others: beside.group && beside.rows.some((r) => r.value !== null) ? { source: groupNote(beside.group), rows: beside.rows } : null,
    charts: { result: resultWay(b, [fy.name, before]), revenue: plain(turnoverChart(b)), costs: plain(costs), liquidity: plain(moneyChart(db, c, fy, b)) },
  }
}

const planOf = (db: Db, fy: FiscalYear): SlidePlan[] => json<SlidePlan[] | null>(db.value<string>('SELECT slides FROM reportTalks WHERE clientId = ? AND fiscalYearId = ?', [fy.clientId, fy.id]) ?? 'null', null) ?? defaultPlan()

const width = 840
type Box = [number, number, number, number]
function page(s: Slide, first: boolean): Content {
  const lines = s.text ? s.text.split('\n').map((text): Content => ({ text, fontSize: 17, margin: [0, 0, 0, 7] })) : []
  if (s.kind === 'title') {
    return { ...(first ? {} : { pageBreak: 'before' }), stack: [{ text: s.eyebrow, fontSize: 20, color: ink.muted, margin: [0, 130, 0, 8] }, { text: s.title, fontSize: 44, bold: true, margin: [0, 0, 0, 24] }, ...lines] }
  }
  const beside = Boolean(s.chart && lines.length)
  const chartWidth = beside ? 560 : width
  const drawn = s.chart && chart({ ...s.chart, width: chartWidth, height: s.figures.length ? 265 : 340, fontSize: 12 })
  return {
    ...(first ? {} : { pageBreak: 'before' }),
    stack: [
      { text: s.eyebrow, fontSize: 14, color: ink.muted, margin: [0, 0, 0, 3] },
      { text: s.title, fontSize: 28, bold: true, margin: [0, 0, 0, 16] },
      ...(s.figures.length ? [{ columnGap: 24, margin: [0, 0, 0, 16] as Box, columns: s.figures.map((f) => ({ width: '*', stack: [{ text: f.label, fontSize: 12.5, color: ink.muted }, { text: f.value, fontSize: 24, bold: true }, ...(f.hint ? [{ text: f.hint, fontSize: 12, color: ink.muted }] : [])] })) }] : []),
      ...(drawn ? [beside ? { columnGap: 30, columns: [{ width: chartWidth, stack: [drawn] }, { width: '*', stack: lines }] } : drawn] : []),
      ...(s.measures?.length ? [measuresTable(s.measures)] : []),
      ...(drawn ? [] : lines),
    ],
  }
}
const measuresTable = (measures: Measure[]): Content => ({
  fontSize: 17, margin: [0, 6, 0, 16],
  table: { widths: ['*', 170, 110], body: [['Maßnahme', 'Wer', 'Bis'].map((text) => ({ text, fontSize: 12.5, color: ink.muted })), ...measures.map((m) => [{ text: m.what }, { text: m.who }, { text: formatDate(m.until) }])] },
  layout: { hLineWidth: (i: number) => (i > 0 ? 0.6 : 0), vLineWidth: () => 0, hLineColor: () => ink.line, paddingLeft: () => 0, paddingRight: () => 12, paddingTop: () => 8, paddingBottom: () => 8 },
})

/** One wide page per slide; with `notes` a last page for the person who presents. */
export function talkPdf(db: Db, c: Client, plan: SlidePlan[], facts: TalkFacts, notes = false): Promise<Uint8Array> {
  const slides = buildSlides(plan, facts)
  const noted = slides.filter((s) => s.note.trim())
  return renderPdf({
    pageSize: { width: 960, height: 540 }, pageMargins: [60, 44, 60, 44], info: { title: `Jahresgespräch ${facts.year} ${c.name}` },
    footer: (now: number, all: number) => (now === 1 && slides[0]?.kind === 'title' ? null : { margin: [60, 12, 60, 0], columns: [{ text: facts.firm, fontSize: 10.5, color: ink.muted }, { text: `${now} / ${all}`, fontSize: 10.5, color: ink.muted, alignment: 'right' }] }),
    content: [
      ...slides.map((s, i) => page(s, i === 0)),
      ...(notes && noted.length ? [{ pageBreak: 'before' as const, stack: [{ text: 'Notizen für das Gespräch', fontSize: 24, bold: true, margin: [0, 0, 0, 14] as Box }, ...noted.flatMap((s): Content[] => [{ text: s.title, fontSize: 14, bold: true, margin: [0, 6, 0, 2] }, { text: s.note, fontSize: 14 }])] }] : []),
    ],
  })
}

const zSlide = z.object({
  id: z.string().min(1).max(20), kind: z.enum(Object.keys(slideKinds) as [keyof typeof slideKinds]), hidden: z.boolean(), title: z.string().max(140), text: z.string().max(1200), note: z.string().max(4000),
  measures: z.array(z.object({ what: z.string().max(200), who: z.string().max(80), until: zDate.nullable() })).max(12).optional(),
})
export const talkApi = {
  talk: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    requireStaff(c.user)
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    return { plan: planOf(c.db, fy), facts: talkFacts(c.db, c.client, fy) }
  }),
  saveTalk: client('rewe:write', { fiscalYearId: zId, slides: z.array(zSlide).min(1).max(40) }, (c, i) => {
    requireStaff(c.user)
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    c.db.run('INSERT INTO reportTalks (clientId, fiscalYearId, slides, updatedAt, updatedBy) VALUES (?, ?, ?, ?, ?) ON CONFLICT(clientId, fiscalYearId) DO UPDATE SET slides = excluded.slides, updatedAt = excluded.updatedAt, updatedBy = excluded.updatedBy', [c.clientId, fy.id, JSON.stringify(i.slides), new Date().toISOString(), c.user.id])
    return true
  }),
}
export const talkRoutes = {
  'GET /reports/:clientId/:yearId/talk': async (c) => {
    const owner = c.requireClient(Number(c.params.clientId), 'rewe:read')
    requireStaff(c.user)
    const fy = fiscalYear(c.db, owner.id, Number(c.params.yearId))
    return fileResponse(await talkPdf(c.db, owner, planOf(c.db, fy), talkFacts(c.db, owner, fy), c.url.searchParams.get('notes') === '1'), `Jahresgespräch ${fy.name} ${owner.name}.pdf`, 'application/pdf', true)
  },
} satisfies Module['routes']
