/** Notices of a payer of pensions as records. Expected values: Zahlstellen-Meldeverfahren, Datensatzbeschreibung 5.03 (3 and 3.1), DSZK of 18 August 2026, Grundsätze valid from 2027 (9). */
import { beforeAll, describe, expect, test } from 'bun:test'
import { newPensionPart } from '../../src/core/payroll/pensionKinds.ts'
import { accountRecord, type AccountSource, sentForm } from '../../src/core/payroll/pensionRecord.ts'
import type { FieldValues } from '../../src/core/payroll/recordFormat.ts'
import type { SvFrame } from '../../src/core/payroll/svBuild.ts'
import { checkSvFile } from '../../src/core/payroll/svRecords.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import type { Client } from '../../src/server/module.ts'
import { svGroups, svItems } from '../../src/server/modules/payroll/svFiles.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
const part = { ...newPensionPart('2026-01-01', 'BR-1'), amount: 500_00, firstMonth: 500_00 }
const pensioner = (sender = '') => {
  const p = person(w.db, { record: { kind: 'companyPension', start: '2026-01-01', birthDate: '1960-02-11', sex: 'm', salary: 0, svNumber: null, birthPlace: 'Ulm', street: 'Weg 1', zip: '89073', city: 'Ulm', pension: { cover: 'compulsory', list: [part] } }, settings: { companyNumber: '12345671', payerNumber: '10700001' } })
  w.db.update('clients', p.client.id, { street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender, contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  setSetting(w.db, 'firm', { name: 'Kanzlei Muster', street: 'Marktplatz 1', zip: '70173', city: 'Stuttgart' })
  const client = w.db.one<Client>('SELECT * FROM clients WHERE id = ?', [p.client.id])!
  /** Records of the only file, read back by their positions. */
  const file = (created: string) => {
    const groups = svGroups(w.db, client, svItems(w.db, client, '2026-01', created), created).filter((g) => g.procedure === 'pensionNotices')
    // The file is as old as the test says.
    expect(groups.map((g) => [g.receiver, g.findings.filter((f) => f.code !== 'VOSZv44')])).toEqual([['64672791', []]])
    return checkSvFile(groups[0]!.text, created.slice(0, 10)).records.slice(2, -1)
  }
  return { ...p, client, file }
}
const only = (v: FieldValues, name: string) => (v[name] as FieldValues[])[0]!

describe('notices of a payer of pensions', () => {
  test('beginning, withdrawal and a new one', async () => {
    const p = pensioner()
    p.lock('2026-01')
    const [first] = p.file('2026-02-03T10:00:00')
    expect(first!.values).toMatchObject({ vf: 'ZAHLS', vernr: '05', epnr: '67450665', bbnrkk: '67450665', bbnrvu: '10700001', azvu: 'BR-1', gd: '01', mmzk: 'J', mmna: 'J', mmga: 'J', mmkz: 'N', mman: 'J', vsnr: '' })
    expect(only(first!.values, 'DBZK')).toMatchObject({ kennzst: 'N', gd: '1', vbbg: '20260101', vben: '00000000', vbaen: '00000000', vbbetr: '00050000', kapbetr: '000000000000', 'art-vb': '5', antaus: '1', waisenle: '0' })
    expect(only(first!.values, 'DBGA')).toMatchObject({ gbdt: '19600211', ge: 'M' })
    const { notices } = await w.call('payroll.pensions', { clientId: p.client.id, month: '2026-02' })
    await w.call('payroll.submitPensionNotices', { clientId: p.client.id, ids: [notices[0].id], date: '2026-01-05' })
    await w.call('payroll.changePerson', { clientId: p.client.id, id: p.employeeId, validFrom: '2026-01-01', patch: { pension: { cover: 'compulsory', list: [{ ...part, amount: 510_00, firstMonth: 510_00 }] } } })
    await w.call('payroll.pensions', { clientId: p.client.id, month: '2026-02' })
    expect(p.file('2026-02-20T10:00:00').map((r) => only(r.values, 'DBZK')).map((z) => [z.kennzst, z.gd, z.vbbetr])).toEqual([['J', '1', '00050000'], ['N', '1', '00051000']])
  })
  test('from 2027 on the first notice brings the account of the payer along', async () => {
    const p = pensioner('87654322')
    p.lock('2026-01')
    expect(p.file('2026-12-31T10:00:00').map((r) => r.name)).toEqual(['DSVZ'])
    const [account, notice] = p.file('2027-01-02T10:00:00')
    expect([account!.name, notice!.name]).toEqual(['DSZK', 'DSVZ'])
    expect(account!.values).toMatchObject({ vernr: '01', bbnrvu: '10700001', bbnras: '87654322', gd: '01', mmgd: 'J', mmko: 'N', mmdl: 'J', mmsl: 'N' })
    // The tax firm answers for the payer, so the payer itself names nobody.
    expect(only(account!.values, 'DBGD')).toMatchObject({ dtga: '00000000', 'name-ap': '', plz: '70173', ort: 'Stuttgart', str: 'Lange Str.', nr: '5' })
    expect(only(account!.values, 'DBDL')).toMatchObject({ 'name-ap': 'Eva Muster', 'email-ap': 'lohn@example.de', kennzl: 'N' })
    // Once reported, the account exists.
    const { notices } = await w.call('payroll.pensions', { clientId: p.client.id, month: '2026-02' })
    await w.call('payroll.submitPensionNotices', { clientId: p.client.id, ids: [notices[0].id], date: '2027-01-05' })
    await w.call('payroll.changePerson', { clientId: p.client.id, id: p.employeeId, validFrom: '2026-07-01', patch: { svNumber: '15110260M004', pension: { cover: 'compulsory', list: [{ ...part, amount: 520_00 }] } } })
    await w.call('payroll.pensions', { clientId: p.client.id, month: '2026-07' })
    const [change, ...more] = p.file('2027-01-10T10:00:00')
    expect([change!.name, more.length]).toEqual(['DSVZ', 0])
    expect(only(change!.values, 'DBZK')).toMatchObject({ gd: '2', vbbg: '20260101', vbaen: '20260701', vbbetr: '00052000' })
  })
  test('the account follows the firm; one that nobody needed is withdrawn', async () => {
    const p = pensioner()
    p.lock('2026-01')
    const items = (created: string) => svItems(w.db, w.db.one<Client>('SELECT * FROM clients WHERE id = ?', [p.client.id])!, '2026-01', created).filter((i) => i.procedure === 'pensionNotices')
    const store = (created: string) => {
      const now = w.db.one<Client>('SELECT * FROM clients WHERE id = ?', [p.client.id])!
      const [g] = svGroups(w.db, now, items(created), created)
      expect(g!.findings.filter((f) => f.code !== 'VOSZv44')).toEqual([])
      w.db.insert('payFiles', { clientId: now.id, sender: '12345671', procedure: 'pensionNotices', receiver: '64672791', number: created.slice(5, 10).replace('-', ''), content: JSON.stringify(g!.items), text: g!.text, createdAt: created })
      return checkSvFile(g!.text, created.slice(0, 10)).records.slice(2, -1).map((r) => r.values)
    }
    const [account] = store('2027-01-02T10:00:00')
    const { notices } = await w.call('payroll.pensions', { clientId: p.client.id, month: '2026-02' })
    await w.call('payroll.submitPensionNotices', { clientId: p.client.id, ids: [notices[0].id], date: '2027-01-05' })
    expect(items('2027-02-10T10:00:00')).toEqual([])

    w.db.update('clients', p.client.id, { street: 'Neue Str. 7' })
    expect(items('2027-02-10T10:00:00').map((i) => [i.title, i.gaps])).toEqual([['Zahlstellenkonto ändern', ['Tag, ab dem die neuen Angaben gelten']]])
    saveClientSetting(w.db, p.client.id, 'svFiles', { payerChange: '2027-02-01' })
    const [change] = store('2027-02-10T10:00:00')
    expect(change).toMatchObject({ gd: '02', kennzst: 'N', mmgd: 'J', mmdl: 'N' })
    expect(only(change!, 'DBGD')).toMatchObject({ dtga: '20270201', str: 'Neue Str.', nr: '7' })
    expect(items('2027-02-11T10:00:00')).toEqual([])

    // The pension is privately insured, so there was nothing to report. There is no record that closes an account.
    await w.call('payroll.changePerson', { clientId: p.client.id, id: p.employeeId, validFrom: '2026-01-01', patch: { pension: { cover: 'private', list: [part] } } })
    await w.call('payroll.pensions', { clientId: p.client.id, month: '2026-02' })
    const back = store('2027-03-01T10:00:00')
    expect(back.map((v) => [v.ke, v.kennzst, v.gd, v.dsid_ur])).toEqual([['DSZK', 'J', '02', change!['ds-id']], ['DSZK', 'J', '01', account!['ds-id']], ['DSVZ', undefined, '01', undefined]])
    expect(items('2027-03-02T10:00:00').map((i) => i.title)).toEqual(['Stornierung, Beginn des Versorgungsbezugs zum 01.01.2026'])
  })
  test('without the tax firm its data are deleted from the account', () => {
    const values = (x: Partial<SvFrame>, change?: AccountSource['change']) => {
      const s = { id: 'a1', insurer: '67450665', payer: '10700001', firm: { name: 'Muster GmbH', street: 'Weg 1', zip: '89073', city: 'Ulm' }, sender: { companyNumber: '87654322', name: 'Kanzlei Muster', zip: '70173', city: 'Stuttgart', street: 'Marktplatz', houseNumber: '1', contact: { sex: 'W' as const, name: 'Eva Muster', phone: '0711 123', fax: '', email: 'lohn@example.de' } } }
      return sentForm(accountRecord({ created: '2027-02-10T10:00:00', sender: '87654322', company: '12345671', ...x }, { ...s, ...(change ? { change } : {}) }))
    }
    const before = values({})
    const now = values({ sender: '12345671' }, { from: '2027-02-01', before })
    expect([now.gd, now.mmgd, now.mmdl]).toEqual(['02', 'J', 'J'])
    expect(only(now, 'DBDL')).toMatchObject({ dtga: '20270201', kennzl: 'J', name1: 'Kanzlei Muster' })
    // The payer names its own contact now.
    expect(only(now, 'DBGD')).toMatchObject({ 'name-ap': 'Eva Muster' })
  })
})
