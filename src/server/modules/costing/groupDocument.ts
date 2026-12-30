import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate } from '../../../core/dates.ts'
import { formatCents, sum } from '../../../core/money.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError } from '../../module.ts'
import { ink, renderPdf } from '../../pdf.ts'
import type { Sheet } from '../../xlsx.ts'
import { sectionContent } from '../reports/render.ts'
import { type GroupNotes, groupNotes } from './groupNotes.ts'
import { segmentTable, segmentTexts, stepTable } from './groupSegments.ts'
import { cashRows, equityTable, type GroupReport } from './groupReport.ts'
import type { YearStatements } from './groupStatements.ts'

/** Checks without which the figures do not belong together, or a company is not in the group accounts in the way the law asks for. */
const hard = ['balance', 'fund', 'equity', 'equityBefore', 'result', 'assets', 'method', 'figures']
const rule = { hLineColor: () => ink.text, vLineWidth: () => 0, paddingLeft: (i: number) => (i ? 4 : 0), paddingRight: () => 0, paddingTop: () => 1.8, paddingBottom: () => 1.8 }
const amount = (cents: number, extra: object = {}): TableCell => ({ text: formatCents(cents), alignment: 'right', noWrap: true, ...extra })
const heading = (text: string, orientation: 'portrait' | 'landscape' = 'portrait'): Content => ({ text, fontSize: 14, bold: true, margin: [0, 0, 0, 10], pageBreak: 'before', pageOrientation: orientation, tocItem: true })

interface Line {
  label: string
  depth: number
  bold: boolean
  values: number[]
}
/** Two years side by side, sums in bold with a rule above. */
function statement(title: string, years: string[], lines: Line[]): Content {
  return {
    table: {
      headerRows: 1, dontBreakRows: true, widths: ['*', ...years.map(() => 82)],
      body: [
        [{ text: title, bold: true, fontSize: 10 }, ...years.map((y) => ({ text: `${y}\nEUR`, style: 'th', alignment: 'right' as const }))],
        ...lines.map((l): TableCell[] => [{ text: l.label, bold: l.bold, margin: [l.depth * 11, l.bold ? 2 : 0, 0, 0] }, ...l.values.slice(0, years.length).map((v) => amount(v, { bold: l.bold, margin: [0, l.bold ? 2 : 0, 0, 0] }))]),
      ],
    },
    layout: { ...rule, hLineWidth: (i: number) => (i === 1 ? 0.8 : 0) },
    margin: [0, 0, 0, 14],
  }
}
const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII']
/** Counts anew in the style of the law, because empty rows are left out (§ 265 Abs. 8 HGB). */
const counted = (no: string, n: number) => (/^[IV]+\.$/.test(no) ? `${roman[n]}.` : /^[A-Z]\.$/.test(no) ? `${String.fromCharCode(65 + n)}.` : /^[a-z]\)$/.test(no) ? `${String.fromCharCode(97 + n)})` : /^\d+[a-z]?\.$/.test(no) ? `${n + 1}.` : no)
const sheetLines = (r: GroupReport, part: 'aktiva' | 'passiva' | 'guv', total?: string): Line[] => {
  const counters: number[] = []
  const rows = r.sheet.rows.filter((x) => x.part === part && (x.group !== 0 || x.previous !== 0)).map((x) => {
    counters.length = x.level + 1
    counters[x.level] = (counters[x.level] ?? -1) + (x.no ? 1 : 0)
    return { ...x, no: counted(x.no, counters[x.level]!) }
  })
  const top = rows.filter((x) => x.level === 0)
  return [
    ...rows.map((x) => ({ label: `${x.no} ${x.label}`.trim(), depth: x.level, bold: x.bold, values: [x.group, x.previous] })),
    ...(total ? [{ label: total, depth: 0, bold: true, values: [sum(top.map((x) => x.group)), sum(top.map((x) => x.previous))] }] : []),
  ]
}

function equityContent(y: YearStatements): Content {
  const { columns, rows } = equityTable(y)
  const parents = columns.filter((c) => c.side === 'parent').length
  const minorities = columns.filter((c) => c.side === 'minority').length
  const fontSize = columns.length > 9 ? 6.8 : 7.8
  const strong = (id: string) => id === 'opening' || id === 'closing'
  return {
    unbreakable: true, fontSize, margin: [0, 0, 0, 16],
    table: {
      headerRows: 2, widths: [124, ...columns.map(() => '*')],
      body: [
        [{ text: '' }, { text: 'Eigenkapital des Mutterunternehmens', colSpan: parents, alignment: 'center', style: 'th' }, ...Array<TableCell>(parents - 1).fill(''), ...(minorities ? [{ text: 'Nicht beherrschende Anteile', colSpan: minorities, alignment: 'center' as const, style: 'th' }, ...Array<TableCell>(minorities - 1).fill(''), { text: '' }] : [])],
        [{ text: 'In Euro', style: 'th' }, ...columns.map((c) => ({ text: c.label, style: 'th', fontSize, alignment: 'right' as const }))],
        ...rows.map((r): TableCell[] => [{ text: r.label, bold: strong(r.id) }, ...columns.map((c) => amount(r.values[c.id]!, { bold: strong(r.id) || c.total }))]),
      ],
    },
    layout: { ...rule, hLineColor: () => ink.line, hLineWidth: (i: number) => (i === 0 ? 0 : i === 2 || i === 3 || i === rows.length + 1 || i === rows.length + 2 ? 0.8 : 0.3) },
  }
}

function notesContent(notes: GroupNotes, attached: string[]): Content[] {
  let n = 0
  return notes.sections.flatMap((s): Content[] => {
    const items = s.items.filter((i) => i.included)
    if (!items.length) return []
    n++
    return [
      { text: `${n}. ${s.title}`, bold: true, fontSize: 11.5, margin: [0, 10, 0, 6] },
      ...items.flatMap((i): Content[] => {
        const parts = i.parts.flatMap((p): Content[] => {
          if (p.kind === 'text') return p.text.replace(/ (%|EUR|HGB)/g, '\u00a0$1').split('\n\n').map((text): Content => ({ text, margin: [0, 0, 0, 6], alignment: 'justify' }))
          if (attached.includes(p.name)) return [{ text: 'Die Tabelle steht als Anlage am Ende des Konzernanhangs.', margin: [0, 0, 0, 6] }]
          return notes.tables[p.name] ? sectionContent(notes.tables[p.name]!) : [{ text: '[Tabelle fehlt noch]', margin: [0, 0, 0, 6] }]
        })
        // The heading never stands alone at the bottom of a page.
        return [{ unbreakable: true, stack: [{ text: i.title, bold: true, margin: [0, 4, 0, 2] }, ...parts.slice(0, 1)] }, ...parts.slice(1)]
      }),
    ]
  })
}

/** Why the document cannot be the final one yet; null when it can. */
export function finalProblem(r: GroupReport, missing: string[]): string | null {
  const wrong = r.checks.filter((c) => !c.ok && hard.includes(c.id))
  if (wrong.length) return `Diese Punkte sind noch offen: ${wrong.map((c) => c.label).join(', ')}. Bitte zuerst klären oder den Entwurf ausgeben.`
  if (missing.length) return `Für die Endfassung ${missing.length === 1 ? 'fehlt noch eine Angabe' : `fehlen noch ${missing.length} Angaben`}: ${missing.slice(0, 6).join(', ')}${missing.length > 6 ? ' und weitere' : ''}. Bitte ergänzen oder den Entwurf ausgeben.`
  return null
}

export function groupPdf(db: Db, r: GroupReport, final: boolean): Promise<Uint8Array> {
  const parent = getClient(db, r.group.parentId)
  const [notes, report] = [groupNotes(db, r, 'anhang'), groupNotes(db, r, 'lage')]
  const missing = [...new Set([...notes.missing, ...report.missing])]
  const problem = final ? finalProblem(r, missing) : null
  if (problem) throw new AppError(problem)
  const day = formatDate(r.end)
  const years = [day, ...(r.previousEnd ? [formatDate(r.previousEnd)] : [])]
  const spans = [r.end, ...(r.previousEnd ? [r.previousEnd] : [])].map((d) => `Jahr bis ${formatDate(d)}`)
  const last = r.last
  const content: Content[] = [
    { text: parent.name, fontSize: 20, bold: true, margin: [0, 150, 0, 4] },
    { text: parent.city ?? '', style: 'muted', fontSize: 11 },
    { text: `Konzernabschluss zum ${day}\nund Konzernlagebericht`, fontSize: 15, margin: [0, 40, 0, 6], lineHeight: 1.3 },
    { text: r.group.name, style: 'muted', fontSize: 11, margin: [0, 0, 0, 36] },
    { toc: { title: { text: 'Inhalt', bold: true, fontSize: 11, margin: [0, 0, 0, 6] }, numberStyle: { alignment: 'right' } } },
    heading('Konzernbilanz'),
    statement('Aktiva', years, sheetLines(r, 'aktiva', 'Summe Aktiva')),
    statement('Passiva', years, sheetLines(r, 'passiva', 'Summe Passiva')),
    heading('Konzern-Gewinn- und Verlustrechnung'),
    statement('', spans, sheetLines(r, 'guv')),
    heading('Konzern-Kapitalflussrechnung'),
    statement('', spans, cashRows(r).map((x) => ({ label: x.label, depth: x.sum ? 0 : 1, bold: Boolean(x.sum), values: [x.amount, x.previous] }))),
    heading('Konzern-Eigenkapitalspiegel', 'landscape'),
    ...(last ? [equityContent(last)] : []), equityContent(r.now),
    ...(r.segments ? [
      heading('Konzern-Segmentberichterstattung', 'landscape'),
      ...[segmentTable(r.segments.now), ...(r.segments.last ? [segmentTable(r.segments.last)] : []), stepTable(r.segments.now)].flatMap((s) => sectionContent(s, true)),
      ...segmentTexts(db, r.segments.plan).map((text): Content => ({ text, margin: [0, 0, 0, 6] })),
    ] : []),
    heading('Konzernanhang'),
    ...notesContent(notes, ['anlagen']),
    ...(notes.tables.anlagen ? [heading('Anlage zum Konzernanhang: Entwicklung des Anlagevermögens', 'landscape'), ...sectionContent(notes.tables.anlagen, true)] : []),
    heading('Konzernlagebericht'),
    ...notesContent(report, []),
    { unbreakable: true, margin: [0, 34, 0, 0], stack: [{ text: `${parent.city ?? ''}, den ______________`, margin: [0, 0, 0, 30] }, { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 220, y2: 0, lineWidth: 0.5, lineColor: ink.text }] }, { text: `Geschäftsführung der ${parent.name}`, style: 'muted', margin: [0, 3, 0, 0] }] },
    ...(final ? [] : [
      heading('Arbeitsblatt zum Entwurf'),
      { text: 'Diese Seite gehört nicht zum Konzernabschluss. Sie zeigt, ob die Teile zusammenpassen und was noch fehlt.', margin: [0, 0, 0, 8] as [number, number, number, number] },
      ...sectionContent({ heading: 'Abstimmung', columns: [{ label: 'Prüfung', width: 150 }, { label: 'Stand', width: 44 }, { label: 'Ergebnis', width: '*' }], rows: r.checks.map((c) => ({ cells: [c.label, c.ok ? 'stimmt' : 'offen', c.detail], look: c.ok ? 'plain' as const : 'heading' as const })) }),
      ...(r.sheet.notes.length ? sectionContent({ heading: 'Hinweise', text: r.sheet.notes }) : []),
      ...(missing.length ? sectionContent({ heading: `Fehlende Angaben (${missing.length})`, text: [`${missing.join(', ')}.`] }) : []),
    ]),
  ]
  return renderPdf({
    pageMargins: [56, 72, 48, 52],
    info: { title: `Konzernabschluss ${day} ${parent.name}` },
    header: (page: number) => (page === 1 ? '' : { margin: [56, 34, 48, 0], columns: [{ text: parent.name, style: 'muted' }, { text: `Konzernabschluss zum ${day}${final ? '' : ' · Entwurf'}`, style: 'muted', alignment: 'right' }] }),
    footer: (page: number, pages: number) => (page === 1 ? '' : { margin: [56, 14, 48, 0], text: `Seite ${page} von ${pages}`, alignment: 'right', style: 'muted', fontSize: 7.5 }),
    content,
  })
}

/** Cash flow, equity and fixed assets for the workbook. */
export function groupSheets(r: GroupReport): Sheet[] {
  const cash = cashRows(r)
  const equity = (y: YearStatements, name: string): Sheet => {
    const { columns, rows } = equityTable(y)
    return { name, title: [r.group.name, `Eigenkapitalspiegel zum ${formatDate(y.end)}`], bold: [0, rows.length - 1], columns: [{ label: 'Veränderung', width: 40 }, ...columns.map((c) => ({ label: c.side === 'minority' ? `Andere: ${c.label}` : c.label, type: 'money' as const }))], rows: rows.map((x) => [x.label, ...columns.map((c) => x.values[c.id]!)]) }
  }
  return [
    { name: 'Kapitalflussrechnung', title: [r.group.name, `Kapitalflussrechnung ${formatDate(r.end)}`], bold: cash.flatMap((x, i) => (x.sum ? [i] : [])), columns: [{ label: 'Zeile', width: 70 }, { label: formatDate(r.end), type: 'money' }, ...(r.previousEnd ? [{ label: formatDate(r.previousEnd), type: 'money' as const }] : [])], rows: cash.map((x) => [x.sum ? x.label : `  ${x.label}`, x.amount, ...(r.previousEnd ? [x.previous] : [])]) },
    equity(r.now, 'Eigenkapitalspiegel'), ...(r.last ? [equity(r.last, 'Eigenkapitalspiegel Vorjahr')] : []),
    ...(r.segments ? [segmentTable(r.segments.now), ...(r.segments.last ? [segmentTable(r.segments.last)] : []), stepTable(r.segments.now)].map((s, i, all): Sheet => ({
      name: i === all.length - 1 ? 'Segmente Überleitung' : i ? 'Segmente Vorjahr' : 'Segmente', title: [r.group.name, s.heading!], bold: s.rows!.flatMap((x, k) => (x.look === 'sum' ? [k] : [])), columns: s.columns!.map((c) => ({ label: c.label, type: c.type === 'money' ? 'money' as const : undefined, width: c.width === '*' ? 44 : 18 })), rows: s.rows!.map((x) => x.cells),
    })) : []),
    { name: 'Prüfungen', columns: [{ label: 'Prüfung', width: 36 }, { label: 'Stand', width: 10 }, { label: 'Ergebnis', width: 90 }], rows: r.checks.map((c) => [c.label, c.ok ? 'stimmt' : 'offen', c.detail]) },
  ]
}
