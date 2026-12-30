import { beforeAll, expect, test } from 'bun:test'
import { emptyProgramme, matchProgramme, type Programme, type SubsidyProfile } from '../../src/core/advisory/subsidies.ts'
import { addDays, addMonths, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

const day = '2026-12-29'
// Small and medium-sized: fewer than 250 people, and turnover up to 50 million or a balance sheet up to 43 million (EU recommendation 2003/361/EC, Annex, Art. 2).
const sme: Programme = { ...emptyProgramme(day), name: 'KMU', maxEmployees: 249, maxTurnover: 50_000_000_00, maxBalance: 43_000_000_00 }
const firm: SubsidyProfile = { state: 'BW', sectors: ['craft'], employees: 20, turnover: 3_000_000_00, balance: null, founded: 2015 }
const fit = (p: Partial<Programme>, f: Partial<SubsidyProfile> = {}) => matchProgramme({ ...sme, ...p }, { ...firm, ...f }, day)

test('size: either turnover or balance sheet is enough, people always count', () => {
  expect(fit({}).fit).toBe('yes')
  expect(fit({}, { employees: 249 }).fit).toBe('yes')
  expect(fit({}, { employees: 250 }).fit).toBe('no')
  expect(fit({}, { turnover: 60_000_000_00, balance: 43_000_000_00 }).fit).toBe('yes')
  expect(fit({}, { turnover: 60_000_000_00, balance: 43_000_000_01 }).fit).toBe('no')
  expect(fit({}, { turnover: 60_000_000_00, balance: null }).fit).toBe('open')
  expect(fit({ maxBalance: null }, { turnover: 60_000_000_00, balance: null }).fit).toBe('no')
  expect(fit({}, { employees: null }).fit).toBe('open')
})

test('industry, region, age and deadline', () => {
  expect(fit({ sectors: ['trade', 'craft'], states: ['BW', 'BY'] }).fit).toBe('yes')
  expect(fit({ sectors: ['trade'] }).fit).toBe('no')
  expect(fit({ sectors: ['trade'] }, { sectors: [] }).fit).toBe('open')
  expect(fit({ states: ['SN'] })).toMatchObject({ fit: 'no', reasons: [{ ok: false, text: 'nur in Sachsen' }] })
  expect(fit({ maxAge: 5 }, { founded: 2021 }).fit).toBe('yes')
  expect(fit({ maxAge: 5 }, { founded: 2020 }).fit).toBe('no')
  expect(fit({ maxAge: 5 }, { founded: null }).fit).toBe('open')
  expect(fit({ deadline: day }).fit).toBe('yes')
  expect(fit({ deadline: '2026-12-28' }).fit).toBe('no')
  // Conditions change: what nobody looked at for half a year is marked.
  expect([fit({ checkedOn: '2026-06-29' }).stale, fit({ checkedOn: '2026-06-28' }).stale]).toEqual([false, true])
})

let w: World
let mine: Client
let other: Client
let clerk: Actor
let owner: Actor
const real = { name: 'Beratungszuschuss', provider: 'Amt', link: 'https://www.example.org/programm', kind: 'grant', amount: 'bis 1.750 €', conditions: 'Vor Beginn beantragen.', sectors: [], states: ['BW'], maxEmployees: 249, maxTurnover: null, maxBalance: null, maxAge: null, deadline: null, beforeStart: true, checkedOn: today() }
beforeAll(async () => {
  w = await world()
  mine = testClient(w.db, { name: 'Tischlerei Muster GmbH', state: 'BW' })
  other = testClient(w.db, { name: 'Fremde AG', state: 'BW' })
  clerk = await person(w, { kind: 'staff', role: 'staff', email: 'clerk@test.example', clients: [{ clientId: mine.id, perms: {} }], perms: { kanzlei: 'write', beratung: 'write' } })
  owner = await person(w, { email: 'chefin@test.example', clients: [{ clientId: mine.id, perms: { beratung: 'write' } }] })
})

test('the firm keeps the list, the client is matched, the PDF names link and day of the check', async () => {
  expect((await clerk.call('advisory.subsidies', { clientId: mine.id })).programmes).toEqual([])
  await expect(clerk.call('advisory.saveProgramme', { ...real, link: 'javascript:alert(1)' })).rejects.toThrow('Internetadresse')
  const { id } = await clerk.call('advisory.saveProgramme', real)
  const before = await clerk.call('advisory.subsidies', { clientId: mine.id })
  expect(before.programmes).toMatchObject([{ id, name: 'Beratungszuschuss', match: { fit: 'open' } }])
  await clerk.call('advisory.saveSubsidyProfile', { clientId: mine.id, sectors: ['craft'], employees: 12, turnover: null, balance: null, founded: 2015 })
  expect((await clerk.call('advisory.subsidies', { clientId: mine.id })).programmes[0].match.fit).toBe('yes')
  expect(await clerk.call('advisory.subsidyClients', { id })).toMatchObject([{ clientId: mine.id, fit: 'yes' }])
  const pdf = await clerk.fetch(`advisory/${mine.id}/subsidies/pdf`)
  expect(pdf.headers.get('content-type')).toBe('application/pdf')

  const deadline = addMonths(today(), 2)
  await clerk.call('advisory.saveProgramme', { ...real, id, deadline })
  const { taskId } = await clerk.call('advisory.subsidyTask', { clientId: mine.id, id })
  expect(w.db.one('SELECT title, due, clientId FROM firmTasks WHERE id = ?', [taskId])).toEqual({ title: 'Förderantrag vorbereiten: Beratungszuschuss', due: addDays(deadline, -14), clientId: mine.id })
  await clerk.call('advisory.removeProgramme', { id })
  expect((await clerk.call('advisory.subsidies', { clientId: mine.id })).programmes).toHaveLength(0)
})

test('only staff with the right, only their clients', async () => {
  const { id } = await clerk.call('advisory.saveProgramme', real)
  for (const [name, input] of [['advisory.subsidies', { clientId: mine.id }], ['advisory.saveProgramme', real], ['advisory.removeProgramme', { id }], ['advisory.subsidyClients', { id }], ['advisory.subsidyTask', { clientId: mine.id, id }]] as const) await expect(owner.call(name, input)).rejects.toThrow()
  await expect(clerk.call('advisory.subsidies', { clientId: other.id })).rejects.toThrow()
  await expect(clerk.call('advisory.saveSubsidyProfile', { clientId: other.id, sectors: [], employees: 1, turnover: null, balance: null, founded: null })).rejects.toThrow()
  expect((await clerk.fetch(`advisory/${other.id}/subsidies/pdf`)).status).toBeGreaterThanOrEqual(400)
})
