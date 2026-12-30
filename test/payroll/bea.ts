import { expect } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import type { FieldValues } from '../../src/core/payroll/recordFormat.ts'
import type { Answers } from '../../src/core/payroll/requestKinds.ts'
import { checkSvFile } from '../../src/core/payroll/svRecords.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import type { PayrollSettings } from '../../src/server/modules/payroll/settings.ts'
import type { World } from '../helpers.ts'
import { person } from './locked.ts'

/** Somebody whose certificates for the Bundesagentur are written into a file and read back by their positions. */
export function agencyPerson(w: World, record: Partial<RecordInput> = {}, settings: Partial<PayrollSettings> = {}) {
  const p = person(w.db, { record: { svNumber: '15070685C108', birthDate: '1985-06-07', sex: 'w', activityKey: '714022112', street: 'Hauptstr. 12 a', zip: '70173', city: 'Stuttgart', ...record }, settings: { companyNumber: '12345671', since: '2026-01', ...settings } })
  w.db.update('clients', p.client.id, { street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  const saved = (kind: string, start: string, end: string, data: Answers): Promise<number> => w.call('payroll.saveRequest', { clientId: p.client.id, employeeId: p.employeeId, kind, start, end, data })
  /** What keeps the certificate from going out. */
  const open = async (month: string): Promise<string[]> => (await w.call('payroll.svFiles', { clientId: p.client.id, month })).waiting.filter((x: { procedure: string; what: string }) => /Arbeitsbescheinigung|Nebeneinkommen/.test(JSON.stringify(x))).flatMap((x: { gaps: string[] }) => x.gaps)
  const written = async (kind: string, start: string, end: string, data: Answers) => {
    await saved(kind, start, end, data)
    const { groups } = await w.call('payroll.svFiles', { clientId: p.client.id, month: start.slice(0, 7) })
    expect(await open(start.slice(0, 7))).toEqual([])
    expect(groups.find((g: { procedure: string }) => g.procedure === 'agency').findings).toEqual([])
    const id = await w.call('payroll.writeSvFile', { clientId: p.client.id, month: start.slice(0, 7), procedure: 'agency', receiver: '76665732' })
    const text = w.db.value<string>('SELECT text FROM payFiles WHERE id = ?', [id])!
    expect(text.slice(0, 9)).toBe('VOSZAGTBA')
    return checkSvFile(text, '2030-01-01').records.at(-2)!.values
  }
  return { ...p, saved, open, written }
}
export const only = (v: FieldValues, name: string) => (v[name] as FieldValues[])[0]!
export const all = (v: FieldValues, name: string) => (v[name] as FieldValues[] | undefined) ?? []
