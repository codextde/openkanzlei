import { expect, test } from 'bun:test'
import { testClient, world } from '../helpers.ts'

const entry = JSON.stringify({ debit: '4210', credit: '1200', amount: 150000, text: 'Miete' })
/** Two recurring bookings, the first one with the column written over. */
async function broken(column: string, value: string) {
  const w = await world()
  const client = testClient(w.db)
  const add = (name: string, start: string) => w.db.insert('recurring', { clientId: client.id, kind: 'repeat', name, every: 'month', day: 1, start, entry, createdAt: '2026-01-01T00:00:00.000Z' })
  const bad = add('Miete Lager', '2026-03')
  const good = add('Miete Büro', '2026-01')
  w.db.update('recurring', bad, { [column]: value })
  const read = (name: string) => w.fetch(name, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ clientId: client.id }) })
  return { w, client, bad, good, read }
}
const named = (r: Response) => JSON.parse(decodeURIComponent(r.headers.get('x-openkanzlei-unreadable') ?? '%5B%5D')) as string[]

test('one broken row does not take down its list: the others come, the page names it with its month', async () => {
  const { bad, good, read } = await broken('entry', '{"debit":')
  const response = await read('booking.recurring')
  expect(response.status).toBe(200)
  expect(((await response.json()) as { id: number }[]).map((r) => r.id)).toEqual([good])
  expect(named(response)).toEqual([`Wiederkehrende Buchung von März 2026, Nummer ${bad}`])
})
test('a list that is fine names nothing', async () => {
  const { read } = await broken('name', 'Miete Halle')
  const response = await read('booking.recurring')
  expect(((await response.json()) as unknown[]).length).toBe(2)
  expect(named(response)).toEqual([])
})
test('what writes stops at a broken row and says which one', async () => {
  const { w, client, bad, good } = await broken('entry', 'kaputt')
  await expect(w.call('booking.removeRecurring', { clientId: client.id, id: good })).rejects.toThrow(`Nicht lesbar: Wiederkehrende Buchung von März 2026, Nummer ${bad}.`)
})
