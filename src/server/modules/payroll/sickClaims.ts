import type { Content, TableCell } from 'pdfmake/interfaces'
import { endOfMonth, formatDate, formatMonth, today } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import { insurerName } from '../../../core/payroll/params.ts'
import { type Db } from '../../db.ts'
import { AppError, type Client, type Module, type RouteCtx } from '../../module.ts'
import { ink, moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { type SheetColumn, xlsx } from '../../xlsx.ts'
import { effective } from './effective.ts'
import { clientOf, file, month, sheet } from './files.ts'
import { nameOf } from './run.ts'
import { absences, employees } from './service.ts'
import { payrollSettings } from './settings.ts'

/** Sick pay the employer has paid for a health insurer at the level of Kurzarbeitergeld (§ 47b Abs. 4 SGB V), one list for each month and insurer. */
export interface SickClaim {
  month: string
  insurer: string
  name: string
  total: Cents
  people: { name: string; svNumber: string | null; hours: number; sickHours: number; days: string | null; from: string; to: string; target: Cents; actual: Cents; amount: Cents }[]
}

export function sickClaims(db: Db, client: Client, year: number): SickClaim[] {
  const lists = new Map<string, SickClaim>()
  const staff = new Map(employees(db, client.id, { who: 'active', date: `${year}-12-31` }).map((e) => [e.id, e]))
  for (const [id, slips] of effective(db, client.id, `${year}-01`, `${year}-12`)) {
    const e = staff.get(id)
    for (const [m, slip] of slips) {
      const own = slip.lines.filter((l) => l.nr === '6002')
      const amount = own.reduce((n, l) => n + l.amount, 0)
      if (!e || !amount) continue
      const [first, last] = [`${m}-01`, endOfMonth(`${m}-01`)]
      const sick = absences(db, client.id, { employeeId: id }).filter((a) => a.kind === 'sick' && a.start <= last && a.end >= first)
      const insurer = slip.person.insurer ?? ''
      const key = `${m}:${insurer}`
      const list = lists.get(key) ?? { month: m, insurer, name: insurerName(insurer), total: 0, people: [] }
      lists.set(key, list)
      const hours = (nr: RegExp) => slip.lines.reduce((n, l) => (nr.test(l.nr) ? n + (l.quantity ?? 0) : n), 0)
      list.total += amount
      list.people.push({
        name: nameOf(e), svNumber: slip.person.svNumber, hours: hours(/^600[016]$/), sickHours: hours(/^6002$/), days: own.map((l) => l.text).filter(Boolean).join(', ') || null,
        from: sick[0] && sick[0].start > first ? sick[0].start : first, to: sick.at(-1) && sick.at(-1)!.end < last ? sick.at(-1)!.end : last,
        target: own[0]!.shortTime?.target ?? 0, actual: own[0]!.shortTime?.actual ?? 0, amount,
      })
    }
  }
  return [...lists.values()].sort((a, b) => b.month.localeCompare(a.month) || a.name.localeCompare(b.name, 'de'))
}

const number = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })
const columns: { label: string; width: number | '*'; type: SheetColumn['type']; value: (p: SickClaim['people'][number]) => string | number | null }[] = [
  { label: 'Name, Vorname', width: '*', type: 'text', value: (p) => p.name },
  { label: 'Rentenversicherungsnummer', width: 90, type: 'text', value: (p) => p.svNumber },
  { label: 'Stunden Kug', width: 42, type: 'number', value: (p) => p.hours },
  { label: 'Stunden Krankengeld', width: 52, type: 'number', value: (p) => p.sickHours },
  { label: 'Stunden insgesamt', width: 52, type: 'number', value: (p) => p.hours + p.sickHours },
  { label: 'Tage mit Kurzarbeit', width: 90, type: 'text', value: (p) => p.days },
  { label: 'Arbeitsunfähig im Monat', width: 72, type: 'text', value: (p) => `${formatDate(p.from)} bis ${formatDate(p.to)}` },
  { label: 'Soll-Entgelt', width: 60, type: 'money', value: (p) => p.target },
  { label: 'Ist-Entgelt', width: 60, type: 'money', value: (p) => p.actual },
  { label: 'Gezahltes Krankengeld', width: 66, type: 'money', value: (p) => p.amount },
]

function listPdf(db: Db, client: Client, c: SickClaim): Promise<Uint8Array> {
  const facts: [string, string][] = [['Krankenkasse', c.name], ['Arbeitgeber', [client.name, client.street, [client.zip, client.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')], ['Betriebsnummer', payrollSettings(client).companyNumber || '–'], ['Beginn des Kug-Zeitraums', formatDate(`${c.month}-01`)], ['Erstattung auf das Konto', client.iban || '–']]
  const line = (label: string): Content => ({ stack: [{ text: '\n\n' }, { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 215, y2: 0, lineWidth: 0.6 }] }, { text: label, style: 'muted', fontSize: 7.5 }] })
  return reportPdf(db, client, {
    title: 'Krankengeld in Höhe des Kurzarbeitergelds', subtitle: formatMonth(c.month), landscape: true,
    content: [
      { table: { widths: [160, '*'], body: facts.map(([a, b]) => [{ text: a, color: ink.muted }, b]) }, layout: plainTable, margin: [0, 0, 0, 10] },
      { text: `Für ${formatMonth(c.month)} haben wir für die folgenden Versicherten Krankengeld nach § 47b Abs. 4 SGB V berechnet und ausgezahlt. Bitte erstatten Sie uns den Betrag.`, margin: [0, 0, 0, 8] },
      { fontSize: 8, table: { headerRows: 1, widths: columns.map((x) => x.width), body: [
        columns.map((x): TableCell => ({ text: x.label, style: 'th', alignment: x.type === 'text' ? 'left' : 'right' })),
        ...c.people.map((p) => columns.map((x): TableCell => { const v = x.value(p); return x.type === 'money' ? moneyCell(v as number) : { text: typeof v === 'number' ? number(v) : (v ?? ''), alignment: x.type === 'number' ? 'right' : 'left' } })),
        [{ text: 'Summe', bold: true }, ...columns.slice(1, -1).map(() => ''), moneyCell(c.total, { bold: true })],
      ] } },
      { columns: [line('Ort, Datum'), line('Unterschrift und Stempel')], columnGap: 24, unbreakable: true },
      { text: 'Aufbau wie die einheitliche Abrechnungsliste der gesetzlichen Krankenkassen (Rundschreiben 2021/162 vom 26.02.2021). Soll- und Ist-Entgelt sind nicht gerundet.', style: 'muted', fontSize: 7.5, margin: [0, 10, 0, 0] },
    ],
  })
}
const listSheet = (client: Client, c: SickClaim): Uint8Array =>
  xlsx([{ name: 'Krankengeld', title: [`Krankengeld nach § 47b SGB V, ${formatMonth(c.month)}`, `${client.name}, ${c.name}`], columns: columns.map((x) => ({ label: x.label, type: x.type, width: x.type === 'text' ? 26 : 14 })), rows: [...c.people.map((p) => columns.map((x) => x.value(p))), columns.map((_, i) => (i === 0 ? 'Summe' : i === columns.length - 1 ? c.total : null))] }])

export const sickClaimRoutes: NonNullable<Module['routes']> = {
  'GET /payroll/:clientId/sick-claim': (c: RouteCtx) => {
    const client = clientOf(c)
    const m = month(c)
    const claim = sickClaims(c.db, client, Number(m.slice(0, 4))).find((x) => x.month === m && x.insurer === c.url.searchParams.get('insurer'))
    if (!claim) throw new AppError('Für diesen Monat gibt es keine Erstattung.', undefined, 404)
    const name = `Krankengeld Kurzarbeit ${m} ${claim.name} ${today()}`
    return c.url.searchParams.get('format') === 'xlsx' ? sheet(listSheet(client, claim), `${name}.xlsx`) : file(listPdf(c.db, client, claim), `${name}.pdf`)
  },
}
