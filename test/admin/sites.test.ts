import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { today, year } from '../../src/core/dates.ts'
import { allowed, loadUser, visibleClients } from '../../src/server/access.ts'
import { createApp } from '../../src/server/app.ts'
import { Db } from '../../src/server/db.ts'
import { seedDemo } from '../../src/server/demo.ts'
import { modules } from '../../src/server/modules/index.ts'
import { createSession } from '../../src/server/modules/system/auth.ts'
import { type Leak, sweep } from './siteSweep.ts'

/** The demo firm in two sites. Everything that lists across clients is asked by people of the first one; nothing of the second may come back. */
setDefaultTimeout(400_000)
const now = new Date().toISOString()
const everything = Object.fromEntries('stammdaten belege rewe bank auftrag lohn steuern abschluss beratung kanzlei'.split(' ').map((x) => [x, 'commit']))
const hallNumbers = [10002, 10003, 10005, 10050, 10051, 10052, 10053]
let db: Db
let app: ReturnType<typeof createApp>
let hall: number
let ulm: number
let arno: number
let anke: number
let berta: number
let kolja: number
let karla: number
let frida: number
let theirs: number
let ours: number
const chief = 1

async function call<T = any>(userId: number, name: string, input: unknown = {}): Promise<T> {
  const response = await app(new Request(`http://localhost/api/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `ok_session=${createSession(db, userId)}` }, body: JSON.stringify(input) }))
  const body = await response.json()
  if (!response.ok) throw new Error((body as { error: string }).error)
  return body as T
}
const file = (userId: number, path: string) => app(new Request(`http://localhost/api/${path}`, { headers: { cookie: `ok_session=${createSession(db, userId)}` } }))

beforeAll(async () => {
  db = new Db(':memory:')
  app = createApp({ db, modules })
  await seedDemo(db, modules)
  hall = (await call(chief, 'system.saveSite', { name: 'Schwäbisch Hall' })).id
  ulm = (await call(chief, 'system.saveSite', { name: 'Ulm' })).id
  const person = (name: string, role: string, siteId: number | null) => db.insert('users', { name, email: `${name.split(' ')[0]!.toLowerCase()}@sites.example`, kind: 'staff', role, allClients: 1, perms: JSON.stringify(everything), siteId, createdAt: now })
  arno = person('Arno Adler', 'admin', hall)
  anke = person('Anke Amsel', 'staff', hall)
  berta = person('Berta Bussard', 'partner', ulm)
  const clients = db.all<{ id: number; number: number }>('SELECT id, number FROM clients')
  await call(chief, 'system.assignSite', { siteId: hall, clientIds: clients.filter((c) => hallNumbers.includes(c.number)).map((c) => c.id) })
  await call(chief, 'system.assignSite', { siteId: ulm, clientIds: clients.filter((c) => !hallNumbers.includes(c.number)).map((c) => c.id), userIds: [2, 3] })
  ours = clients.find((c) => c.number === 10002)!.id
  theirs = clients.find((c) => c.number === 10001)!.id
  // In the demo everybody works for everybody. What the two people of Ulm did for clients of Hall is now the work of the chief.
  db.run('PRAGMA foreign_keys = OFF')
  for (const { name } of db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'trigger' AND sql LIKE '%RAISE(%'")) db.run(`DROP TRIGGER "${name}"`)
  for (const { name } of db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE '%VIRTUAL%'")) {
    const columns = db.all<{ name: string; type: string }>(`PRAGMA table_info("${name}")`)
    if (!columns.some((c) => c.name === 'clientId')) continue
    for (const c of columns) if (/^(userId|createdBy|assignedTo|doneBy|checkedBy|updatedBy|by|requestedBy|answeredBy|decidedBy|sentBy|seenBy|changedBy)$/.test(c.name)) db.run(`UPDATE OR IGNORE "${name}" SET "${c.name}" = ${chief} WHERE "${c.name}" IN (2, 3) AND clientId IN (SELECT id FROM clients WHERE siteId = ${hall})`)
  }
  for (const [table, column] of [['taskLog', 'userId'], ['taskSteps', 'doneBy'], ['deadlineLog', 'userId']] as const) db.run(`UPDATE ${table} SET ${column} = ${chief} WHERE ${column} IN (2, 3)`)
  // Things without a client, by people of either site.
  for (const [userId, title] of [[berta, 'Heizung in Ulm warten'], [arno, 'Heizung in Hall warten']] as const) {
    db.insert('firmTasks', { title, status: 'open', userId, createdAt: now, createdBy: userId })
    db.insert('postItems', { direction: 'in', date: now.slice(0, 10), kind: 'letter', channel: 'post', partner: 'Vermieter', subject: title, status: 'open', userId, createdAt: now, createdBy: userId })
    db.insert('deadlines', { kind: 'other', title, due: '2027-01-15', notice: '2027-01-08', strict: 0, source: 'manual', userId, status: 'open', createdAt: now, createdBy: userId })
    db.insert('workTimes', { userId, date: now.slice(0, 10), minutes: 60, activity: 'INT', text: title, billable: 0, rate: 0, cost: 0, createdAt: now })
  }
  // A new site without a client, and somebody who works for all sites, but for no client of Hall.
  const koeln = (await call(chief, 'system.saveSite', { name: 'Köln' })).id
  kolja = person('Kolja Kranich', 'admin', koeln)
  karla = person('Karla Kiebitz', 'staff', koeln)
  frida = person('Frida Falke', 'partner', null)
  db.insert('staffAbsences', { userId: frida, kind: 'sick', start: `${now.slice(0, 4)}-12-01`, end: '2030-12-31', half: 0, note: 'Fridas Knie', createdAt: now })
  db.insert('staffQualifications', { userId: frida, kind: 'title', title: 'Fachberaterin Falke', createdAt: now })
  db.insert('staffTrainings', { userId: frida, date: now.slice(0, 10), minutes: 60, kind: 'course', title: 'Falkenkurs', aml: 1, createdAt: now })
  db.insert('appointmentSlots', { userId: frida, at: '2030-01-14T10:00', minutes: 30, place: 'Fridas Zimmer', createdAt: now })
  db.insert('assistantRecipes', { name: 'Gemeinsame Vorlage', description: '', prompt: 'x', fields: '[]', sources: '[]', shared: 1, createdBy: frida, createdAt: now, updatedAt: now })
  db.insert('substitutes', { userId: frida, substituteId: chief, start: now.slice(0, 10), end: '2030-01-01', createdAt: now })
  db.insert('documentGroups', { name: 'Fridas Runde', createdAt: now })
  db.insert('documentGroupMembers', { groupId: db.value<number>("SELECT id FROM documentGroups WHERE name = 'Fridas Runde'")!, userId: frida })
  for (const [table, row] of [['firmTasks', { title: 'Fridas Aufgabe', status: 'open' }], ['postItems', { direction: 'in', date: now.slice(0, 10), kind: 'letter', channel: 'post', partner: 'Kammer', subject: 'Fridas Post', status: 'open' }], ['deadlines', { kind: 'other', title: 'Fridas Frist', due: '2027-01-15', notice: '2027-01-08', strict: 0, source: 'manual', status: 'open' }]] as const) db.insert(table, { ...row, userId: frida, createdBy: frida, createdAt: now })
  db.insert('workTimes', { userId: frida, date: now.slice(0, 10), minutes: 60, activity: 'INT', text: 'Fridas Stunde', billable: 0, rate: 0, cost: 0, createdAt: now })
})
afterAll(() => rmSync(db.dir, { recursive: true, force: true }))

describe('nobody of one site meets the other', () => {
  let found: { leaks: Leak[]; answered: Set<string> }
  test('no list, no search, no report, no file across clients names a client or a colleague of the other site', async () => {
    const names = [...db.all<{ name: string }>('SELECT name FROM clients WHERE siteId = ?', [ulm]).map((r) => r.name), ...db.all<{ name: string }>('SELECT name FROM users WHERE siteId = ?', [ulm]).map((r) => r.name), 'Heizung in Ulm']
    found = await sweep(db, [arno, anke], names, 8)
    expect(found.leaks).toEqual([])
  })
  test('the pages of an own client name nobody of the other site either', async () => {
    const names = [...db.all<{ name: string }>('SELECT name FROM clients WHERE siteId = ?', [ulm]).map((r) => r.name), ...db.all<{ name: string }>('SELECT name FROM users WHERE siteId = ?', [ulm]).map((r) => r.name)]
    const { leaks, answered } = await sweep(db, [arno], names, 1, db.all<{ id: number }>('SELECT id FROM clients WHERE siteId = ? AND number IN (10002, 10003, 10005)', [hall]).map((c) => c.id))
    expect(leaks).toEqual([])
    expect(answered.size).toBeGreaterThan(300)
  })
  test('the administrator of a new site sees no client and nobody from outside; in Hall somebody for all sites is unknown until there is common work', async () => {
    const outside = [...db.all<{ name: string }>('SELECT name FROM clients').map((r) => r.name), ...db.all<{ name: string }>("SELECT name FROM users WHERE kind <> 'staff' OR id NOT IN (?, ?)", [kolja, karla]).map((r) => r.name), 'Falke', 'Fridas', 'Heizung in']
    // The letterhead, and who has put the common rules into force.
    const common = ['system.me', 'practice.manual', 'practice.gwgBoard', 'GET /practice/manual.pdf']
    const fresh = await sweep(db, [kolja, karla], outside, 8)
    expect(fresh.leaks.filter((l) => !common.includes(l.proc))).toEqual([])
    expect(fresh.leaks.flatMap((l) => l.found).filter((name) => name !== 'Johanna Sommer')).toEqual([])
    expect((await sweep(db, [arno, anke], ['Falke', 'Fridas'], 8)).leaks).toEqual([])
    for (const proc of ['portal.offers', 'portal.advisors', 'practice.absences', 'practice.profiles', 'practice.capacity', 'practice.places', 'practice.vacation', 'practice.firmStats', 'practice.times', 'system.staff', 'system.substitutes', 'documents.colleagues', 'documents.documentGroups', 'assistant.recipes']) expect([proc, fresh.answered.has(proc)]).toEqual([proc, true])
  })
  test('people for all sites can be given work where they already look after a client, and what they share stays there for everybody', async () => {
    const staff = async (who: number) => (await call<{ name: string }[]>(who, 'system.staff')).map((u) => u.name)
    expect(await staff(kolja)).toEqual(['Karla Kiebitz', 'Kolja Kranich'])
    expect(await staff(arno)).toContain('Johanna Sommer')
    expect((await call<{ name: string; author: string }[]>(kolja, 'assistant.recipes')).find((r) => r.name === 'Gemeinsame Vorlage')!.author).toBe('Kanzlei')
    expect((await call<{ slots: { advisor: string }[] }>(chief, 'portal.offers')).slots.map((s) => s.advisor)).toContain('Frida Falke')
    expect((await call<{ deadlines: object }>(kolja, 'practice.firmStats', { year: year(today()) })).deadlines).toEqual({ met: 0, late: 0, missed: 0 })
  })
  test('the sweep has really asked the lists of the modules', () => {
    for (const proc of [
      'practice.tasks', 'practice.deadlines', 'practice.post', 'practice.clientList', 'practice.firmStats', 'practice.team', 'reports.firmFigures', 'reports.groups', 'documents.searchAll', 'documents.disposals', 'payroll.firmMonth', 'elster.outbox', 'vat.firmMonth',
      'legal.matters', 'legal.calendar', 'taxes.board', 'closing.progress', 'costing.groups', 'bank.waiting', 'portal.inbox', 'portal.waiting', 'advisory.subsidyClients', 'clients.list', 'system.audit', 'system.users', 'system.staff', 'system.views',
    ]) expect([proc, found.answered.has(proc)]).toEqual([proc, true])
  })
  test('the same people do find their own', async () => {
    const own = (list: { clientId?: number | null; id?: number }[], key: 'clientId' | 'id') => list.length > 0 && list.every((r) => r[key] === null || r[key] === undefined || db.value('SELECT siteId FROM clients WHERE id = ?', [r[key] as number]) === hall)
    expect(own(await call(arno, 'clients.list'), 'id')).toBe(true)
    expect(own(await call(anke, 'practice.tasks'), 'clientId')).toBe(true)
    expect(own(await call(anke, 'practice.deadlines', { from: '2020-01-01', to: '2030-01-01' }), 'clientId')).toBe(true)
    expect((await call<{ title: string }[]>(anke, 'practice.tasks')).map((t) => t.title)).toContain('Heizung in Hall warten')
    expect((await call<{ rows: { clientId: number }[] }>(arno, 'taxes.board', { year: 2025 })).rows.length).toBeGreaterThan(0)
  })
})

describe('what belongs to the other site is not there', () => {
  test('no right at its clients, whatever role and rights say', () => {
    for (const id of [arno, anke]) {
      const user = loadUser(db, id)!
      expect(visibleClients(db, user, 'stammdaten:read')).not.toContain(theirs)
      expect([allowed(db, user, 'rewe:read', theirs), allowed(db, user, 'rewe:commit', ours)]).toEqual([false, true])
    }
    db.insert('clientAccess', { userId: anke, clientId: theirs, perms: JSON.stringify(everything) })
    expect(allowed(db, loadUser(db, anke)!, 'rewe:read', theirs)).toBe(false)
    db.run('DELETE FROM clientAccess WHERE userId = ? AND clientId = ?', [anke, theirs])
  })
  test('single records are refused by number, also those without a client', async () => {
    const id = (sql: string) => db.value<number>(sql)!
    await expect(call(arno, 'clients.get', { clientId: theirs })).rejects.toThrow('gibt es nicht')
    await expect(call(arno, 'practice.task', { id: id("SELECT id FROM firmTasks WHERE title = 'Heizung in Ulm warten'") })).rejects.toThrow('gibt es nicht')
    await expect(call(arno, 'practice.removeTask', { id: id("SELECT id FROM firmTasks WHERE title = 'Heizung in Ulm warten'") })).rejects.toThrow('gibt es nicht')
    await expect(call(anke, 'practice.postItem', { id: id("SELECT id FROM postItems WHERE subject = 'Heizung in Ulm warten'") })).rejects.toThrow('gibt es nicht')
    await expect(call(arno, 'legal.matter', { id: id(`SELECT id FROM legalMatters WHERE clientId IN (SELECT id FROM clients WHERE siteId = ${ulm})`) })).rejects.toThrow()
    expect((await file(arno, `files/${theirs}/${id(`SELECT MIN(id) FROM documents WHERE clientId = ${theirs}`)}`)).status).toBe(403)
    expect((await file(arno, `system/export/${theirs}`)).status).toBe(403)
  })
  test('work cannot be given to somebody of the other site, and their hours stay closed to the head of this one', async () => {
    await expect(call(arno, 'practice.saveTask', { title: 'Ablage', clientId: null, userId: berta, due: null })).rejects.toThrow('arbeitet nicht')
    await expect(call(arno, 'practice.times', { from: '2026-01-01', to: '2026-12-31', userId: berta })).rejects.toThrow('Kanzleileitung')
    await expect(call(arno, 'system.saveSubstitute', { userId: berta, substituteId: arno, from: '2030-01-01', until: '2030-01-02' })).rejects.toThrow()
    await expect(call(anke, 'system.saveSubstitute', { substituteId: berta, from: '2030-01-01', until: '2030-01-02' })).rejects.toThrow('nicht vertreten')
  })
  test('a new client is one of the own site', async () => {
    const { id } = await call(anke, 'clients.create', { number: 19_999, name: 'Neue GmbH', legalForm: 'gmbh', chart: 'skr03', profitMethod: 'bilanz', vatMethod: 'soll', vatPeriod: 'month', fiscalYearStart: '2026-01-01', state: 'BW', siteId: ulm })
    expect(db.value<number>('SELECT siteId FROM clients WHERE id = ?', [id])).toBe(hall)
    expect(visibleClients(db, loadUser(db, berta)!, 'stammdaten:read')).not.toContain(id)
  })
  test('messages about a client reach only people who may see it', async () => {
    const { peopleOf } = await import('../../src/server/modules/portal/service.ts')
    expect(peopleOf(db, ours, 'firm').sort()).toEqual([chief, arno, anke, frida].sort())
    expect(peopleOf(db, theirs, 'firm')).not.toContain(arno)
  })
})

describe('the administrator of a site', () => {
  test('is no administrator of the whole firm', async () => {
    for (const [name, input] of [['system.firmSettings', {}], ['system.saveSecurity', { force: 'none' }], ['system.systemStatus', {}], ['system.webhooks', {}], ['system.sitePlaces', {}], ['system.saveSite', { name: 'Aalen' }], ['system.assignSite', { siteId: hall, clientIds: [theirs] }]] as const) await expect(call(arno, name, input)).rejects.toThrow('Administration')
    await expect(call(arno, 'practice.saveRenewal', { month: 11 })).rejects.toThrow('alle Standorte')
    expect(await call(arno, 'system.me')).toMatchObject({ role: 'partner', siteAdmin: true, site: 'Schwäbisch Hall' })
  })
  test('manages the people of the site and nobody else', async () => {
    const { id, invite } = await call(arno, 'system.saveUser', { name: 'Neu Neumann', email: 'neu@sites.example', kind: 'staff', role: 'admin', siteId: null })
    expect(invite).toBeTruthy()
    expect(db.value<number>('SELECT siteId FROM users WHERE id = ?', [id])).toBe(hall)
    for (const other of [chief, berta]) {
      await expect(call(arno, 'system.renewInvite', { id: other })).rejects.toThrow('gibt es nicht')
      await expect(call(arno, 'system.saveUser', { id: other, name: 'Übernommen', email: 'x@sites.example', kind: 'staff', role: 'staff' })).rejects.toThrow('gibt es nicht')
    }
    await expect(call(arno, 'system.setAccess', { userId: id, clientId: theirs, access: { perms: { rewe: 'read' } } })).rejects.toThrow('gibt es nicht')
    await expect(call(arno, 'system.saveUser', { name: 'Gast', email: 'gast@sites.example', kind: 'client', role: 'client', clients: [{ clientId: theirs, perms: { rewe: 'read' } }] })).rejects.toThrow('gibt es nicht')
  })
  test('cannot take over the account of a client who is also with the other site', async () => {
    const userId = db.insert('users', { name: 'Gisa Beider', email: 'gisa@sites.example', kind: 'client', role: 'client', createdAt: now })
    for (const clientId of [ours, theirs]) db.insert('clientAccess', { userId, clientId, perms: '{"stammdaten":"read"}' })
    const seen = (await call<{ id: number; shared: boolean; clients: { clientId: number }[] }[]>(arno, 'system.users')).find((u) => u.id === userId)!
    expect([seen.shared, seen.clients.map((c) => c.clientId)]).toEqual([true, [ours]])
    await expect(call(arno, 'system.renewInvite', { id: userId, block: true })).rejects.toThrow('anderen Standort')
    await expect(call(arno, 'system.saveUser', { id: userId, name: 'Gisa', email: 'mine@sites.example', kind: 'client', role: 'client', clients: [{ clientId: ours, perms: {} }] })).rejects.toThrow('anderen Standort')
    expect((await call(arno, 'system.setAccess', { userId, clientId: ours, access: null })).invite).toBeNull()
    expect(db.value<number>('SELECT COUNT(*) FROM clientAccess WHERE userId = ?', [userId])).toBe(1)
  })
})

describe('the whole firm', () => {
  test('its administrator sees every site', async () => {
    const list = await call<{ id: number }[]>(chief, 'clients.list')
    expect(list.map((c) => c.id)).toEqual(expect.arrayContaining([ours, theirs]))
    expect((await call<{ title: string }[]>(chief, 'practice.tasks')).map((t) => t.title)).toEqual(expect.arrayContaining(['Heizung in Ulm warten', 'Heizung in Hall warten']))
    expect((await call<{ name: string; clients: number }[]>(chief, 'system.sites')).map((s) => s.name)).toEqual(['Köln', 'Schwäbisch Hall', 'Ulm'])
    expect(await call(arno, 'system.sites')).toHaveLength(1)
  })
  test('nobody locks themselves into a site, and a site in use stays', async () => {
    await expect(call(chief, 'system.assignSite', { siteId: hall, userIds: [chief] })).rejects.toThrow('gesamte Kanzlei')
    await expect(call(chief, 'system.saveUser', { id: chief, name: 'Johanna Sommer', email: 'demo@openkanzlei.example', kind: 'staff', role: 'admin', allClients: true, siteId: hall })).rejects.toThrow('gesamte Kanzlei')
    await expect(call(chief, 'system.removeSite', { id: ulm })).rejects.toThrow('gehören noch')
  })
})
