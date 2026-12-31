import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { endOfMonth, formatMonth, today } from '../../../core/dates.ts'
import { casualProblem } from '../../../core/payroll/casual.ts'
import { checkRecord } from '../../../core/payroll/checks.ts'
import { hourlyRate } from '../../../core/payroll/lines.ts'
import { type MovementFile, peopleColumns, type readPeople } from '../../../core/payroll/imports.ts'
import { keyProblem } from '../../../core/payroll/keys.ts'
import { type RecordInput, zRecord } from '../../../core/payroll/record.ts'
import { attachKinds, calculated, counted, countProblem, standardWageTypes, svKinds, taxKinds, units, wageKinds, type WageType } from '../../../core/payroll/wagetypes.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId, zMonth } from '../../module.ts'
import { clientSetting, saveClientSetting } from '../clients/index.ts'
import { payAccount, typedPayAccount } from './booking.ts'
import { saveCarry } from './carry.ts'
import type { Recurring } from './compute.ts'
import { changeWageType } from './dated.ts'
import { fullWeek, usualWeek } from './fullWeek.ts'
import { lastLocked, nameOf, nextMonth } from './run.ts'
import { addMovement, createEmployee, employees, isLocked, type Movement, movements, removeMovement } from './service.ts'
import { payrollSettings, wageTypes } from './settings.ts'

const keys = <T extends object>(o: T) => z.enum(Object.keys(o) as [Extract<keyof T, string>])
const zAccount = z.string().trim().regex(/^\d{4,9}$/, 'Konto prüfen')
const zWageType = z.object({
  nr: z.string().trim().regex(/^\d{1,5}$/, 'Bis zu fünf Ziffern'), name: z.string().trim().min(2, 'Bezeichnung fehlt').max(80), kind: keys(wageKinds), tax: keys(taxKinds), sv: keys(svKinds), mindestlohn: z.boolean(), pfaendbar: keys(attachKinds),
  lstb: z.string().trim().max(4).nullable(), account: zAccount, unit: keys(units), percent: z.number().min(0).max(500), rate: zCents.nullable(), accident: z.boolean().optional(),
})
const zMovement = z.object({ employeeId: zId, nr: z.string().min(1).max(8), quantity: z.number().nullable().default(null), rate: zCents.nullable().default(null), amount: zCents.nullable().default(null), cost: z.string().trim().max(36).nullable().default(null), text: z.string().trim().max(80).nullable().default(null), paidOn: zDate.nullable().default(null) })

const typeOf = (types: Map<string, WageType>, nr: string): WageType => {
  const w = types.get(nr)
  if (!w) throw new AppError(`Die Lohnart ${nr} gibt es nicht.`, 'nr')
  if (calculated.has(nr)) throw new AppError(`${w.name} berechnet das Programm selbst.`, 'nr')
  return w
}

/** Matches a file with movement data against the client; stores it when `commit` is set. */
export function importMovements(db: Db, c: Client, month: string, file: MovementFile, o: { commit: boolean; map: Record<string, string>; userId: number | null }) {
  const map = { ...clientSetting<Record<string, string>>(c, 'payrollImport', {}), ...o.map }
  const types = wageTypes(db, c.id)
  const people = new Map(employees(db, c.id, { who: 'active', date: endOfMonth(`${month}-01`) }).map((e) => [String(e.number), e]))
  const unknown = new Set<string>()
  const rows = file.rows.map((r) => {
    const e = people.get(r.person.replace(/^0+/, ''))
    const nr = map[r.nr] ?? r.nr
    const w = types.get(nr)
    const problem = !e ? `Personalnummer ${r.person || 'fehlt'} gibt es hier nicht` : !w ? `Lohnart ${r.nr || 'fehlt'} gibt es hier nicht` : calculated.has(nr) ? `${w.name} berechnet das Programm selbst` : r.quantity === null && r.amount === null && r.value === null ? 'Menge oder Betrag fehlt' : countProblem(nr, { quantity: r.quantity ?? r.value, amount: r.amount })
    if (e && !w) unknown.add(r.nr)
    const plain = r.value === null ? {} : w?.unit === 'amount' ? { amount: Math.round(r.value * 100) } : { quantity: r.value }
    const { value: _, person, ...row } = { ...r, ...plain }
    return { ...row, nr, person, employeeId: e?.id ?? 0, name: e ? nameOf(e) : null, type: w?.name ?? null, problem }
  })
  const good = rows.filter((r) => !r.problem)
  if (o.commit) {
    db.tx(() => {
      if (Object.keys(o.map).length) saveClientSetting(db, c.id, 'payrollImport', map)
      // The same file read twice replaces itself instead of doubling the pay.
      for (const r of good) addMovement(db, c.id, { employeeId: r.employeeId, month, nr: r.nr, quantity: r.quantity, rate: r.rate, amount: r.amount, cost: r.cost, text: r.text, source: 'import', ref: `file:${month}:${r.employeeId}:${r.nr}:${r.line}`, userId: o.userId })
    })
  }
  return { format: file.format, rows, skipped: file.skipped, unknown: [...unknown], stored: o.commit ? good.length : 0 }
}

const columnOf = (key: PropertyKey | undefined) => peopleColumns.find((x) => x.key === key)?.label ?? 'Angaben'

/** Employee list with master data and the yearly sums of the program used before; stores it when `commit` is set. */
export function importPeople(db: Db, c: Client, file: ReturnType<typeof readPeople>, commit: boolean, userId: number | null) {
  const known = new Map(employees(db, c.id, { who: 'all' }).map((e) => [e.number, e]))
  const seen = new Set<number>()
  const weeks = file.rows.flatMap((r) => (r.record.week ? [{ kind: r.record.kind ?? 'employee', week: r.record.week }] : []))
  const [full, week] = [fullWeek(db, c, { more: weeks }), usualWeek(db, c, weeks)]
  const rows = file.rows.map((r) => {
    const problems = [...r.problems]
    const here = r.number === null ? undefined : known.get(r.number)
    // Somebody who is here already only gets the yearly sums.
    const person = here && r.years.length > 0 && here.lastName === r.record.lastName ? here : null
    if (r.number !== null && ((here && !person) || seen.has(r.number))) problems.push(`Personalnummer ${r.number} ist schon vergeben`)
    if (r.number !== null) seen.add(r.number)
    const noWeek = !person && !r.record.week && r.record.kind !== 'companyPension'
    if (noWeek) r.record.week = week
    const checked = zRecord.safeParse(r.record)
    if (!checked.success && !person) problems.push(...new Set(checked.error.issues.map((i) => (i.path[0] === 'start' ? 'Eintritt fehlt' : i.path[0] === 'firstName' || i.path[0] === 'lastName' ? 'Name fehlt' : `${columnOf(i.path[0])}: ${i.message}`))))
    const keys = checked.success ? keyProblem(checked.data) : null
    if (keys && !person) problems.push(keys.text)
    const casual = checked.success && !person ? casualProblem(checked.data) : null
    if (casual) problems.push(casual)
    // What the person page would say about the values in the file; what is missing shows there.
    const hints = checked.success && !person ? checkRecord(checked.data, today().slice(0, 7), full).filter((f) => r.record[f.field]).map((f) => f.text) : []
    if (noWeek) hints.push(`Wochenstunden fehlen, eingetragen werden ${full.toLocaleString('de-DE')}.`)
    return { line: r.line, number: r.number, name: `${r.record.lastName ?? ''}, ${r.record.firstName ?? ''}`, start: r.record.start ?? null, problems, hints, sumsOnly: person !== null, record: r.record, years: r.years, person }
  })
  const good = rows.filter((r) => r.problems.length === 0)
  if (commit) db.tx(() => good.forEach((r) => {
    const id = r.person?.id ?? createEmployee(db, c.id, r.record as RecordInput, { number: r.number ?? undefined, userId })
    for (const { year, svDays, kv, rvAlv, alv, taxRegular, taxOnce } of r.years) saveCarry(db, c.id, id, year, { svDays, counted: { kv, pv: kv, rvAlv, ...(alv === undefined ? {} : { alv }) }, taxRegular, taxOnce, pensionTaxFree: 0, pensionSvFree: 0, lines: {} }, userId)
  }))
  return { rows: rows.map(({ record: _, years, person: __, ...r }) => ({ ...r, years: years.map((y) => y.year) })), unknown: file.unknown, stored: commit ? good.length : 0 }
}

export const inputApi = {
  wageTypes: client('lohn:read', {}, (c) => {
    const hidden = new Set(c.db.all<{ nr: string }>('SELECT nr FROM wageTypes WHERE clientId = ? AND hidden = 1', [c.clientId]).map((r) => r.nr))
    const standard = new Set(standardWageTypes.map((w) => w.nr))
    return [...wageTypes(c.db, c.clientId).values()].map(({ accounts, ...w }) => ({ ...w, own: Boolean(w.own), standard: standard.has(w.nr), account: payAccount(c.db, c.client, accounts[c.client.chart]), hidden: hidden.has(w.nr), calculated: calculated.has(w.nr), counted: counted.has(w.nr) }))
  }),
  /** `from`: the month the change applies from; without it the first open one. */
  saveWageType: client('lohn:write', { ...zWageType.shape, from: zMonth.nullable().optional() }, (c, { account: typed, from, ...w }) => {
    const before = wageTypes(c.db, c.clientId).get(w.nr)
    if ((calculated.has(w.nr) || counted.has(w.nr)) && before && (before.kind !== w.kind || before.tax !== w.tax || before.sv !== w.sv)) throw new AppError('Den Wert dieser Lohnart berechnet das Programm. Ändern lassen sich nur Bezeichnung und Konto.', 'kind')
    const account = typedPayAccount(c.db, c.client, typed)
    const data: WageType = { ...w, accounts: { ...(before?.accounts ?? { skr03: account, skr04: account }), [c.client.chart]: account } }
    c.db.tx(() => changeWageType(c.db, c.clientId, w.nr, JSON.stringify(data), !before, from))
    const changed = before ? Object.fromEntries(Object.entries(data).filter(([k, v]) => k !== 'accounts' && !isDeepStrictEqual(v, before[k as keyof WageType])).map(([k, v]) => [k, { before: before[k as keyof WageType] ?? null, after: v ?? null }])) : {}
    c.audit(before ? 'update' : 'create', 'wageType', w.nr, { name: w.name, ...(from ? { from } : {}), ...changed })
  }),
  hideWageType: client('lohn:write', { nr: z.string().max(8), hidden: z.boolean() }, (c, i) => {
    const w = wageTypes(c.db, c.clientId).get(i.nr)
    if (!w) throw new AppError('Diese Lohnart gibt es nicht.', undefined, 404)
    c.db.run('INSERT INTO wageTypes (clientId, nr, data, hidden) VALUES (?, ?, ?, ?) ON CONFLICT (clientId, nr) DO UPDATE SET hidden = excluded.hidden', [c.clientId, i.nr, JSON.stringify(w), i.hidden])
  }),
  /** Back to the standard; an own wage type goes away as long as nobody has used it. */
  resetWageType: client('lohn:write', { nr: z.string().max(8) }, (c, i) => {
    const standard = standardWageTypes.some((w) => w.nr === i.nr)
    if (!standard && (c.db.value('SELECT id FROM payMovements WHERE clientId = ? AND nr = ? LIMIT 1', [c.clientId, i.nr]) || c.db.value('SELECT id FROM payRecurring WHERE clientId = ? AND nr = ? LIMIT 1', [c.clientId, i.nr]))) throw new AppError('Mit dieser Lohnart ist schon gerechnet worden. Sie lässt sich nur ausblenden.')
    if (standard && lastLocked(c.db, c.clientId)) c.db.tx(() => changeWageType(c.db, c.clientId, i.nr, '', false, null))
    else c.db.run('DELETE FROM wageTypes WHERE clientId = ? AND nr = ?', [c.clientId, i.nr])
    c.audit('reset', 'wageType', i.nr)
  }),

  /** One month as a grid: people down, wage types across. */
  grid: client('lohn:read', { month: zMonth }, (c, { month }) => {
    const first = `${month}-01`
    const last = endOfMonth(first)
    const own = movements(c.db, c.clientId, month)
    const before = movements(c.db, c.clientId, nextMonth(month, -1))
    const withMovement = new Set(own.map((m) => m.employeeId))
    const people = employees(c.db, c.clientId, { who: 'active', date: last }).filter((e) => (e.start <= last && (!e.end || e.end >= first)) || withMovement.has(e.id))
    const recurring = c.db.all<Recurring>('SELECT * FROM payRecurring WHERE clientId = ? AND start <= ? AND ("end" IS NULL OR "end" >= ?)', [c.clientId, last, first]).filter((r) => !r.months || r.months.split(',').includes(String(Number(month.slice(5)))))
    const locked = lastLocked(c.db, c.clientId)
    // Columns the master data ask for every month.
    const cars = people.flatMap((e) => (e.car?.method === 'percent' ? [e.car] : []))
    const expected = [...(cars.some((x) => x.commute === 'trips') ? ['3003'] : []), ...(cars.some((x) => x.homeKm) ? ['3006', '3008'] : []), ...(payrollSettings(c.client).canteen.mode === 'open' ? [] : ['3040'])]
    return {
      locked: isLocked(c.db, c.clientId, month), next: locked ? nextMonth(locked) : month,
      people: people.map((e) => ({ id: e.id, number: e.number, name: nameOf(e), payKind: e.payKind, rate: hourlyRate(e) })),
      used: [...new Set([...[...own, ...before].filter((m) => m.source !== 'travel').map((m) => m.nr), ...expected])].sort(),
      movements: own.map(({ clientId: _, createdBy: __, createdAt: ___, month: ____, ...m }) => m), recurring: recurring.map((r) => ({ employeeId: r.employeeId, nr: r.nr, quantity: r.quantity, amount: r.amount })),
      before: before.filter((m) => m.source === 'manual').length,
    }
  }),
  /** Value of one cell; empty removes it. */
  setCell: client('lohn:write', { month: zMonth, employeeId: zId, nr: z.string().max(8), value: z.number().nullable() }, (c, i) => {
    const w = typeOf(wageTypes(c.db, c.clientId), i.nr)
    const problem = i.value ? countProblem(i.nr, { quantity: i.value, amount: null }) : null
    if (problem) throw new AppError(problem, 'value')
    c.db.tx(() => {
      const known = movements(c.db, c.clientId, i.month, i.employeeId).filter((m) => m.nr === i.nr && m.source === 'manual')
      if (known.length > 1) throw new AppError('Hier gibt es mehrere Posten. Bitte in der Liste darunter ändern.')
      const m = known[0]
      if (m) removeMovement(c.db, c.clientId, { id: m.id })
      if (i.value !== null && i.value !== 0) addMovement(c.db, c.clientId, { month: i.month, employeeId: i.employeeId, nr: i.nr, ...(w.unit === 'amount' ? { amount: Math.round(i.value) } : { quantity: i.value, rate: m?.rate }), cost: m?.cost, text: m?.text, userId: c.user.id })
    })
  }),
  saveMovement: client('lohn:write', { month: zMonth, id: zId.optional(), row: zMovement }, (c, { month, id, row }) => {
    typeOf(wageTypes(c.db, c.clientId), row.nr)
    if (row.quantity === null && row.amount === null && row.nr !== '6031' && row.nr !== '6032') throw new AppError('Bitte eine Menge oder einen Betrag eintragen.', 'quantity')
    const problem = countProblem(row.nr, row)
    if (problem) throw new AppError(problem, 'quantity')
    const paidOn = row.nr === '1640' ? row.paidOn : null
    if (paidOn && paidOn > endOfMonth(`${month}-01`)) throw new AppError(`Dieser Tag liegt nach dem ${formatMonth(month)}. Bitte die Zahlung im richtigen Monat erfassen.`, 'paidOn')
    return c.db.tx(() => {
      if (id) removeMovement(c.db, c.clientId, { id })
      return { id: addMovement(c.db, c.clientId, { ...row, paidOn, month, userId: c.user.id }) }
    })
  }),
  removeMovement: client('lohn:write', { id: zId }, (c, i) => removeMovement(c.db, c.clientId, i)),
  /** Takes over what was entered by hand last month, for people who have nothing with that wage type yet. */
  copyMonth: client('lohn:write', { month: zMonth }, (c, { month }) => {
    const from = nextMonth(month, -1)
    const last = endOfMonth(`${month}-01`)
    const here = new Set(movements(c.db, c.clientId, month).map((m: Movement) => `${m.employeeId}:${m.nr}`))
    const employed = new Set(employees(c.db, c.clientId, { who: 'active', date: last }).filter((e) => e.start <= last && (!e.end || e.end >= `${month}-01`)).map((e) => e.id))
    const list = movements(c.db, c.clientId, from).filter((m) => m.source === 'manual' && employed.has(m.employeeId) && !here.has(`${m.employeeId}:${m.nr}`))
    if (list.length === 0) throw new AppError(`Aus ${formatMonth(from)} gibt es nichts zu übernehmen.`)
    c.db.tx(() => list.forEach((m) => addMovement(c.db, c.clientId, { month, employeeId: m.employeeId, nr: m.nr, quantity: m.quantity, rate: m.rate, amount: m.amount, cost: m.cost, text: m.text, userId: c.user.id })))
    return { copied: list.length }
  }),
}
