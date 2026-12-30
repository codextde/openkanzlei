import { z } from 'zod'
import { endOfMonth, formatDate, formatMonth, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { dueBy } from '../../../core/payroll/due.ts'
import { insurerList, insurerName, payrollYears, yearParams } from '../../../core/payroll/params.ts'
import { pensionDuty } from '../../../core/payroll/pension.ts'
import { churches, type EmployeeRecord } from '../../../core/payroll/record.ts'
import { getClient, visibleClients } from '../../access.ts'
import type { Db } from '../../db.ts'
import { client, firm, zDate, zId, zMonth } from '../../module.ts'
import { saveClientSetting } from '../clients/index.ts'
import { placeOf } from '../practice/place.ts'
import { refundDecisions } from './answers.ts'
import { fileWageTax, statementDates, statements, submitStatement, wageTaxReturnOf } from './authorities.ts'
import { lastLocked, nameOf, nextMonth, runs } from './run.ts'
import { levyClaims } from './levies.ts'
import { listNotices, refreshNotices, submitNotice } from './notices.ts'
import { handOver, socialPayments } from './payments.ts'
import { findingsOf } from './peopleApi.ts'
import { changeEmployee, changes, type Employee, employee, employees, recordAt } from './service.ts'
import { payrollSettings, payTo, zSettings } from './settings.ts'
import { claimKind } from './svFiles.ts'
import { accidentProof } from './accidentProof.ts'
import { certificateFiling, certificates, fileCertificates } from './yearEnd.ts'

const zYear = z.number().int().min(2020).max(2100)
const ticket = z.string().trim().max(60).nullable().default(null)

/** What is not settled yet in the values of a year, in plain words. */
function openPoints(year: number): { title: string; text: string }[] {
  if (!payrollYears.includes(year as 2026)) return [{ title: `Werte für ${year}`, text: `Für ${year} sind noch keine Lohnsteuer- und Beitragswerte hinterlegt.` }]
  const p = yearParams(year)
  const list: { title: string; text: string }[] = []
  if (p.pap.status === 'transition') list.push({ title: 'Lohnsteuer', text: `Ab Januar ${year} gilt vorerst der Programmablaufplan ${year - 1} (BMF-Schreiben vom 04.12.2026). Wird der endgültige Plan veröffentlicht, sind die Monate davor zu berichtigen, soweit das wirtschaftlich zumutbar ist (§ 41c EStG).` })
  if (p.sv.pv.status === 'transition') {
    const before = (p.sv.pv as unknown as { vorherigesRecht: { zuschlagKinderlos: number; bbgMonat: number } }).vorherigesRecht
    list.push({ title: 'Pflegeversicherung', text: `Gerechnet wird mit ${String(p.sv.pv.zuschlagKinderlos).replace('.', ',')} % Zuschlag für Kinderlose und ${formatEuro(p.grenzen.pvMonat)} Beitragsgrenze. Das Gesetz dazu war am 28.12.2026 noch nicht verkündet. Bis dahin stehen im Gesetz ${String(before.zuschlagKinderlos).replace('.', ',')} % und ${formatEuro(before.bbgMonat)}.` })
  }
  if (p.ausgleichsabgabe.status === 'open') list.push({ title: 'Ausgleichsabgabe', text: `Die Beträge für ${year} sind noch nicht bekannt gemacht. Angezeigt werden vorläufige Werte.` })
  return list
}
/** Values that change with the new year. */
function newYear(year: number) {
  if (!payrollYears.includes((year + 1) as 2026) || !payrollYears.includes(year as 2026)) return []
  const pairs = [yearParams(year), yearParams(year + 1)] as const
  const rows: [string, (p: (typeof pairs)[number]) => number, 'money' | 'percent'][] = [
    ['Grundfreibetrag', (p) => p.pap.GFB, 'money'], ['Beitragsgrenze Kranken- und Pflegeversicherung, Monat', (p) => p.grenzen.kvMonat, 'money'], ['Beitragsgrenze Renten- und Arbeitslosenversicherung, Monat', (p) => p.grenzen.rvAlvMonat, 'money'],
    ['Versicherungspflichtgrenze, Jahr', (p) => p.grenzen.jaeg, 'money'], ['Durchschnittlicher Zusatzbeitrag', (p) => p.sv.kv.zusatzbeitragDurchschnitt, 'percent'], ['Zuschlag für Kinderlose', (p) => p.sv.pv.zuschlagKinderlos, 'percent'], ['Insolvenzgeldumlage', (p) => p.sv.insolvenzgeldumlage, 'percent'],
    ['Minijob-Grenze, Monat', (p) => p.minijob.grenzeMonat, 'money'], ['Mindestlohn, Stunde', (p) => p.mindestlohn.stunde, 'money'],
  ]
  return rows.map(([label, pick, unit]) => ({ label, unit, now: pick(pairs[0]), next: pick(pairs[1]) }))
}

/** Insurers of last December that get one-time pay of this month (§ 23a Abs. 4 SGB IV). */
const decemberInsurers = (db: Db, clientId: number, month: string): string[] =>
  month.slice(5) > '03' ? [] : db.all<{ id: string }>("SELECT DISTINCT json_extract(l.value, '$.insurer') AS id FROM payslips s JOIN payRuns r ON r.id = s.runId, json_each(s.data, '$.sv.lines') l WHERE s.clientId = ? AND s.payMonth = ? AND r.status = 'locked' AND json_extract(l.value, '$.insurer') IS NOT NULL", [clientId, month]).map((r) => r.id)
/** How many insurers get a statement for the month, and how many have it. */
const statementCount = (db: Db, clientId: number, people: Employee[], month: string) => ({
  sent: db.value<number>('SELECT COUNT(*) FROM payStatements WHERE clientId = ? AND month = ?', [clientId, month]) ?? 0,
  all: new Set([...decemberInsurers(db, clientId, month), ...people.flatMap((e) => (e.personGroup && e.contributionGroup !== '0000' ? [payTo(e)] : e.kind === 'companyPension' && e.pension?.list.some((p) => pensionDuty(e.pension!.cover, p.answer) !== 'none') ? [`${e.insurer}Z`] : []))]).size,
})

const openNotices = (db: Db, clientId: number): number => ['payNotices', 'payPensionNotices'].reduce((n, table) => n + (db.value<number>(`SELECT COUNT(*) FROM ${table} WHERE clientId = ? AND state = 'open'`, [clientId]) ?? 0), 0)

export const officeApi = {
  statements: client('lohn:read', { month: zMonth }, (c, i) => {
    const settings = payrollSettings(c.client)
    return { list: statements(c.db, c.client, i.month), dates: statementDates(i.month), companyNumber: settings.companyNumber, payerNumber: settings.payerNumber, basis: settings.contributions, payments: socialPayments(c.db, c.client, i.month), final: (lastLocked(c.db, c.clientId) ?? '') >= i.month }
  }),
  submitStatement: client('lohn:commit', { month: zMonth, insurer: z.string().max(9), ticket, date: zDate }, (c, i) => {
    c.db.tx(() => submitStatement(c.db, c.client, i.month, i.insurer, { ticket: i.ticket, date: i.date, userId: c.user.id }))
    c.audit('submit', 'payStatement', `${i.month}:${i.insurer}`, { ticket: i.ticket })
  }),
  /** Contributions fall due before the wages are final, so they can go into the payment list on their own. */
  payStatements: client('lohn:commit', { month: zMonth }, (c, i) => {
    const list = socialPayments(c.db, c.client, i.month)
    const runId = c.db.value<number>("SELECT id FROM payRuns WHERE clientId = ? AND month = ? AND status = 'locked' ORDER BY no LIMIT 1", [c.clientId, i.month])
    const result = c.db.tx(() => handOver(c.db, c.client, runId, list, list.map((p) => p.ref), c.user.id))
    c.audit('pay', 'payStatement', i.month, result)
    return result
  }),
  wageTax: client('lohn:read', { month: zMonth }, (c, i) => wageTaxReturnOf(c.db, c.client, i.month, true)),
  fileWageTax: client('lohn:commit', { month: zMonth }, (c, i) => ({ id: fileWageTax(c.db, c.client, i.month, c.user.id) })),
  levyClaims: client('lohn:read', { year: zYear }, (c, i) => {
    const decisions = refundDecisions(c.db, c.clientId)
    const numbers = new Map(decisions.size ? c.db.all<{ id: number; number: number }>('SELECT id, number FROM employees WHERE clientId = ?', [c.clientId]).map((e) => [e.id, e.number]) : [])
    return levyClaims(c.db, c.client, i.year).map((r) => ({ ...r, decision: decisions.get([numbers.get(r.employeeId), claimKind(r), r.month].join(':')) ?? null }))
  }),

  /** Brings the list up to date first: a new employee or a changed insurer may need a notice right away. */
  notices: client('lohn:read', {}, (c) => {
    c.db.tx(() => refreshNotices(c.db, c.client))
    return listNotices(c.db, c.client)
  }),
  submitNotice: client('lohn:commit', { ids: z.array(zId).min(1).max(500), ticket, date: zDate }, (c, i) => {
    c.db.tx(() => i.ids.forEach((id) => submitNotice(c.db, c.client, id, { ticket: i.ticket, date: i.date, userId: c.user.id })))
    c.audit('submit', 'payNotice', i.ids.join(','), { ticket: i.ticket })
  }),

  /** Tax features of everybody taxed by ELStAM, to compare with the list from Mein ELSTER. */
  elstam: client('lohn:read', {}, (c) =>
    employees(c.db, c.clientId, { who: 'paid' }).filter((e) => e.taxMode === 'elstam').map((e) => ({
      id: e.id, number: e.number, name: nameOf(e), birthDate: e.birthDate, taxIdNumber: e.taxIdNumber, mainJob: e.mainJob, taxClass: e.taxClass, factor: e.factor, childAllowance: e.childAllowance, church: e.church ? churches[e.church] : null, allowance: e.allowance, addition: e.addition,
      checked: e.elstamDate, old: !e.elstamDate || e.elstamDate < `${today().slice(0, 7)}-01`,
    })),
  ),
  confirmElstam: client('lohn:write', { ids: z.array(zId).min(1).max(2000), date: zDate }, (c, i) => {
    // The day of the comparison changes no pay, so it goes to the start of the current month without a new calculation.
    const last = lastLocked(c.db, c.clientId)
    const from = last ? `${nextMonth(last)}-01` : i.date
    c.db.tx(() => i.ids.forEach((id) => {
      const e = employee(c.db, c.clientId, id)
      changeEmployee(c.db, c.clientId, id, { elstamDate: i.date }, { validFrom: e.start > from ? e.start : from, note: 'Mit ELStAM-Liste verglichen', userId: c.user.id })
    }))
  }),

  year: client('lohn:read', { year: zYear }, (c, i) => {
    const last = lastLocked(c.db, c.clientId)
    const place = placeOf(c.db, c.clientId)
    const settled = c.db.all<{ data: string }>("SELECT s.data FROM payslips s JOIN payRuns r ON r.id = s.runId WHERE s.clientId = ? AND s.month = ? AND r.status = 'locked'", [c.clientId, `${i.year}-12`])
    return {
      certificates: certificates(c.db, c.client, i.year), filing: certificateFiling(c.db, c.client, i.year), accident: accidentProof(c.db, c.client, i.year),
      settlement: { mode: payrollSettings(c.client).yearSettlement, people: employees(c.db, c.clientId, { date: `${i.year}-12-31`, who: 'paid' }).length, done: settled.filter((s) => { const t = (JSON.parse(s.data) as { tax: { settled?: { wage: number } } }).tax.settled; return Boolean(t && t.wage) }).length },
      // § 41b Abs. 1 Satz 2 EStG and § 99 SGB IV.
      dates: { certificates: dueBy(endOfMonth(`${i.year + 1}-02-01`), place), accident: dueBy(`${i.year + 1}-02-16`, place) },
      last, points: [...openPoints(i.year), ...openPoints(i.year + 1).map((p) => ({ ...p, title: `${i.year + 1}: ${p.title}` }))], newYear: newYear(i.year), bg: payrollSettings(c.client).bg,
    }
  }),
  fileCertificates: client('lohn:commit', { year: zYear }, (c, i) => ({ id: fileCertificates(c.db, c.client, i.year, c.user.id) })),

  settings: client('lohn:read', {}, (c) => {
    const of = (e: EmployeeRecord) => (!e.personGroup ? (e.kind === 'companyPension' && e.insurer ? [e.insurer] : []) : [payTo(e)].filter((id) => id !== null))
    const people = employees(c.db, c.clientId, { who: 'active' })
    // One-time pay until March can belong to the insurer of December.
    const december = `${Number(today().slice(0, 4)) - 1}-12-31`
    const used = new Set([...people.flatMap(of), ...people.flatMap((e) => (e.start <= december ? of(recordAt(changes(c.db, e.id), december)) : []))])
    return { settings: payrollSettings(c.client), insurers: [...used].map((id) => ({ id, name: insurerName(id) })).sort((a, b) => a.name.localeCompare(b.name, 'de')), taxNumber: c.client.taxNumber, employees: employees(c.db, c.clientId).length }
  }),
  saveSettings: client('lohn:write', { settings: zSettings }, (c, i) => {
    saveClientSetting(c.db, c.clientId, 'payroll', i.settings)
    c.audit('update', 'payrollSettings', c.clientId)
  }),
  insurers: client('lohn:read', {}, () => insurerList),

  /** All clients with payroll in one month: who still has to be calculated, reported, paid. */
  firmMonth: firm('lohn:read', { month: zMonth }, (c, i) =>
    visibleClients(c.db, c.user, 'lohn:read').flatMap((id) => {
      const cl = getClient(c.db, id)
      if (cl.archived) return []
      const people = employees(c.db, id, { who: 'active', date: `${i.month}-28` }).filter((e) => e.start <= `${i.month}-31` && (!e.end || e.end >= `${i.month}-01`))
      const own = runs(c.db, id).filter((r) => r.month === i.month)
      if (people.length === 0 && own.length === 0) return []
      const last = lastLocked(c.db, id)
      const run = own.at(-1) ?? null
      const tax = run?.status === 'locked' ? wageTaxReturnOf(c.db, cl, i.month) : null
      const sums = c.db.one<{ gross: number; payout: number }>('SELECT SUM(gross) AS gross, SUM(payout) AS payout FROM payslips WHERE clientId = ? AND payMonth = ?', [id, i.month])
      const stops = findingsOf(c.db, id, i.month).filter((f) => f.level === 'stop').length
      return [{
        id, number: cl.number, name: cl.name, people: people.length, status: run?.status ?? ('open' as const), corrected: own.length > 1, behind: Boolean(last && nextMonth(last) < i.month), stops, gross: sums?.gross ?? null, payout: sums?.payout ?? null,
        statements: statementCount(c.db, id, people, i.month), notices: openNotices(c.db, id), tax: tax ? (tax.filing?.status ?? 'open') : null, taxTotal: tax?.total ?? null, paid: Boolean(run?.paidAt), statementDue: statementDates(i.month).due,
      }]
    }),
  ),
  /** Small summary for the client's overview. */
  card: client('lohn:read', {}, (c) => {
    const people = employees(c.db, c.clientId, { who: 'paid' })
    const last = lastLocked(c.db, c.clientId)
    if (people.length === 0 && !last) return null
    const month = last ? nextMonth(last) : today().slice(0, 7)
    const run = runs(c.db, c.clientId).find((r) => r.month === month) ?? null
    const sums = last ? c.db.one<{ gross: number; cost: number }>('SELECT SUM(gross) AS gross, SUM(cost) AS cost FROM payslips WHERE clientId = ? AND payMonth = ?', [c.clientId, last]) : null
    return { people: people.length, month, label: formatMonth(month), status: run?.status ?? ('open' as const), last: last && formatMonth(last), gross: sums?.gross ?? null, cost: sums?.cost ?? null, statements: statementCount(c.db, c.clientId, people, month), dueText: formatDate(statementDates(month).due), notices: openNotices(c.db, c.clientId) }
  }),
}
