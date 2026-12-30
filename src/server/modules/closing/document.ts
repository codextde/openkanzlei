import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces'
import { entityOf, sizeName } from '../../../core/closing/entity.ts'
import { formatDate, today } from '../../../core/dates.ts'
import { formatCents } from '../../../core/money.ts'
import { flatten, type StatementNode } from '../../../core/reports/statements.ts'
import type { Db } from '../../db.ts'
import { type Client, legalForms } from '../../module.ts'
import { chartRow, type PdfChart } from '../../charts.ts'
import { ink, renderPdf } from '../../pdf.ts'
import { type FiscalYear } from '../clients/index.ts'
import { buildReport } from '../assets/reports.ts'
import { printReport } from '../reports/print.ts'
import { type Section, sectionContent } from '../reports/render.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { capitalDevelopment } from './capital.ts'
import { provisionLines } from './helpers/provisions.ts'
import { type NoteDocument, noteDocument, type NoteItem, type NoteKind } from './notes.ts'
import { partnerBooks } from './partnerBooks.ts'
import { partnerCapital, partnerCapitalSection, partnerSections } from './partnerSections.ts'
import { pictures } from './pictures.ts'
import { partNames, partsOf, reportSettings } from './reportParts.ts'
import { assetSection, capitalSection, liabilitySchedule, liabilitySection, provisionSection, reserveSection } from './schedules.ts'
import type { SizeView } from './size.ts'
import { courtName } from './values.ts'
import { closingStatement, type YearNames, yearNames } from './statement.ts'
import { sizeOf, statementOf } from './workbench.ts'

/** Text width between the margins of the document. */
const textWidth = 491
const rowsOf = (charts: PdfChart[]): Content[] => [0, 2].filter((i) => i < charts.length).map((i) => ({ stack: [chartRow(charts.slice(i, i + 2).map((c) => ({ ...c, height: 170 })), textWidth)], margin: [0, 0, 0, 14] }))

const amountCells = (node: { amount: number; previous: number }, years: YearNames, extra: Record<string, unknown> = {}): TableCell[] => [node.amount, ...(years[1] ? [node.previous] : [])].map((v) => ({ text: formatCents(v), alignment: 'right', noWrap: true, ...extra }))

/** Rows of a balance sheet side or P&L in the order of the law. */
export function statementTable(title: string | null, nodes: StatementNode[], years: YearNames, total?: { label: string; amount: number; previous: number }): Content {
  const rows = flatten(nodes)
  const body: TableCell[][] = [
    [{ text: title ?? '', bold: true, fontSize: 10 }, ...years.filter(Boolean).map((y) => ({ text: `${y}\nEUR`, style: 'th', alignment: 'right' as const }))],
    ...rows.map(({ node, depth }): TableCell[] => {
      const heading = depth === 0 || Boolean(node.sum)
      return [
        { columns: [{ width: 24, text: node.no }, { width: '*', text: node.davon && !node.label.startsWith('davon') ? `davon ${node.label}` : node.label }], columnGap: 4, bold: heading, margin: [depth * 12, heading && depth === 0 ? 3 : 0, 0, 0] },
        ...amountCells(node, years, { bold: heading, margin: [0, heading && depth === 0 ? 3 : 0, 0, 0], ...(node.davon ? { italics: true } : {}) }),
      ]
    }),
    ...(total ? [[{ text: total.label, bold: true, margin: [0, 3, 0, 0] }, ...amountCells(total, years, { bold: true, margin: [0, 3, 0, 0] })] as TableCell[]] : []),
  ]
  const last = body.length
  return {
    table: { headerRows: 1, dontBreakRows: true, widths: ['*', ...years.filter(Boolean).map(() => 78)], body },
    layout: { hLineWidth: (i: number) => (i === 1 ? 0.8 : total && (i === last - 1 || i === last) ? 0.8 : 0), hLineColor: () => ink.text, vLineWidth: () => 0, paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 1.8, paddingBottom: () => 1.8 },
    margin: [0, 0, 0, 14],
  }
}

/** The result of the year has no account; where equity is one line it gets a line of its own. */
function withResult(nodes: StatementNode[]): StatementNode[] {
  return nodes.map((n) => {
    if (n.id !== 'passiva.A' || n.children.some((c) => !c.davon)) return n
    const rest = (field: 'amount' | 'previous') => n[field] - n.accounts.reduce((t, a) => t + a[field], 0)
    const [amount, previous] = [rest('amount'), rest('previous')]
    return amount || previous ? { ...n, accounts: [...n.accounts, { nr: '', name: amount < 0 ? 'Jahresfehlbetrag' : 'Jahresüberschuss', amount, previous }] } : n
  })
}
/** Every account below its position (Kontennachweis). */
function proofTable(title: string, nodes: StatementNode[], years: YearNames): Content {
  const rows = flatten(withResult(nodes), true)
  return {
    table: {
      headerRows: 1, dontBreakRows: true, widths: [44, '*', ...years.filter(Boolean).map(() => 74)],
      body: [
        [{ text: title, colSpan: 2, bold: true }, '', ...years.filter(Boolean).map((y) => ({ text: `${y} EUR`, style: 'th', alignment: 'right' as const }))],
        ...rows.map((r): TableCell[] =>
          r.account
            ? [{ text: r.account.nr, color: ink.muted }, { text: r.account.name }, ...amountCells(r.account, years)]
            : [{ text: `${r.node.no} ${r.node.label}`.trim(), colSpan: 2, bold: true, margin: [0, 4, 0, 0] }, '', ...amountCells(r.node, years, { bold: true, margin: [0, 4, 0, 0] })]),
      ],
    },
    layout: { hLineWidth: (i: number) => (i === 1 ? 0.8 : 0), hLineColor: () => ink.line, vLineWidth: () => 0, paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 1.2, paddingBottom: () => 1.2 },
    fontSize: 8, margin: [0, 0, 0, 14],
  }
}

export function noteContent(doc: NoteDocument, options: { numbered?: boolean; blanks?: boolean; headings?: boolean } = {}): Content[] {
  const { numbered = false, blanks = false, headings = true } = options
  const paragraph = (item: NoteItem): Content[] =>
    item.parts.flatMap((part): Content[] => {
      if (part.kind === 'text') return part.text.split('\n\n').map((text) => ({ text: blanks ? text.replace(/\[[^\]]+\]/g, '______________________') : text, margin: [0, 0, 0, 6], alignment: 'justify' as const }))
      const table = doc.values.tables[part.name]
      return table ? sectionContent(table, (table.columns?.length ?? 0) > 8) : [{ text: `[Tabelle ${part.name} ist leer]`, margin: [0, 0, 0, 6], color: ink.muted }]
    })
  // A chapter without a text gets no number, so the others follow each other.
  const sections = doc.sections.map((s) => ({ ...s, items: s.items.filter((i) => i.included) })).filter((s) => s.items.length)
  return sections.flatMap((section, index) => {
    const { items } = section
    return [
      ...(headings && sections.length > 1 ? [{ text: `${numbered ? `${index + 1}. ` : ''}${section.title}`, bold: true, fontSize: 11, margin: [0, 10, 0, 5] as [number, number, number, number], headlineLevel: 1 }] : []),
      ...items.flatMap((item): Content[] => (item.parts.length ? [...(headings ? [{ text: item.title, bold: true, margin: [0, 4, 0, 2] as [number, number, number, number] }] : []), ...paragraph(item)] : [])),
    ]
  })
}

export const longDate = (date: string) => new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))
export const signature = (client: Client): Content => ({
  unbreakable: true, margin: [0, 26, 0, 0],
  stack: [{ text: `${client.city ?? ''}, den ______________`, margin: [0, 0, 0, 28] }, { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 220, y2: 0, lineWidth: 0.5, lineColor: ink.text }] }, { text: entityOf(client).signs, margin: [0, 3, 0, 0], style: 'muted' }],
})

export interface DocumentOptions {
  draft: boolean
  /** Without private data of owners, for banks and other outsiders. */
  bank?: boolean
}
export interface AccountsDocument {
  title: string
  content: Content[]
  cover: Content[]
  /** Placeholders without a value in the printed texts. */
  missing: string[]
}

/** Owner's private accounts as two lines; nobody outside needs the details. */
function hidePrivate(nodes: StatementNode[]): StatementNode[] {
  return nodes.map((n) => {
    const children = hidePrivate(n.children)
    if (!n.id.startsWith('passiva.A') || !n.accounts.some((a) => /^(Privat|Sonderausgaben|Außergewöhnliche Belast|Zuwendungen, Spenden|Unentgeltliche|Grundstücksaufwand)/.test(a.name))) return { ...n, children }
    const total = (list: typeof n.accounts) => ({ amount: list.reduce((t, a) => t + a.amount, 0), previous: list.reduce((t, a) => t + a.previous, 0) })
    return { ...n, children, accounts: [{ nr: '', name: 'Entnahmen und Einlagen', ...total(n.accounts) }] }
  })
}

export function accountsDocument(db: Db, client: Client, fy: FiscalYear, options: DocumentOptions): AccountsDocument {
  const settings = reportSettings(db, fy)
  const books = client.profitMethod === 'bilanz'
  const full = books ? statementOf(db, fy) : null
  const size: SizeView | null = full ? sizeOf(db, client, fy, full) : null
  const parts = partsOf(client, size?.size ?? null, settings)
  const years = yearNames(db, fy)
  const missing = new Set<string>()
  const chapters: Content[] = []
  const chapter = (title: string, content: Content[], extra: Record<string, unknown> = {}) => void chapters.push({ stack: [{ text: title, fontSize: 14, bold: true, margin: [0, 0, 0, 12], tocItem: true, tocMargin: [0, 3, 0, 3] } as Content, ...content], pageBreak: 'before', ...extra })
  const texts = (kind: NoteKind, flags: Record<string, boolean> = {}) => {
    const doc = noteDocument(db, client, fy, full!, size, kind, flags)
    for (const m of doc.missing) missing.add(m)
    return doc
  }

  if (parts.bericht.on && full && !options.bank) chapter(partNames.bericht, noteContent(texts('bericht'), { headings: true }))
  if (full) {
    if (parts.grafik.on) chapter(partNames.grafik, [{ text: 'Beträge in Euro', style: 'muted', margin: [0, 0, 0, 8] }, ...rowsOf(pictures(db, client, fy))])
    const shown = closingStatement(db, client, fy, { size: settings.full ? 'gross' : (size?.size ?? 'gross'), method: settings.method, grossResult: settings.gross })
    const passiva = options.bank ? hidePrivate(shown.passiva) : shown.passiva
    chapter(`Bilanz zum ${longDate(fy.end)}`, [
      statementTable('Aktiva', shown.aktiva, years.balance, { label: 'Summe Aktiva', amount: shown.total.aktiva, previous: shown.total.previousAktiva }),
      statementTable('Passiva', passiva, years.balance, { label: 'Summe Passiva', amount: shown.total.passiva, previous: shown.total.previousPassiva }),
      ...(parts.unterBilanz.on ? [{ text: partNames.unterBilanz, bold: true, margin: [0, 6, 0, 4] } as Content, ...noteContent(texts('unterBilanz'), { headings: false })] : []),
      signature(client),
    ])
    chapter(`Gewinn- und Verlustrechnung ${formatDate(fy.start)} bis ${formatDate(fy.end)}`, [statementTable(null, shown.guv, years.result)])
    if (parts.anlage.on) chapter(partNames.anlage, noteContent(texts('anlage')))
    if (parts.kapital.on && !options.bank) chapter(partNames.kapital, sectionContent(capitalSection(capitalDevelopment(db, client, fy, shown.profit))))
    const own = parts.partner.on && !options.bank ? partnerBooks(db, client, fy) : []
    const sections = partnerSections(own)
    if (sections.length) chapter(partNames.partner, [partnerCapitalSection(partnerCapital(db, client, fy, own)), ...sections].flatMap((s) => sectionContent(s)))
    if (parts.anlagen.on) {
      const assets = assetSection(db, client, fy)
      if (assets) chapter(partNames.anlagen, sectionContent(assets, true), { pageOrientation: 'landscape' })
    }
    const back = parts.anlagen.on ? { pageOrientation: 'portrait' } : {}
    if (parts.verbindlichkeiten.on) chapter(partNames.verbindlichkeiten, sectionContent(liabilitySection(liabilitySchedule(db, client, fy, full))), back)
    const provisions = provisionLines(db, fy)
    if (parts.rueckstellungen.on && provisions.length) chapter(partNames.rueckstellungen, sectionContent(provisionSection(provisions)), back)
    const reserves = parts.ruecklagen.on ? reserveSection(db, client, fy) : null
    if (reserves) chapter(partNames.ruecklagen, sectionContent(reserves), back)
    if (parts.anhang.on) chapter(partNames.anhang, [...noteContent(texts('anhang'), { numbered: true }), signature(client)], back)
    if (parts.lage.on) chapter(partNames.lage, [...noteContent(texts('lage')), signature(client)], back)
    if (parts.bescheinigung.on && !options.bank) {
      const doc = texts('bescheinigung', { auftrag_ohne_beurteilung: settings.assurance === 'without', auftrag_plausibilitaet: settings.assurance === 'plausibility', auftrag_umfassend: settings.assurance === 'comprehensive' })
      chapter(partNames.bescheinigung, noteContent(doc, { headings: false }), back)
    }
    if (parts.nachweis.on) chapter(partNames.nachweis, [proofTable('Aktiva', shown.aktiva, years.balance), proofTable('Passiva', passiva, years.balance), proofTable('Gewinn- und Verlustrechnung', shown.guv, years.result)], back)
  } else {
    const eur = printReport(db, client, fy, 'eur', { proof: false })
    chapter(partNames.eur, eur.sections.flatMap((s) => sectionContent({ ...s, newPage: false })))
    if (parts.aveuer.on || parts.anlagen.on) {
      const report = buildReport(db, client, 'aveuer', fy.id, 'tax')
      const table: Section = { columns: report.columns.map((c, i) => ({ label: c.label, type: c.type === 'money' ? 'money' : 'text', width: i === 0 ? '*' : 'auto' })), rows: report.rows.map((r) => ({ cells: r.cells, ...(r.level ? { look: 'sum' as const } : {}) })), text: report.notes }
      if (report.rows.length > 1) chapter(partNames.aveuer, sectionContent(table, true), { pageOrientation: 'landscape' })
    }
    chapter(partNames.nachweis, printReport(db, client, fy, 'eur', { proof: true }).sections.flatMap((s) => sectionContent({ ...s, newPage: false })), { pageOrientation: 'portrait' })
  }
  const title = `${books ? 'Jahresabschluss' : 'Gewinnermittlung'} zum ${longDate(fy.end)}`
  return { title, content: chapters, cover: coverPage(db, client, fy, title, options, size), missing: [...missing] }
}

function coverPage(db: Db, client: Client, fy: FiscalYear, title: string, options: DocumentOptions, size: SizeView | null): Content[] {
  const firm = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const logo = getSetting<string | null>(db, 'firm.logo', null)
  const lines = (list: (string | null | undefined)[]) => list.filter(Boolean).map((text) => ({ text: String(text) }))
  return [
    logo ? { image: logo, fit: [200, 52], margin: [0, 0, 0, 0] } : { text: firm.name, fontSize: 14, bold: true },
    { stack: lines([firm.street, [firm.zip, firm.city].filter(Boolean).join(' '), firm.phone, firm.email]), style: 'muted', margin: [0, 6, 0, 150] },
    { text: title, fontSize: 24, bold: true, lineHeight: 1.1 },
    { text: `Wirtschaftsjahr vom ${formatDate(fy.start)} bis ${formatDate(fy.end)}`, fontSize: 11, margin: [0, 6, 0, 40], color: ink.muted },
    { text: client.name, fontSize: 15, bold: true },
    { stack: lines([legalForms[client.legalForm], client.street, [client.zip, client.city].filter(Boolean).join(' '), client.registerNumber ? [courtName(client), client.registerNumber].filter(Boolean).join(', ') : null]), margin: [0, 4, 0, 0] },
    ...(options.bank ? [{ text: 'Fassung für Kreditinstitute, ohne private Angaben', margin: [0, 30, 0, 0], style: 'muted' } as Content] : []),
    ...(options.draft ? [{ text: `Entwurf vom ${formatDate(today())}. Nicht zur Weitergabe bestimmt.`, margin: [0, 30, 0, 0], bold: true } as Content] : []),
    ...(size ? [{ text: sizeName(size.size, entityOf(client)), margin: [0, 8, 0, 0], style: 'muted' } as Content] : []),
  ]
}

/** One well-set document: cover, contents, chapters, page numbers, watermark on drafts. */
export function renderAccounts(doc: AccountsDocument, client: Client, fy: FiscalYear, draft: boolean): Promise<Uint8Array> {
  const definition: TDocumentDefinitions = {
    pageMargins: [56, 72, 48, 56],
    info: { title: `${doc.title} ${client.name}` },
    ...(draft ? { watermark: { text: 'Entwurf', color: '#8a8a8a', opacity: 0.12, bold: true, angle: -52 } } : {}),
    header: (page: number) => (page <= 1 ? null : { margin: [56, 34, 48, 0], columns: [{ text: client.name, style: 'muted', fontSize: 8 }, { text: doc.title, style: 'muted', fontSize: 8, alignment: 'right' }] }),
    footer: (page: number, pages: number) => (page <= 1 ? null : { margin: [56, 20, 48, 0], text: `${page} / ${pages}`, alignment: 'right', style: 'muted', fontSize: 8 }),
    content: [...doc.cover, { toc: { title: { text: 'Inhalt', fontSize: 14, bold: true, margin: [0, 0, 0, 10] } }, pageBreak: 'before' }, ...doc.content],
  }
  return renderPdf(definition)
}

/** Declaration of the client that everything was handed over; gaps become lines to fill in. Meant to fit one page. */
export function declarationPdf(db: Db, client: Client, fy: FiscalYear): Promise<Uint8Array> {
  const s = statementOf(db, fy)
  const doc = noteDocument(db, client, fy, s, client.profitMethod === 'bilanz' ? sizeOf(db, client, fy, s) : null, 'erklaerung')
  const part = (signed: boolean) => noteContent({ ...doc, sections: doc.sections.map((x) => ({ ...x, items: x.items.filter((i) => (i.id === 've.unterschrift') === signed) })) }, { headings: false, blanks: true })
  const place = part(true)
  const name = place.pop()
  return renderPdf({
    pageMargins: [64, 44, 56, 44], info: { title: `Vollständigkeitserklärung ${client.name}` },
    footer: (page: number, pages: number) => ({ margin: [64, 14, 56, 0], text: `${page} / ${pages}`, alignment: 'right', style: 'muted', fontSize: 8 }),
    content: [
      { text: client.name, bold: true }, { text: [client.street, [client.zip, client.city].filter(Boolean).join(' ')].filter(Boolean).join(', '), style: 'muted', margin: [0, 0, 0, 16] },
      { stack: part(false), fontSize: 8.5 },
      ...(name ? [{ stack: [...place, { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 200, y2: 0, lineWidth: 0.6 }], margin: [0, 26, 0, 3] }, name], unbreakable: true, margin: [0, 8, 0, 0] } as Content] : []),
    ],
  })
}
