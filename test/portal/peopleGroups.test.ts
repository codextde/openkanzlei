import { beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Client, Permissions } from '../../src/server/module.ts'
import { admit, settleAddress } from '../../src/server/modules/system/admission.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { seal } from '../../src/server/secrets.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
let w: World
let a: Client
let b: Client
let boss: Actor
let anna: Actor
let ben: Actor
const office = { stammdaten: 'read', belege: 'write' }
beforeEach(async () => {
  w = await world()
  a = testClient(w.db, { name: 'Alpha GmbH' })
  b = testClient(w.db, { name: 'Beta GmbH' })
  const at = (email: string, perms: object, more: object = {}) => person(w, { email: `${email}@alpha.example`, name: email, clients: [{ clientId: a.id, perms, approve: false, ...more }] })
  boss = await at('boss', { stammdaten: 'read', belege: 'commit', bank: 'write' }, { approve: true, manage: true })
  anna = await at('anna', { stammdaten: 'read' })
  ben = await at('ben', { stammdaten: 'read', bank: 'read' })
})
const group = (who: { call: World['call'] }, extra: object = {}) => who.call('portal.saveGroup', { clientId: a.id, name: 'Büro', perms: office, approve: false, userIds: [anna.id], ...extra })
const rights = (userId: number) => {
  const row = w.db.one<{ perms: string; approve: number; groupId: number | null }>('SELECT perms, approve, groupId FROM clientAccess WHERE userId = ? AND clientId = ?', [userId, a.id])!
  return { ...row, perms: JSON.parse(row.perms) }
}
const groups = async (who: { call: World['call'] } = boss) => (await who.call('portal.people', { clientId: a.id })).groups

test('people in a group have its rights, and a change of the group counts for all of them at once', async () => {
  const { id } = await group(boss, { userIds: [anna.id, ben.id] })
  expect([rights(anna.id), rights(ben.id)]).toEqual([{ perms: office, approve: 0, groupId: id }, { perms: office, approve: 0, groupId: id }])
  await expect(ben.call('bank.accounts', { clientId: a.id })).rejects.toThrow('Recht')
  await group(boss, { id, name: 'Zahlungen', perms: { ...office, bank: 'write' }, approve: true, userIds: [anna.id, ben.id] })
  expect(rights(ben.id)).toEqual({ perms: { ...office, bank: 'write' }, approve: 1, groupId: id })
  await ben.call('bank.accounts', { clientId: a.id })
  expect(await groups()).toEqual([{ id, name: 'Zahlungen', perms: { ...office, bank: 'write' }, approve: true, members: [anna.id, ben.id], editable: true }])
})

test('never more than the own rights, never for another client, never without being the administrator', async () => {
  await expect(group(boss, { perms: { lohn: 'read' } })).rejects.toThrow('Mehr Rechte')
  await expect(group(boss, { perms: { bank: 'commit' } })).rejects.toThrow('Mehr Rechte')
  await expect(group(boss, { clientId: b.id })).rejects.toThrow('Recht')
  await expect(group(anna, { userIds: [] })).rejects.toThrow('andere Person')
  w.db.run('UPDATE clientAccess SET approve = 0 WHERE userId = ?', [boss.id])
  await expect(group(boss, { approve: true })).rejects.toThrow('Freigeben')
  expect(w.db.value('SELECT COUNT(*) FROM peopleGroups')).toBe(0)
  // Others do not even hear of the groups.
  await group(boss)
  expect(await groups(anna)).toEqual([])
})

test('only colleagues one may change: not oneself, not another administrator, nobody with more rights, no stranger', async () => {
  const chef = await person(w, { email: 'chef@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read', lohn: 'write' } }] })
  const second = await person(w, { email: 'zwei@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read' }, manage: true }] })
  const stranger = await person(w, { email: 'fremd@beta.example', clients: [{ clientId: b.id, perms: { stammdaten: 'read' } }] })
  for (const id of [chef.id, second.id]) await expect(group(boss, { userIds: [id] })).rejects.toThrow('nur Ihre Kanzlei')
  for (const id of [stranger.id, boss.id, 1]) await expect(group(boss, { userIds: [id] })).rejects.toThrow('gibt es hier nicht')
  expect(w.db.value('SELECT COUNT(*) FROM peopleGroups')).toBe(0)
  const other = w.db.insert('peopleGroups', { clientId: b.id, name: 'Beta', perms: '{}', createdAt: 'x' })
  await expect(group(boss, { id: other })).rejects.toThrow('gibt es nicht')
  await expect(boss.call('portal.removeGroup', { clientId: a.id, id: other })).rejects.toThrow('gibt es nicht')
  await expect(boss.call('portal.savePerson', { clientId: a.id, userId: anna.id, perms: {}, approve: false, groupId: other })).rejects.toThrow('gibt es nicht')
})

test('who leaves a group, or whose group goes, sees the master data only until rights are given', async () => {
  const { id } = await group(boss, { userIds: [anna.id, ben.id] })
  await group(boss, { id, userIds: [ben.id] })
  expect(rights(anna.id)).toEqual({ perms: { stammdaten: 'read' }, approve: 0, groupId: null })
  await boss.call('portal.removeGroup', { clientId: a.id, id })
  expect(rights(ben.id)).toEqual({ perms: { stammdaten: 'read' }, approve: 0, groupId: null })
  expect(await groups()).toEqual([])
})

test('rights of one person: from a group, or own ones that end the membership', async () => {
  const { id } = await group(boss, { userIds: [] })
  const save = (more: object) => boss.call('portal.savePerson', { clientId: a.id, userId: anna.id, perms: { stammdaten: 'read' }, approve: true, ...more })
  // What is sent beside the group does not count.
  await save({ groupId: id, perms: { bank: 'write' } })
  expect(rights(anna.id)).toEqual({ perms: office, approve: 0, groupId: id })
  await save({ groupId: null, perms: office, approve: false })
  expect(rights(anna.id).groupId).toBeNull()
  // The firm sets other rights: out of the group. The same ones once more: still in it.
  await save({ groupId: id })
  await w.call('system.setAccess', { userId: anna.id, clientId: a.id, access: { perms: { belege: 'write', stammdaten: 'read', lohn: 'none' }, approve: false, manage: false } })
  expect(rights(anna.id).groupId).toBe(id)
  await w.call('system.setAccess', { userId: anna.id, clientId: a.id, access: { perms: { stammdaten: 'read' }, approve: false, manage: false } })
  expect(rights(anna.id)).toEqual({ perms: { stammdaten: 'read' }, approve: 0, groupId: null })
  await group(boss, { id, userIds: [] })
  expect(rights(anna.id).perms).toEqual({ stammdaten: 'read' })
})

test('invited into a group: the rights the group has when the access opens', async () => {
  const { id } = await group(boss, { userIds: [] })
  await boss.call('portal.invitePerson', { clientId: a.id, name: 'Nina Neu', email: 'nina@alpha.example', perms: {}, groupId: id })
  const nina = w.db.value<number>("SELECT id FROM users WHERE email = 'nina@alpha.example'")!
  expect(rights(nina)).toEqual({ perms: office, approve: 0, groupId: id })
  const { writeAccess } = await import('../../src/server/modules/system/admission.ts')
  // Waited while the group was deleted.
  await boss.call('portal.removeGroup', { clientId: a.id, id })
  writeAccess(w.db, nina, { clientId: a.id, perms: office as never, approve: true, groupId: id })
  expect(rights(nina)).toEqual({ perms: { stammdaten: 'read' }, approve: 0, groupId: null })
})

test('an administrator with fewer rights than a group cannot change or hand it out; the firm can', async () => {
  const { id } = await group(boss, { perms: { ...office, bank: 'write' }, userIds: [] })
  w.db.run(`UPDATE clientAccess SET perms = '{"stammdaten":"read","belege":"write"}' WHERE userId = ?`, [boss.id])
  expect((await groups())[0].editable).toBe(false)
  await expect(group(boss, { id })).rejects.toThrow('nur Ihre Kanzlei')
  await expect(boss.call('portal.savePerson', { clientId: a.id, userId: anna.id, perms: {}, approve: false, groupId: id })).rejects.toThrow('nur Ihre Kanzlei')
  await group(w, { id, name: 'Büro', perms: { ...office, lohn: 'read' }, userIds: [anna.id] })
  expect(rights(anna.id)).toMatchObject({ perms: { ...office, lohn: 'read' }, groupId: id })
  expect((await w.call('clients.access', { clientId: a.id })).find((u: { id: number }) => u.id === anna.id).groupName).toBe('Büro')
  const clerk = await person(w, { kind: 'staff', role: 'staff', email: 'clerk@test.example', clients: [{ clientId: a.id, perms: {} }], perms: { stammdaten: 'write' } })
  await expect(group(clerk, { id })).rejects.toThrow()
})

test('two groups with one name are refused', async () => {
  await group(boss)
  await expect(group(boss, { userIds: [] })).rejects.toThrow('gibt es schon')
})

test('an invitation into a deleted group never opens the next group', async () => {
  setSetting(w.db, 'mail', { host: 'mail.example', port: 465, user: 'x', password: seal(w.db, 'x'), from: 'kanzlei@test.example' })
  setSetting(w.db, 'url', 'https://kanzlei.example')
  // The account exists elsewhere and was never confirmed by mail, so the access waits.
  const friend = await person(w, { email: 'friend@beta.example', clients: [{ clientId: b.id, perms: { stammdaten: 'read' } }] })
  w.db.run('UPDATE users SET mailConfirmedAt = NULL WHERE id = ?', [friend.id])
  const { id } = await group(boss, { name: 'Aushilfe', userIds: [] })
  admit(w.db, friend.id, [{ kind: 'client', clientId: a.id, data: { perms: office as Permissions, approve: false, groupId: id } }], { by: boss.id, mail: true })
  await boss.call('portal.removeGroup', { clientId: a.id, id })
  const next = await group(w, { name: 'Geschäftsleitung', perms: { stammdaten: 'read', lohn: 'write', bank: 'commit' }, approve: true, userIds: [] })
  expect(next.id).toBeGreaterThan(id)
  settleAddress(w.db, friend.id, true)
  expect(rights(friend.id)).toEqual({ perms: { stammdaten: 'read' }, approve: 0, groupId: null })
})
