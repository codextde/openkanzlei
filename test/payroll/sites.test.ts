/**
 * Several establishments of one employer: every notice names the Betriebsnummer of the place of work (BBNRVU) and beside it the one the contributions are shown under (HABBNR).
 * GemRS Meldeverfahren of 17 June 2026, 4.4.1 and 4.4.2; Gemeinsame Grundsätze § 28b SGB IV, 2.9 and Anlage 4.
 */
import { beforeAll, expect, test } from 'bun:test'
import { checkSvFile } from '../../src/core/payroll/svRecords.ts'
import { getClient } from '../../src/server/access.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { listNotices, refreshNotices, submitNotice } from '../../src/server/modules/payroll/notices.ts'
import { svItems } from '../../src/server/modules/payroll/svFiles.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
const branch = { number: '99301353', name: 'Werk Dresden', street: 'Sternplatz 7', zip: '01067', city: 'Dresden' }
function firm(record = {}) {
  const p = person(w.db, { record: { svNumber: '15070685C108', birthDate: '1985-06-07', sex: 'w', activityKey: '333222211', street: 'Weg 1', zip: '89073', city: 'Ulm', insurer: '67450665', start: '2026-01-01', ...record }, settings: { companyNumber: '12345671', since: '2026-01', sites: [branch] } })
  w.db.update('clients', p.client.id, { street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 1234', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  const client = () => getClient(w.db, p.client.id)
  const notices = () => (refreshNotices(w.db, client()), listNotices(w.db, client()))
  /** Betriebsnummern in the file, by reason. */
  const numbers = async (month: string) => {
    const { groups } = await w.call('payroll.svFiles', { clientId: p.client.id, month })
    const g = groups.find((x: { procedure: string }) => x.procedure === 'notices')
    const id = await w.call('payroll.writeSvFile', { clientId: p.client.id, month, procedure: 'notices', receiver: g.receiver, id: null })
    return checkSvFile(w.db.value<string>('SELECT text FROM payFiles WHERE id = ?', [id])!, '2027-01-10').records.filter((r) => r.name === 'DSME').map((r) => [r.values.gd, r.values.kennzst ?? (r.values.DBME as { kennzst: string }[])[0]!.kennzst, r.values.bbnrvu, r.values.habbnr])
  }
  return { ...p, client, notices, numbers }
}

test('the notice names the place of work, and the main number beside it', async () => {
  const p = firm({ site: branch.number })
  p.lock('2026-01')
  const [entry] = p.notices()
  expect(entry!.fields).toContainEqual(['Betriebsnummer des Beschäftigungsbetriebs', '99301353'])
  expect(entry!.fields).toContainEqual(['Hauptbetriebsnummer', '12345671'])
  expect(await p.numbers('2026-01')).toEqual([['10', 'N', '99301353', '12345671']])
})

test('a move to another establishment ends one period and begins the next', async () => {
  const p = firm()
  p.lock('2026-01')
  await w.call('payroll.changePerson', { clientId: p.client().id, id: p.employeeId, validFrom: '2026-02-01', patch: { site: branch.number } })
  p.lock('2026-02')
  expect(p.notices().map((n) => [n.reason, n.fields.find(([k]) => k === 'Beginn' || k === 'Zeitraum')![1]]).sort()).toEqual([['10', '01.01.2026'], ['13', '01.02.2026'], ['33', '01.01.2026 bis 31.01.2026']])
  expect((await p.numbers('2026-02')).sort()).toEqual([['10', 'N', '12345671', '12345671'], ['13', 'N', '99301353', '12345671'], ['33', 'N', '12345671', '12345671']])
})

test('a wrong establishment: the notice is withdrawn under the old number and made anew', async () => {
  const p = firm()
  p.lock('2026-01')
  submitNotice(w.db, p.client(), p.notices()[0]!.id, { ticket: 'A1', date: '2026-02-05', userId: 1 })
  await w.call('payroll.changePerson', { clientId: p.client().id, id: p.employeeId, validFrom: '2026-01-01', patch: { site: branch.number } })
  p.notices()
  expect((await p.numbers('2026-01')).sort()).toEqual([['10', 'J', '12345671', '12345671'], ['10', 'N', '99301353', '12345671']])
})

test('numbers have to be right, and one that is in use stays', async () => {
  const p = firm({ site: branch.number })
  const { settings } = await w.call('payroll.settings', { clientId: p.client().id })
  const save = (sites: object[], more = {}) => w.call('payroll.saveSettings', { clientId: p.client().id, settings: { ...settings, sites, ...more } })
  await expect(save([])).rejects.toThrow('Werk Dresden')
  await expect(save([branch, { ...branch, number: '12345678', name: 'Werk Ulm' }])).rejects.toThrow('Betriebsnummer')
  await expect(save([branch, { ...branch, number: '12345671', name: 'Werk Ulm' }])).rejects.toThrow('nur einmal')
  // The number of an insurer is not one of an employer (AOK Baden-Württemberg).
  await expect(save([branch], { companyNumber: '67450665' })).rejects.toThrow('Krankenkasse')
})

test('the Bundesagentur gets the data of every establishment', async () => {
  const p = firm()
  saveClientSetting(w.db, p.client().id, 'svFiles', { accident: { office: '15250094', firm: '123456789016001', institution: '' }, form: '35001', branch: '47811' })
  const items = () => svItems(w.db, p.client(), '2027-01', '2027-01-10T10:00:00').filter((i) => i.about.what === 'firm').map((i) => { const x = (i.record as Record<string, any>).DXBD; return [i.title, x.Daten_Adressierung.Betriebsnummer_Beschaeftigungsbetrieb, x.Daten_Beschaeftigungsbetrieb.Ort_Beschaeftigungsbetrieb] })
  expect(items()).toEqual([['Alle Daten des Betriebs', '12345671', 'Stuttgart'], ['Alle Daten des Betriebs', '99301353', 'Dresden']])
  await w.call('payroll.firmKnown', { clientId: p.client().id })
  expect(items()).toEqual([])
})
