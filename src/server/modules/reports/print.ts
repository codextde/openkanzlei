import { endOfMonth, formatDate, formatMonth, today } from '../../../core/dates.ts'
import { formatCents, formatEuro, round } from '../../../core/money.ts'
import type { Bwa, BwaRow } from '../../../core/reports/bwa.ts'
import type { CustomDefinition } from '../../../core/reports/custom.ts'
import { explainBwa } from '../../../core/reports/explain.ts'
import type { Ratio } from '../../../core/reports/ratios.ts'
import { flatten, type Method, type Size, type StatementNode } from '../../../core/reports/statements.ts'
import type { PdfChart } from '../../charts.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { planFor } from '../costing/service.ts'
import { openItems } from '../opos/service.ts'
import type { ReportBook } from './data.ts'
import type { GridColumn, GridRow, Printout, Section } from './render.ts'
import { bwa, cashflow, eur, hgbStatement, lastMonth, ratios } from './service.ts'
import { comparisonOf, groupNote, placeText } from './groups.ts'
import { costChart, moneyChart, planChart, resultChart, turnoverChart } from './figures.ts'
import { schemeFor } from './schemes.ts'
import { customTable, trialBalance, type TrialRow, type TrialSums } from './tables.ts'
import { getTemplate } from './templates.ts'

export const reportKinds = {
  bwa: 'BWA',
  bwaCompare: 'BWA mit Vorjahresvergleich',
  bwaMonths: 'BWA, Entwicklung über das Jahr',
  bwaPlan: 'BWA mit Planvergleich',
  explanation: 'BWA in Worten',
  trial: 'Summen und Salden',
  statement: 'Bilanz und GuV',
  eur: 'Einnahmenüberschussrechnung',
  ratios: 'Kennzahlen',
  industry: 'Branchenvergleich',
  cashflow: 'Kapitalflussrechnung',
  openItems: 'Offene Posten',
  custom: 'Eigener Bericht',
} as const
export type ReportKind = keyof typeof reportKinds

export interface PrintOptions {
  /** null: the whole year. */
  month?: string | null
  /** Report date of the balance sheet. */
  to?: string
  method?: Method
  size?: Size
  grossResult?: boolean
  book?: ReportBook
  /** Accounts below every row. */
  proof?: boolean
  /** Trial balance: customers and suppliers too. */
  people?: boolean
  withoutClosing?: boolean
  cost1?: string
  templateId?: number
  /** Key of a BWA scheme; the one of the client when missing. */
  scheme?: string
  /** Charts below the table; on unless switched off. */
  charts?: boolean
}

type Printer = (db: Db, client: Client, fy: FiscalYear, o: PrintOptions) => Printout

/** The day a report ends: the chosen date, the end of the month, or the year. */
export const reportDay = (fy: FiscalYear, o: Pick<PrintOptions, 'to' | 'month'>): string => {
  const day = o.to ?? (o.month ? endOfMonth(`${o.month}-01`) : fy.end)
  return day > fy.end ? fy.end : day
}

const visible = (rows: BwaRow[], plan: Record<string, Record<string, number>> = {}) => rows.filter((r) => r.sum || r.heading || r.accounts.length > 0 || Object.values(plan[r.id] ?? {}).some(Boolean))
const deviation = (a: number, b: number) => (b === 0 ? null : round(((a - b) / Math.abs(b)) * 100, 1))
const accountRows = (r: BwaRow, cells: (a: BwaRow['accounts'][number]) => GridRow['cells'], proof?: boolean): GridRow[] => (proof ? r.accounts.map((a) => ({ look: 'account' as const, depth: 1, cells: [`${a.nr} ${a.name}`, ...cells(a)] })) : [])

function bwaHead(b: Bwa, fy: FiscalYear, o: PrintOptions): string {
  return `${formatMonth(b.month)}, Wirtschaftsjahr ${fy.name}${o.cost1 ? `, Kostenstelle ${o.cost1}` : ''}${o.withoutClosing ? ', ohne Abschlussbuchungen' : ''}`
}
const drawn = (o: PrintOptions, charts: () => PdfChart[]) => (o.charts === false || o.cost1 ? undefined : charts())
const loadBwa = (db: Db, client: Client, fy: FiscalYear, o: PrintOptions) => bwa(db, client.id, fy, { month: o.month ?? undefined, withoutClosing: o.withoutClosing, cost1: o.cost1 || undefined })
/** The table in the rows chosen for the client; charts and words keep the standard rows. */
function chosenBwa(db: Db, client: Client, fy: FiscalYear, o: PrintOptions): Bwa {
  const { scheme } = schemeFor(db, client, o.scheme)
  return bwa(db, client.id, fy, { month: o.month ?? undefined, withoutClosing: o.withoutClosing, cost1: o.cost1 || undefined, scheme })
}
const gapNote = (t: Bwa): Section[] => (t.gap === 0 ? [] : [{ text: [`Dieser Aufbau weicht um ${formatEuro(t.gap)} vom Ergebnis der Buchführung ab${t.unassigned.length ? `. Ohne Zeile: ${t.unassigned.map((a) => `${a.nr} ${a.name}`).join(', ')}` : ''}.`] }])
const lookOf = (r: BwaRow): GridRow['look'] => (r.sum ? 'sum' : r.heading ? 'heading' : 'plain')

const standard: Printer = (db, client, fy, o) => {
  const b = loadBwa(db, client, fy, o)
  const table = chosenBwa(db, client, fy, o)
  const percent = (label: string): GridColumn => ({ label, type: 'percent', width: 30 })
  return {
    title: reportKinds.bwa, subtitle: bwaHead(b, fy, o),
    sections: [{
      columns: [{ label: 'Bezeichnung', width: '*' }, { label: formatMonth(b.month), type: 'money' }, percent('% Leist.'), percent('% Kost.'), percent('% Pers.'), { label: `Jahr bis ${b.month.slice(5)}/${b.month.slice(0, 4)}`, type: 'money' }, percent('% Leist.'), percent('% Kost.'), percent('% Pers.')],
      rows: visible(table.rows).flatMap((r): GridRow[] => [
        { look: lookOf(r), cells: r.heading ? [r.label] : [r.label, r.month, r.share.month.output, r.share.month.costs, r.share.month.personnel, r.cumulated, r.share.cumulated.output, r.share.cumulated.costs, r.share.cumulated.personnel] },
        ...accountRows(r, (a) => [a.month, null, null, null, a.cumulated], o.proof),
      ]),
      charts: drawn(o, () => [turnoverChart(b), resultChart(b)]),
    }, ...gapNote(table)],
  }
}

const compare: Printer = (db, client, fy, o) => {
  const b = loadBwa(db, client, fy, o)
  const table = chosenBwa(db, client, fy, o)
  const cells = (r: Pick<BwaRow, 'month' | 'previousMonth' | 'cumulated' | 'previousCumulated'>) => [r.month, r.previousMonth, r.month - r.previousMonth, deviation(r.month, r.previousMonth), r.cumulated, r.previousCumulated, r.cumulated - r.previousCumulated, deviation(r.cumulated, r.previousCumulated)]
  return {
    title: reportKinds.bwaCompare, subtitle: bwaHead(b, fy, o),
    sections: [{
      columns: [{ label: 'Bezeichnung', width: '*' }, { label: 'Monat', type: 'money' }, { label: 'Vorjahr', type: 'money' }, { label: 'Abweichung', type: 'money' }, { label: '%', type: 'percent', width: 28 }, { label: 'Jahr bis Monat', type: 'money' }, { label: 'Vorjahr', type: 'money' }, { label: 'Abweichung', type: 'money' }, { label: '%', type: 'percent', width: 28 }],
      rows: visible(table.rows).flatMap((r): GridRow[] => [{ look: lookOf(r), cells: r.heading ? [r.label] : [r.label, ...cells(r)] }, ...accountRows(r, cells, o.proof)]),
      charts: drawn(o, () => [turnoverChart(b), costChart(b)]),
    }, ...gapNote(table)],
  }
}

const development: Printer = (db, client, fy, o) => {
  const b = loadBwa(db, client, fy, o)
  const table = chosenBwa(db, client, fy, o)
  const index = b.months.indexOf(b.month)
  const cells = (r: Pick<BwaRow, 'months' | 'cumulated'>) => [...r.months.map((v, i) => (i <= index ? v : null)), r.cumulated]
  return {
    title: reportKinds.bwaMonths, subtitle: `${bwaHead(b, fy, o)}, in Euro`, landscape: true,
    sections: [{
      columns: [{ label: 'Bezeichnung', width: '*' }, ...b.months.map((m): GridColumn => ({ label: formatMonth(m).slice(0, 3), type: 'whole' })), { label: 'Summe', type: 'whole' }],
      rows: visible(table.rows).flatMap((r): GridRow[] => [{ look: lookOf(r), cells: r.heading ? [r.label] : [r.label, ...cells(r)] }, ...accountRows(r, cells, o.proof)]),
      charts: drawn(o, () => [resultChart(b), moneyChart(db, client, fy, b)]),
    }, ...gapNote(table)],
  }
}

const againstPlan: Printer = (db, client, fy, o) => {
  const b = loadBwa(db, client, fy, o)
  const plan = planFor(db, client.id, fy.id)
  if (Object.keys(plan).length === 0) throw new AppError(`Für ${fy.name} gibt es keine aktive Planung.`)
  const index = b.months.indexOf(b.month)
  const planned = (id: string, months: string[]) => months.reduce((n, m) => n + (plan[id]?.[m] ?? 0), 0)
  return {
    title: reportKinds.bwaPlan, subtitle: bwaHead(b, fy, o),
    sections: [{
      columns: [{ label: 'Bezeichnung', width: '*' }, { label: 'Monat', type: 'money' }, { label: 'Plan', type: 'money' }, { label: 'Abweichung', type: 'money' }, { label: '%', type: 'percent', width: 28 }, { label: 'Jahr bis Monat', type: 'money' }, { label: 'Plan', type: 'money' }, { label: 'Abweichung', type: 'money' }, { label: '%', type: 'percent', width: 28 }],
      rows: visible(b.rows, plan).map((r): GridRow => {
        const [month, year] = [planned(r.id, [b.month]), planned(r.id, b.months.slice(0, index + 1))]
        return { look: r.sum ? 'sum' : 'plain', cells: [r.label, r.month, month, r.month - month, deviation(r.month, month), r.cumulated, year, r.cumulated - year, deviation(r.cumulated, year)] }
      }),
      charts: drawn(o, () => [planChart(b, plan, 'umsatz', 'Umsatz und Plan je Monat'), planChart(b, plan)]),
    }],
  }
}

const inWords: Printer = (db, client, fy, o) => {
  const b = loadBwa(db, client, fy, o)
  const part = (key: 'month' | 'cumulated', heading: string): Section => {
    const { title, points } = explainBwa(b, key)
    return { heading, text: [title, ...points.map((p) => `•  ${p.text}`)] }
  }
  return { title: reportKinds.explanation, subtitle: bwaHead(b, fy, o), sections: [part('month', formatMonth(b.month)), part('cumulated', 'Das Jahr bis hierher')] }
}

const trial: Printer = (db, client, fy, o) => {
  const month = o.month === undefined ? lastMonth(db, fy) : o.month
  const t = trialBalance(db, client, fy, month)
  const money = (label: string): GridColumn => ({ label, type: 'money' })
  const columns = [{ label: 'Konto' }, { label: 'Bezeichnung', width: '*' as const }, money('EB-Wert Soll'), money('EB-Wert Haben'), ...(month ? [money('Soll Monat'), money('Haben Monat')] : []), money('Soll Jahr'), money('Haben Jahr'), money('Saldo Soll'), money('Saldo Haben')]
  const blank = (n: number) => (n === 0 ? null : n)
  const line = (r: TrialRow): GridRow => ({ cells: [r.nr, r.name, blank(Math.max(0, r.opening)), blank(Math.max(0, -r.opening)), ...(month ? [blank(r.debit), blank(r.credit)] : []), blank(r.yearDebit), blank(r.yearCredit), blank(Math.max(0, r.balance)), blank(Math.max(0, -r.balance))] })
  const total = (s: TrialSums): GridRow => ({ look: 'sum', cells: ['', 'Summe', s.openingDebit, s.openingCredit, ...(month ? [s.debit, s.credit] : []), s.yearDebit, s.yearCredit, s.balanceDebit, s.balanceCredit] })
  const part = (heading: string, rows: TrialRow[], s: TrialSums, newPage = false): Section[] => (rows.length ? [{ heading, columns, rows: [...rows.map(line), total(s)], newPage }] : [])
  return {
    title: reportKinds.trial, subtitle: month ? `${formatMonth(month)}, Wirtschaftsjahr ${fy.name}` : `Wirtschaftsjahr ${fy.name}`, landscape: true,
    sections: [...part('Sachkonten', t.ledger, t.sums.ledger), ...(o.people === false ? [] : [...part('Debitoren', t.customers, t.sums.customers, true), ...part('Kreditoren', t.suppliers, t.sums.suppliers, true)])],
  }
}

const statement: Printer = (db, client, fy, o) => {
  const s = hgbStatement(db, client.id, fy, { to: reportDay(fy, o), method: o.method, size: o.size, grossResult: o.grossResult, book: o.book })
  const rows = (nodes: StatementNode[]): GridRow[] => flatten(nodes, o.proof).map((r) =>
    r.kind === 'account'
      ? { look: 'account', depth: r.depth, cells: [`${r.account!.nr} ${r.account!.name}${r.account!.members ? ` (${r.account!.members.length})` : ''}`, r.account!.amount, r.account!.previous] }
      : { look: r.node.sum && r.depth === 0 ? 'sum' : r.depth === 0 ? 'heading' : 'plain', depth: r.depth, cells: [[r.node.no, r.node.label].filter(Boolean).join(' '), r.node.amount, r.node.previous] })
  const columns = (now: string, before: string | null): GridColumn[] => [{ label: 'EUR', width: '*' }, { label: now, type: 'money', width: 80 }, { label: before ?? 'Vorjahr', type: 'money', width: 80 }]
  const balance = columns(formatDate(s.to), s.previousTo && formatDate(s.previousTo))
  const result = columns(`bis ${formatDate(s.to)}`, s.previousProfitTo && `bis ${formatDate(s.previousProfitTo)}`)
  return {
    title: s.to === fy.end ? 'Bilanz und Gewinn- und Verlustrechnung' : 'Zwischenabschluss', subtitle: `zum ${formatDate(s.to)}, ${s.to < fy.end ? 'aus der laufenden Buchführung' : 'vorläufig, aus der Buchführung entwickelt'}`,
    sections: [
      { heading: 'Aktiva', columns: balance, rows: [...rows(s.aktiva), { look: 'sum', cells: ['Summe Aktiva', s.total.aktiva, s.total.previousAktiva] }] },
      { heading: 'Passiva', newPage: true, columns: balance, rows: [...rows(s.passiva), { look: 'sum', cells: ['Summe Passiva', s.total.passiva, s.total.previousPassiva] }] },
      ...(s.difference || s.previousDifference ? [{ heading: 'Differenz', columns: balance, rows: [...s.unassigned.map((a): GridRow => ({ cells: [`${a.nr} ${a.name}`, -a.amount, -a.previous] })), { look: 'sum' as const, cells: ['Aktiva minus Passiva', s.difference, s.previousDifference] }] }] : []),
      { heading: `Gewinn- und Verlustrechnung (${s.method === 'gkv' ? 'Gesamtkostenverfahren' : 'Umsatzkostenverfahren'})`, newPage: true, columns: result, rows: rows(s.guv) },
      ...(s.terms.length ? [{ heading: 'Restlaufzeiten der Verbindlichkeiten (§ 268 Abs. 5 HGB)', columns: [{ label: '', width: '*' as const }, ...['Gesamt', 'bis 1 Jahr', 'über 1 Jahr', 'davon über 5 Jahre'].map((label): GridColumn => ({ label, type: 'money' }))], rows: s.terms.map((t): GridRow => ({ cells: [t.label, t.total, t.short, t.long, t.over5] })) }] : []),
      ...(s.notes.length || s.opening === 'carried' ? [{ heading: 'Hinweise', text: [...s.notes, ...(s.opening === 'carried' ? ['Die Eröffnungsbilanz ist noch nicht gebucht. Gerechnet ist mit den Endbeständen des Vorjahres.'] : [])] }] : []),
    ],
  }
}

const cashBasis: Printer = (db, client, fy, o) => {
  const e = eur(db, client.id, fy)
  const before = (id: string) => e.previous?.lines.find((l) => l.id === id)
  const lines = [...e.lines, ...(e.previous?.lines.filter((l) => !e.lines.some((x) => x.id === l.id)).map((l) => ({ ...l, amount: 0, accounts: [] })) ?? [])].sort((a, b) => (a.line ?? 999) - (b.line ?? 999))
  const part = (type: string): GridRow[] => lines.filter((l) => l.type === type).flatMap((l) => [
    { depth: 0, cells: [l.line, l.kz, l.deductible ? l.label : `${l.label} (nicht in der Summe)`, l.amount, before(l.id)?.amount ?? 0] },
    ...(o.proof ? l.accounts.map((a): GridRow => ({ look: 'account', depth: 1, cells: ['', '', `${a.nr} ${a.name}`, a.amount, before(l.id)?.accounts.find((x) => x.nr === a.nr)?.amount ?? null] })) : []),
  ])
  return {
    title: reportKinds.eur, subtitle: `${fy.name}, Zeilen der Anlage EÜR ${e.formYear}, § 4 Abs. 3 EStG`,
    sections: [{
      columns: [{ label: 'Zeile', type: 'number', width: 28 }, { label: 'Kz', width: 26 }, { label: 'Bezeichnung', width: '*' }, { label: fy.name, type: 'money', width: 72 }, { label: 'Vorjahr', type: 'money', width: 72 }],
      rows: [
        { look: 'heading', cells: ['', '', 'Betriebseinnahmen'] }, ...part('income'), { look: 'sum', cells: ['', '', 'Summe der Betriebseinnahmen', e.income, e.previous?.income ?? 0] },
        { look: 'heading', cells: ['', '', 'Betriebsausgaben'] }, ...part('expense'), { look: 'sum', cells: ['', '', 'Summe der Betriebsausgaben', e.expenses, e.previous?.expenses ?? 0] },
        { look: 'sum', cells: ['', '', e.profit < 0 ? 'Verlust' : 'Gewinn', e.profit, e.previous?.profit ?? 0] },
        ...(lines.some((l) => l.type === 'info') ? [{ look: 'heading' as const, cells: ['', '', 'Entnahmen und Einlagen'] }, ...part('info')] : []),
      ],
    }, ...(e.notes.length || e.unpaid.count ? [{ heading: 'Hinweise', text: [...(e.unpaid.count ? [`${e.unpaid.count} Rechnungen über ${formatEuro(e.unpaid.amount)} waren am Jahresende nicht bezahlt und sind nicht enthalten.`] : []), ...e.notes] }] : [])],
  }
}

export const ratioText = (value: number | null, unit: Ratio['unit']): string => {
  if (value === null) return '–'
  if (unit === 'money') return `${formatCents(value)} €`
  const digits = unit === 'factor' ? 2 : unit === 'days' ? 0 : 1
  return `${value.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits })}${unit === 'percent' ? ' %' : unit === 'days' ? ' Tage' : ''}`
}
const keyFigures: Printer = (db, client, fy, o) => {
  const r = ratios(db, client.id, fy, { month: o.month ?? undefined })
  const names = [...new Set(r.ratios.map((x) => x.group))]
  return {
    title: reportKinds.ratios, subtitle: `Stand ${formatMonth(r.month)}, Wirtschaftsjahr ${fy.name}`,
    sections: names.map((name): Section => ({
      heading: name,
      columns: [{ label: 'Kennzahl', width: 130 }, { label: 'Wert', type: 'number', width: 78 }, { label: 'Vorjahr', type: 'number', width: 78 }, { label: 'Formel', width: '*' }],
      rows: r.ratios.filter((x) => x.group === name).map((x): GridRow => ({ cells: [x.label, ratioText(x.value, x.unit), ratioText(x.previous, x.unit), x.formula] })),
    })),
  }
}

const besideOthers: Printer = (db, client, fy, o) => {
  const { group, month, rows } = comparisonOf(db, client, fy, { month: o.month ?? undefined })
  if (!group) throw new AppError('Für diesen Mandanten ist keine Vergleichsgruppe gewählt.')
  if (!rows.length) throw new AppError(`In der Gruppe „${group.name}“ haben weniger als fünf Mandanten Zahlen bis ${formatMonth(month)}.`)
  return {
    title: reportKinds.industry, subtitle: `${formatMonth(month)}, seit Beginn des Wirtschaftsjahres ${fy.name}`,
    sections: [{
      columns: [{ label: 'Kennzahl', width: '*' }, ...[client.name.length > 14 ? 'Ihr Wert' : client.name, 'Unteres Viertel', 'Mitte', 'Oberes Viertel'].map((label): GridColumn => ({ label, type: 'number', width: 58 })), { label: 'Einordnung', width: 100 }],
      rows: rows.map((r): GridRow => ({ cells: [r.label, ...[r.value, r.low, r.mid, r.high].map((v) => ratioText(v, r.unit)), placeText(r)] })),
    }, { text: [`${groupNote(group)}.`, 'Unteres Viertel: Bei einem Viertel der Betriebe ist der Wert kleiner. Oberes Viertel: Bei einem Viertel ist er größer.'] }],
  }
}

const cash: Printer = (db, client, fy, o) => {
  const c = cashflow(db, client.id, fy, { to: reportDay(fy, o) })
  const flow = (label: string, rows: { label: string; amount: number }[]): GridRow[] => [{ look: 'heading', cells: [label] }, ...rows.map((r): GridRow => ({ depth: 1, cells: [r.label, r.amount] })), { look: 'sum', cells: ['Summe', rows.reduce((n, r) => n + r.amount, 0)] }]
  return {
    title: reportKinds.cashflow, subtitle: `${formatDate(fy.start)} bis ${formatDate(c.to)}, nach DRS 21, indirekte Methode`,
    sections: [
      { columns: [{ label: 'EUR', width: '*' }, { label: `bis ${formatDate(c.to)}`, type: 'money', width: 84 }, { label: c.previousTo ? `bis ${formatDate(c.previousTo)}` : 'Vorjahr', type: 'money', width: 84 }], rows: c.rows.flatMap((r): GridRow[] => [{ look: r.sum ? 'sum' : 'plain', cells: [r.label, r.amount, r.previous] }, ...(o.proof ? r.accounts.map((a): GridRow => ({ look: 'account', depth: 1, cells: [`${a.nr} ${a.name}`, a.amount] })) : [])]) },
      { heading: 'Bewegungsbilanz', newPage: true, columns: [{ label: 'EUR', width: '*' }, { label: 'Betrag', type: 'money', width: 84 }], rows: [...flow('Mittelverwendung', c.uses), ...flow('Mittelherkunft', c.sources)] },
    ],
  }
}

const unsettled: Printer = (db, client, fy, o) => {
  const end = reportDay(fy, { month: o.month ?? null, to: o.to })
  const asOf = end > today() ? today() : end
  const list = (kind: 'customer' | 'supplier') => openItems(db, client.id, { kind, asOf })
  const part = (heading: string, items: ReturnType<typeof list>): Section => ({
    heading, columns: [{ label: 'Konto' }, { label: 'Name', width: '*' }, { label: 'Beleg' }, { label: 'Datum' }, { label: 'Fällig' }, { label: 'Betrag', type: 'money' }, { label: 'Offen', type: 'money' }],
    rows: [...items.map((i): GridRow => ({ cells: [i.account, i.name, i.doc1, formatDate(i.date), formatDate(i.dueDate), i.amount, i.open] })), { look: 'sum', cells: ['', 'Summe', '', '', '', null, items.reduce((n, i) => n + i.open, 0)] }],
  })
  return { title: reportKinds.openItems, subtitle: `Stand ${formatDate(asOf)}`, sections: [part('Forderungen', list('customer')), part('Verbindlichkeiten', list('supplier'))] }
}

export function customPrintout(db: Db, client: Client, fy: FiscalYear, month: string, name: string, definition: CustomDefinition, proof = false): Printout {
  const t = customTable(db, client, fy, month, definition)
  const wide = t.columns.length > 6
  return {
    title: name, subtitle: `${formatMonth(month)}, Wirtschaftsjahr ${fy.name}`, landscape: wide,
    sections: [{
      columns: [{ label: 'Bezeichnung', width: '*' }, ...t.columns.map((c): GridColumn => ({ label: c.label, type: c.unit === 'percent' ? 'percent' : t.columns.length > 10 ? 'whole' : 'money' }))],
      rows: t.rows.flatMap((r): GridRow[] => [
        { look: r.kind === 'sum' ? 'sum' : r.kind === 'heading' ? 'heading' : 'plain', cells: [r.label, ...(r.kind === 'percent' ? r.values.map((v) => (v === null ? null : `${v.toLocaleString('de-DE', { minimumFractionDigits: 1 })} %`)) : r.values)] },
        ...(proof ? r.accounts.map((a): GridRow => ({ look: 'account', depth: 1, cells: [`${a.nr} ${a.name}`, ...a.values] })) : []),
      ]),
    }],
  }
}
const own: Printer = (db, client, fy, o) => {
  if (!o.templateId) throw new AppError('Welcher Bericht soll es sein?')
  const t = getTemplate(db, client, o.templateId)
  return customPrintout(db, client, fy, o.month ?? lastMonth(db, fy), t.name, t.definition, o.proof)
}

const printers: Record<ReportKind, Printer> = {
  bwa: standard, bwaCompare: compare, bwaMonths: development, bwaPlan: againstPlan, explanation: inWords, trial, statement, eur: cashBasis, ratios: keyFigures, industry: besideOthers, cashflow: cash, openItems: unsettled, custom: own,
}
export const printReport = (db: Db, client: Client, fy: FiscalYear, kind: ReportKind, options: PrintOptions = {}): Printout => printers[kind](db, client, fy, options)
