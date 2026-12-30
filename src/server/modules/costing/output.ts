import type { Content, TableCell } from 'pdfmake/interfaces'
import { methods } from '../../../core/costing/methods.ts'
import { calculatePrice } from '../../../core/costing/overhead.ts'
import { addDays, formatDate, formatMonth } from '../../../core/dates.ts'
import { formatCents } from '../../../core/money.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, fileResponse, type RouteCtx } from '../../module.ts'
import { ink, plainTable, reportPdf } from '../../pdf.ts'
import { type Sheet, xlsx, xlsxMime } from '../../xlsx.ts'
import { type FiscalYear, fiscalYear } from '../clients/index.ts'
import { type Bab, bab, centerEntries, centerSheet, reportQuery } from './bab.ts'
import { getTemplate, templateBab, templateReport } from './babTemplates.ts'
import { centerFigures } from './centers.ts'
import { requireGroup } from './members.ts'
import { groupPdf, groupSheets } from './groupDocument.ts'
import { groupReportOf } from './groupReport.ts'
import { cashKinds, type CashKind, liquidityPreview } from './liquidity.ts'
import { planReport } from './planReport.ts'
import { comparePlan, getPlan } from './planning.ts'
import { getCalculation, projects, unitMargins } from './units.ts'

export interface Report {
  file: string
  title: string
  subtitle: string
  sheets: Sheet[]
  landscape?: boolean
  /** Replaces the tables made from the sheets. */
  content?: Content
}

const percent = (n: number | null) => (n === null ? '' : `${n.toLocaleString('de-DE', { maximumFractionDigits: 2 })} %`)
const period = (from: string, to: string) => (from.slice(0, 7) === to.slice(0, 7) ? formatMonth(from) : `${formatDate(from)} bis ${formatDate(to)}`)

/** The same tables that go into the workbook, on paper. Indented labels start with two spaces per level. */
export function sheetContent(sheet: Sheet, options: { heading?: boolean; wholeEuros?: boolean; breakBefore?: boolean } = {}): Content {
  const size = sheet.columns.length > 14 ? 6 : sheet.columns.length > 10 ? 6.8 : sheet.columns.length > 7 ? 7.8 : 8.5
  const gap = sheet.columns.length > 10 ? 2 : 5
  const right = (i: number) => ['money', 'number'].includes(sheet.columns[i]!.type ?? 'text')
  const cell = (value: string | number | null | undefined, i: number, bold: boolean): TableCell => {
    const column = sheet.columns[i]!
    const text = value === null || value === undefined ? '' : column.type === 'money' ? (options.wholeEuros ? Math.round(Number(value) / 100).toLocaleString('de-DE') : formatCents(Number(value))) : column.type === 'date' ? formatDate(String(value)) : typeof value === 'number' ? value.toLocaleString('de-DE') : value
    const indent = i === 0 ? /^ */.exec(text)![0].length : 0
    return { text: text.trimStart(), bold, ...(right(i) ? { alignment: 'right', noWrap: true } : {}), ...(indent ? { margin: [indent * 3, 0, 0, 0] } : {}) }
  }
  const content: Content[] = [
    ...(options.heading ? [{ text: sheet.name, style: 'h2', ...(options.breakBefore ? { pageBreak: 'before' as const } : {}) }] : []),
    {
      fontSize: size,
      table: {
        headerRows: 1,
        dontBreakRows: true,
        widths: sheet.columns.map((c, i) => (i === 0 && c.type !== 'date' && (c.width ?? 24) > 6 ? '*' : c.type === 'money' || c.type === 'number' || c.type === 'date' ? 'auto' : (c.width ?? 24) > 26 ? '*' : 'auto')),
        body: [sheet.columns.map((c, i) => ({ text: c.label, style: 'th', fontSize: size - 0.5, ...(right(i) ? { alignment: 'right' as const } : {}) })), ...sheet.rows.map((row, r) => sheet.columns.map((_, i) => cell(row[i], i, sheet.bold?.includes(r) ?? false)))],
      },
      layout: { ...plainTable, paddingLeft: () => gap, paddingRight: () => gap, fillColor: (r: number) => (r > 0 && sheet.bold?.includes(r - 1) ? ink.soft : null) },
    },
  ]
  // A short table stays on one page with its heading.
  return options.breakBefore || sheet.rows.length > 14 ? content : { stack: content, unbreakable: true }
}

function babReport(b: Bab, c: Client, from: string, to: string): Report {
  const columns = [{ label: 'Kostenart', width: 34 }, { label: 'Gesamt', type: 'money' as const }, ...b.columns.map((x) => ({ label: `${x.nr} ${x.name}`, type: 'money' as const })), { label: 'Ohne Kostenstelle', type: 'money' as const }]
  const line = (label: string, l: { values: Record<string, number>; open: number; total: number }) => [label, l.total, ...b.columns.map((x) => l.values[x.nr] ?? 0), l.open]
  const rows: Sheet['rows'] = []
  const bold: number[] = []
  const strong = (row: Sheet['rows'][number]) => (bold.push(rows.length), rows.push(row))
  for (const type of b.rows) {
    strong(line(type.label, type))
    for (const a of type.accounts) rows.push(line(`  ${a.id} ${a.label}`, a))
  }
  strong(line(b.primary.label, b.primary))
  for (const a of b.allocations) rows.push(line(`  ${a.label}`, a))
  if (b.allocations.length) strong(line(b.final.label, b.final))
  rows.push(line('Einzelkosten: Fertigungslöhne', b.direct.wages))
  if (b.direct.other.total) rows.push(line('Einzelkosten: übrige', b.direct.other))
  const { check } = b
  return {
    file: 'BAB', title: 'Betriebsabrechnungsbogen', subtitle: period(from, to), landscape: true,
    sheets: [
      { name: 'BAB', title: [c.name, `Betriebsabrechnungsbogen ${period(from, to)}`], columns, rows, bold },
      {
        name: 'Zuschlagssätze', columns: [{ label: 'Gemeinkosten' }, { label: 'Betrag', type: 'money' }, { label: 'Bezugsgröße', width: 28 }, { label: 'Basis', type: 'money' }, { label: 'Satz', width: 12 }],
        rows: [
          ['Material', b.areas.material, 'Fertigungsmaterial', b.direct.material, percent(b.rates.material)],
          ['Fertigung', b.areas.production, 'Fertigungslöhne', b.direct.wages.total, percent(b.rates.production)],
          ['Verwaltung', b.areas.admin, 'Herstellkosten', b.productionCost, percent(b.rates.admin)],
          ['Vertrieb', b.areas.sales, 'Herstellkosten', b.productionCost, percent(b.rates.sales)],
        ],
      },
      {
        name: 'Abstimmung mit der BWA', columns: [{ label: 'Posten', width: 48 }, { label: 'Betrag', type: 'money' }], bold: [0, 5],
        rows: [['Material und Gesamtkosten laut BWA', check.bwa], ['Buchungen nur in einem Buch', check.onlyHgb], ['Ersetzte Abschreibungen', check.replaced], ['Kalkulatorische Kosten', check.imputed], ['Gebuchte Zinsen als Kosten', check.interest], ['Kosten laut BAB mit Einzelkosten', check.total]],
      },
    ],
  }
}

function centerReport(db: Db, c: Client, fy: FiscalYear, dimension: 1 | 2, nr: string, from: string, to: string): Report {
  const s = centerSheet(db, c, fy, dimension, nr, from, to)
  const rows: Sheet['rows'] = []
  const bold: number[] = []
  for (const r of [...(s.output.length ? [...s.output, s.outputTotal] : []), ...s.cost, s.costTotal]) {
    if (r.kind === 'sum') bold.push(rows.length)
    rows.push([r.kind === 'account' ? `    ${r.id} ${r.label}` : r.label, r.actual, r.plan, r.plan === null ? null : r.actual - r.plan, r.before])
  }
  for (const a of s.allocations) rows.push([a.label, a.amount, null, null, null])
  const last = s.allocations.reduce((n, a) => n + a.amount, 0)
  const end = s.output.length ? s.outputTotal.actual - s.costTotal.actual - last : s.costTotal.actual + last
  if (s.allocations.length || s.output.length) (bold.push(rows.length), rows.push([s.output.length ? 'Ergebnis' : 'Kosten nach Umlage', end, null, null, null]))
  const name = `${dimension === 1 ? 'Kostenstelle' : 'Kostenträger'} ${nr} ${s.center.name}`
  return {
    file: `${dimension === 1 ? 'Kostenstelle' : 'Kostentraeger'}_${nr}`, title: name, subtitle: period(from, to),
    sheets: [
      { name: 'Blatt', title: [c.name, `${name}, ${period(from, to)}`], columns: [{ label: 'Kostenart', width: 44 }, { label: 'Ist', type: 'money' }, { label: 'Plan', type: 'money' }, { label: 'Abweichung', type: 'money' }, { label: 'Vorjahr', type: 'money' }], rows, bold },
      {
        name: 'Buchungen', columns: [{ label: 'Datum', type: 'date' }, { label: 'Konto', width: 30 }, { label: 'Beleg', width: 16 }, { label: 'Text', width: 34 }, { label: 'Anteil', width: 10 }, { label: 'Betrag', type: 'money' }],
        rows: centerEntries(db, c, fy, dimension, nr, from, to).map((e) => [e.date, `${e.account} ${e.accountName}`, e.doc1, e.text, percent(e.share), e.amount]),
      },
    ],
  }
}

function overviewReport(db: Db, c: Client, fy: FiscalYear, dimension: 1 | 2, from: string, to: string): Report {
  const { rows, open } = centerFigures(db, c, fy, dimension, from, to)
  const title = dimension === 1 ? 'Kostenstellenübersicht' : 'Kostenträgerübersicht'
  return {
    file: title, title, subtitle: period(from, to),
    sheets: [{
      name: title, title: [c.name, `${title} ${period(from, to)}`], bold: [rows.length + 1],
      columns: [{ label: 'Nummer', width: 14 }, { label: 'Bezeichnung', width: 34 }, { label: 'Ist', type: 'money' }, { label: 'Umlage', type: 'money' }, { label: 'Plan', type: 'money' }, { label: 'Vorjahr', type: 'money' }],
      rows: [...rows.map((r) => [r.nr, r.name, r.costs, r.allocated, r.plan, r.before]), ['', dimension === 1 ? 'Material und Kosten ohne Kostenstelle' : 'Ohne Kostenträger', open.costs, null, null, null], ['', 'Summe', open.costs + rows.reduce((n, r) => n + r.costs, 0), rows.reduce((n, r) => n + r.allocated, 0), rows.reduce((n, r) => n + r.plan, 0), rows.reduce((n, r) => n + r.before, 0)]],
    }],
  }
}

function marginReport(db: Db, c: Client, fy: FiscalYear, from: string, to: string): Report {
  const m = unitMargins(db, c, fy, from, to)
  return {
    file: 'Deckungsbeitrag', title: 'Deckungsbeitragsrechnung', subtitle: period(from, to), landscape: true,
    sheets: [
      {
        name: 'Deckungsbeitrag', title: [c.name, `Deckungsbeitragsrechnung ${period(from, to)}`], bold: m.rows.flatMap((r, i) => (r.kind === 'sum' ? [i] : [])),
        columns: [{ label: 'Zeile', width: 32 }, { label: 'Gesamt', type: 'money' }, ...m.columns.map((x) => ({ label: `${x.nr} ${x.name}`, type: 'money' as const })), { label: 'Nicht zugeordnet', type: 'money' }],
        rows: m.rows.map((r) => [r.kind === 'cost' ? `  ${r.label}` : r.label, r.total, ...m.columns.map((x) => r.values[x.nr] ?? 0), r.open]),
      },
      {
        name: 'Projekte', columns: [{ label: 'Nummer', width: 12 }, { label: 'Projekt', width: 30 }, { label: 'Erlöse', type: 'money' }, { label: 'Material', type: 'money' }, { label: 'Löhne', type: 'money' }, { label: 'Übrige', type: 'money' }, { label: 'Gemeinkosten', type: 'money' }, { label: 'Ergebnis', type: 'money' }, { label: 'Marge', width: 10 }],
        rows: projects(db, c).map((p) => [p.nr, p.name, p.revenue, p.material, p.wages, p.other, p.overhead, p.result, percent(p.margin)]),
      },
    ],
  }
}

function calculationReport(db: Db, c: Client, id: number): Report {
  const k = getCalculation(db, c.id, id)
  const lines = calculatePrice(k.data)
  return {
    file: `Kalkulation_${k.name}`, title: 'Produktkalkulation', subtitle: k.name,
    sheets: [
      { name: 'Kalkulation', title: [c.name, k.name], bold: lines.flatMap((l, i) => (l.total ? [i] : [])), columns: [{ label: 'Posten', width: 40 }, { label: 'Satz', width: 12 }, { label: 'Betrag', type: 'money' }], rows: lines.map((l) => [l.label, l.rate ? percent(l.rate) : '', l.amount]) },
      { name: 'Material', columns: [{ label: 'Material', width: 40 }, { label: 'Menge', type: 'number' }, { label: 'Preis', type: 'money' }, { label: 'Betrag', type: 'money' }], rows: k.data.material.map((l) => [l.text, l.quantity, l.price, Math.round(l.quantity * l.price)]) },
      { name: 'Löhne', columns: [{ label: 'Tätigkeit', width: 40 }, { label: 'Stunden', type: 'number' }, { label: 'Stundensatz', type: 'money' }, { label: 'Betrag', type: 'money' }], rows: k.data.wages.map((l) => [l.text, l.hours, l.rate, Math.round(l.hours * l.rate)]) },
    ],
  }
}

function compareReport(db: Db, c: Client, id: number, month: string, method: 'plan' | 'trend'): Report {
  const plan = getPlan(db, c.id, id)
  const r = comparePlan(db, c, plan, month, method)
  const rows = r.rows.filter((x) => x.actual || x.plan || x.before || x.planYear || x.beforeYear || x.forecast)
  return {
    file: 'Plan_Ist', title: 'Plan und Ist', subtitle: `${plan.name}, bis ${formatMonth(month)}`, landscape: true,
    sheets: [{
      name: 'Plan und Ist', title: [c.name, `${plan.name}, bis ${formatMonth(month)}`], bold: rows.flatMap((x, i) => (x.type === 'sum' ? [i] : [])),
      columns: [{ label: 'Zeile', width: 32 }, ...['Ist', 'Plan', 'Abweichung', 'Vorjahr', 'Hochrechnung', 'Plan Jahr', 'Vorjahr ganz'].map((label) => ({ label, type: 'money' as const }))],
      rows: rows.map((x) => [x.label, x.actual, x.plan, x.actual - x.plan, x.before, x.forecast, x.planYear, x.beforeYear]),
    }],
  }
}

function liquidityReport(db: Db, c: Client): Report {
  const l = liquidityPreview(db, c)
  const kinds = (Object.keys(cashKinds) as CashKind[]).filter((k) => l.weeks.some((w) => w.byKind[k] !== 0))
  const week = (from: string) => `${formatDate(from).slice(0, 6)}–${formatDate(addDays(from, 6)).slice(0, 6)}`
  return {
    file: 'Liquiditaetsvorschau', title: 'Liquiditätsvorschau 13 Wochen', subtitle: `Stand ${formatDate(l.asOf)}, in Euro`, landscape: true,
    sheets: [
      {
        name: 'Vorschau', title: [c.name, `Liquiditätsvorschau, Stand ${formatDate(l.asOf)}`], bold: [0, kinds.length + 1, kinds.length + 2],
        columns: [{ label: 'Woche', width: 34 }, ...l.weeks.map((w) => ({ label: week(w.from), type: 'money' as const }))],
        rows: [
          ['Bestand am Anfang', ...l.weeks.map((w) => w.opening)],
          ...kinds.map((k) => [cashKinds[k], ...l.weeks.map((w) => w.byKind[k])]),
          ['Bestand am Ende', ...l.weeks.map((w) => w.closing)],
          ['Verfügbar mit Kreditlinie', ...l.weeks.map((w) => w.closing + l.settings.creditLine)],
        ],
      },
      { name: 'Zahlungen', columns: [{ label: 'Tag', type: 'date' }, { label: 'Zahlung', width: 50 }, { label: 'Art', width: 30 }, { label: 'Betrag', type: 'money' }], rows: l.items.filter((i) => !i.hidden).map((i) => [i.date, i.label, cashKinds[i.kind], i.amount]) },
    ],
  }
}

function groupReport(db: Db, group: ReturnType<typeof requireGroup>, end: string): Report {
  const report = groupReportOf(db, group, end)
  const s = report.sheet
  const columns = [{ label: 'Position', width: 48 }, ...s.companies.map((x) => ({ label: x.name, type: 'money' as const })), { label: 'Summe', type: 'money' as const }, ...s.columns.map((x) => ({ label: x.label, type: 'money' as const })), { label: 'Konzern', type: 'money' as const }, { label: 'Vorjahr', type: 'money' as const }]
  const part = (name: string, id: 'aktiva' | 'passiva' | 'guv', total?: number): Sheet => {
    const rows = s.rows.filter((r) => r.part === id)
    return {
      name, title: [group.name, `${name} zum ${formatDate(end)}`], columns, bold: [...rows.flatMap((r, i) => (r.bold ? [i] : [])), ...(total === undefined ? [] : [rows.length])],
      rows: [
        ...rows.map((r) => [`${'  '.repeat(r.level)}${r.no ? `${r.no} ` : ''}${r.label}`, ...r.companies, r.total, ...r.columns, r.group, r.previous]),
        ...(total === undefined ? [] : [['Bilanzsumme', ...columns.slice(1).map((_, i) => rows.filter((r) => r.level === 0).reduce((n, r) => n + [...r.companies, r.total, ...r.columns, r.group, r.previous][i]!, 0))]]),
      ],
    }
  }
  const kind = { debts: 'Forderungen und Schulden', operating: 'Umsätze und Aufwendungen', financial: 'Zinsen und Beteiligungserträge', dividends: 'Ausschüttungen' }
  return {
    file: 'Konzernabschluss', title: `Konzernabschluss ${group.name}`, subtitle: `zum ${formatDate(end)}`, landscape: true,
    sheets: [
      part('Aktiva', 'aktiva', s.balance.aktiva), part('Passiva', 'passiva', s.balance.passiva), part('Gewinn- und Verlustrechnung', 'guv'), ...groupSheets(report),
      { name: 'Kapitalkonsolidierung', columns: [{ label: 'Unternehmen', width: 36 }, { label: 'Anteil', width: 10 }, { label: 'Methode', width: 12 }, ...['Wert im Konzern', 'Geschäfts- oder Firmenwert', 'Abschreibung Vorjahre', 'Abschreibung Jahr', 'Firmenwert heute', 'Nicht beherrschende Anteile'].map((label) => ({ label, type: 'money' as const }))], rows: s.capital.map((k) => [k.name, percent(k.share), methods[k.method], k.closing.value, k.goodwill, k.goodwillBefore, k.goodwillNow, k.goodwill - k.goodwillBefore - k.goodwillNow, k.closing.minority + k.closing.minorityCurrency]) },
      ...(s.associates.length ? [{ name: 'At equity', columns: [{ label: 'Unternehmen', width: 36 }, { label: 'Anteil', width: 10 }, ...['Unterschied beim Erwerb', 'davon Firmenwert', 'Beginn', 'Zugang', 'Abgang', 'Anteil am Ergebnis', 'Abschreibung', 'Zwischengewinne', 'Verluste über null', 'Ausschüttung', 'Ende', 'Firmenwert heute'].map((label) => ({ label, type: 'money' as const }))], rows: s.associates.map((a) => [a.name, percent(a.member.share), a.difference, a.goodwill, a.opening, a.added + a.other, -a.removed, a.share, -a.goodwillNow - a.reservesNow, a.interim, a.suspended, -a.dividends, a.value, a.goodwillLeft]) }] : []),
      { name: 'Abstimmung im Konzern', columns: [{ label: 'Unternehmen', width: 32 }, { label: 'Gegenseite', width: 32 }, { label: 'Art', width: 28 }, ...['Anspruch, Ertrag', 'Schuld, Aufwand', 'Fällt weg', 'Unterschied'].map((label) => ({ label, type: 'money' as const }))], rows: s.checks.map((x) => [x.creditorName, x.debtorName, kind[x.group], x.claim, x.debt, x.eliminated, x.difference]) },
      ...(s.notes.length ? [{ name: 'Hinweise', columns: [{ label: 'Hinweis', width: 120 }], rows: s.notes.map((n) => [n]) }] : []),
    ],
  }
}

async function send(db: Db, client: Pick<Client, 'name' | 'number'>, report: Report, format: string | null): Promise<Response> {
  const name = `${report.file}_${client.number}`.replace(/[^\p{L}\p{N}_-]+/gu, '_')
  if (format === 'xlsx') return fileResponse(xlsx(report.sheets), `${name}.xlsx`, xlsxMime)
  const content = report.content ?? report.sheets.filter((s) => s.rows.length).map((s, i) => sheetContent(s, { heading: i > 0 || report.sheets.length > 3, breakBefore: i > 0 && s.rows.length > 14 }))
  return fileResponse(await reportPdf(db, client, { title: report.title, subtitle: report.subtitle, content, landscape: report.landscape }), `${name}.pdf`, 'application/pdf', true)
}

function build(c: RouteCtx, client: Client, name: string): Report {
  const q = Object.fromEntries(c.url.searchParams)
  const id = Number(q.id)
  const month = /^\d{4}-\d\d$/.test(q.month ?? '') ? q.month! : ''
  if (name === 'kalkulation') return calculationReport(c.db, client, id)
  if (name === 'liquiditaet') return liquidityReport(c.db, client)
  if (name === 'planung') return planReport(c.db, client, getPlan(c.db, client.id, id))
  if (name === 'planvergleich' && month) return compareReport(c.db, client, id, month, q.method === 'trend' ? 'trend' : 'plan')
  const parsed = reportQuery.safeParse(q)
  if (!parsed.success) throw new AppError('Der Zeitraum fehlt.')
  const { fy: yearId, from, to } = parsed.data
  const fy = fiscalYear(c.db, client.id, yearId)
  const dimension = q.dimension === '2' ? 2 : 1
  if (name === 'bab' && q.template) return templateReport(templateBab(c.db, client, fy, from, to, getTemplate(c.db, client.id, Number(q.template) || 0)), client, from, to)
  if (name === 'bab') return babReport(bab(c.db, client, fy, from, to, Math.min(5, Math.max(1, Number(q.level) || 5))), client, from, to)
  if (name === 'deckungsbeitrag') return marginReport(c.db, client, fy, from, to)
  if (name === 'uebersicht') return overviewReport(c.db, client, fy, dimension, from, to)
  if (name === 'blatt' && q.nr) return centerReport(c.db, client, fy, dimension, q.nr, from, to)
  throw new AppError('Diese Auswertung gibt es nicht.', undefined, 404)
}

function groupRequest(c: RouteCtx) {
  if (c.user.kind !== 'staff') throw new AppError('Dafür fehlt das Recht.', undefined, 403)
  const group = requireGroup(c, Number(c.params.id), 'read')
  const end = c.url.searchParams.get('end') ?? ''
  if (!/^\d{4}-\d\d-\d\d$/.test(end)) throw new AppError('Der Stichtag fehlt.')
  return { group, end }
}

const advice = ['liquiditaet', 'planung', 'planvergleich']
export const costingRoutes: Record<string, (c: RouteCtx) => Promise<Response>> = {
  'GET /costing/:clientId/:report': async (c) => {
    const client = c.requireClient(Number(c.params.clientId), advice.includes(c.params.report!) ? 'beratung:read' : 'rewe:read')
    return send(c.db, client, build(c, client, c.params.report!), c.url.searchParams.get('format'))
  },
  'GET /consolidation/:id': async (c) => {
    const { group, end } = groupRequest(c)
    return send(c.db, getClient(c.db, group.parentId), groupReport(c.db, group, end), c.url.searchParams.get('format'))
  },
  'GET /consolidation/:id/report': async (c) => {
    const { group, end } = groupRequest(c)
    const pdf = await groupPdf(c.db, groupReportOf(c.db, group, end), c.url.searchParams.get('final') === '1')
    return fileResponse(pdf, `Konzernabschluss_${end}_${group.name.replace(/[^\p{L}\p{N}_-]+/gu, '_')}.pdf`, 'application/pdf', true)
  },
}
