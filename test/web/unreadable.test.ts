import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test'
import { api, mustBeWhole } from '../../src/web/api.ts'
import { allPages } from '../../src/web/kit/index.ts'
import { testClient, type World, world } from '../helpers.ts'

/** Five bank transactions, the third one broken: what the browser makes of them. */
let w: World
let clientId: number
let accountId: number
const spies = [spyOn(console, 'error').mockImplementation(() => {})]
const real = globalThis.fetch
const query = () => ({ clientId, accountId, state: 'all' as const, from: '2026-01-01', to: '2026-12-31', limit: 2 })
const load = () => allPages(async (offset) => { const r = await api.bank.transactions.call({ ...query(), offset }); return { rows: r.rows, count: r.counts.open + r.counts.booked } })

beforeAll(async () => {
  w = await world()
  clientId = testClient(w.db).id
  const createdAt = '2026-01-01T00:00:00.000Z'
  accountId = w.db.insert('bankAccounts', { clientId, kind: 'giro', name: 'Konto', account: '1200', createdAt })
  for (let i = 1; i <= 5; i++) w.db.insert('bankTransactions', { clientId, bankAccountId: accountId, date: `2026-01-0${i}`, amount: i * 100, valueDate: `2026-01-0${i}`, name: `Zahlung ${i}`, text: `P${i}`, hash: `h${i}` })
  globalThis.fetch = ((path: string, init: RequestInit) => w.fetch(path.replace('/api/', ''), init)) as typeof fetch
})
afterAll(() => {
  globalThis.fetch = real
  for (const s of spies) s.mockRestore()
})

test('a list that is fine goes into the file as a whole', async () => {
  expect((await load()).map((r) => r.date).sort()).toEqual(['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05'])
  expect(() => mustBeWhole()).not.toThrow()
})
test('no file and no form takes a list with a hole: the row is named', async () => {
  w.db.run("UPDATE bankTransactions SET parts = '{' WHERE date = '2026-01-03'")
  await expect(load()).rejects.toThrow(/^Nicht lesbar: .+ vom 03\.01\.2026, Nummer \d+\. Ohne diesen Eintrag/)
})
