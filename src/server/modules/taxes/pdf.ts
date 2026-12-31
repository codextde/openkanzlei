import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate, today } from '../../../core/dates.ts'
import { formatCents, formatEuro, sum } from '../../../core/money.ts'
import { interestLines, interestNote } from '../../../core/tax/interestLimit.ts'
import type { TaxStep } from '../../../core/tax/est.ts'
import { type Db, json } from '../../db.ts'
import type { Client } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { ink, moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { officeAddress } from '../practice/letters.ts'
import { dues } from './account.ts'
import type { AssessmentRow } from './assessments.ts'
import { type Line, differences } from './compare.ts'
import { notInForm } from './annexLines.ts'
import { type AnnexView, annexes } from './entries.ts'
import { figuresOf, type Outcome } from './figures.ts'
import { incomeKinds } from './forms/fest.ts'
import { requestOf } from './forms/requests.ts'
import { isSheetKind } from './officialLines.ts'
import { type OfficialSheet, officialSheet } from './officialSheet.ts'
import { lossWarnings } from './lossForward.ts'
import { nameOf } from './returns.ts'
import { assessmentKinds } from './states.ts'
import { findReturn, type ReturnRow } from './store.ts'

const cell = (text: string, more: Record<string, unknown> = {}): TableCell => ({ text, ...more })
const head = (...titles: [string, ...string[]]) => titles.map((t, i) => cell(t, { style: 'th', alignment: i ? 'right' : 'left' }))
const outcomeLine = (o: Outcome): string | null => (o.payable === null ? null : o.payable === 0 ? 'Nichts zu zahlen' : o.payable > 0 ? `Nachzahlung ${formatEuro(o.payable)}` : `Erstattung ${formatEuro(-o.payable)}`)

/** The steps that people look for first. */
const isSum = (s: Pick<TaxStep, 'label'>) => /^([^:]{1,30}: )?(Summe der Einkünfte|Gesamtbetrag|Einkommen$|Zu versteuerndes|Festzusetzende|Körperschaftsteuer$|Gewerbeertrag|Steuermessbetrag|Gewerbesteuer |Nachzahlung|Erstattung|Einkünfte aller|Steuerrückstellung|Gewerbesteuerrückstellung)/.test(s.label)

function steps(now: TaxStep[], last: TaxStep[] | null, year: number): Content {
  // Steps with the same name are matched one by one.
  const before = Map.groupBy(last ?? [], (s) => s.label)
  return {
    table: {
      headerRows: 1, widths: last ? ['*', 120, 72, 72] : ['*', 130, 80],
      body: [
        [cell('Schritt', { style: 'th' }), cell('Vorschrift', { style: 'th' }), cell(String(year), { style: 'th', alignment: 'right' }), ...(last ? [cell(String(year - 1), { style: 'th', alignment: 'right' })] : [])],
        ...now.map((s) => {
          const bold = isSum(s)
          return [cell(s.label, { bold }), cell(s.law, { style: 'muted', fontSize: 7.5 }), moneyCell(s.amount, { bold }), ...(last ? [moneyCell(before.get(s.label)?.shift()?.amount, { color: ink.muted })] : [])]
        }),
      ],
    },
    layout: plainTable,
  }
}

function figuresBlock(o: Outcome): Content {
  const result = outcomeLine(o)
  return {
    columns: [
      { width: '*', table: { widths: ['*', 90], body: o.headline.map((h) => [cell(h.label, { style: 'muted' }), moneyCell(h.amount)]) }, layout: 'noBorders' },
      { width: 200, stack: [{ text: o.payable === null ? 'Festzustellen' : 'Ergebnis', style: 'muted', alignment: 'right' }, { text: result ?? formatEuro(o.headline.at(-1)?.amount ?? 0), fontSize: 13, bold: true, alignment: 'right' }] },
    ],
    margin: [0, 0, 0, 12],
  }
}

function interest({ interest: r }: Outcome): Content[] {
  if (!r) return []
  return [{ unbreakable: true, stack: [{ text: 'Zinsschranke (§ 4h EStG, § 8a KStG)', style: 'h2' }, { table: { widths: ['*', 90], body: interestLines(r).map((l) => [cell(l.label), moneyCell(l.amount)]) }, layout: plainTable }, ...(r.free ? [{ text: interestNote[r.free], margin: [0, 6, 0, 0] as [number, number, number, number] }] : [])] }]
}

function partners(o: Outcome): Content[] {
  if (!o.partners?.length) return []
  const kinds = o.incomes?.map((x) => x.kind) ?? []
  const limited = o.partners.flatMap((p) => (p.limited ? [{ name: p.name, ...p.limited }] : []))
  const table = (title: string, widths: (string | number)[], body: TableCell[][]): Content => ({ unbreakable: true, stack: [{ text: title, style: 'h2' }, { table: { headerRows: 1, widths, body }, layout: plainTable }] })
  return [
    { text: 'Verteilung auf die Beteiligten', style: 'h2' },
    {
      table: {
        headerRows: 1, widths: ['*', 42, 62, 62, 66, 60, 60],
        body: [
          head('Name', 'Anteil', 'Gewinnanteil', 'Vorab, Sonder', 'Einkünfte', 'Messbetrag', 'GewSt'),
          ...o.partners.map((p) => [cell(p.name), cell(`${p.numerator}/${p.denominator}`, { alignment: 'right' }), moneyCell(p.share), moneyCell(p.advance + p.special - p.costs + p.supplement), moneyCell(sum(p.incomes.map((x) => x.amount)), { bold: true }), moneyCell(p.tradeTaxBase), moneyCell(p.tradeTaxPaid)]),
        ],
      },
      layout: plainTable,
    },
    ...(kinds.length > 1 ? [table('Einkünfte nach Art', ['*', ...kinds.map(() => 82)], [head('Name', ...kinds.map((k) => incomeKinds[k].replace(/ \(.*/, ''))), ...o.partners.map((p) => [cell(p.name), ...kinds.map((k) => moneyCell(p.incomes.find((x) => x.kind === k)?.amount ?? 0))])])] : []),
    ...(limited.length ? [table('Verrechenbare Verluste (§ 15a EStG)', ['*', 66, 66, 66, 66, 66, 66], [head('Name', 'Kapitalkonto', 'Abziehbar', 'Verrechenbar', 'Verrechnet', 'Nach Abs. 3', 'Jahresende'), ...limited.map((l) => [cell(l.name), moneyCell(l.closing), moneyCell(l.deductible + l.extended), moneyCell(l.restricted), moneyCell(l.offset), moneyCell(l.attributed), moneyCell(l.forward, { bold: true })])])] : []),
  ]
}

/** One table for each entry, so that a page never ends with a bare heading. */
const annexTables = (views: AnnexView[]): Content[] =>
  views.flatMap((v) =>
    v.sections.map((s, i): Content => {
      const columns = [cell('Zeile', { style: 'th' }), cell('Kz', { style: 'th' }), cell('Bezeichnung', { style: 'th' }), cell('Eintrag', { style: 'th', alignment: 'right' })]
      const title = [cell(s.title, { colSpan: 4, bold: true, fillColor: ink.soft }), '', '', '']
      const rows = s.rows.map((r) => [cell(r.at ? [r.at.form, r.at.line].filter(Boolean).join(' ') : '–', { style: 'muted' }), cell(r.at?.kz ?? '', { style: 'muted' }), cell(r.label), cell(r.text, { alignment: 'right' })])
      return {
        unbreakable: rows.length <= 24,
        stack: [
          ...(i === 0 ? [{ text: v.title, style: 'h2', margin: [0, 14, 0, 4] as [number, number, number, number] }] : []),
          { table: { headerRows: i === 0 ? 2 : 1, widths: [v.sections.some((x) => x.rows.some((r) => r.at?.form)) ? 78 : 36, 34, '*', 150], dontBreakRows: true, body: [...(i === 0 ? [columns] : []), title, ...rows] as TableCell[][] }, layout: plainTable },
        ],
      }
    }),
  )

/** The calculation sheet with last year beside it. */
export function calculationPdf(db: Db, owner: Client, row: ReturnRow): Promise<Uint8Array> {
  const { outcome } = figuresOf(db, owner, row)
  const lastRow = findReturn(db, owner.id, row.year - 1, row.kind)
  const last = lastRow && figuresOf(db, owner, lastRow).outcome
  return reportPdf(db, owner, {
    title: `Berechnung ${nameOf(row)}`, subtitle: row.filedAt ? `Wie abgegeben am ${formatDate(row.filedAt.slice(0, 10))}` : 'Vorläufig, noch nicht abgegeben',
    content: outcome ? [figuresBlock(outcome), steps(outcome.steps, last?.steps ?? null, row.year), ...partners(outcome), ...interest(outcome), ...(outcome.warnings.length ? [{ text: 'Hinweise', style: 'h2' }, { ul: outcome.warnings }] : [])] : [{ text: 'Zu dieser Erklärung gibt es keine Berechnung.' }],
  })
}

/** What the client signs: result, calculation, and every entry by annex. */
export function returnPdf(db: Db, owner: Client, row: ReturnRow): Promise<Uint8Array> {
  const { reader, outcome } = figuresOf(db, owner, row)
  return reportPdf(db, owner, {
    title: nameOf(row), subtitle: [row.corrected ? 'Berichtigte Erklärung' : null, owner.taxNumber && `Steuernummer ${owner.taxNumber}`, officeAddress(owner).name].filter(Boolean).join(', '),
    content: [
      ...(outcome ? [figuresBlock(outcome), ...lossWarnings(reader, row.year).map((text): Content => ({ text, margin: [0, 8, 0, 0] })), ...partners(outcome), ...interest(outcome), { text: 'Berechnung', style: 'h2' }, steps(outcome.steps, null, row.year)] : []),
      { text: 'Angaben', style: 'h2', ...(outcome ? { pageBreak: 'before' as const } : {}) },
      ...annexTables(annexes(reader, row.year)),
    ],
  })
}

const lineCell = (line: string | null, official = true) => cell(line ? `${line}${official ? '' : ' *'}` : 'nicht bekannt', { style: 'muted' })
const sheetHead = (last = 'Eintrag') => ['Zeile', 'Bezeichnung', last].map((t, i) => cell(t, { style: 'th', alignment: i === 2 ? 'right' : 'left' }))
const sheetWidths = [62, '*', 150]
function sheetTables(s: OfficialSheet): Content[] {
  return [
    ...s.forms.flatMap((f) => f.sections.map((x, i): Content => ({
      unbreakable: x.rows.length <= 20,
      stack: [
        ...(i === 0 ? [{ text: f.title, style: 'h2', margin: [0, 14, 0, 4] as [number, number, number, number] }] : []),
        {
          table: {
            headerRows: 1, widths: sheetWidths, dontBreakRows: true,
            body: [
              ...(i === 0 ? [sheetHead()] : []),
              ...(x.title ? [[cell(x.title, { colSpan: 3, bold: true, fillColor: ink.soft }), '', '']] : []),
              ...x.rows.map((r) => [lineCell(r.line, r.official), { stack: [{ text: r.label }, ...(r.remark ? [{ text: r.remark, style: 'muted', fontSize: 7.5 }] : [])] }, cell(r.text, { alignment: 'right', ...(r.sum ? { color: ink.muted } : {}) })]),
            ] as TableCell[][],
          },
          layout: plainTable,
        },
      ],
    }))),
    ...(s.loose.length ? [{ text: 'Ohne bekannte Zeile', style: 'h2' }, { text: 'Für diese Angaben nennt keine Quelle eine Zeile. In Mein ELSTER hilft die Suche nach der Bezeichnung.', style: 'muted' }, { table: { headerRows: 1, widths: sheetWidths, body: [sheetHead(), ...s.loose.map((r) => [cell(r.section, { style: 'muted' }), cell(r.label), cell(r.text, { alignment: 'right' })])] as TableCell[][] }, layout: plainTable }] : []),
  ]
}

/** For typing the values into Mein ELSTER. */
export function entryAidPdf(db: Db, owner: Client, row: ReturnRow): Promise<Uint8Array> {
  const figures = figuresOf(db, owner, row)
  const request = requestOf(row.form)
  const title = `Eingabehilfe ${nameOf(row)}`
  if (isSheetKind(row.kind)) {
    const sheet = officialSheet(db, owner, row, figures)
    return reportPdf(db, owner, {
      title, subtitle: 'Anlagen und Zeilen wie in Mein ELSTER',
      content: [
        { text: ['Die Zeilen stehen in der Hilfe von Mein ELSTER. Mit * markierte Zeilen nennt nur das Handbuch eines Softwareherstellers zum amtlichen Vordruck. Kennzahlen gibt es für diese Erklärung nicht: Der Vordruck wird nicht mehr als Papier veröffentlicht. Graue Beträge rechnet Mein ELSTER selbst, sie dienen dem Vergleich.'], style: 'muted' },
        ...(sheet.notes.length ? [{ ul: sheet.notes, margin: [0, 8, 0, 0] as [number, number, number, number] }] : []),
        ...sheetTables(sheet),
        { text: `Quellen: ${sheet.sources.join(', ')}`, style: 'muted', margin: [0, 12, 0, 0] },
      ],
    })
  }
  const views = annexes(figures.reader, row.year)
  const notes = request ? [] : [...new Set(views.flatMap((v) => v.sections.flatMap((x) => x.rows.flatMap((r) => notInForm[r.name ?? ''] ?? []))))]
  return reportPdf(db, owner, {
    title, subtitle: request ? undefined : 'Reihenfolge und Zeilen wie im amtlichen Vordruck, zum Übertragen in Mein ELSTER',
    content: [
      { text: [...(request ? [request.how, request.lines] : []), 'Ein Strich heißt: Die Zeile ist uns für dieses Jahr nicht bekannt. Dann hilft in Mein ELSTER die Suche nach der Bezeichnung.'].filter(Boolean).join(' '), style: 'muted' },
      ...(notes.length ? [{ ul: notes, margin: [0, 8, 0, 0] as [number, number, number, number] }] : []),
      ...annexTables(views),
    ],
  })
}

export function assessmentPdf(db: Db, owner: Client, row: AssessmentRow, marginalRate: number): Promise<Uint8Array> {
  const lines = readRow('Steuerbescheid', row, (r) => json<Line[]>(r.lines, []))
  const found = differences(lines, marginalRate)
  const [against, helpful] = [found.filter((d) => !d.favour), found.filter((d) => d.favour)]
  const table = (list: typeof found): Content => ({ table: { headerRows: 1, widths: ['*', 160, 70, 70], body: [[cell('Punkt', { style: 'th' }), cell('Was das Finanzamt geändert hat', { style: 'th' }), cell('Abweichung', { style: 'th', alignment: 'right' }), cell('Steuer etwa', { style: 'th', alignment: 'right' })], ...list.map((d) => [cell(d.label), cell(d.text), moneyCell(d.amount), moneyCell(d.effect || null)])] }, layout: plainTable })
  const total = row.main + row.soli + row.church
  return reportPdf(db, owner, {
    title: 'Bescheidprüfung', subtitle: `${assessmentKinds[row.kind]} ${row.year}, Bescheid vom ${formatDate(row.date)}, Einspruch möglich bis ${formatDate(row.objectionEnd)}`,
    content: [
      ...(found.length ? [] : [{ text: 'Der Bescheid entspricht der Erklärung.', style: 'h2', margin: [0, 0, 0, 4] as [number, number, number, number] }]),
      ...(against.length ? [{ text: 'Abweichungen', style: 'h2', margin: [0, 0, 0, 4] as [number, number, number, number] }, table(against)] : []),
      ...(helpful.length ? [{ text: 'Zugunsten des Mandanten', style: 'h2' }, table(helpful)] : []),
      { text: 'Zeile für Zeile', style: 'h2' },
      {
        table: {
          headerRows: 1, widths: ['*', 78, 78, 70],
          body: [head('Position', 'Erklärt', 'Bescheid', 'Abweichung'), ...lines.map((l) => { const bold = l.ours !== null && l.ours !== l.theirs; return [cell(l.label, { bold }), moneyCell(l.ours), moneyCell(l.theirs, { bold }), moneyCell(bold ? l.theirs - l.ours! : null, { bold })] })],
        },
        layout: plainTable,
      },
      ...(total ? [{ text: 'Abrechnung', style: 'h2' }, { table: { widths: ['*', 90], body: ([['Festgesetzte Steuern', total], ['Schon gezahlt', -row.credited], ['Zinsen', row.interest], ['Zu zahlen (Minus: Erstattung)', total - row.credited + row.interest]] as [string, number][]).map(([k, v]) => [cell(k), moneyCell(v)]) }, layout: 'noBorders' }] : []),
      ...(row.provisional ? [{ unbreakable: true, stack: [{ text: 'Vorläufig (§ 165 AO)', style: 'h2' }, { text: row.provisional }] }] : []),
      ...(row.reserved ? [{ text: 'Der Bescheid steht unter dem Vorbehalt der Nachprüfung (§ 164 AO).', margin: [0, 8, 0, 0] as [number, number, number, number] }] : []),
    ],
  })
}

export function accountPdf(db: Db, owner: Client): Promise<Uint8Array> {
  const list = dues(db, owner.id)
  const years = [...Map.groupBy(list, (d) => d.year)].sort(([a], [b]) => b - a)
  return reportPdf(db, owner, {
    title: 'Steuerkonto', subtitle: `Festsetzungen, Vorauszahlungen und Zahlungen, Stand ${formatDate(today())}`,
    content: years.flatMap(([year, rows]): Content[] => [
      { text: String(year), style: 'h2' },
      {
        table: {
          headerRows: 1, widths: [56, '*', 74, 74, 74],
          body: [
            [cell('Fällig', { style: 'th' }), cell('Vorgang', { style: 'th' }), ...['Betrag', 'Gezahlt', 'Offen'].map((t) => cell(t, { style: 'th', alignment: 'right' }))],
            ...rows.map((d) => [cell(formatDate(d.due)), cell(`${d.title}${d.suspended ? ' (Vollziehung ausgesetzt)' : ''}${d.charge ? `\nErrechneter Säumniszuschlag: ${formatCents(d.charge)} €` : ''}`), moneyCell(d.amount), moneyCell(d.paid), moneyCell(d.open, { bold: d.open !== 0 })]),
          ],
        },
        layout: plainTable,
      },
    ]).concat({ text: `Offen insgesamt: ${formatCents(list.reduce((n, d) => n + (d.suspended ? 0 : d.open), 0))} €`, bold: true, alignment: 'right', margin: [0, 12, 0, 0] }),
  })
}
