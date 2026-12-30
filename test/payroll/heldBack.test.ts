/** A record with a fault waits alone, the others of the file go out (notices have deadlines: § 6, § 10 DEÜV). */
import { beforeAll, describe, expect, test } from 'bun:test'
import { checkSvFile } from '../../src/core/payroll/svRecords.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { refreshNotices } from '../../src/server/modules/payroll/notices.ts'
import { createEmployee } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
type Waiting = { id: string; who: string; title: string; gaps: string[] }
type Group = { procedure: string; items: { who: string }[]; findings: { field: string }[] }

const make = (contact = { phone: '0711 123' }) => {
  const own: Partial<RecordInput> = { start: '2026-02-01', activityKey: '714022112', street: 'Hauptstr. 12', zip: '70173', city: 'Stuttgart', sex: 'w' }
  const p = person(w.db, { record: { ...own, svNumber: '15070685C108', birthDate: '1985-06-07', firstName: 'Clara', lastName: 'Conrad', taxIdNumber: '47036892816' }, settings: { companyNumber: '12345671', since: '2026-01' } })
  w.db.update('clients', p.client.id, { street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', email: 'lohn@example.de', ...contact }, reason: 1, questions: null, resultMail: '' })
  createEmployee(w.db, p.client.id, { ...own, firstName: 'Bert', lastName: 'Berg', birthDate: '1990-01-01', svNumber: '15010190B106', taxIdNumber: '47039488351', salary: 3_000_00, taxClass: 1, insurer: '67450665', sex: 'm' } as RecordInput)
  // Entered by an older version: today the form refuses a postcode with four digits.
  const zip = (name: string, value: string) => w.db.run("UPDATE employeeChanges SET patch = json_set(patch, '$.zip', ?) WHERE employeeId = (SELECT id FROM employees WHERE clientId = ? AND lastName = ?)", [value, p.client.id, name])
  const view = async () => {
    refreshNotices(w.db, p.client)
    const { groups, waiting } = (await w.call('payroll.svFiles', { clientId: p.client.id, month: '2026-02' })) as { groups: Group[]; waiting: Waiting[] }
    // From January 2027 on every firm also reports its own data once.
    return { notices: groups.filter((g) => g.procedure === 'notices'), waiting: waiting.filter((r) => r.title !== 'Alle Daten des Betriebs') }
  }
  return { ...p, zip, view, write: () => w.call('payroll.writeSvFile', { clientId: p.client.id, month: '2026-02', procedure: 'notices', receiver: '64672791' }) }
}

describe('one wrong record', () => {
  test('waits with its fault, the others are written', async () => {
    const p = make()
    expect((await p.view()).notices.map((g) => [g.items.map((i) => i.who).sort(), g.findings])).toEqual([[['Bert Berg', 'Clara Conrad'], []]])
    p.zip('Berg', '7017')
    const { notices, waiting } = await p.view()
    expect(notices.map((g) => [g.items.map((i) => i.who), g.findings])).toEqual([[['Clara Conrad'], []]])
    expect(waiting).toMatchObject([{ who: 'Bert Berg', gaps: [expect.stringMatching(/^Postleitzahl .*\(Mitarbeiter\)$/)] }])
    const text = w.db.value<string>('SELECT text FROM payFiles WHERE id = ?', [await p.write()])!
    expect(checkSvFile(text, '2030-01-01').records.filter((r) => r.name === 'DSME').map((r) => r.values.vsnr)).toEqual(['15070685C108'])
  })
  test('all of them wrong: the file stays, with its faults', async () => {
    const p = make()
    p.zip('Berg', '7017')
    p.zip('Conrad', '7017')
    const { notices, waiting } = await p.view()
    expect([notices.length, notices[0]!.items.length, notices[0]!.findings.length >= 2, waiting]).toEqual([1, 2, true, []])
    await expect(p.write()).rejects.toThrow('Fehler')
  })
  test('a fault of the sender concerns the whole file', async () => {
    const { notices, waiting } = await make({ phone: '' }).view()
    expect([notices[0]!.items.length, notices[0]!.findings.length > 0, waiting]).toEqual([2, true, []])
  })
})
