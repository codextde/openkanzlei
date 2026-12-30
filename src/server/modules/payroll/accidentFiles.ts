import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { proofReasons } from '../../../core/payroll/payProof.ts'
import { accidentOffices } from '../../../core/payroll/svBuild.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { type Sheet, xlsx } from '../../xlsx.ts'
import { eubpSettings } from './eubp.ts'
import { contentOf, lastAnswer, type ProofContent, proofRows, rowOf } from './accidentLog.ts'
import { type AccidentProof, accidentProofs } from './accidentProof.ts'
import { payrollSettings } from './settings.ts'

/** Pay and hours of a year for every carrier, with the names behind them. */
export function accidentSheet(db: Db, client: Client, year: number): Uint8Array {
  const proofs = accidentProofs(db, client, year)
  const part = (name: string, p: AccidentProof) => (proofs.length > 1 ? `${name} ${proofs.indexOf(p) + 1}` : name)
  const title = (text: string, p: AccidentProof) => [`${text}, ${year}`, [client.name, p.account.name, p.account.firm].filter(Boolean).join(', ')]
  return xlsx(proofs.flatMap((p): Sheet[] => [
    { name: part('Lohnnachweis', p), title: title('Entgelt und Stunden für die Berufsgenossenschaft', p), columns: [{ label: 'Gefahrtarifstelle', width: 18 }, { label: 'Bezeichnung', width: 34 }, { label: 'Personen', type: 'number' }, { label: 'Arbeitsstunden', type: 'number', width: 16 }, { label: 'Entgelt', type: 'money', width: 16 }], rows: p.rows.map((r) => [r.nr, r.name, r.people, r.hours, r.pay]) },
    {
      name: part('Mitarbeiter', p), title: title('Einzelaufstellung zum Lohnnachweis', p), columns: [{ label: 'Nummer', type: 'number' }, { label: 'Mitarbeiter', width: 30 }, { label: 'Gefahrtarifstelle', width: 18 }, { label: 'Arbeitsstunden', type: 'number', width: 16 }, { label: 'Entgelt im Jahr', type: 'money', width: 16 }, { label: 'davon gemeldet', type: 'money', width: 16 }],
      rows: p.people.flatMap((x) => x.parts.map((c) => [x.number, x.name, c.nr, c.hours, c.full, c.pay])),
    },
    ...(p.others.length ? [{ name: part('Nicht gemeldet', p), title: title('Abgerechnet, aber ohne Entgelt in der Unfallversicherung', p), columns: [{ label: 'Nummer', type: 'number' as const }, { label: 'Mitarbeiter', width: 30 }], rows: p.others.map((x) => [x.number, x.name]) }] : []),
  ]))
}

const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
const count = (n: number, bold = false): TableCell => ({ text: n.toLocaleString('de-DE'), alignment: 'right', bold })
type Line = { number: number; name: string; svNumber: string | null; nr: string; pay: number; full: number; hours: number }
const linesOf = (c: ProofContent): Line[] => c.persons.flatMap(({ number, name, svNumber, parts }) => parts.map((p) => ({ number, name, svNumber, nr: p.nr, pay: p.pay, full: p.full, hours: p.hours })))

/** Beitragsabrechnung for the accident insurance (§ 8 Abs. 2 Nr. 15 BVV): the names behind a Lohnnachweis, as it was made. */
export function accidentPdf(db: Db, client: Client, id: number): Promise<Uint8Array> {
  const row = rowOf(db, client, id)
  if (row.kind !== 'proof' || row.cancels) throw new AppError('Zu diesem Eintrag gibt es keine Beitragsabrechnung.')
  const c = contentOf(row)
  const rows = proofRows(db, client.id)
  const before = rows.find((r) => r.kind === 'proof' && r.state === 'replaced' && r.id < id && r.year === row.year && r.office === row.office && r.firm === row.firm)
  const lines = linesOf(c)
  const old = before ? linesOf(contentOf(before)) : []
  const twin = (list: Line[], x: Line) => list.find((o) => o.number === x.number && o.nr === x.nr)
  const differs = (x: Line) => { const o = twin(old, x); return Boolean(before) && (o?.pay !== x.pay || o.hours !== x.hours) }
  const changes = before ? [...lines.filter(differs).map((x) => ({ x, old: twin(old, x), now: x as Line | undefined })), ...old.filter((o) => !twin(lines, o)).map((o) => ({ x: o, old: o as Line | undefined, now: undefined as Line | undefined }))] : []
  const company = payrollSettings(client).companyNumber
  const table = (widths: (string | number)[], body: TableCell[][]): Content => ({ table: { headerRows: 1, widths, body }, layout: plainTable, fontSize: 8 })
  const facts: [string, string][] = [
    ['Unfallversicherung', [c.carrier || accidentOffices[row.office], row.office && `Betriebsnummer ${row.office}`].filter(Boolean).join(', ')], ['Unternehmensnummer', row.firm], ['Meldejahr', String(row.year)], ['Zeitraum', `${formatDate(c.from)} bis ${formatDate(c.to)}`], ['Grund', `${c.reason} ${proofReasons[c.reason]}`],
    ['Betriebsnummer des Betriebs', company], ['Betriebsnummer der Abrechnungsstelle', eubpSettings(db, client).sender || company], ['Laufende Nummer', String(lastAnswer(rows, row, row.year)?.number ?? '')], ['Versicherte', String(c.people)], ['Höchstjahresarbeitsverdienst', c.cap === null ? 'nicht hinterlegt' : formatEuro(c.cap)],
    ['Stand', `${formatDate((row.submittedAt ?? row.createdAt).slice(0, 10))}${row.state === 'open' ? ', noch nicht abgegeben' : row.state === 'replaced' ? ', storniert' : ''}`],
  ]
  const classes = c.rows.filter((r) => r.people).flatMap((r): TableCell[][] => {
    const own = lines.filter((l) => l.nr === r.nr).sort((a, b) => a.number - b.number)
    return [
      ...own.map((l): TableCell[] => [String(l.number), l.svNumber ?? '', `${l.name}${differs(l) ? ' (geändert)' : ''}`, l.nr, count(l.hours), moneyCell(l.full), moneyCell(l.pay)]),
      [{ text: `Summe ${r.nr || 'ohne Gefahrtarifstelle'}`, colSpan: 4, bold: true }, '', '', '', count(own.reduce((n, l) => n + l.hours, 0), true), moneyCell(own.reduce((n, l) => n + l.full, 0), { bold: true }), moneyCell(own.reduce((n, l) => n + l.pay, 0), { bold: true })],
    ]
  })
  return reportPdf(db, client, {
    title: 'Beitragsabrechnung Unfallversicherung', subtitle: `Kalenderjahr ${row.year}`,
    content: [
      { table: { widths: [190, '*'], body: facts.map(([k, v]): TableCell[] => [{ text: k, style: 'muted' }, v]) }, layout: 'noBorders' },
      { text: 'Versicherte nach Gefahrtarifstellen', style: 'h2' },
      table([28, 76, '*', 50, 42, 66, 66], [[th('Nr.'), th('SV-Nummer'), th('Name'), th('Tarifstelle'), th('Stunden', true), th('Entgelt im Jahr', true), th('beitragspflichtig', true)], ...classes]),
      { text: 'Summen des Lohnnachweises', style: 'h2' },
      table(['*', 70, 60, 60, 80], [[th('Gefahrtarifstelle'), th('Betriebsnummer', true), th('Personen', true), th('Stunden', true), th('Entgelt', true)], ...c.rows.map((r): TableCell[] => [r.nr || 'fehlt', { text: r.office ?? row.office, alignment: 'right' }, count(r.people), count(r.hours), moneyCell(c.byHeads ? 0 : r.pay)])]),
      ...(c.byHeads ? [{ text: 'Diese Unfallversicherung rechnet nicht nach dem Entgelt ab: Gemeldet werden Personen und Stunden.', style: 'muted', margin: [0, 4, 0, 0] } as Content] : []),
      { text: 'Beschäftigte ohne Entgelt in der Unfallversicherung', style: 'h2' },
      c.others.length ? table([40, '*', 90], [[th('Nr.'), th('Name'), th('Entgelt im Jahr', true)], ...c.others.map((o): TableCell[] => [String(o.number), o.name, moneyCell(o.full)])]) : { text: 'Keine.', style: 'muted' },
      { text: 'Berichtigungen gegenüber dem vorigen Nachweis', style: 'h2' },
      changes.length ? table([28, '*', 50, 66, 66, 45, 45], [[th('Nr.'), th('Name'), th('Tarifstelle'), th('Entgelt vorher', true), th('jetzt', true), th('Std. vorher', true), th('jetzt', true)], ...changes.map(({ x, old: o, now }): TableCell[] => [String(x.number), x.name, x.nr, moneyCell(o?.pay ?? 0), moneyCell(now?.pay ?? 0), count(o?.hours ?? 0), count(now?.hours ?? 0)])]) : { text: before ? 'Keine Unterschiede bei den Personen.' : 'Keine.', style: 'muted' },
    ],
  })
}
