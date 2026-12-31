import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate, formatMonth } from '../../../core/dates.ts'
import { formatCents, formatEuro, round } from '../../../core/money.ts'
import { abroadDaysText, abroadRows, abroadTitle, foreignLawText, progressionText } from '../../../core/payroll/abroad.ts'
import { countryName } from '../../../core/payroll/abroadKinds.ts'
import { insurerName } from '../../../core/payroll/params.ts'
import { churches, employmentKinds, fullName } from '../../../core/payroll/record.ts'
import { inGross, type PayLine, type Slip, slipTax, taxedByFeatures, taxOf } from '../../../core/payroll/slip.ts'
import { inBranch } from '../../../core/payroll/sv.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { ink, moneyCell, plainTable, renderPdf } from '../../pdf.ts'
import { effective, type PaidSlip, paidIn } from './effective.ts'

const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
const number = (n: number | null) => (n === null ? '' : n.toLocaleString('de-DE', { maximumFractionDigits: 2 }))
const classes = ['', 'I', 'II', 'III', 'IV', 'V', 'VI']
const taxLetter = (l: PayLine) => (l.tax === 'laufend' ? 'L' : l.tax === 'sonstig' ? 'S' : l.tax === 'frei' ? 'F' : 'P')
const svLetter = (l: PayLine) => (l.sv === 'laufend' || l.sv === 'pauschal' ? 'L' : l.sv === 'einmal' ? 'E' : 'F')
/** § 40 EStG and its neighbours, as the regulation wants the flat-taxed pay split. */
const flatLaw = (f: Slip['tax']['flat'][number]) => (f.rate === 30 ? '§ 37b EStG' : f.nr === '1052' ? '§ 40a Abs. 2a EStG' : f.nr === '1060' ? '§ 40a Abs. 1 EStG' : f.nr === '5102' || f.nr === '5150' ? '§ 40b EStG' : '§ 40 Abs. 2 EStG')

function facts(s: Slip, number: number): [string, string][] {
  const p = s.person
  const pv = p.personGroup === '' || p.personGroup === '109' ? '' : s.sv.childless ? '0 (Zuschlag für Kinderlose)' : `${Math.max(1, s.sv.children)}${s.sv.children ? '' : ' (Elterneigenschaft oder unter 23)'}`
  const list: [string, string | null | undefined | false][] = [
    ['Personalnummer', String(number)], ['Geburtsdatum', formatDate(p.birthDate)], ['Eintritt', formatDate(p.start)], ['Austritt', p.end && p.end.slice(0, 7) === s.month && formatDate(p.end)],
    [p.kind === 'official' ? 'Besoldungsgruppe' : 'Entgeltgruppe', s.grade],
    ['Zeitraum', `${formatDate(s.days.from)} bis ${formatDate(s.days.to)}`], ['Steuertage / SV-Tage', `${s.days.tax} / ${s.days.sv}`],
    ['Steuer-ID', p.taxIdNumber], ['Steuerklasse', taxedByFeatures(s) ? `${classes[p.taxClass ?? 6]}${p.factor ? ` Faktor ${String(p.factor).replace('.', ',')}` : ''}` : 'Pauschal versteuert'],
    ['Kinderfreibeträge', p.childAllowance ? String(p.childAllowance).replace('.', ',') : '0,0'], ['Kirchensteuer', p.church ? `${churches[p.church]}${p.spouseChurch ? ` / ${churches[p.spouseChurch]}` : ''}` : 'keine'],
    ['Freibetrag Jahr / Monat', p.allowance ? `${formatCents(p.allowance * 12)} / ${formatCents(p.allowance)}` : ''], ['Hinzurechnung Jahr / Monat', p.addition ? `${formatCents(p.addition * 12)} / ${formatCents(p.addition)}` : ''],
    ['SV-Nummer', p.svNumber], ['Krankenkasse', p.personGroup ? insurerName(s.sv.insurer) : p.kind === 'official' ? 'Versicherungsfrei' : 'Nicht sozialversichert'], ['Beitragsgruppen', p.personGroup ? `${p.contributionGroup.split('').join(' ')} (Personengruppe ${p.personGroup})` : ''],
    ['Kennziffer Pflege', pv], ['Übergangsbereich', s.sv.midijob && 'Ja'], ['Mehrfachbeschäftigt', p.otherJobs && 'Ja'],
  ]
  return list.filter((f): f is [string, string] => Boolean(f[1]))
}

/** Contributions of the employee split into regular and one-time pay by their bases. */
function shares(s: Slip) {
  const names = { kv: 'Krankenversicherung', kvZusatz: 'Zusatzbeitrag', pv: 'Pflegeversicherung', rv: 'Rentenversicherung', alv: 'Arbeitslosenversicherung' } as const
  const voluntary = s.sv.lines.some((l) => l.gruppe === '9000')
  return (Object.keys(names) as (keyof typeof names)[]).flatMap((branch) => {
    const lines = s.sv.lines.filter((l) => l.branch === branch && l.arbeitnehmer)
    if (!lines.length || (voluntary && branch !== 'rv' && branch !== 'alv')) return []
    const base = lines.reduce((n, l) => n + l.basisArbeitnehmer, 0)
    const total = lines.reduce((n, l) => n + l.arbeitnehmer, 0)
    const onceBase = Math.min(base, branch === 'pv' ? s.sv.once.pv : branch === 'kv' || branch === 'kvZusatz' ? s.sv.once.kv : inBranch(s.sv.once, branch === 'alv' ? 'alv' : 'rvAlv'))
    const once = base ? round((total * onceBase) / base) : 0
    return [{ name: names[branch], base: base - onceBase, regular: total - once, onceBase, once, total }]
  })
}

const section = (title: string): Content => ({ text: title, bold: true, fontSize: 9, margin: [0, 9, 0, 3] })

function payTable(s: Slip): Content {
  const rows = s.lines.filter((l) => inGross(l))
  return {
    table: {
      headerRows: 1, widths: [28, '*', 42, 48, 30, 22, 22, 62],
      body: [
        [th('Lohnart'), th('Bezeichnung'), th('Menge', true), th('Satz', true), th('%', true), th('St'), th('SV'), th('Betrag', true)],
        ...rows.map((l): TableCell[] => [l.nr, l.text && l.text !== l.name ? `${l.name}, ${l.text}` : l.name, { text: number(l.quantity), alignment: 'right' }, { text: l.rate === null ? '' : formatCents(l.rate), alignment: 'right' }, { text: l.percent === 100 ? '' : number(l.percent), alignment: 'right' }, taxLetter(l), svLetter(l), moneyCell(l.amount)]),
        [{ text: 'Gesamtbruttoentgelt', colSpan: 7, bold: true }, '', '', '', '', '', '', moneyCell(s.gross, { bold: true })],
      ],
    },
    layout: plainTable,
  }
}

function deductionTable(s: Slip): Content {
  const t = s.tax
  const tax = (name: string, regular: number, once: number): TableCell[] => [name, '', moneyCell(regular), '', moneyCell(once), moneyCell(regular + once)]
  const elstam = taxedByFeatures(s)
  const body: TableCell[][] = [
    [th('Gesetzliche Abzüge'), th('Brutto laufend', true), th('Abzug laufend', true), th('Brutto einmalig', true), th('Abzug einmalig', true), th('Summe', true)],
    ...(elstam
      ? [
          [{ text: 'Lohnsteuer' }, moneyCell(s.taxable.regular), moneyCell(t.regular.wage), moneyCell(s.taxable.once || null), moneyCell(t.once.wage), moneyCell(t.regular.wage + t.once.wage)] as TableCell[],
          tax('Solidaritätszuschlag', t.regular.soli, t.once.soli),
          ...(s.person.church ? [tax('Kirchensteuer', t.regular.church, t.once.church)] : []),
          ...(t.settled.wage + t.settled.soli + t.settled.church ? [['Lohnsteuer-Jahresausgleich, Erstattung', '', '', '', '', moneyCell(-(t.settled.wage + t.settled.soli + t.settled.church))] as TableCell[]] : []),
        ]
      : []),
    ...shares(s).map((r): TableCell[] => [r.name, moneyCell(r.base), moneyCell(r.regular), moneyCell(r.onceBase || null), moneyCell(r.once), moneyCell(r.total)]),
    [{ text: 'Nettoentgelt', colSpan: 5, bold: true }, '', '', '', '', moneyCell(s.net, { bold: true })],
  ]
  return { table: { headerRows: 1, widths: ['*', 68, 68, 68, 68, 62], body }, layout: plainTable }
}

function restTable(s: Slip, before: Slip | null, corrections: PaidSlip[], total: number): Content {
  const rows = s.lines.filter((l) => !inGross(l) && (l.kind === 'net' || l.kind === 'deduction'))
  const p = s.person
  const extra = corrections.map((c): TableCell[] => ['', `Nachberechnung ${formatMonth(c.month)}`, moneyCell(c.slip.payout - (c.before?.payout ?? 0))])
  const pay = p.payBy === 'cash' ? 'bar' : p.iban ? `auf ${p.iban.replace(/(.{4})(?=.)/g, '$1 ')}` : ''
  return {
    table: {
      headerRows: 1, widths: [28, '*', 62],
      body: [
        [th('Lohnart'), th('Weitere Bezüge und Abzüge'), th('Betrag', true)],
        ...rows.map((l): TableCell[] => [l.nr, l.text ? `${l.name}, ${l.text}` : l.name, moneyCell(l.kind === 'net' ? l.amount : -l.amount)]),
        ...(before ? [['', 'Mit der ersten Abrechnung ausgezahlt', moneyCell(-before.payout)] as TableCell[]] : []),
        ...extra,
        [{ text: `Auszahlungsbetrag ${pay}`, colSpan: 2, bold: true, fontSize: 10.5 }, '', moneyCell(total, { bold: true, fontSize: 10.5 })],
      ],
    },
    layout: plainTable,
  }
}

function correctionTables(corrections: PaidSlip[]): Content[] {
  if (!corrections.length) return []
  const figures: [string, (s: Slip) => number][] = [['Gesamtbrutto', (s) => s.gross], ['Steuern', slipTax], ['Sozialversicherung', (s) => s.sv.employee], ['Nettoentgelt', (s) => s.net], ['Auszahlung', (s) => s.payout]]
  return [
    section('Nachberechnung früherer Monate'),
    {
      table: {
        headerRows: 1, widths: ['*', 90, 62, 62, 62],
        body: [
          [th('Monat'), th('Wert'), th('Bisher', true), th('Neu', true), th('Unterschied', true)],
          ...corrections.flatMap((c) =>
            figures.filter(([, pick]) => pick(c.slip) !== (c.before ? pick(c.before) : 0)).map(([name, pick], i): TableCell[] => {
              const before = c.before ? pick(c.before) : 0
              return [i === 0 ? formatMonth(c.month) : '', name, moneyCell(before), moneyCell(pick(c.slip)), moneyCell(pick(c.slip) - before)]
            }),
          ),
        ],
      },
      layout: plainTable,
    },
  ]
}

function yearTable(slips: Slip[], year: string): Content {
  const sum = (pick: (s: Slip) => number) => slips.reduce((n, s) => n + pick(s), 0)
  const branch = (...names: string[]) => sum((s) => s.sv.lines.filter((l) => names.includes(l.branch)).reduce((n, l) => n + l.arbeitnehmer, 0))
  const cells: [string, number][] = [
    ['Gesamtbrutto', sum((s) => s.gross)], ['Steuerbrutto', sum((s) => s.taxable.regular + s.taxable.once)], ['Lohnsteuer', sum((s) => taxOf(s).wage)], ['Soli', sum((s) => taxOf(s).soli)], ['Kirchensteuer', sum((s) => taxOf(s).church)],
    ['SV-Brutto', sum((s) => s.sv.counted.rvAlv)], ['KV', branch('kv', 'kvZusatz')], ['PV', branch('pv')], ['RV', branch('rv')], ['ALV', branch('alv')],
  ]
  return {
    unbreakable: true,
    stack: [
      section(`Jahreswerte ${year}`),
      { table: { widths: cells.map(() => 44), body: [cells.map(([k]) => ({ text: k, style: 'th', alignment: 'right', fontSize: 6.3, noWrap: true })), cells.map(([, v]) => ({ text: formatCents(v), alignment: 'right', fontSize: 7 }))] }, layout: { ...plainTable, paddingLeft: () => 0, paddingRight: () => 5 } },
    ],
  }
}

function abroadPart(s: Slip): Content[] {
  const a = s.abroad
  if (!a) return []
  const rows = abroadRows(a)
  return [
    section(`${abroadTitle(a)}${a.countries.length ? ` ${a.countries.map(countryName).join(', ')}` : ''}`),
    { stack: [
      ...rows.map((r) => ({ text: `Steuerfrei nach ${r.law}: ${formatEuro(r.regular + r.once)}${r.regular && r.once ? `, davon laufend ${formatEuro(r.regular)} und einmalig ${formatEuro(r.once)}` : ''}` })),
      ...(rows.length ? [{ text: abroadDaysText(a) }, ...(progressionText(a) ? [{ text: progressionText(a)! }] : [])] : []),
      ...(a.foreign ? [{ text: foreignLawText(a) }] : []),
    ] },
  ]
}

export interface SlipDocument {
  slip: Slip
  /** Set for a correction run: what was paid for this month before. */
  before: Slip | null
  number: number
  corrections: PaidSlip[]
  year: Slip[]
  /** Not locked yet. */
  draft?: boolean
}

export function slipContent(client: Client, d: SlipDocument): Content[] {
  const s = d.slip
  const p = s.person
  const rows = facts(s, d.number)
  const half = Math.ceil(rows.length / 2)
  const list = (part: [string, string][]): Content => ({ table: { widths: [88, '*'], body: part.map(([k, v]) => [{ text: k, style: 'muted', fontSize: 7.5 }, { text: v, fontSize: 7.5 }]) }, layout: { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 0, paddingRight: () => 4, paddingTop: () => 0.8, paddingBottom: () => 0.8 } })
  const total = s.payout - (d.before?.payout ?? 0) + d.corrections.reduce((n, c) => n + c.slip.payout - (c.before?.payout ?? 0), 0)
  const flat = s.tax.flat
  const cost = s.sv.employer + s.sv.levies + s.sv.flatTax
  return [
    {
      columns: [
        { width: 215, stack: [{ text: [client.name, client.street, [client.zip, client.city].filter(Boolean).join(' ')].filter(Boolean).join(' · '), fontSize: 6.5, color: ink.muted, margin: [0, 0, 0, 6] }, { text: [p.title, fullName(p)].filter(Boolean).join(' '), fontSize: 10 }, ...(p.addressExtra ? [{ text: p.addressExtra, fontSize: 10 }] : []), { text: p.street ?? '', fontSize: 10 }, { text: [p.zip, p.city].filter(Boolean).join(' '), fontSize: 10 }] },
        { width: '*', stack: [{ text: d.before ? 'Entgeltabrechnung, Korrektur' : 'Entgeltabrechnung', fontSize: 15, bold: true, alignment: 'right' }, { text: formatMonth(s.month), fontSize: 11, alignment: 'right' }, { text: `${employmentKinds[p.kind]}${s.days.notes.length ? ` · ${s.days.notes.join(' · ')}` : ''}${d.draft ? ' · Entwurf, noch nicht festgeschrieben' : ''}`, style: 'muted', alignment: 'right', margin: [0, 3, 0, 0] }] },
      ],
      margin: [0, 0, 0, 14],
    },
    { columns: [{ width: '*', stack: [list(rows.slice(0, half))] }, { width: '*', stack: [list(rows.slice(half))] }], columnGap: 14 },
    section('Bezüge'), payTable(s),
    ...(taxedByFeatures(s) || s.sv.employee || s.net !== s.gross ? [section('Steuer und Sozialversicherung')] : [section('Netto')]), deductionTable(s),
    section('Auszahlung'), restTable(s, d.before, d.corrections, total),
    ...correctionTables(d.corrections),
    ...(flat.length || s.sv.flatTax || s.taxable.free ? [section('Pauschal besteuert und steuerfrei'), { stack: [...flat.map((f) => ({ text: `${flatLaw(f)}: ${formatEuro(f.base)} mit ${number(f.rate)} %, Steuer ${formatEuro(f.wage + f.soli + f.church)} trägt der Arbeitgeber` })), ...(s.sv.flatTax ? [{ text: `§ 40a Abs. 2 EStG: Pauschsteuer ${formatEuro(s.sv.flatTax)} an die Minijob-Zentrale, trägt der Arbeitgeber` }] : []), ...(s.taxable.free ? [{ text: `§ 3 Nr. 21 EStG (Aktivrente): ${formatEuro(s.taxable.free)} steuerfrei` }] : [])] } as Content] : []),
    ...abroadPart(s),
    yearTable(d.year, s.month.slice(0, 4)),
    ...(p.personGroup === '118' ? [{ text: 'Hinweis: Als unständig Beschäftigte oder Beschäftigter melden Sie Ihrer Krankenkasse selbst, wann Sie diese Art der Arbeit aufnehmen und wann Sie sie aufgeben (§ 199 Abs. 1 SGB V).', margin: [0, 8, 0, 0] } as Content] : []),
    { text: `St: L laufend, S sonstiger Bezug, F steuerfrei, P pauschal. SV: L laufend, E einmalig, F beitragsfrei. Jeder Betrag der Tabelle „Bezüge“ zählt zum Gesamtbrutto.${cost ? ` Ihr Arbeitgeber zahlt zusätzlich ${formatEuro(cost)} Beiträge und Umlagen.` : ''}`, style: 'muted', fontSize: 6.8, margin: [0, 8, 0, 0] },
  ]
}

const pageFooter = (client: Client) => (page: number, pages: number): Content => ({ margin: [48, 12, 40, 0], columns: [{ width: '*', text: `${client.name}  ·  Bescheinigung nach § 108 Abs. 3 Satz 1 der Gewerbeordnung`, style: 'muted', fontSize: 7 }, { width: 'auto', text: `Seite ${page} von ${pages}`, style: 'muted', fontSize: 7 }] })

/** The stored slip with the corrections paid in the same run. */
export function slipDocuments(db: Db, clientId: number, month: string, employeeId: number | null = null): (SlipDocument & { id: number; employeeId: number })[] {
  const rows = paidIn(db, clientId, month, month).filter((r) => employeeId === null || r.employeeId === employeeId)
  const year = effective(db, clientId, `${month.slice(0, 4)}-01`, month, employeeId)
  const numbers = new Map(db.all<{ id: number; number: number }>('SELECT id, number FROM employees WHERE clientId = ?', [clientId]).map((e) => [e.id, e.number]))
  // One paper for each run and person: the latest month in front, earlier ones as corrections.
  const main = rows.filter((r) => !rows.some((x) => x.runId === r.runId && x.employeeId === r.employeeId && x.month > r.month))
  return main.map((r) => ({
    id: r.id, employeeId: r.employeeId, slip: r.slip, before: r.before, number: numbers.get(r.employeeId)!, corrections: rows.filter((x) => x.employeeId === r.employeeId && x.runId === r.runId && x.id !== r.id), year: [...(year.get(r.employeeId)?.values() ?? [])],
  }))
}

export async function slipsPdf(client: Client, documents: SlipDocument[], title: string): Promise<Uint8Array> {
  return renderPdf({
    info: { title }, pageMargins: [48, 40, 40, 42], defaultStyle: { fontSize: 8 }, footer: pageFooter(client),
    content: documents.flatMap((d, i) => [...(i ? [{ text: '', pageBreak: 'before' } as Content] : []), ...slipContent(client, d)]),
  })
}

export async function payslipPdf(db: Db, clientId: number, id: number): Promise<{ name: string; bytes: Uint8Array }> {
  const row = db.one<{ employeeId: number; payMonth: string }>("SELECT s.employeeId, s.payMonth FROM payslips s JOIN payRuns r ON r.id = s.runId WHERE s.id = ? AND s.clientId = ? AND r.status = 'locked'", [id, clientId])
  const document = row && slipDocuments(db, clientId, row.payMonth, row.employeeId).find((d) => d.id === id)
  if (!document) throw new AppError('Diese Abrechnung gibt es nicht.', undefined, 404)
  const client = getClient(db, clientId)
  const name = `Entgeltabrechnung ${row.payMonth} ${document.slip.person.lastName}`
  return { name: `${name}.pdf`, bytes: await slipsPdf(client, [document], name) }
}
