import type { Content, TableCell } from 'pdfmake/interfaces'
import { csvText } from '../../../core/csv.ts'
import { formatDate, today, year } from '../../../core/dates.ts'
import { formatCents, formatEuro } from '../../../core/money.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { AppError, fileResponse, type RouteCtx } from '../../module.ts'
import { ink, moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { type Sheet, xlsx, xlsxMime } from '../../xlsx.ts'
import { fiscalYear } from '../clients/index.ts'
import { sheetContent } from '../costing/output.ts'
import { readList } from '../documents/read/extract.ts'
import { getDocument, readDocument } from '../files/service.ts'
import { mergePdfs } from '../opos/mergepdf.ts'
import { annexSheets } from './annexSheets.ts'
import { type Books, booksOf, products, requireOfficer } from './base.ts'
import { type PlanTableRow, planTable, requireBudget } from './budget.ts'
import { courtZip } from './courtFiles.ts'
import { enforcement } from './enforcement.ts'
import { routePdf } from './errands.ts'
import { type BudgetRow, budgetsOf } from './funds.ts'
import { requireLevyRun } from './levyRuns.ts'
import { noticeFile } from './noticePdf.ts'
import { orderFacts, orderView } from './orders.ts'
import { runFile } from './paymentRuns.ts'
import { importStatement } from './payments.ts'
import { requestTable } from './requests.ts'
import { attachProof } from './services.ts'
import { type BalanceSheet, balanceSheet, report, requireYear } from './statements.ts'
import { statuteContent } from './statute.ts'
import { textNames, texts } from './closing.ts'

const pdf = (bytes: Uint8Array, name: string, inline: boolean) => fileResponse(bytes, name, 'application/pdf', inline)
const money = (label: string) => ({ label, type: 'money' as const, width: 15 })

const partName = (name: string, product: string) => (product ? `Teil${name[0]!.toLowerCase()}${name.slice(1)}` : name)

function planSheet(b: Books, y: number, kind: 'result' | 'finance', product: string): Sheet {
  const t = planTable(b, y, kind, product)
  const name = partName(b.profile.texts[kind === 'result' ? 'resultPlan' : 'financePlan'], product)
  const rows: PlanTableRow[] = [...t.rows]
  if (kind === 'result' && !product && t.cut) rows.push({ nr: '27', label: 'Globaler Minderaufwand', kind: 'in', values: [0, 0, t.cut, 0, 0, 0] }, { nr: '28', label: 'Jahresergebnis nach globalem Minderaufwand', kind: 'sum', values: rows.at(-1)!.values.map((v, k) => v + (k === 2 ? t.cut : 0)) })
  return { name: `${name}${product ? ` ${product}` : ''}`, title: [`${b.client.name}, ${name} ${y}${product ? `, ${scopeName(b, product)}` : ''}`], columns: [{ label: 'Nr.', width: 5 }, { label: kind === 'result' ? 'Erträge und Aufwendungen' : 'Einzahlungen und Auszahlungen', width: 46 }, ...t.heads.map(money)], rows: rows.map((r) => [r.nr, r.label, ...r.values]), bold: rows.flatMap((r, k) => (r.kind === 'sum' ? [k] : [])) }
}
const scopeName = (b: Books, product: string): string => (product.length === 2 ? `Produktbereich ${product} ${b.profile.areas.find((a) => a.nr === product)?.name ?? ''}` : `Produkt ${product} ${products(b).find((p) => p.nr === product)?.name ?? ''}`)

function reportSheet(b: Books, y: number, kind: 'result' | 'finance', product: string, to?: string): Sheet {
  const r = report(b, kind, requireYear(b, y), { product }, to)
  const name = partName(b.profile.texts[kind === 'result' ? 'resultSheet' : 'financeSheet'], product)
  const rows = [...r.rows, ...r.notes]
  return { name: `${name}${product ? ` ${product}` : ''}`, title: [`${b.client.name}, ${name} ${y}${product ? `, ${scopeName(b, product)}` : ''}`], columns: [{ label: 'Nr.', width: 5 }, { label: kind === 'result' ? 'Erträge und Aufwendungen' : 'Einzahlungen und Auszahlungen', width: 46 }, ...r.heads.map(money)], rows: rows.map((x) => [x.nr, x.label, ...x.values]), bold: rows.flatMap((x, k) => (x.kind === 'sum' ? [k] : [])) }
}
function balanceSheets(b: Books, sheet: BalanceSheet, y: number, to: string): Sheet[] {
  const make = (name: string, list: BalanceSheet['assets'], total: number): Sheet => {
    const shown = list.filter((p) => p.value || p.before || !p.id.includes('.'))
    return { name, title: [`${b.client.name}, ${b.profile.texts.balance} zum ${formatDate(to)}, ${name}`], columns: [{ label: 'Position', width: 60 }, money(formatDate(to)), money(`31.12.${y - 1}`)], rows: [...shown.map((p) => [`${'  '.repeat(p.id.split('.').length - 1)}${p.id}. ${p.label}`, p.value, p.before]), ['Summe', total, list.filter((p) => !p.id.includes('.')).reduce((n, p) => n + p.before, 0)]], bold: [...shown.flatMap((p, k) => (p.id.includes('.') ? [] : [k])), shown.length] }
  }
  return [make('Aktiva', sheet.assets, sheet.total[0]), make('Passiva', sheet.liabilities, sheet.total[1])]
}

const paragraphs = (text: string): Content[] => text.split(/\n{2,}/).map((t) => (t.startsWith('# ') ? { text: t.slice(2), style: 'h2' } : { text: t, margin: [0, 0, 0, 6] }))
const chapter = (title: string, content: Content, first = false): Content => ({ stack: [{ text: title, fontSize: 13, bold: true, margin: [0, 0, 0, 8] }, content], ...(first ? {} : { pageBreak: 'before' as const }) })

/** Everything the annual accounts consist of, in one file. */
function annualAccounts(b: Books, y: number): Promise<Uint8Array> {
  const fy = requireYear(b, y)
  const own = texts(b, fy)
  const names = { ...b.profile.texts, ...textNames(b) }
  const sheet = balanceSheet(b, fy)
  const parts = products(b).filter((p) => report(b, 'result', fy, { product: p.nr }).rows.some((r) => r.values.some(Boolean)))
  const content: Content[] = [
    chapter(names.resultSheet, sheetContent(reportSheet(b, y, 'result', '')), true), chapter(names.financeSheet, sheetContent(reportSheet(b, y, 'finance', ''))),
    chapter(`${names.balance} zum ${formatDate(fy.end)}`, { stack: balanceSheets(b, sheet, y, fy.end).map((s) => sheetContent(s, { heading: true })) }),
    ...parts.map((p) => chapter(`Produkt ${p.nr} ${p.name}`, { stack: [sheetContent({ ...reportSheet(b, y, 'result', p.nr), name: partName(names.resultSheet, p.nr) }, { heading: true }), sheetContent({ ...reportSheet(b, y, 'finance', p.nr), name: partName(names.financeSheet, p.nr) }, { heading: true })] })),
    ...annexSheets(b, fy).map((s) => chapter(s.name, sheetContent(s))),
    chapter('Anhang', { stack: own.notes ? paragraphs(own.notes) : [{ text: 'Noch kein Text hinterlegt.', style: 'muted' }] }), ...(own.people ? [{ text: names.people, style: 'h2' } as Content, ...paragraphs(own.people)] : []),
    chapter(names.report, { stack: own.report ? paragraphs(own.report) : [{ text: 'Noch kein Text hinterlegt.', style: 'muted' }] }),
    { margin: [0, 40, 0, 0], unbreakable: true, columns: [signature('Aufgestellt', b.config.treasurer, names.treasury), signature('Bestätigt', b.config.mayor, 'Bürgermeisteramt')] },
  ]
  return reportPdf(b.db, b.client, { title: `Jahresabschluss ${y}`, subtitle: `Haushaltsjahr ${formatDate(fy.start)} bis ${formatDate(fy.end)}`, landscape: true, content })
}
const signature = (what: string, name: string, role: string): Content => ({ stack: [{ text: '______________________________' }, { text: `${what}: ${name || role}`, style: 'muted' }] })

/** The budget plan: statute, both plans, every product, commitments. */
function budgetPlan(b: Books, budget: BudgetRow): Promise<Uint8Array> {
  const y = year(fiscalYear(b.db, b.clientId, budget.fiscalYearId).start)
  const planned = new Set(b.db.all<{ product: string }>('SELECT DISTINCT l.product FROM publicBudgetLines l JOIN publicBudgets x ON x.id = l.budgetId WHERE x.fiscalYearId = ?', [budget.fiscalYearId]).map((r) => r.product))
  const statute: Content = { stack: [statuteContent(b, budget)].flat() }
  return reportPdf(b.db, b.client, {
    title: `Haushaltsplan ${y}`, subtitle: 'Mit Haushaltssatzung, Gesamt- und Teilplänen', landscape: true,
    content: [
      statute, ...(budget.report ? [chapter('Vorbericht', { stack: paragraphs(budget.report) })] : []), chapter(b.profile.texts.resultPlan, sheetContent(planSheet(b, y, 'result', ''))), chapter(b.profile.texts.financePlan, sheetContent(planSheet(b, y, 'finance', ''))),
      ...products(b).filter((p) => planned.has(p.nr)).map((p) => ({ pageBreak: 'before' as const, stack: [{ text: `${p.nr} ${p.name}`, fontSize: 13, bold: true, margin: [0, 0, 0, 4] as [number, number, number, number] }, ...(p.goal ? [{ text: p.goal, margin: [0, 0, 0, 6] as [number, number, number, number] }] : []), ...(p.responsible ? [{ text: `Verantwortlich: ${p.responsible}`, style: 'muted', margin: [0, 0, 0, 6] as [number, number, number, number] }] : []), sheetContent({ ...planSheet(b, y, 'result', p.nr), name: 'Teilergebnisplan' }, { heading: true }), sheetContent({ ...planSheet(b, y, 'finance', p.nr), name: 'Teilfinanzplan' }, { heading: true })] })),
    ],
  })
}

async function orderPdf(b: Books, id: number): Promise<Uint8Array> {
  const o = orderView(b, id)
  const rows: TableCell[][] = orderFacts(b, id).map(([k, v]) => [{ text: k, style: 'muted' }, { text: v }])
  return reportPdf(b.db, b.client, { title: `${o.direction === 'in' ? 'Annahmeanordnung' : 'Auszahlungsanordnung'} ${o.nr}`, subtitle: `Haushaltsjahr ${o.date.slice(0, 4)}`, content: [
    { text: `Die Gemeindekasse wird angewiesen, ${formatEuro(o.amount)} ${o.direction === 'in' ? 'anzunehmen' : 'auszuzahlen'} und zu buchen.`, margin: [0, 0, 0, 10] },
    { table: { widths: [150, '*'], body: rows }, layout: plainTable },
    ...(o.status === 'cancelled' ? [{ text: 'Diese Anordnung ist aufgehoben.', bold: true, color: ink.accent, margin: [0, 12, 0, 0] as [number, number, number, number] }] : []),
    { text: `Feststellung und Anordnung sind elektronisch mit Name und Zeitpunkt festgehalten (${b.profile.texts.separationLaw}).`, style: 'muted', fontSize: 7.5, margin: [0, 14, 0, 0] },
  ] })
}

function enforcementPdf(b: Books, day: string): Promise<Uint8Array> {
  const list = enforcement(b, day)
  const sum = (f: (e: (typeof list)[number]) => number) => list.reduce((n, e) => n + f(e), 0)
  const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
  return reportPdf(b.db, b.client, { title: 'Ausstandsverzeichnis', subtitle: `Vollstreckbare Forderungen am ${formatDate(day)}`, landscape: true, content: list.length ? { fontSize: 8, table: { headerRows: 1, dontBreakRows: true, widths: ['auto', '*', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto'], body: [
    [th('Kassenzeichen'), th('Schuldner'), th('Älteste Fälligkeit'), th('Gemahnt am'), th('Hauptforderung', true), th('Mahngebühr, Zuschläge', true), th('Weitere Zuschläge', true), th('Gesamt', true)],
    ...list.map((e): TableCell[] => [formatReference(e.reference), { stack: [{ text: e.name }, { text: [e.street, [e.zip, e.city].filter(Boolean).join(' ')].filter(Boolean).join(', '), style: 'muted', fontSize: 7 }] }, formatDate(e.oldest), formatDate(e.remindedOn), moneyCell(e.main), moneyCell(e.extra), moneyCell(e.penalty), moneyCell(e.main + e.extra + e.penalty)]),
    [{ text: 'Summe', bold: true }, '', '', '', ...[sum((e) => e.main), sum((e) => e.extra), sum((e) => e.penalty), sum((e) => e.main + e.extra + e.penalty)].map((n) => moneyCell(n, { bold: true }))],
  ] }, layout: plainTable } : { text: 'Es gibt keine vollstreckbaren Forderungen.' } })
}

const books = (c: RouteCtx, permission: Parameters<RouteCtx['requireClient']>[1]): Books => booksOf(c.db, c.requireClient(Number(c.params.clientId), permission), c.user.id)
const csv = (rows: (string | number)[][]) => `\ufeff${rows.map((r) => r.map((v) => (typeof v === 'number' ? formatCents(v).replace(/\./g, '') : csvText(v))).join(';')).join('\r\n')}\r\n`

export const publicRoutes = {
  'GET /public/:clientId/statement': async (c: RouteCtx) => {
    const b = books(c, 'rewe:read')
    const y = Number(c.url.searchParams.get('year'))
    const kind = c.url.searchParams.get('kind') ?? 'result'
    const product = c.url.searchParams.get('product') ?? ''
    const fy = requireYear(b, y)
    const to = c.url.searchParams.get('to') ?? fy.end
    const plan = kind.startsWith('plan-')
    const sheets = kind === 'balance' ? balanceSheets(b, balanceSheet(b, fy, to), y, to) : kind === 'annexes' ? annexSheets(b, fy) : [plan ? planSheet(b, y, kind === 'plan-finance' ? 'finance' : 'result', product) : reportSheet(b, y, kind === 'finance' ? 'finance' : 'result', product, to)]
    const title = kind === 'balance' ? b.profile.texts.balance : kind === 'annexes' ? 'Anlagen zum Jahresabschluss' : sheets[0]!.name
    if (c.url.searchParams.get('format') === 'xlsx') return fileResponse(xlsx(sheets), `${title} ${y}.xlsx`, xlsxMime)
    return pdf(await reportPdf(b.db, b.client, { title: `${title} ${y}`, subtitle: product ? scopeName(b, product) : `bis ${formatDate(to)}`, landscape: kind !== 'balance', content: sheets.map((s, k) => sheetContent(s, { heading: sheets.length > 1, breakBefore: k > 0 && kind !== 'balance' })) }), `${title} ${y}.pdf`, true)
  },
  'GET /public/:clientId/annual/:year': async (c: RouteCtx) => {
    const b = books(c, 'abschluss:read')
    return pdf(await annualAccounts(b, Number(c.params.year)), `Jahresabschluss ${c.params.year}.pdf`, true)
  },
  'GET /public/:clientId/budget/:id': async (c: RouteCtx) => {
    const b = books(c, 'rewe:read')
    const budget = requireBudget(b, Number(c.params.id))
    const y = year(fiscalYear(b.db, b.clientId, budget.fiscalYearId).start)
    if (c.url.searchParams.get('part') === 'plan') return pdf(await budgetPlan(b, budgetsOf(b, budget.fiscalYearId)[0]!), `Haushaltsplan ${y}.pdf`, true)
    return pdf(await reportPdf(b.db, b.client, { title: budget.nr ? `${budget.nr}. ${b.profile.texts.supplement} ${y}` : `${b.profile.texts.statute} ${y}`, subtitle: budget.status === 'draft' ? 'Entwurf' : `Beschlossen am ${formatDate(budget.adoptedOn!)}`, content: statuteContent(b, budget) }), `${budget.nr ? 'Nachtragssatzung' : 'Haushaltssatzung'} ${y}.pdf`, true)
  },
  'GET /public/:clientId/order/:id': async (c: RouteCtx) => {
    const b = books(c, 'rewe:read')
    return pdf(await orderPdf(b, Number(c.params.id)), `Anordnung ${orderView(b, Number(c.params.id)).nr}.pdf`, true)
  },
  'GET /public/:clientId/notice/:id': async (c: RouteCtx) => {
    const b = books(c, 'steuern:read')
    const doc = getDocument(b.db, b.clientId, await noticeFile(b, Number(c.params.id)))
    return pdf(readDocument(b.db, doc), doc.name, true)
  },
  /** All notices of a run in one file, for the printer. */
  'GET /public/:clientId/levyrun/:id': async (c: RouteCtx) => {
    const b = books(c, 'steuern:read')
    const run = requireLevyRun(b, Number(c.params.id))
    if (run.status !== 'released') throw new AppError('Die Bescheide gibt es nach der Freigabe.')
    const files: Uint8Array[] = []
    for (const n of b.db.all<{ id: number }>('SELECT id FROM publicNotices WHERE runId = ? ORDER BY id', [run.id])) files.push(readDocument(b.db, getDocument(b.db, b.clientId, await noticeFile(b, n.id))))
    return pdf(await mergePdfs(files), `Bescheide ${run.year} Lauf ${run.id}.pdf`, true)
  },
  'GET /public/:clientId/reminders/:ids': async (c: RouteCtx) => {
    const b = books(c, 'bank:read')
    const rows = b.db.all<{ documentId: number | null }>('SELECT documentId FROM publicReminders WHERE clientId = ? AND id IN (SELECT value FROM json_each(?)) ORDER BY id', [b.clientId, JSON.stringify(c.params.ids!.split(',').map(Number).filter(Number.isInteger))])
    const files = rows.flatMap((r) => (r.documentId ? [readDocument(b.db, getDocument(b.db, b.clientId, r.documentId))] : []))
    if (!files.length) throw new AppError('Diese Mahnungen gibt es nicht.', undefined, 404)
    return pdf(files.length === 1 ? files[0]! : await mergePdfs(files), 'Mahnungen.pdf', true)
  },
  'GET /public/:clientId/enforcement': async (c: RouteCtx) => {
    const b = books(c, 'bank:read')
    const day = c.url.searchParams.get('date') ?? today()
    if (c.url.searchParams.get('format') === 'csv') return fileResponse(csv([['Kassenzeichen', 'Name', 'Straße', 'PLZ', 'Ort', 'Fällig seit', 'Gemahnt am', 'Übergeben am', 'Hauptforderung', 'Mahngebühr und Zuschläge', 'Weitere Zuschläge'], ...enforcement(b, day).map((e) => [e.reference, e.name, e.street ?? '', e.zip ?? '', e.city ?? '', formatDate(e.oldest), formatDate(e.remindedOn), e.enforcedOn ? formatDate(e.enforcedOn) : '', e.main, e.extra, e.penalty])]), `Vollstreckung ${day}.csv`, 'text/csv')
    return pdf(await enforcementPdf(b, day), `Ausstandsverzeichnis ${day}.pdf`, true)
  },
  'GET /public/:clientId/route/:ids': async (c: RouteCtx) => pdf(await routePdf(books(c, 'bank:read'), c.params.ids!.split(',').map(Number)), 'Wegeliste.pdf', true),
  'GET /public/:clientId/request/:id': (c: RouteCtx) => {
    const file = requestTable(books(c, 'bank:read'), Number(c.params.id))
    return fileResponse(csv(file.rows), file.name, 'text/csv')
  },
  'GET /public/:clientId/paymentrun/:id': (c: RouteCtx) => {
    const b = books(c, 'bank:read')
    const file = runFile(b, Number(c.params.id))
    c.audit('download', 'publicPaymentRun', Number(c.params.id))
    return fileResponse(file.xml, file.name, 'application/xml')
  },
  'GET /public/:clientId/court/:id': async (c: RouteCtx) => {
    const file = await courtZip(books(c, 'bank:read'), Number(c.params.id))
    c.audit('download', 'publicCourtFile', Number(c.params.id))
    return fileResponse(file.bytes, file.name, 'application/zip')
  },
  'POST /public/:clientId/proof/:id': async (c: RouteCtx) => {
    const b = books(c, 'bank:write')
    const file = (await c.req.formData()).get('file')
    if (!(file instanceof File)) throw new AppError('Es kam keine Datei an.')
    const documentId = attachProof(b, Number(c.params.id), { name: file.name, mime: file.type, bytes: new Uint8Array(await file.arrayBuffer()) })
    c.audit('attach', 'publicService', Number(c.params.id), { documentId })
    return Response.json({ documentId })
  },
  'POST /public/:clientId/bank': async (c: RouteCtx) => {
    const b = books(c, 'bank:write')
    const form = await c.req.formData()
    const file = form.get('file')
    if (!(file instanceof File)) throw new AppError('Es kam keine Datei an.')
    requireOfficer(b, 'cash')
    const result = importStatement(b, String(form.get('account') ?? ''), await readList(new Uint8Array(await file.arrayBuffer()), 'statement'))
    c.audit('import', 'publicPayment', null, { file: file.name, ...result })
    return Response.json(result)
  },
}
