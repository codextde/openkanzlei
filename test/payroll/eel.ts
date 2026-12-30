import type { FieldValues } from '../../src/core/payroll/recordFormat.ts'
import type { Answers, RequestKindName } from '../../src/core/payroll/requestKinds.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { checkSvFile } from '../../src/core/payroll/svRecords.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import type { Request } from '../../src/server/modules/payroll/requests.ts'
import { type AbsenceInput, setAbsence } from '../../src/server/modules/payroll/service.ts'
import type { World } from '../helpers.ts'
import { person } from './locked.ts'

export const only = (v: FieldValues, name: string) => (v[name] as FieldValues[])[0]!
/** An employee of a firm that can write files, with certificates as the page shows them and as they go out. The job begins with the payroll unless a test says otherwise. */
export function eelPerson(w: World, record: Partial<RecordInput> = {}, settings = {}) {
  const p = person(w.db, { record: { svNumber: '15070685C108', birthDate: '1985-06-07', sex: 'w', activityKey: '714022112', street: 'Hauptstr. 12 a', zip: '70173', city: 'Stuttgart', start: '2026-01-01', salary: 3_000_00, ...record }, settings: { companyNumber: '12345671', partial: 'workdays', ...settings } })
  const clientId = p.client.id
  w.db.update('clients', clientId, { street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, clientId, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  const page = () => w.call('payroll.requests', { clientId })
  const absence = (kind: AbsenceInput['kind'], start: string, end: string, more: Partial<AbsenceInput> = {}) => setAbsence(w.db, clientId, { employeeId: p.employeeId, kind, start, end, ...more })
  const row = async (id: number) => {
    const r = (await page()).rows.find((x: Request) => x.id === id) as Request
    return { ...r, value: (label: string) => r.fields.find(([l]) => l === label)?.[1], cells: (label: string) => r.tables.flatMap((t) => t.rows.filter(([l]) => l === label).flatMap(([, ...v]) => v)) }
  }
  const sheet = async (kind: RequestKindName, start: string, end: string, data: Answers = {}) => row(await w.call('payroll.saveRequest', { clientId, employeeId: p.employeeId, kind, start, end, data }))
  /** What waits for the way out in the procedure, with what the check says about any of it. */
  const group = async (month: string): Promise<{ receiver: string; findings: unknown[] } | undefined> => {
    const { groups, waiting } = await w.call('payroll.svFiles', { clientId, month })
    const g = groups.find((x: { procedure: string }) => x.procedure === 'benefit')
    const held = waiting.filter((x: { what: string }) => x.what.includes('EEL')).flatMap((x: { gaps: string[] }) => x.gaps)
    return g || held.length ? { receiver: g?.receiver, findings: [...(g?.findings ?? []), ...held] } : undefined
  }
  /** Writes the file and reads the records back by their positions. */
  const written = async (month: string): Promise<FieldValues[]> => {
    const id = await w.call('payroll.writeSvFile', { clientId, month, procedure: 'benefit', receiver: (await group(month))!.receiver })
    return checkSvFile(w.db.value<string>('SELECT text FROM payFiles WHERE id = ?', [id])!, '2030-01-01').records.filter((r) => r.name === 'DSLW').map((r) => r.values)
  }
  /** Moves the day a month was closed. */
  const closed = (month: string, day: string) => w.db.run("UPDATE payRuns SET lockedAt = ? WHERE clientId = ? AND month = ?", [`${day}T10:00:00.000Z`, clientId, month])
  return { ...p, page, absence, row, sheet, group, written, closed }
}
