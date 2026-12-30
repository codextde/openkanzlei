import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate } from '../../../core/dates.ts'
import { AppError, fileResponse, type RouteCtx } from '../../module.ts'
import { ink, moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { type Sheet, xlsx, xlsxMime } from '../../xlsx.ts'
import { sheetContent } from '../costing/output.ts'
import { type Books, booksOf } from './base.ts'
import { type BodyView, bodyViews, requireBodies, ruleOf } from './bodies.ts'
import type { GroupAccounts, TermRow } from './groupAccounts.ts'
import { requireAccounts } from './groups.ts'
import { notesOf, openPoints, reportOf, type TextBlock } from './groupTexts.ts'
import { holdingsReport, type HoldingSheet, type HoldingsReport } from './holdings.ts'

const money = (label: string, width = 15) => ({ label, type: 'money' as const, width })
const indent = (level: number, text: string) => `${'  '.repeat(level)}${text}`
const day = formatDate
const titled = (r: GroupAccounts, name: string) => [`${r.b.client.name}, ${name} zum ${day(r.end)}`]

/** All statements of the group accounts as sheets; the PDF and the workbook show the same. */
export function accountsSheets(r: GroupAccounts): Record<'result' | 'assets' | 'capital' | 'cash' | 'equity' | 'reserves' | 'debts' | 'claims' | 'fixed' | 'work' | 'checks', Sheet> {
  const years = [money(day(r.end)), ...(r.previousEnd ? [money(day(r.previousEnd))] : [])]
  const values = (now: number, before: number) => (r.previousEnd ? [now, before] : [now])
  const statement = (name: string, side: 'a' | 'p' | 'r', total?: string): Sheet => {
    const rows = r.rows.filter((x) => x.side === side && (x.bold || x.group || (r.previousEnd && x.previous)))
    const top = rows.filter((x) => x.level === 0)
    const sum = (key: 'group' | 'previous') => top.reduce((n, x) => n + x[key], 0)
    return { name, title: titled(r, name), columns: [{ label: 'Posten', width: 60 }, ...years], rows: [...rows.map((x) => [indent(x.level, `${x.nr ? `${x.nr} ` : ''}${x.label}`), ...values(x.group, x.previous)]), ...(total ? [[total, ...values(sum('group'), sum('previous'))]] : [])], bold: [...rows.flatMap((x, i) => (x.bold ? [i] : [])), ...(total ? [rows.length] : [])] }
  }
  const cash = r.cash.filter((x) => x.sum || x.amount || ['result', 'opening'].includes(x.id))
  const term = (name: string, list: TermRow[]): Sheet => ({ name, title: titled(r, name), columns: [{ label: 'Art', width: 50 }, money('Gesamt'), money('bis zu 1 Jahr'), money('1 bis 5 Jahre'), money('mehr als 5 Jahre'), money('Vorjahr')], rows: list.map((x) => [indent(x.level, x.label), x.total, x.one, x.five, x.more, x.previous]), bold: list.flatMap((x, i) => (x.level === 0 ? [i] : [])) })
  const { companies, columns } = r.now
  return {
    result: statement('Gesamtergebnisrechnung', 'r'), assets: statement('Gesamtbilanz Aktiva', 'a', 'Summe Aktiva'), capital: statement('Gesamtbilanz Passiva', 'p', 'Summe Passiva'),
    cash: { name: 'Kapitalflussrechnung', title: titled(r, 'Kapitalflussrechnung'), columns: [{ label: 'Zeile', width: 70 }, money(`${r.year}`)], rows: cash.map((x) => [indent(x.sum ? 0 : 1, x.label), x.amount]), bold: cash.flatMap((x, i) => (x.sum ? [i] : [])) },
    equity: { name: 'Eigenkapitalspiegel', title: titled(r, 'Eigenkapitalspiegel'), columns: [{ label: 'Veränderung', width: 44 }, ...r.equity.columns.map((c) => money(c.label))], rows: r.equity.rows.map((x) => [x.label, ...r.equity.columns.map((c) => x.values[c.id]!)]), bold: [0, r.equity.rows.length - 1] },
    reserves: { name: 'Eigenkapital nach Posten', title: titled(r, 'Eigenkapital nach Posten'), columns: [{ label: 'Posten', width: 50 }, money('Vorjahr'), money('Veränderung'), money(day(r.end))], rows: r.reserves.map((x) => [x.label, x.before, x.change, x.now]) },
    debts: term('Verbindlichkeitenübersicht', r.debts), claims: term('Forderungsübersicht', r.claims),
    fixed: { name: 'Anlagenübersicht', title: titled(r, 'Anlagenübersicht'), columns: [{ label: 'Anlagevermögen', width: 26 }, ...['Kosten Beginn', 'Änderung des Kreises', 'Zugänge', 'Abgänge', 'Umbuchungen', 'At equity', 'Kosten Ende', 'Abschr. Beginn', 'des Jahres', 'auf Abgänge', 'Abschr. Ende', 'Buchwert', 'Vorjahr'].map((label) => money(label, 14))], rows: r.assets.map((x) => [x.label, ...x.values]), bold: [r.assets.length - 1] },
    work: { name: 'Überleitung', title: titled(r, 'Überleitung'), columns: [{ label: 'Posten', width: 50 }, ...companies.map((c) => money(c.name)), money('Summe'), ...columns.map((c) => money(c.label)), money('Gesamtabschluss')], rows: r.rows.map((x) => [indent(x.level, `${x.nr ? `${x.nr} ` : ''}${x.label}`), ...x.companies, x.total, ...x.columns, x.group]), bold: r.rows.flatMap((x, i) => (x.bold ? [i] : [])) },
    checks: { name: 'Prüfungen', title: titled(r, 'Prüfungen'), columns: [{ label: 'Prüfung', width: 36 }, { label: 'Stand', width: 10 }, { label: 'Ergebnis', width: 90 }], rows: r.checks.map((c) => [c.label, c.ok ? 'stimmt' : 'offen', c.detail]) },
  }
}

const chapter = (title: string, content: Content[], first = false): Content => ({ stack: [{ text: title, fontSize: 13, bold: true, margin: [0, 0, 0, 8] }, ...content], ...(first ? {} : { pageBreak: 'before' as const }) })
const paragraphs = (text: string): Content[] => text.split(/\n{2,}/).map((part, i): Content => ({ text: part, margin: [0, i ? 6 : 0, 0, 0] }))
/** A title stays with its text and the end with the last text, as long as that fits on a page. */
const written = (list: TextBlock[], end: Content[] = []): Content[] => list.map((t, i): Content => ({ unbreakable: t.text.length < 1500, stack: [{ text: t.title, style: 'h2' }, ...paragraphs(t.text), ...(i === list.length - 1 ? end : [])] }))
const signature = (b: Books): Content => ({ margin: [0, 34, 0, 0], unbreakable: true, columns: [['Aufgestellt', b.config.treasurer, b.profile.texts.treasury], ['Bestätigt', b.config.mayor, 'Bürgermeisteramt']].map(([what, name, role]) => ({ stack: [{ text: '______________________________' }, { text: `${what}: ${name || role}`, style: 'muted' }] })) })

function accountsPdf(r: GroupAccounts, views: BodyView[], final: boolean): Promise<Uint8Array> {
  const { b } = r
  const rule = ruleOf(b)
  const [notes, report] = [notesOf(r, views), reportOf(r, views)]
  const open = openPoints(r, [...notes, ...report])
  if (final && open.length) throw new AppError(`Für die Endfassung ist noch offen: ${open.slice(0, 6).join(', ')}${open.length > 6 ? ' und weitere' : ''}.`)
  const s = accountsSheets(r)
  const content: Content[] = [
    chapter(s.result.name, [sheetContent(s.result)], true),
    chapter(`Gesamtbilanz zum ${day(r.end)}`, [sheetContent({ ...s.assets, name: 'Aktiva' }, { heading: true }), sheetContent({ ...s.capital, name: 'Passiva' }, { heading: true, breakBefore: true })]),
    chapter(s.cash.name, [sheetContent(s.cash)]), chapter(s.equity.name, [sheetContent(s.equity), { text: '', margin: [0, 8, 0, 0] }, sheetContent(s.reserves, { heading: true })]),
    chapter('Gesamtanhang', written(notes)), chapter(s.fixed.name, [sheetContent(s.fixed)]), chapter(s.debts.name, [sheetContent(s.debts), ...(r.claims.length ? [{ text: '', margin: [0, 8, 0, 0] } as Content, sheetContent(s.claims, { heading: true })] : [])]),
    chapter(rule.report, written(report, [signature(b)])),
    ...(final ? [] : [chapter('Arbeitsblatt zum Entwurf', [{ text: 'Diese Seiten gehören nicht zum Abschluss. Sie zeigen, wie er gerechnet ist und was noch offen ist.', margin: [0, 0, 0, 8] }, ...(open.length ? [{ text: `Noch offen: ${open.join(', ')}.`, bold: true, margin: [0, 0, 0, 8] } as Content] : []), sheetContent(s.checks, { heading: true }), sheetContent(s.work, { heading: true, breakBefore: true })])]),
  ]
  return reportPdf(b.db, b.client, { title: `${rule.name} ${r.year}`, subtitle: `zum ${day(r.end)}, mit Gesamtanhang${rule.report === 'Gesamtanhang' ? '' : ` und ${rule.report}`}`, landscape: true, draft: !final, content })
}

const number = (n: number | null, digits = 1) => (n === null ? '' : `${n.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits })} %`)
function holdingContent(x: HoldingSheet, year: number): Content {
  const table = (rows: [string, number, number | null][], head: string): Content => ({ fontSize: 8, table: { headerRows: 1, dontBreakRows: true, widths: ['*', 'auto', 'auto', 'auto'], body: [
    [{ text: head, style: 'th' }, ...[String(year), String(year - 1), 'Veränderung'].map((text): TableCell => ({ text, style: 'th', alignment: 'right' }))],
    ...rows.map(([label, now, before], i): TableCell[] => { const bold = i === rows.length - 1; return [{ text: label, bold }, moneyCell(now, { bold }), moneyCell(before, { bold }), moneyCell(before === null ? null : now - before, { bold })] }),
  ] }, layout: plainTable })
  return {
    pageBreak: 'before',
    stack: [
      { text: x.name, fontSize: 12, bold: true, margin: [0, 0, 0, 6] }, { table: { widths: [110, '*'], body: x.facts.map(([label, value]): TableCell[] => [{ text: label, style: 'muted' }, { text: value }]) }, layout: plainTable },
      ...x.texts.map((t): Content => ({ stack: [{ text: t.title, style: 'h2' }, ...paragraphs(t.text)] })),
      ...(x.assets.length ? [{ unbreakable: true, stack: [{ text: 'Vermögen, Verbindlichkeiten und Eigenkapital', style: 'h2' }, { columnGap: 14, columns: [table(x.assets, 'Aktiva'), table(x.capital, 'Passiva')] }] } as Content, { unbreakable: true, columnGap: 14, columns: [{ stack: [{ text: 'Entwicklung der Gewinn- und Verlustrechnung', style: 'h2' }, table(x.result, 'Posten')] }, { stack: [{ text: 'Kennzahlen', style: 'h2' }, { fontSize: 8, table: { headerRows: 1, widths: ['*', 'auto', 'auto'], body: [[{ text: 'Kennzahl', style: 'th' }, ...[String(year), String(year - 1)].map((text): TableCell => ({ text, style: 'th', alignment: 'right' }))], ...x.ratios.map(([label, now, before]): TableCell[] => [{ text: label }, { text: number(now), alignment: 'right' }, { text: number(before), alignment: 'right' }])] }, layout: plainTable }] }] } as Content]
        : [{ text: 'Bilanz und Ergebnis liegen noch nicht vor.', style: 'muted', margin: [0, 8, 0, 0] } as Content]),
    ],
  }
}
export function holdingsSheets(r: HoldingsReport, title: string): Sheet[] {
  return [
    { name: 'Beteiligungen', title: [title], columns: [{ label: 'Beteiligung', width: 40 }, { label: 'Art', width: 34 }, { label: 'Anteil in %', type: 'number' }, { label: 'Beteiligungsart', width: 30 }, money('Stammkapital'), money('Anteil der Kommune'), money('Jahresergebnis')], rows: r.table.map((x) => [x.name, x.kind, x.share, x.way, x.nominal, x.part, x.result]) },
    { name: 'Finanzbeziehungen', title: [title], columns: [{ label: 'Von', width: 36 }, { label: 'Gegenüber', width: 36 }, money('Forderungen'), money('Verbindlichkeiten'), money('Erträge'), money('Aufwendungen')], rows: r.relations.map((x) => [x.from, x.to, x.claims, x.debts, x.income, x.expense]) },
  ]
}
function holdingsPdf(b: Books, r: HoldingsReport, final: boolean): Promise<Uint8Array> {
  if (final && r.missing.length) throw new AppError(`Für die Endfassung fehlt noch: ${r.missing.slice(0, 6).join(', ')}${r.missing.length > 6 ? ' und weitere Angaben' : ''}.`)
  const rule = ruleOf(b)
  const [table, relations] = holdingsSheets(r, '')
  return reportPdf(b.db, b.client, { title: `Beteiligungsbericht ${r.year}`, subtitle: rule.holdings.law || undefined, landscape: true, draft: !final, content: [
    ...written(r.texts),
    { stack: [{ text: 'Übersicht der Beteiligungen', style: 'h2' }, r.table.length ? sheetContent(table!) : { text: 'Es gibt keine Beteiligungen, die in den Bericht gehören.' }] },
    { stack: [{ text: 'Wesentliche Finanz- und Leistungsbeziehungen', style: 'h2' }, r.relations.length ? sheetContent(relations!) : { text: 'Es gab keine wesentlichen Beziehungen.' }, ...(r.payouts.length ? [{ text: `Gewinnausschüttungen an die Kommune: ${r.payouts.map((x) => `${x.name} ${(x.amount / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })} €`).join(', ')}.`, margin: [0, 6, 0, 0] } as Content] : [])] },
    ...r.sheets.map((x) => holdingContent(x, r.year)),
    ...(final ? [] : r.missing.length ? [chapter('Noch offen', [{ ul: r.missing, color: ink.muted }])] : []),
  ] })
}

const request = (c: RouteCtx) => {
  const b = { ...booksOf(c.db, c.requireClient(Number(c.params.clientId), 'abschluss:read'), c.user.id), can: c.can }
  const year = Number(c.url.searchParams.get('year'))
  if (!Number.isInteger(year)) throw new AppError('Das Jahr fehlt.')
  return { b, year, final: c.url.searchParams.get('final') === '1', table: c.url.searchParams.get('format') === 'xlsx' }
}
export const groupRoutes = {
  'GET /public/:clientId/gesamtabschluss': async (c: RouteCtx) => {
    const { b, year, final, table } = request(c)
    const r = requireAccounts(b, year)
    const name = `${ruleOf(b).name} ${year} ${b.client.name}`
    if (table) return fileResponse(xlsx(Object.values(accountsSheets(r))), `${name}.xlsx`, xlsxMime)
    return fileResponse(await accountsPdf(r, bodyViews(b, r.bodies, r.end), final), `${name}${final ? '' : ' Entwurf'}.pdf`, 'application/pdf', true)
  },
  'GET /public/:clientId/beteiligungsbericht': async (c: RouteCtx) => {
    const { b, year, final, table } = request(c)
    const r = holdingsReport(b, requireBodies(b, 'read'), year)
    const name = `Beteiligungsbericht ${year} ${b.client.name}`
    if (table) return fileResponse(xlsx(holdingsSheets(r, name)), `${name}.xlsx`, xlsxMime)
    return fileResponse(await holdingsPdf(b, r, final), `${name}${final ? '' : ' Entwurf'}.pdf`, 'application/pdf', true)
  },
}
