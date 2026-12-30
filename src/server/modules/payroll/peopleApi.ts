import { z } from 'zod'
import { endOfMonth, today } from '../../../core/dates.ts'
import { isIban } from '../../../core/checks.ts'
import { checkRecord } from '../../../core/payroll/checks.ts'
import { absenceKinds, claimKinds, employmentKinds, fullName, planKinds, weekHours, zPatch, zRecord } from '../../../core/payroll/record.ts'
import { countProblem } from '../../../core/payroll/wagetypes.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, client, zCents, zDate, zId } from '../../module.ts'
import { saveCarry, zCarry } from './carry.ts'
import type { Carry, ClaimRow, LoanRow, PlanRow, Recurring } from './compute.ts'
import { planDebtorStatement } from './debtorStatement.ts'
import { fullWeek, usualWeek } from './fullWeek.ts'
import { lastLocked, nameOf, nextMonth } from './run.ts'
import { absences, changeEmployee, changes, createEmployee, employee, employeeDocuments, employeeFolders, employees, nextEmployeeNumber, payslips, recalcFrom, removeChange } from './service.ts'
import { wageTypes } from './settings.ts'

const text = (max = 120) => z.string().trim().max(max).nullable().default(null)
const zIban = text(34).refine((v) => !v || isIban(v), 'Die IBAN stimmt nicht')
const dates = { start: zDate, end: zDate.nullable().default(null) }
const day = (value: string | undefined) => value ?? today()

const zRecurring = z.object({ employeeId: zId, nr: z.string().min(1).max(8), quantity: z.number().nullable().default(null), rate: zCents.nullable().default(null), amount: zCents.nullable().default(null), months: z.string().regex(/^\d{1,2}(,\d{1,2})*$/).nullable().default(null), cost: text(36), text: text(80), ...dates })
const zPlan = z.object({ employeeId: zId, kind: z.enum(Object.keys(planKinds) as [keyof typeof planKinds]), provider: z.string().trim().min(2, 'Anbieter fehlt').max(80), contract: text(60), employee: zCents.min(0).default(0), employer: zCents.min(0).default(0), iban: zIban, bic: text(11), ...dates })
const zClaim = z.object({ employeeId: zId, kind: z.enum(Object.keys(claimKinds) as [keyof typeof claimKinds]), creditor: z.string().trim().min(2, 'Gläubiger fehlt').max(80), reference: text(60), served: zDate, total: zCents.positive().nullable().default(null), monthly: zCents.min(0).nullable().default(null), exempt: zCents.min(0).nullable().default(null), dependants: z.number().int().min(0).max(5).default(0), paidBefore: zCents.min(0).default(0), iban: zIban, bic: text(11), notes: text(2000), ...dates })
const zLoan = z.object({ employeeId: zId, text: z.string().trim().min(2, 'Bezeichnung fehlt').max(80), amount: zCents.positive(), rate: zCents.positive(), paidBefore: zCents.min(0).default(0), start: zDate })

type Table = 'payRecurring' | 'payPlans' | 'payClaims' | 'payLoans'
const labels: Record<Table, string> = { payRecurring: 'Fester Bezug', payPlans: 'Vertrag', payClaims: 'Pfändung', payLoans: 'Darlehen' }
function save(db: Db, clientId: number, table: Table, id: number | undefined, row: { employeeId: number; start: string }): number {
  return db.tx(() => {
    employee(db, clientId, row.employeeId)
    const before = id ? db.one<{ employeeId: number; start: string }>(`SELECT employeeId, start FROM ${table} WHERE id = ? AND clientId = ?`, [id, clientId]) : null
    if (id && before?.employeeId !== row.employeeId) throw new AppError('Diesen Eintrag gibt es nicht.', undefined, 404)
    if (id) db.update(table, id, row)
    recalcFrom(db, clientId, row.employeeId, before && before.start < row.start ? before.start : row.start, `${labels[table]} geändert`)
    return id ?? db.insert(table, { ...row, clientId })
  })
}
function drop(db: Db, clientId: number, table: Table, id: number): void {
  db.tx(() => {
    const row = db.one<{ employeeId: number; start: string }>(`SELECT employeeId, start FROM ${table} WHERE id = ? AND clientId = ?`, [id, clientId])
    if (!row) throw new AppError('Diesen Eintrag gibt es nicht.', undefined, 404)
    const paid = db.value("SELECT s.id FROM payslips s JOIN payRuns r ON r.id = s.runId WHERE s.employeeId = ? AND r.status = 'locked' AND s.month >= ? LIMIT 1", [row.employeeId, row.start.slice(0, 7)])
    if (paid && table !== 'payRecurring') throw new AppError('Seit dem Beginn ist schon abgerechnet. Bitte ein Ende eintragen, statt zu löschen.')
    db.remove(table, id)
    recalcFrom(db, clientId, row.employeeId, row.start, `${labels[table]} gelöscht`)
  })
}
const known = (db: Db, clientId: number, nr: string) => {
  if (!wageTypes(db, clientId).has(nr)) throw new AppError(`Die Lohnart ${nr} gibt es nicht.`, 'nr')
}

export const peopleApi = {
  people: client('lohn:read', { who: z.enum(['employed', 'active', 'all']).default('all') }, (c, i) => {
    const now = today()
    const marked = new Set(c.db.all<{ employeeId: number }>('SELECT DISTINCT employeeId FROM payRecalc WHERE clientId = ?', [c.clientId]).map((r) => r.employeeId))
    const full = fullWeek(c.db, c.client)
    return employees(c.db, c.clientId, { who: i.who }).map((e) => {
      const findings = checkRecord(e, now.slice(0, 7), full)
      return {
        id: e.id, number: e.number, state: e.state, name: nameOf(e), kind: employmentKinds[e.kind], jobTitle: e.jobTitle, department: e.department, start: e.start, end: e.end, payKind: e.payKind, salary: e.kind === 'companyPension' ? (e.pension?.list ?? []).reduce((n, p) => n + (p.end && p.end < now ? 0 : p.amount), 0) : e.salary, hours: weekHours(e),
        status: e.state === 'draft' ? ('draft' as const) : e.start > now ? ('future' as const) : e.end && e.end < now ? ('left' as const) : ('employed' as const),
        stops: findings.filter((f) => f.level === 'stop').length, hints: findings.filter((f) => f.level === 'hint').length, recalc: marked.has(e.id),
      }
    })
  }),
  person: client('lohn:read', { id: zId, date: zDate.optional() }, (c, i) => {
    const e = employee(c.db, c.clientId, i.id, day(i.date))
    const rows = <T>(table: string) => c.db.all<T>(`SELECT * FROM ${table} WHERE employeeId = ? ORDER BY start DESC, id DESC`, [i.id])
    const users = new Map(c.db.all<{ id: number; name: string }>('SELECT id, name FROM users').map((u) => [u.id, u.name]))
    const { id, number, state, userId, clientId: _, ...record } = e
    const last = lastLocked(c.db, c.clientId)
    return {
      id, number, state, lastLocked: last, from: last && `${nextMonth(last)}-01` > e.start ? `${nextMonth(last)}-01` : e.start, hasAccess: userId !== null, name: fullName(e), record, findings: checkRecord(e, day(i.date).slice(0, 7), fullWeek(c.db, c.client, { date: day(i.date) })),
      changes: changes(c.db, i.id).map(({ createdBy, ...ch }, n) => ({ ...ch, first: n === 0, by: createdBy ? (users.get(createdBy) ?? null) : null })).reverse(),
      recurring: rows<Recurring>('payRecurring'), plans: rows<PlanRow>('payPlans'), claims: rows<ClaimRow>('payClaims'), loans: rows<LoanRow>('payLoans'),
      absences: absences(c.db, c.clientId, { employeeId: i.id }).slice(-40).reverse().map((a) => ({ id: a.id, label: absenceKinds[a.kind], start: a.start, end: a.end, days: a.days })),
      away: absences(c.db, c.clientId, { employeeId: i.id }).map((a) => ({ kind: a.kind, start: a.start, end: a.end })),
      documents: employeeDocuments(c.db, c.clientId, i.id, c.user.id).map((d) => ({ id: d.id, name: d.name, mime: d.mime, folder: d.folder, createdAt: d.createdAt, expires: d.expires })),
      slips: payslips(c.db, c.clientId, i.id), folders: employeeFolders,
      carry: c.db.all<{ year: number; data: string }>('SELECT year, data FROM payCarry WHERE employeeId = ? ORDER BY year DESC', [i.id]).map((r) => ({ year: r.year, data: JSON.parse(r.data) as Carry })),
      recalc: c.db.all<{ month: string; reason: string }>('SELECT month, reason FROM payRecalc WHERE employeeId = ? ORDER BY month', [i.id]),
    }
  }),
  nextNumber: client('lohn:read', {}, (c) => nextEmployeeNumber(c.db, c.clientId)),
  usualWeek: client('lohn:read', {}, (c) => usualWeek(c.db, c.client)),
  createPerson: client('lohn:write', { number: z.number().int().positive().max(99_999_999).optional(), record: zRecord }, (c, i) => {
    const id = createEmployee(c.db, c.clientId, i.record, { number: i.number, userId: c.user.id })
    c.audit('create', 'employee', id, { name: fullName(i.record) })
    return { id }
  }),
  changePerson: client('lohn:write', { id: zId, validFrom: zDate, note: text(200), patch: zPatch }, (c, i) => {
    changeEmployee(c.db, c.clientId, i.id, i.patch, { validFrom: i.validFrom, note: i.note, userId: c.user.id })
    c.audit('update', 'employee', i.id, { validFrom: i.validFrom, fields: Object.keys(i.patch) })
  }),
  removeChange: client('lohn:write', { id: zId, changeId: zId }, (c, i) => {
    removeChange(c.db, c.clientId, i.id, i.changeId)
    c.audit('removeChange', 'employee', i.id, { changeId: i.changeId })
  }),
  removePerson: client('lohn:commit', { id: zId }, (c, i) => {
    const e = employee(c.db, c.clientId, i.id)
    if (c.db.value('SELECT id FROM payslips WHERE employeeId = ? LIMIT 1', [i.id])) throw new AppError('Für diesen Mitarbeiter gibt es schon Abrechnungen. Bitte ein Austrittsdatum eintragen.')
    c.db.remove('employees', i.id)
    c.audit('delete', 'employee', i.id, { name: fullName(e) })
  }),

  saveRecurring: client('lohn:write', { id: zId.optional(), row: zRecurring }, (c, i) => {
    known(c.db, c.clientId, i.row.nr)
    if (i.row.amount === null && i.row.quantity === null && i.row.nr !== '6031') throw new AppError('Bitte einen Betrag oder eine Menge eintragen.', 'amount')
    const problem = countProblem(i.row.nr, i.row)
    if (problem) throw new AppError(problem, 'quantity')
    return { id: save(c.db, c.clientId, 'payRecurring', i.id, i.row) }
  }),
  removeRecurring: client('lohn:write', { id: zId }, (c, i) => drop(c.db, c.clientId, 'payRecurring', i.id)),
  savePlan: client('lohn:write', { id: zId.optional(), row: zPlan }, (c, i) => {
    if (i.row.employee + i.row.employer === 0) throw new AppError('Bitte einen Beitrag eintragen.', 'employee')
    return { id: save(c.db, c.clientId, 'payPlans', i.id, i.row) }
  }),
  removePlan: client('lohn:write', { id: zId }, (c, i) => drop(c.db, c.clientId, 'payPlans', i.id)),
  saveClaim: client('lohn:write', { id: zId.optional(), row: zClaim }, (c, i) => {
    if (i.row.kind === 'support' && i.row.exempt === null) throw new AppError('Bei Unterhalt steht der unpfändbare Betrag im Beschluss. Bitte eintragen.', 'exempt')
    const id = save(c.db, c.clientId, 'payClaims', i.id, i.row)
    planDebtorStatement(c.db, c.clientId, id)
    c.audit(i.id ? 'update' : 'create', 'payClaim', id, { creditor: i.row.creditor, served: i.row.served })
    return { id }
  }),
  removeClaim: client('lohn:write', { id: zId }, (c, i) => {
    drop(c.db, c.clientId, 'payClaims', i.id)
    planDebtorStatement(c.db, c.clientId, i.id)
  }),
  saveLoan: client('lohn:write', { id: zId.optional(), row: zLoan }, (c, i) => ({ id: save(c.db, c.clientId, 'payLoans', i.id, i.row) })),
  removeLoan: client('lohn:write', { id: zId }, (c, i) => drop(c.db, c.clientId, 'payLoans', i.id)),

  /** Figures from the program used before, for a change in the middle of the year. */
  saveCarry: client('lohn:write', { employeeId: zId, year: z.number().int().min(2020).max(2100), ...zCarry }, (c, { employeeId, year, ...data }) => {
    saveCarry(c.db, c.clientId, employeeId, year, data, c.user.id)
  }),
}

/** Missing or implausible data of everybody employed in a month. */
export function findingsOf(db: Db, clientId: number, month: string) {
  const full = fullWeek(db, getClient(db, clientId), { date: endOfMonth(`${month}-01`) })
  return employees(db, clientId, { who: 'active', date: endOfMonth(`${month}-01`) })
    .filter((e) => e.start <= endOfMonth(`${month}-01`) && (!e.end || e.end >= `${month}-01`))
    .flatMap((e) => checkRecord(e, month, full).map((f) => ({ ...f, employeeId: e.id, name: nameOf(e) })))
}
