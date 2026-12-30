import { beforeAll, expect, test } from 'bun:test'
import { emptyLine, templateFor, withCode } from '../../src/web/pages/booking/line.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const save = (clientId: number, input: object) => w.call('booking.saveTemplate', { clientId, firmWide: false, entry: {}, ...input })

test('a code typed as the text brings text, account and key, and leaves what is typed', async () => {
  const c = testClient(w.db)
  await save(c.id, { name: 'Miete', code: 'Mi', entry: { text: 'Miete {Monat} {Jahr}', contra: '4210', account: '1200', side: 'H', amount: 119000 } })
  await save(c.id, { name: 'Bewirtung', code: 'bw', entry: { text: 'Bewirtung …', contra: '4650', taxKey: '9' } })
  const list = await w.call('booking.templates', { clientId: c.id })
  const line = { ...emptyLine('2026-03-15'), amount: 50000 }
  expect(withCode(line, templateFor(' mi ', list)!)).toEqual({ text: 'Miete März 2026', contra: '4210', account: '1200', side: 'H' })
  expect(withCode({ ...line, account: '1000', contra: '4660' }, templateFor('BW', list)!)).toEqual({ text: 'Bewirtung ', taxKey: '9' })
  // Only the code alone counts: a text that starts with it stays a text.
  expect(templateFor('Mi Casa', list)).toBeNull()
  expect(templateFor('', list)).toBeNull()
})

test('a code stands for one template; the one of the client goes before the one of the firm', async () => {
  const c = testClient(w.db)
  await save(c.id, { name: 'Kanzlei', code: 'po', firmWide: true, entry: { text: 'Porto' } })
  await save(c.id, { name: 'Eigene', code: 'PO', entry: { text: 'Paketdienst' } })
  expect(templateFor('po', await w.call('booking.templates', { clientId: c.id }))!.text).toBe('Paketdienst')
  expect(save(c.id, { name: 'Dritte', code: 'po' })).rejects.toThrow('Das Kürzel po gibt es schon.')
  expect(save(c.id, { name: 'Vierte', code: 'zwei worte' })).rejects.toThrow('ohne Leerzeichen')
  // Without a code there is nothing to clash.
  await save(c.id, { name: 'Fünfte' })
  await save(c.id, { name: 'Sechste' })
})
