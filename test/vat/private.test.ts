import { expect, test } from 'bun:test'
import { post } from '../../src/server/modules/ledger/service.ts'
import { testClient, world } from '../helpers.ts'

const w = await world()
const { db, call } = w
const person = (extra: Parameters<typeof testClient>[1] = {}) => testClient(db, { legalForm: 'privat', vatMethod: 'none', vatPeriod: 'none', ...extra })
/** What the menu goes by, asked for one client and for the list. */
async function vatOf(clientId: number): Promise<boolean> {
  const { vat } = await call('clients.get', { clientId })
  expect((await call('clients.list')).find((c: { id: number }) => c.id === clientId).vat).toBe(vat)
  return vat
}
const taxReturn = (clientId: number, data: unknown) =>
  db.insert('taxReturns', { clientId, year: 2025, kind: 'est', data: JSON.stringify(data), createdAt: '2026-01-05', updatedAt: '2026-01-05' })

test('a private person has nothing to do with VAT, a company always', async () => {
  expect(await vatOf(person().id)).toBe(false)
  expect(await vatOf(testClient(db, { legalForm: 'gmbh', vatMethod: 'none', vatPeriod: 'none' }).id)).toBe(true)
})

test('a VAT ID or a chosen taxation, as for an opted rental, brings VAT into the menu', async () => {
  expect(await vatOf(person({ vatId: 'DE123456788' }).id)).toBe(true)
  expect(await vatOf(person({ vatMethod: 'ist', vatPeriod: 'year' }).id)).toBe(true)
})

test('so does what is booked or filed', async () => {
  const rent = person()
  post(db, rent.id, [{ date: '2026-03-01', amount: 119_000, side: 'S', account: '1200', contra: '8400' }])
  // Without a taxation nothing carries VAT: the plain booking alone does not count.
  expect(await vatOf(rent.id)).toBe(false)
  db.update('clients', rent.id, { vatMethod: 'soll', vatPeriod: 'quarter' })
  post(db, rent.id, [{ date: '2026-04-01', amount: 119_000, side: 'S', account: '1200', contra: '8400' }])
  // The option has ended; its bookings are still there and may have to be corrected.
  db.update('clients', rent.id, { vatMethod: 'none', vatPeriod: 'none' })
  expect(await vatOf(rent.id)).toBe(true)
  const filed = person()
  db.insert('vatReturns', { clientId: filed.id, kind: 'ust', period: '2025', figures: '{}', options: '{}', payable: 0, corrected: 0, createdAt: '2026-01-05' })
  expect(await vatOf(filed.id)).toBe(true)
})

test('a business in the income tax return counts, unless its books are those of another client', async () => {
  const own = person()
  taxReturn(own.id, { 'person:A': [{ id: '1', values: { firstName: 'Ida' } }], 'business:B': [{ id: '1', values: { name: 'Nähstube', kind: 'trade' } }], note: 'x' })
  expect(await vatOf(own.id)).toBe(true)
  const elsewhere = person()
  taxReturn(elsewhere.id, { 'business:A': [{ id: 'own', values: { name: 'Café', client: 3 } }] })
  expect(await vatOf(elsewhere.id)).toBe(false)
  const empty = person()
  taxReturn(empty.id, { 'business:A': [{ id: '1', values: { kind: 'trade' } }], 'rental:A': [{ id: '1', values: { name: 'Haus' } }] })
  expect(await vatOf(empty.id)).toBe(false)
})
