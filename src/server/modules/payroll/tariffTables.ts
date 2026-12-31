import { fullHours, placeProblem, type StepBreak, stepBreaks, type Tariff, withPay } from '../../../core/payroll/tariff.ts'
import { officialTariffs } from '../../../core/payroll/officialData.ts'
import { shippedTariffs } from '../../../core/payroll/tariffData.ts'
import type { EmployeeRecord } from '../../../core/payroll/record.ts'
import type { Db } from '../../db.ts'
import { AppError } from '../../module.ts'
import { checkJson, jsonAt, readRows } from '../../rows.ts'

/** What a client stores of an own table. */
export type OwnTariff = Pick<Tariff, 'name' | 'unit' | 'groups' | 'steps' | 'stepFrom' | 'up' | 'timeUp' | 'versions'>
interface Row {
  id: number
  clientId: number
  data: string
}
const toTariff = (row: Row): Tariff => ({ ...(JSON.parse(row.data) as OwnTariff), id: `own:${row.id}`, agreement: null })
export const ownTariffs = (db: Db, clientId: number): Tariff[] => readRows('Eigene Entgelttabelle', db.all<Row>('SELECT id, clientId, data FROM payTariffs WHERE clientId = ? ORDER BY id', [clientId]), toTariff)
/** Own tables of a client and those of the public service. */
export const tariffs = (db: Db, clientId: number): Tariff[] => [...ownTariffs(db, clientId), ...shippedTariffs, ...officialTariffs]

const home = (db: Db, employeeId: number) => db.one<{ id: number; state: string }>('SELECT c.id, c.state FROM employees e JOIN clients c ON c.id = e.clientId WHERE e.id = ?', [employeeId])!

/** The changes of one person, with the pay that follows from a table. */
export function paidHistory<C extends { validFrom: string; patch: Partial<EmployeeRecord>; note: string | null }>(db: Db, employeeId: number, list: C[]): (C & { derived?: true })[] {
  if (!list.some((c) => c.patch.tariff)) return list
  const client = home(db, employeeId)
  return withPay(list, tariffs(db, client.id), client.state, (t) => breaksOf(db, employeeId, t))
}
export const breaksOf = (db: Db, employeeId: number, t: Tariff | undefined): StepBreak[] =>
  t?.agreement ? stepBreaks(t.agreement, db.all<{ kind: string; start: string; end: string }>('SELECT kind, start, "end" FROM payAbsences WHERE employeeId = ?', [employeeId])) : []

/** Refuses a place the pay cannot be read from. */
export function checkPlace(db: Db, clientId: number, e: Pick<EmployeeRecord, 'tariff' | 'workState'>, date: string): void {
  const place = e.tariff
  if (!place) return
  const t = tariffs(db, clientId).find((x) => x.id === place.table)
  const problem = placeProblem(t, place)
  if (problem) throw new AppError(problem, 'tariff')
  const state = e.workState ?? db.value<string>('SELECT state FROM clients WHERE id = ?', [clientId])!
  const first = t!.versions[0]!.from
  if (t!.unit === 'month' && !fullHours(t!, place, date < first ? first : date, state)) throw new AppError('Für dieses Bundesland steht die volle Wochenarbeitszeit nicht in der Tabelle. Bitte eintragen.', 'tariff')
}

/** People whose history names a table, for a recalculation and before it is deleted. */
export const peopleWith = (db: Db, clientId: number, id: string): number[] => {
  checkJson(db, 'Änderung der Stammdaten', 'employeeChanges', 'patch', 'clientId = $clientId', { clientId })
  return db.all<{ employeeId: number }>(`SELECT DISTINCT employeeId FROM employeeChanges WHERE clientId = ? AND ${jsonAt('patch', '$.tariff.table')} = ?`, [clientId, id]).map((r) => r.employeeId)
}
