import type { TableCell } from 'pdfmake/interfaces'
import { z } from 'zod'
import { addMonths, endOfMonth, formatDate, formatMonth, type IsoDate, today } from '../../../core/dates.ts'
import { type Cents, formatEuro } from '../../../core/money.ts'
import { boards, seaFunds, seaInsurances, seaJobs, seaLicences, seaPositions, seaShips } from '../../../core/payroll/sea.ts'
import { yearParams } from '../../../core/payroll/params.ts'
import type { TimeCredit } from '../../../core/payroll/record.ts'
import type { Slip } from '../../../core/payroll/slip.ts'
import { creditPhase, type CreditRow, creditRows, timeCreditState } from '../../../core/payroll/timeCredit.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, type Module, zCents, zId, zMonth } from '../../module.ts'
import { moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { effective } from './effective.ts'
import { clientOf, file, month as monthOf } from './files.ts'
import { lastLocked, nameOf } from './run.ts'
import { addMovement, employee, employees } from './service.ts'

export interface CreditCase {
  id: number
  number: number
  name: string
  agreement: TimeCredit
  phase: 'work' | 'leave' | null
  rows: CreditRow[]
  credit: Cents
  employer: Cents
  room: { health: Cents; unemployment: Cents; pension: Cents }
  /** Above the monthly Bezugsgröße and without protection (§ 7e Abs. 1 SGB IV). */
  unsecured: boolean
  /** Next yearly statement (§ 7d Abs. 2 SGB IV). */
  statementDue: IsoDate
}
export function creditCases(db: Db, c: Client, month: string, employeeId: number | null = null): CreditCase[] {
  const last = endOfMonth(`${month}-01`)
  const people = employees(db, c.id, { who: 'all', date: last }).flatMap((e) => (e.timeCredit && e.timeCredit.start <= last && (employeeId === null || e.id === employeeId) ? [{ e, agreement: e.timeCredit }] : []))
  if (!people.length) return []
  const slips = effective(db, c.id, people.map((p) => p.agreement.start.slice(0, 7)).sort()[0]!, month, employeeId)
  return people.map(({ e, agreement }) => {
    const list = [...(slips.get(e.id) ?? new Map<string, Slip>())].flatMap(([m, s]) => (s.timeCredit ? [{ month: m, pay: s.timeCredit }] : []))
    const rows = creditRows(list, agreement.carried)
    const { credit, ...room } = timeCreditState(list, agreement.carried)
    const employer = rows.at(-1)?.employer ?? 0
    const limit = yearParams(Math.min(2027, Math.max(2025, Number(month.slice(0, 4))))).grenzen.bezugsgroesseMonat
    return { id: e.id, number: e.number, name: nameOf(e), agreement, phase: creditPhase(e, month), rows, credit, employer, room, unsecured: credit + employer > limit && !agreement.security, statementDue: addMonths(agreement.shown ?? agreement.start, 12) }
  }).filter((r) => r.credit > 0 || r.phase !== null)
}

const labels: [keyof CreditCase['room'], string][] = [['health', 'Kranken- und Pflegeversicherung'], ['unemployment', 'Arbeitslosenversicherung'], ['pension', 'Rentenversicherung']]
function accountPdf(db: Db, c: Client, r: CreditCase, m: string): Promise<Uint8Array> {
  const p = r.agreement
  const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
  const facts = (rows: [string, TableCell][]) => ({ layout: plainTable, margin: [0, 0, 0, 12] as [number, number, number, number], table: { widths: [230, '*'], body: rows.map(([label, value]) => [{ text: label, style: 'muted' } as TableCell, value]) } })
  return reportPdf(db, c, {
    title: 'Wertguthaben', subtitle: `${r.name}, Personalnummer ${r.number}, Stand ${formatMonth(m)}`,
    content: [
      facts([
        ['Vereinbarung seit', formatDate(p.start)], ['Freistellung', p.leave ? `${formatDate(p.leave)} bis ${p.end ? formatDate(p.end) : 'offen'}` : 'Noch nicht vereinbart'],
        ...(p.carried ? [['Übernommenes Guthaben', formatEuro(p.carried.credit)] as [string, TableCell]] : []),
        ['Guthaben aus Arbeitsentgelt', { text: formatEuro(r.credit), bold: true }], ['Anteil des Arbeitgebers an den Beiträgen darauf', formatEuro(r.employer)], ['Wertguthaben zusammen (§ 7d Abs. 1 SGB IV)', formatEuro(r.credit + r.employer)],
        ['Sicherung gegen Insolvenz (§ 7e SGB IV)', p.security ?? 'Nicht eingetragen'],
      ]),
      { fontSize: 8, layout: plainTable, margin: [0, 0, 0, 12], table: { headerRows: 1, widths: ['*', 70, 70, 70, 70, 70], body: [
        [th('Monat'), ...['Einstellung', 'Freistellung', 'Auszahlung', 'Guthaben', 'Anteil Arbeitgeber'].map((t) => th(t, true))],
        ...r.rows.map((x): TableCell[] => [formatMonth(x.month), moneyCell(x.saved || null), moneyCell(x.used || null), moneyCell(x.paidOut || null), moneyCell(x.balance), moneyCell(x.employer)]),
      ] } },
      { text: 'Beiträge, wenn das Guthaben nicht für eine Freistellung verwendet wird', bold: true, margin: [0, 0, 0, 4] },
      facts(labels.map(([k, label]) => [`${label}, höchstens aus`, formatEuro(Math.min(r.credit, r.room[k]))])),
      { text: 'Die Grenzen sind der Unterschied zwischen Beitragsbemessungsgrenze und beitragspflichtigem Entgelt in den Monaten mit Arbeitsleistung (SV-Luft, § 23b Abs. 2a SGB IV). Der Arbeitgeber teilt das Wertguthaben einmal im Jahr in Textform mit (§ 7d Abs. 2 SGB IV).', style: 'muted', fontSize: 8 },
    ],
  })
}

export const timeCreditApi = {
  /** Keys and average pay of seafarers for the form of the employee. */
  seaKeys: client('lohn:read', {}, () => ({
    jobs: seaJobs as Record<string, string>, insurances: seaInsurances as Record<string, string>, ships: seaShips as Record<string, string>, licences: seaLicences as Record<string, string>, boards, funds: seaFunds, positions: seaPositions(Number(today().slice(0, 4))),
  })),
  credits: client('lohn:read', { month: zMonth }, (c, { month }) => creditCases(c.db, c.client, month).map(({ rows, ...r }) => ({ ...r, last: rows.at(-1)?.month ?? null }))),
  /** The credit is not used for a leave: it is paid out with contributions up to the room it has. */
  payCredit: client('lohn:write', { employeeId: zId, month: zMonth, amount: zCents.positive(), text: z.string().trim().max(100).default('') }, (c, i) => {
    const e = employee(c.db, c.clientId, i.employeeId, endOfMonth(`${i.month}-01`))
    const last = lastLocked(c.db, c.clientId)
    if (last && i.month <= last) throw new AppError('Dieser Monat ist schon festgeschrieben. Bitte den Monat der nächsten Abrechnung wählen.', 'month')
    const known = creditCases(c.db, c.client, last ?? i.month, i.employeeId)[0]
    const ref = `credit:${i.employeeId}:${i.month}`
    // Payouts of other months that are not paid yet take from the same credit.
    const waiting = c.db.value<number>("SELECT COALESCE(SUM(amount), 0) FROM payMovements WHERE employeeId = ? AND nr IN ('6062', '6063') AND month > ? AND ref IS NOT ?", [i.employeeId, last ?? '', ref])!
    if (!e.timeCredit || !known || i.amount + waiting > known.credit + e.timeCredit.saving) throw new AppError('So viel Guthaben ist nicht da.', 'amount')
    addMovement(c.db, c.clientId, { employeeId: i.employeeId, month: i.month, nr: '6063', amount: i.amount, text: i.text || null, ref, userId: c.user.id })
    c.audit('payCredit', 'employee', i.employeeId, { month: i.month, amount: i.amount })
  }),
}

export const timeCreditRoutes: NonNullable<Module['routes']> = {
  'GET /payroll/:clientId/time-credit/:id': async (c) => {
    const cl = clientOf(c)
    const m = monthOf(c)
    const r = creditCases(c.db, cl, m, Number(c.params.id) || 0)[0]
    if (!r) throw new AppError('Für diesen Mitarbeiter ist kein Wertguthaben eingetragen.', undefined, 404)
    return file(await accountPdf(c.db, cl, r, m), `Wertguthaben ${m} ${r.name}.pdf`)
  },
}
