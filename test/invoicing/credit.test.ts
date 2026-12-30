import { expect, test } from 'bun:test'
import { testClient, world } from '../helpers.ts'

const w = await world()
const c = testClient(w.db, { street: 'Weg 1', zip: '74523', city: 'Schwäbisch Hall', taxNumber: '84/081/50815', iban: 'DE02120300000000202051' })
const call = (name: string, input = {}) => w.call(`invoicing.${name}`, { clientId: c.id, ...input })
const address = { name: 'Hotel Adler KG', street: 'Marktplatz 11', zip: '74523', city: 'Schwäbisch Hall', email: 'einkauf@adler.example', termDays: 14 }

test('before an invoice, order or delivery goes over the credit limit there is a warning', async () => {
  const { id: partnerId } = await call('saveCustomer', { customer: { ...address, creditLimit: 200_000 } })
  const customer = async () => (await call('customers')).find((x: { id: number }) => x.id === partnerId)
  expect(await customer()).toMatchObject({ creditLimit: 200_000, owes: 0 })
  const draft = async (kind: string, unitPrice: number) => (await call('save', { kind, doc: { date: '2026-12-10', partnerId, deliveryDate: '2026-12-08', dueDate: '2026-12-24', lines: [{ name: 'Regal', quantity: 1, unit: 'H87', unitPrice, rate: 19 }] } })).id
  const warnings = async (id: number) => (await call('issues', { id })).filter((i: { path: string }) => i.path === 'creditLimit').map((i: { level: string; message: string }) => `${i.level}: ${i.message}`)
  const first = await draft('invoice', 100_000)
  expect(await warnings(first)).toEqual([])
  await call('finalize', { id: first })
  expect(await customer()).toMatchObject({ owes: 119_000 })
  const text = 'warning: Das Kreditlimit von 2.000,00 € ist überschritten: 1.190,00 € sind offen, mit diesem Beleg 2.380,00 €.'
  for (const kind of ['invoice', 'order', 'delivery']) expect(await warnings(await draft(kind, 100_000))).toEqual([text])
  expect(await warnings(await draft('quote', 100_000))).toEqual([])
  // Without the field, e.g. from an import, the limit stays; empty takes it away.
  await call('saveCustomer', { id: partnerId, customer: address })
  expect((await customer()).creditLimit).toBe(200_000)
  await call('saveCustomer', { id: partnerId, customer: { ...address, creditLimit: null } })
  expect(await customer()).toMatchObject({ creditLimit: null, owes: null })
})
