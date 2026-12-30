/** Notices of a payer of pensions as records. Expected values: Zahlstellen-Meldeverfahren, Datensatzbeschreibung 5.03 (3 and 3.1), DSZK of 18 August 2026, Grundsätze valid from 2027 (9). */
import { beforeAll, describe, expect, test } from 'bun:test'
import { makeSvNumber } from '../../src/core/payroll/checks.ts'
import { newPensionAnswer, newPensionPart } from '../../src/core/payroll/pensionKinds.ts'
import { accountChanges, accountRecord, accountSoFar, type AccountSource, sentForm } from '../../src/core/payroll/pensionRecord.ts'
import type { FieldValues } from '../../src/core/payroll/recordFormat.ts'
import type { SvFrame } from '../../src/core/payroll/svBuild.ts'
import { checkSvFile } from '../../src/core/payroll/svRecords.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import type { Client } from '../../src/server/module.ts'
import { payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { svGroups, svItems } from '../../src/server/modules/payroll/svFiles.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
const part = { ...newPensionPart('2026-01-01', 'BR-1'), amount: 500_00, firstMonth: 500_00 }
const pensioner = (sender = '', svNumber: string | null = null) => {
  const p = person(w.db, { record: { kind: 'companyPension', start: '2026-01-01', birthDate: '1960-02-11', sex: 'm', salary: 0, svNumber, birthPlace: 'Ulm', birthCountry: 'DE', street: 'Weg 1', zip: '89073', city: 'Ulm', pension: { cover: 'compulsory', list: [part] } }, settings: { companyNumber: '12345671', payerNumber: '10700001' } })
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
const number = makeSvNumber('15', '1960-02-11', 'M', '26')
const only = (v: FieldValues, name: string) => (v[name] as FieldValues[])[0]!

describe('notices of a payer of pensions', () => {
  test('without an insurance number the payer asks the pension insurance first (§ 28a Abs. 3a SGB IV)', () => {
    const { client } = pensioner()
    const query = (c: Client) => svGroups(w.db, c, svItems(w.db, c, '2026-01', '2026-02-03T10:00:00'), '2026-02-03T10:00:00').filter((g) => g.receiver === '66667777')
    const [group, ...rest] = query(client)
    expect([rest.length, group!.procedure, group!.findings.filter((f) => f.code !== 'VOSZv44')]).toEqual([0, 'payerNumberQuery', []])
    const { records } = checkSvFile(group!.text, '2026-02-03')
    expect(records[0]!.values.vfmm).toBe('ZSTRV')
    expect(records.find((r) => r.name === 'DSVV')!.values).toMatchObject({ bbnrvu: '10700001', kennzrm: '0', vsnr: '' })
    expect(query(pensioner('', number).client)).toEqual([])
  })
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
  test('a change in the past takes back what came later, the newest first, and reports it again', async () => {
    const p = pensioner('', number)
    p.lock('2026-01')
    const clientId = p.client.id
    const change = (validFrom: string, own: object) => w.call('payroll.changePerson', { clientId, id: p.employeeId, validFrom, patch: { pension: { cover: 'compulsory', list: [{ ...part, ...own }] } } })
    const open = async () => ((await w.call('payroll.pensions', { clientId, month: '2026-02' })).notices as { id: number; state: string }[]).filter((n) => n.state === 'open').map((n) => n.id)
    const submit = async (date: string) => w.call('payroll.submitPensionNotices', { clientId, ids: await open(), date })
    const file = (created: string) => p.file(created).map((r) => only(r.values, 'DBZK')).map((z) => [z.kennzst, z.gd, z.gd === '2' ? z.vbaen : z.vbbg, Number(z.vbbetr)])
    await change('2026-07-01', { amount: 520_00 })
    await change('2026-09-01', { amount: 530_00 })
    await submit('2026-09-02')
    await change('2026-05-01', { amount: 515_00 })
    await open()
    // The records for July and September say what they said before: 520.00 and 530.00.
    expect(file('2026-09-20T10:00:00')).toEqual([
      ['J', '2', '20260901', 530_00], ['J', '2', '20260701', 520_00], ['N', '2', '20260501', 515_00], ['N', '2', '20260701', 520_00], ['N', '2', '20260901', 530_00],
    ])
    await submit('2026-09-21')
    // Nothing is withdrawn twice.
    expect(await open()).toEqual([])
  })
  test('an unknown right to aid is settled by the answer for later notices, not for the first one', async () => {
    const p = pensioner('', number)
    p.lock('2026-01')
    const clientId = p.client.id
    const own = (o: object) => ({ pension: { cover: 'compulsory', list: [{ ...part, aid: 'unknown', ...o }] } })
    await w.call('payroll.changePerson', { clientId, id: p.employeeId, validFrom: '2026-01-01', patch: own({}) })
    const { notices } = await w.call('payroll.pensions', { clientId, month: '2026-02' })
    expect(only(p.file('2026-02-01T10:00:00')[0]!.values, 'DBZK').kennzbeih).toBe('U')
    await w.call('payroll.submitPensionNotices', { clientId, ids: [notices[0].id], date: '2026-02-01' })
    await w.call('payroll.savePensionAnswer', { clientId, employeeId: p.employeeId, ref: 'BR-1', from: '2026-01-01', answer: { ...newPensionAnswer(), duty: 'aid' } })
    await w.call('payroll.pensions', { clientId, month: '2026-02' })
    expect(svItems(w.db, p.client, '2026-01', '2026-02-10T10:00:00').filter((i) => i.procedure === 'pensionNotices')).toEqual([])
    await w.call('payroll.changePerson', { clientId, id: p.employeeId, validFrom: '2026-04-01', patch: own({ amount: 505_00, answer: { ...newPensionAnswer(), duty: 'aid' } }) })
    await w.call('payroll.pensions', { clientId, month: '2026-04' })
    expect(p.file('2026-04-10T10:00:00').map((r) => only(r.values, 'DBZK')).map((z) => [z.gd, z.kennzbeih])).toEqual([['2', 'J']])
  })
  test('by hand: in advance, and a change without a change', async () => {
    const p = pensioner('', number)
    p.lock('2026-01')
    const clientId = p.client.id
    const add = (reason: '2' | '5', day: string) => w.call('payroll.addPensionNotice', { clientId, employeeId: p.employeeId, ref: 'BR-1', reason, day })
    const open = async () => ((await w.call('payroll.pensions', { clientId, month: '2026-02' })).notices as any[]).filter((n) => n.state === 'open')
    await expect(add('2', '2026-03-01')).rejects.toThrow('noch nicht gemeldet')
    await add('5', '2026-01-01')
    await expect(add('5', '2026-01-01')).rejects.toThrow('wartet schon')
    const early = (await open()).find((n) => n.title === 'Vorabbescheinigung')
    expect(early).toMatchObject({ removable: true, gaps: [] })
    await w.call('payroll.submitPensionNotices', { clientId, ids: [early.id], date: '2025-12-01' })
    await w.call('payroll.submitPensionNotices', { clientId, ids: (await open()).map((n) => n.id), date: '2026-01-05' })
    await expect(add('5', '2026-01-01')).rejects.toThrow('schon gemeldet')
    await add('2', '2026-03-01')
    expect(p.file('2026-03-02T10:00:00').map((r) => only(r.values, 'DBZK'))).toMatchObject([{ kennzst: 'N', gd: '2', vbbg: '20260101', vbaen: '20260301', vbbetr: '00050000' }])
    const [change] = await open()
    await w.call('payroll.removePensionNotice', { clientId, id: change.id })
    expect(await open()).toEqual([])
  })
  test('another number of the payer: the end under the old one, the beginning under the new one', async () => {
    const p = pensioner('', number)
    p.lock('2026-01')
    const clientId = p.client.id
    const { notices } = await w.call('payroll.pensions', { clientId, month: '2026-02' })
    await w.call('payroll.submitPensionNotices', { clientId, ids: [notices[0].id], date: '2026-01-05' })
    const { settings } = await w.call('payroll.settings', { clientId })
    await w.call('payroll.saveSettings', { clientId, settings: { ...settings, payerNumber: '10700022', payerBefore: [{ number: '10700001', until: '2026-06-30' }] } })
    await w.call('payroll.pensions', { clientId, month: '2026-07' })
    const client = w.db.one<Client>('SELECT * FROM clients WHERE id = ?', [clientId])!
    const [group] = svGroups(w.db, client, svItems(w.db, client, '2026-07', '2026-07-02T10:00:00'), '2026-07-02T10:00:00').filter((g) => g.procedure === 'pensionNotices')
    const records = checkSvFile(group!.text, '2026-07-02').records.slice(2, -1)
    expect(records.map((r) => [r.values.bbnrvu, only(r.values, 'DBZK').gd, only(r.values, 'DBZK').vben])).toEqual([['10700001', '3', '20260630'], ['10700022', '1', '00000000']])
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
      const fileId = w.db.insert('payFiles', { clientId: now.id, sender: '12345671', procedure: 'pensionNotices', receiver: '64672791', number: created.slice(5, 10).replace('-', ''), content: JSON.stringify(g!.items), text: g!.text, createdAt: created })
      const sendingId = w.db.insert('svSendings', { clientId: now.id, fileId, test: 0, server: 'other', name: 'ZAV', request: 'r', state: 'accepted', createdAt: created })
      for (const { id, who, title, about } of g!.items) w.db.insert('svSent', { clientId: now.id, sendingId, record: id, who, title, about: JSON.stringify(about) })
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
    // The day has passed when the file is written: it cannot lie before the file (Grundsätze, 9).
    expect(only(change!, 'DBGD')).toMatchObject({ dtga: '20270210', str: 'Neue Str.', nr: '7' })
    expect(items('2027-02-11T10:00:00')).toEqual([])

    // The pension is privately insured, so there was nothing to report. There is no record that closes an account.
    await w.call('payroll.changePerson', { clientId: p.client.id, id: p.employeeId, validFrom: '2026-01-01', patch: { pension: { cover: 'private', list: [part] } } })
    await w.call('payroll.pensions', { clientId: p.client.id, month: '2026-02' })
    const back = store('2027-03-01T10:00:00')
    expect(back.map((v) => [v.ke, v.kennzst, v.gd, v.dsid_ur])).toEqual([['DSZK', 'J', '02', change!['ds-id']], ['DSZK', 'J', '01', account!['ds-id']], ['DSVZ', undefined, '01', undefined]])
    expect(items('2027-03-02T10:00:00')).toEqual([])
  })
  test('another address for letters and the mandate to debit: with the first notice, changed, and taken back (Grundsätze, 9)', () => {
    const post = { name: 'Muster GmbH, Postfach', street: '', box: '100200', zip: '89070', city: 'Ulm', country: '' }
    const mandate = { insurer: '67450665', creditor: 'DE98ZZZ09999999999', iban: 'DE02120300000000202051', from: '2027-03-01', payer: true }
    const x = { sender: '12345671', company: '12345671' }
    const s = { id: 'a1', insurer: '67450665', payer: '10700001', firm: { name: 'Muster GmbH', street: 'Weg 1', zip: '89073', city: 'Ulm' }, sender: { companyNumber: '12345671', name: 'Muster GmbH', zip: '89073', city: 'Ulm', street: 'Weg', houseNumber: '1', contact: { sex: 'W' as const, name: 'Eva Muster', phone: '0711 123', fax: '', email: 'lohn@example.de' } } }
    const [first, moved, gone] = [
      accountRecord({ ...x, created: '2027-02-10T10:00:00' }, { ...s, post, mandate }),
      (before: FieldValues) => accountRecord({ ...x, created: '2027-04-10T10:00:00' }, { ...s, post: { ...post, box: '300' }, mandate: { ...mandate, iban: 'DE89370400440532013000', from: '2027-05-01' }, change: { from: '2027-04-15', before } }),
      (before: FieldValues) => accountRecord({ ...x, created: '2027-06-10T10:00:00' }, { ...s, change: { from: '2027-06-20', before } }),
    ]
    const a = sentForm(first)
    expect([a.gd, a.mmgd, a.mmko, a.mmdl, a.mmsl]).toEqual(['01', 'J', 'J', 'N', 'J'])
    expect(only(a, 'DBKO')).toMatchObject({ dtga: '00000000', name1: 'Muster GmbH, Postfach', postfach: '100200', plz: '89070', kennzl: 'N' })
    expect(only(a, 'DBSL')).toMatchObject({ dtga: '20270301', glid: 'DE98ZZZ09999999999', ktih: 'Muster GmbH', str: 'Weg', nr: '1', iban: 'DE02120300000000202051', kennzw: 'N' })
    const b = sentForm(moved(accountSoFar([a])))
    expect([b.gd, b.mmgd, b.mmko, b.mmdl, b.mmsl]).toEqual(['02', 'N', 'J', 'N', 'J'])
    expect([only(b, 'DBKO').dtga, only(b, 'DBKO').postfach, only(b, 'DBSL').dtga, only(b, 'DBSL').iban]).toEqual(['20270415', '300', '20270501', 'DE89370400440532013000'])
    const c = sentForm(gone(accountSoFar([a, b])))
    // A mandate ends six days after the record at the earliest (DBSL012).
    expect([only(c, 'DBKO'), only(c, 'DBSL')]).toMatchObject([{ kennzl: 'J', dtga: '20270620', postfach: '300' }, { kennzw: 'J', dtga: '20270616', iban: 'DE89370400440532013000' }])
    expect(accountChanges(accountRecord({ ...x, created: '2027-07-10T10:00:00' }, s), accountSoFar([a, b, c]))).toEqual([])
  })
  test('a firm that only pays pensions has its files with the Zahlstellennummer alone, and a mandate of its own', async () => {
    const { client, lock } = pensioner('24680246', number)
    lock('2026-01')
    await w.call('payroll.pensions', { clientId: client.id, month: '2026-02' })
    const read = () => w.db.one<Client>('SELECT * FROM clients WHERE id = ?', [client.id])!
    saveClientSetting(w.db, client.id, 'payroll', { ...payrollSettings(read()), companyNumber: '' })
    const mandate = { insurer: '67450665', creditor: 'DE98ZZZ09999999999', iban: 'DE02120300000000202051', from: '2027-03-01' }
    const save = (mandates: object[]) => w.call('payroll.saveFirmData', { clientId: client.id, notice: null, form: '', branch: '', payerChange: null, post: null, mandates })
    await save([{ ...mandate, payer: true }, mandate])
    await expect(save([{ ...mandate, payer: true }, { ...mandate, payer: true }])).rejects.toThrow('je eins')
    const items = svItems(w.db, read(), '2027-02', '2027-02-10T10:00:00').filter((i) => !i.title.startsWith('Anmeldung'))
    expect(items.map((i) => i.title)).toEqual(['Beitragsnachweis Februar 2027', 'Zahlstellenkonto einrichten', 'Beginn des Versorgungsbezugs zum 01.01.2026'])
    expect(only(sentForm(items[1]!.record as Parameters<typeof sentForm>[0]), 'DBSL')).toMatchObject({ iban: 'DE02120300000000202051' })
    const page = await w.call('payroll.svFiles', { clientId: client.id, month: '2026-02' })
    expect([page.companyNumber, page.payer]).toEqual(['', true])
  })
  test('without the tax firm its data are deleted from the account', () => {
    const values = (x: Partial<SvFrame>, change?: AccountSource['change']) => {
      const s = { id: 'a1', insurer: '67450665', payer: '10700001', firm: { name: 'Muster GmbH', street: 'Weg 1', zip: '89073', city: 'Ulm' }, sender: { companyNumber: '87654322', name: 'Kanzlei Muster', zip: '70173', city: 'Stuttgart', street: 'Marktplatz', houseNumber: '1', contact: { sex: 'W' as const, name: 'Eva Muster', phone: '0711 123', fax: '', email: 'lohn@example.de' } } }
      return sentForm(accountRecord({ created: '2027-02-10T10:00:00', sender: '87654322', company: '12345671', ...x }, { ...s, ...(change ? { change } : {}) }))
    }
    const before = values({})
    const now = values({ sender: '12345671' }, { from: '2027-02-01', before })
    expect([now.gd, now.mmgd, now.mmdl]).toEqual(['02', 'J', 'J'])
    expect(only(now, 'DBDL')).toMatchObject({ dtga: '20270210', kennzl: 'J', name1: 'Kanzlei Muster' })
    // The payer names its own contact now.
    expect(only(now, 'DBGD')).toMatchObject({ 'name-ap': 'Eva Muster' })
  })
})
