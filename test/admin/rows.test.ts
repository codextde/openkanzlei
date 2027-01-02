import { expect, setDefaultTimeout, test } from 'bun:test'
import { z } from 'zod'
import { today } from '../../src/core/dates.ts'
import { createApp } from '../../src/server/app.ts'
import { client, type Module, type Proc } from '../../src/server/module.ts'
import { modules } from '../../src/server/modules/index.ts'
import { readRows } from '../../src/server/rows.ts'
import { testClient, world } from '../helpers.ts'
import { signIn, staffMember } from '../hr/helpers.ts'

setDefaultTimeout(180_000)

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
test('more broken rows than a header can hold: twenty names, and how many are left', async () => {
  const { w, client, read } = await broken('entry', '{')
  for (let i = 0; i < 24; i++) w.db.insert('recurring', { clientId: client.id, kind: 'repeat', name: `Nr. ${i}`, every: 'month', day: 1, start: '2026-02', entry: '{', createdAt: '2026-01-01T00:00:00.000Z' })
  const names = named(await read('booking.recurring'))
  expect(names).toHaveLength(21)
  expect(names.at(-1)).toBe('5 weitere')
})
test('a procedure that only asks for the right to read, but writes: nothing worked out without the broken row is kept', async () => {
  const { w, client: owner } = await broken('entry', '{')
  const half = client('rewe:read', { write: z.boolean() }, (c, i) => {
    const count = readRows('Wiederkehrende Buchung', c.db.all<{ id: number; entry: string }>('SELECT id, entry FROM recurring WHERE clientId = ?', [c.clientId]), (r) => JSON.parse(r.entry) as unknown).length
    if (i.write) c.db.run('UPDATE clients SET notes = ? WHERE id = ?', [`${count} Buchungen`, c.clientId])
    return count
  })
  const app = createApp({ db: w.db, modules: { ...modules, probe: { api: { half } } as Module } })
  const ask = (write: boolean) => app(new Request('http://localhost/api/probe.half', { method: 'POST', headers: { cookie: w.cookie, 'content-type': 'application/json' }, body: JSON.stringify({ clientId: owner.id, write }) }))
  expect(await (await ask(false)).json()).toBe(1)
  const refused = await ask(true)
  expect([refused.status, ((await refused.json()) as { error: string }).error]).toEqual([409, expect.stringContaining('Nicht lesbar: Wiederkehrende Buchung')])
  expect(w.db.value('SELECT notes FROM clients WHERE id = ?', [owner.id])).toBeNull()
})

const at = '2026-01-01T00:00:00.000Z'
/** What this person is told to be missing. */
const askAs = async (who: Pick<ReturnType<typeof signIn>, 'fetch'>, name: string, input: object) => {
  const r = await who.fetch(name, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
  return { body: (await r.json()) as any, names: named(r) }
}
test('a broken wage payment is not named without the right for payroll, and the sum of the wages stays right', async () => {
  const w = await world()
  const { id: clientId, ...rest } = testClient(w.db)
  const pay = (purpose: string, items = '[]') => w.db.insert('bankPayments', { clientId, kind: 'transfer', purpose, name: 'Empfänger', iban: 'DE02120300000000202051', amount: 1000, text: 'Lohn', date: '2026-03-31', items, createdAt: at })
  pay('salary')
  const wage = pay('salary', '{')
  const input = { clientId, state: 'list' }
  const seen = await askAs(signIn(w, 'client', { client: { id: clientId, ...rest }, perms: { bank: 'read' } }), 'bank.payments', input)
  expect([seen.names, seen.body.wages[0].count, seen.body.wages[0].amount]).toEqual([[], 2, 2000])
  const entitled = await askAs(signIn(w, 'client', { client: { id: clientId, ...rest }, perms: { bank: 'read', lohn: 'read' } }), 'bank.payments', input)
  expect(entitled.names).toEqual([`Zahlung vom 31.03.2026, Nummer ${wage}`])
  // A supplier that is on the list already may be offered twice: the page says what it could not look into, the payment itself stops.
  const supplier = pay('supplier', '{')
  const range = { clientId, kind: 'supplier', date: '2026-04-01', next: '2026-04-08' }
  expect((await askAs(signIn(w, 'client', { client: { id: clientId, ...rest }, perms: { bank: 'read' } }), 'bank.suggestions', range)).names).toEqual([`Zahlung vom 31.03.2026, Nummer ${supplier}`])
  await expect(w.call('bank.payItems', { clientId, kind: 'supplier', date: '2026-04-01', perPartner: true, items: [{ entryId: 1, amount: 1, discount: 0 }] })).rejects.toThrow(`Nummer ${supplier}`)
})
test('a check of the firm that was never sent is not named in the portal', async () => {
  const w = await world()
  const owner = testClient(w.db)
  const check = (month: string, clientAt: string | null) => w.db.insert('reportChecks', { clientId: owner.id, month, checkedAt: at, locked: 1, findings: '{', clientAt })
  check('2026-01', null)
  const sent = check('2026-02', at)
  const { names } = await askAs(signIn(w, 'client', { client: owner, perms: { rewe: 'read' } }), 'reports.warnings', { clientId: owner.id })
  expect(names).toEqual([`Prüfung der Frühwarnung von Februar 2026, Nummer ${sent}`])
})
test('the broken absence of a colleague neither stops the own page nor is it named there', async () => {
  const w = await world()
  const owner = testClient(w.db)
  const [me, other] = [staffMember(w, owner), staffMember(w, owner, { firstName: 'Mia' })]
  const start = today()
  w.db.insert('hrAbsences', { clientId: owner.id, employeeId: other, kind: 'sick', start, end: start, days: 1, status: 'approved', data: '{', createdAt: at })
  const { team } = await signIn(w, 'employee', { client: owner, employeeId: me }).call('hr.myLeave', { job: me })
  expect(team.map((t: { name: string }) => t.name)).toEqual([expect.stringContaining('Mia')])
})
test('the settings of one client take down no page of the firm', async () => {
  const w = await world()
  const bad = testClient(w.db, { name: 'Kaputt GmbH' })
  testClient(w.db, { name: 'Heil GmbH' })
  w.db.run("UPDATE clients SET settings = '{' WHERE id = ?", [bad.id])
  const input = { year: 2026, month: '2026-03', from: '2026-01-01', to: '2026-12-31', date: '2026-03-31' }
  const down: string[] = []
  let asked = 0
  for (const [name, m] of Object.entries(modules as Record<string, Module>)) for (const [proc, p] of Object.entries(m.api) as [string, Proc][]) {
    if (p.access !== 'firm' || !(p.reads ?? p.permission?.endsWith(':read')) || !p.input.safeParse(input).success) continue
    const r = await w.fetch(`${name}.${proc}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
    asked++
    if (r.status === 500 || (await r.text()).includes('Nicht lesbar')) down.push(`${name}.${proc}`)
  }
  expect(asked).toBeGreaterThan(70)
  expect(down).toEqual([])
})
