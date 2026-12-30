/** Files for SOKA-BAU on their way: Gemeinsame Grundsätze Technik, Anlagen 2 and 4; Grundsätze der ULAK, section 3. */
import { afterAll, beforeAll, expect, setSystemTime, test } from 'bun:test'
import { unzipSync } from 'fflate'
import { newConstruction, noConstruction } from '../../src/core/payroll/constructionRates.ts'
import { getClient } from '../../src/server/access.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { fundReport } from '../../src/server/modules/payroll/construction.ts'
import { changeEmployee } from '../../src/server/modules/payroll/service.ts'
import { payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { type World, world } from '../helpers.ts'
import { approval, listen, start } from './transportWorld.ts'

listen()
let w: World
beforeAll(async () => {
  setSystemTime(new Date('2027-02-05T09:00:00'))
  w = await world()
})
afterAll(() => void setSystemTime())

test('a month goes out with the number of the program, says in the order record what is in it, and counts as reported', async () => {
  const p = await start(w)
  saveClientSetting(w.db, p.clientId, 'payroll', { ...payrollSettings(getClient(w.db, p.clientId)), since: '2027-01', construction: { ...noConstruction, fund: 'bau', account: '81004711', filesFrom: '2027-01' } })
  changeEmployee(w.db, p.clientId, p.employeeId, { construction: { ...newConstruction(), number: '0471100123456' } }, { validFrom: '2026-02-01' })
  await w.call('clients.addYear', { clientId: p.clientId, start: '2027-01-01', end: '2027-12-31' })
  p.lock('2027-01')
  const write = () => p.write('fund', '74876566', '2027-02')
  const id = await write()
  await expect(p.call('sendSvFile', { id })).rejects.toThrow('nur mit der Softwarenummer')
  await expect(w.call('payroll.saveSvTransport', { ...approval(), fund: '4711' })).rejects.toThrow('beginnt mit S')
  await w.call('payroll.saveSvTransport', { ...approval(), fund: 'S1234567' })

  const pair = unzipSync(new Uint8Array(await (await w.fetch(`payroll/${p.clientId}/sv-file/${id}/encrypted`)).arrayBuffer()))
  const [name] = Object.keys(pair).filter((n) => n.endsWith('.AUF'))
  const order = new TextDecoder('latin1').decode(pair[name!]!)
  expect([order.slice(19, 24), order.slice(27, 32), order.slice(62, 70)]).toEqual(['EUKV0', 'URM  ', '74876566'])

  // Another pay since the file was written: it does not go out.
  changeEmployee(w.db, p.clientId, p.employeeId, { construction: { ...newConstruction(), number: '0471100123457' } }, { validFrom: '2026-02-01' })
  await expect(p.call('sendSvFile', { id })).rejects.toThrow('haben sich geändert')
  expect(await p.call('sendSvFile', { id: await write() })).toMatchObject({ state: 'accepted' })
  expect(fundReport(w.db, getClient(w.db, p.clientId), '2027-01')!.submittedAt).toBe('2027-02-05')
})
