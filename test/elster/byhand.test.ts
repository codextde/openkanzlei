import { expect, setDefaultTimeout, test } from 'bun:test'
import { pluginName, sendable } from '../../src/core/elster/envelope.ts'
import { el } from '../../src/core/xml.ts'
import { type FilingType, getFiling, prepareFiling } from '../../src/server/modules/elster/service.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { testClient, world } from '../helpers.ts'

setDefaultTimeout(60_000)
/** Their field codes stand only in the schema for registered makers, so nothing of these kinds may go out. */
const byHand: FilingType[] = ['ESt', 'KSt', 'GewSt', 'EUER', 'Feststellung', 'LStB', 'Sonstige']

test('income, corporation and trade tax are not offered for sending', () => {
  expect(byHand.filter(sendable)).toEqual([])
  expect((['UStVA', 'UStDV', 'UStSVA', 'ZM', 'LStA', 'USt', 'EBilanz'] as const).filter((t) => !sendable(t))).toEqual([])
  expect(() => pluginName('ESt', '2026')).toThrow()
})

test('entries prepared before stay in the list but cannot be sent, whatever is set up', async () => {
  const { db, call, fetch } = await world()
  const c = testClient(db, { taxNumber: '2884081508157', taxOffice: '2884' })
  // Everything ERiC needs seems to be there.
  setSetting(db, 'elster', { path: '/opt/eric', version: '44.1.6.0', manufacturerId: '74931', test: false, certificate: { name: 'k.pfx', path: '/opt/k.pfx', pin: null, info: '' }, privacy: { at: '2027-01-01', by: 'x' } })
  for (const type of byHand) {
    const id = prepareFiling(db, { clientId: c.id, type, period: '2025', version: '2025', title: `${type} 2025`, payload: el('E10', { version: 2025 }, el('Vorsatz')), summary: [] })
    for (const status of ['draft', 'checked', 'approved', 'failed']) {
      db.update('filings', id, { status })
      for (const test of [true, false]) await expect(call('elster.send', { clientId: c.id, id, pin: '123456', test })).rejects.toThrow('nicht über ERiC senden')
      expect(getFiling(db, c.id, id).status).toBe(status as never)
    }
    // The check runs without ERiC and names the other way.
    const { byEric, problems } = await call('elster.check', { clientId: c.id, id })
    expect([byEric, problems.at(-1).text]).toEqual([false, expect.stringContaining('im Portal')])
    expect(await call('elster.get', { clientId: c.id, id })).toMatchObject({ sendable: false })
    // No message for the tax office, only our own values.
    expect(await (await fetch(`elster/${c.id}/${id}/xml`)).text()).not.toContain('TransferHeader')
  }
  expect((await call('elster.outbox', {})).filter((f: { sendable: boolean }) => f.sendable)).toEqual([])
})
