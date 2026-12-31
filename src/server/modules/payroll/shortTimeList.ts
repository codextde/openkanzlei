import { endOfMonth, type IsoDate } from '../../../core/dates.ts'
import { type EmployeeRecord, fullName } from '../../../core/payroll/record.ts'
import { type ShortTimeList, shortTimeList, type ShortTimePerson } from '../../../core/payroll/shortTimeRecord.ts'
import { transferChange } from '../../../core/payroll/transfer.ts'
import type { Db } from '../../db.ts'
import type { effective } from './effective.ts'
import { changes, type Employee, recordAt } from './service.ts'
import type { Claim } from './shortTime.ts'

const ways: Partial<Record<string, [NonNullable<ShortTimePerson['left']>['how'], string]>> = {
  employer: ['notice', 'Tag der Kündigung'], employee: ['notice', 'Tag der Kündigung'], agreement: ['agreement', 'Tag des Aufhebungsvertrags'], retirement: ['pension', 'Tag des Rentenantrags'],
}
/** The form asks for it from the month on in which it happened (Datensatzbeschreibung KEA, Kuendigung_am to Altersrente_ab). */
function leaving(e: EmployeeRecord, last: IsoDate): { left: ShortTimePerson['left']; gap: string | null } {
  const [how, words] = (e.end && ways[e.endReason ?? '']) || []
  if (!how) return { left: null, gap: null }
  if (!e.endGiven) return { left: null, gap: `${words} von ${fullName(e)}` }
  return { left: e.endGiven <= last ? { how, on: e.endGiven } : null, gap: null }
}

/** The people of a claim as the records name them, with what is missing. */
export function claimPeople(db: Db, c: Pick<Claim, 'month' | 'people' | 'case'>, staff: Employee[], slips: ReturnType<typeof effective>): { people: ShortTimePerson[]; gaps: string[] } {
  const [first, last] = [`${c.month}-01`, endOfMonth(`${c.month}-01`)]
  const gaps: string[] = []
  const people = c.people.map((p): ShortTimePerson => {
    const { contributionGroup, personGroup } = slips.get(p.employeeId)!.get(c.month)!.person
    const record = { ...recordAt(changes(db, p.employeeId), last), contributionGroup, personGroup }
    const unit = c.case?.kind === 'transfer' ? { start: c.case.start, end: c.case.end! } : null
    // Nobody asks there why a job ends.
    const { left, gap } = unit ? { left: null, gap: null } : leaving(record, last)
    const lacks = [!record.svNumber && 'SV-Nummer', !record.activityKey && 'Tätigkeitsschlüssel', p.hours > 0 && !p.figures && 'Soll- und Ist-Entgelt'].filter((g) => typeof g === 'string')
    gaps.push(...lacks.map((g) => `${g} von ${fullName(record)}`), ...(gap ? [gap] : []))
    return { ...p, number: staff.find((s) => s.id === p.employeeId)!.number, record, hired: record.start.startsWith(c.month) ? record.start : null, left, ...(unit ? { moved: transferChange(record, unit, c.month) } : {}), quarantine: db.value<string>("SELECT MAX(MIN(start), ?) FROM payAbsences WHERE employeeId = ? AND kind IN ('quarantine', 'workBan') AND start <= ? AND \"end\" >= ?", [first, p.employeeId, last, first]) }
  })
  return { people, gaps }
}
export const claimList = (db: Db, c: Pick<Claim, 'month' | 'people' | 'case' | 'kind' | 'employed'>, staff: Employee[], slips: ReturnType<typeof effective>): ShortTimeList =>
  shortTimeList(claimPeople(db, c, staff, slips).people, c.kind, c.employed)
