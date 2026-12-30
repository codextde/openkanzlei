import { beforeAll, describe, expect, test } from 'bun:test'
import { addDays, addMonths, today, weekday } from '../../src/core/dates.ts'
import { holdUntil, keepUntil, overallRisk, riskFactors, riskLevel } from '../../src/core/practice/gwg.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let me: number
let clerk: Actor
beforeAll(async () => {
  w = await world()
  me = w.db.value<number>('SELECT id FROM users LIMIT 1')!
  clerk = await person(w, { kind: 'staff', role: 'staff', allClients: true, name: 'Mia Klein', email: 'mia@test.example', perms: { kanzlei: 'write' } })
})

describe('§ 46 Abs. 1 GwG: a reported transaction waits for the third working day', () => {
  test('Monday: until Thursday', () => expect(holdUntil('2026-11-09', 'BW')).toBe('2026-11-12'))
  test('Saturdays, Sundays and holidays do not count', () => {
    expect(holdUntil('2026-12-23', 'BW')).toBe('2026-12-29')
    expect(holdUntil('2026-11-06', 'BW')).toBe('2026-11-11')
  })
})
test('§ 8 Abs. 4 GwG: five years from the end of the year', () => expect(keepUntil('2026-03-02')).toBe('2031-12-31'))
test('the highest factor decides about the firm', () => {
  expect([riskLevel({ likelihood: 1, impact: 2 }), riskLevel({ likelihood: 1, impact: 3 }), riskLevel({ likelihood: 2, impact: 3 })]).toEqual(['low', 'normal', 'high'])
  expect(overallRisk([{ likelihood: 1, impact: 1 }, { likelihood: 3, impact: 2 }])).toBe('high')
})

describe('risk analysis of the firm', () => {
  test('only the responsible member of the management approves, and only when it is complete', async () => {
    testClient(w.db)
    await expect(clerk.call('practice.startAnalysis')).rejects.toThrow('Kanzleileitung')
    const { id } = await w.call('practice.startAnalysis')
    await expect(w.call('practice.approveAnalysis', { id })).rejects.toThrow('§ 4 Abs. 3 GwG')
    await expect(w.call('practice.saveGwgSettings', { leadId: clerk.id, officerId: null, deputyId: null, trainingMonths: 12 })).rejects.toThrow('Leitung')
    await w.call('practice.saveGwgSettings', { leadId: me, officerId: null, deputyId: null, trainingMonths: 12 })
    await expect(w.call('practice.approveAnalysis', { id })).rejects.toThrow('Ergebnis')
    const bare = [...riskFactors, { key: 'own', area: 'clients', title: 'Autohandel', source: '', likelihood: 3, impact: 3, note: '', measures: '' }]
    await w.call('practice.saveAnalysis', { id, factors: bare, summary: 'Kleine Kanzlei mit regionalen Mandanten.', national: false })
    await expect(w.call('practice.approveAnalysis', { id })).rejects.toThrow('Autohandel')
    await w.call('practice.saveAnalysis', { id, factors: riskFactors, summary: 'Kleine Kanzlei mit regionalen Mandanten.', national: false })
    await expect(w.call('practice.approveAnalysis', { id })).rejects.toThrow('Nationale Risikoanalyse')
    await w.call('practice.saveAnalysis', { id, factors: riskFactors, summary: 'Kleine Kanzlei mit regionalen Mandanten.', national: true })
    expect((await w.call('practice.approveAnalysis', { id })).reviewAt).toBe(addMonths(today(), 12))
    const board = await w.call('practice.gwgBoard')
    expect(board.current).toMatchObject({ version: 1, risk: 'normal' })
    expect(board.figures).toMatchObject({ clients: 1, companies: 1, unchecked: 1 })
    expect(w.db.one<object>('SELECT due, status FROM deadlines WHERE ref = ?', [`gwg:analysis:${id}`])).toEqual({ due: addMonths(today(), 12), status: 'open' })
    expect((await w.fetch(`practice/gwg/${id}`)).headers.get('content-type')).toBe('application/pdf')
  })
  test('an approved version stays; the next one replaces it and its deadline', async () => {
    const { current } = await w.call('practice.gwgBoard')
    await expect(w.call('practice.saveAnalysis', { id: current.id, factors: riskFactors, summary: 'Anders', national: true })).rejects.toThrow('freigegeben')
    expect(() => w.db.run('DELETE FROM amlAnalyses WHERE id = ?', [current.id])).toThrow('bleibt erhalten')
    const { id } = await w.call('practice.startAnalysis', { reason: 'Jährliche Überprüfung' })
    // Taken into account last year says nothing about this year.
    await expect(w.call('practice.approveAnalysis', { id })).rejects.toThrow('Nationale Risikoanalyse')
    await w.call('practice.saveAnalysis', { id, factors: riskFactors, summary: 'Kleine Kanzlei mit regionalen Mandanten.', national: true })
    await w.call('practice.approveAnalysis', { id })
    const board = await w.call('practice.gwgBoard')
    expect(board.current.version).toBe(2)
    expect(board.older.map((o: { version: number }) => o.version)).toEqual([1])
    expect(w.db.value<string>('SELECT status FROM deadlines WHERE ref = ?', [`gwg:analysis:${current.id}`])).toBe('done')
  })
  test('a gap in the safeguards needs words and comes back after a month', async () => {
    await expect(w.call('practice.checkSafeguard', { key: 'audit', state: 'na', note: '', date: today() })).rejects.toThrow('begründen')
    expect((await w.call('practice.checkSafeguard', { key: 'goaml', state: 'gap', note: 'Zugang abgelaufen', date: today() })).nextAt).toBe(addMonths(today(), 1))
    expect((await w.call('practice.checkSafeguard', { key: 'goaml', state: 'ok', note: '', date: today() })).nextAt).toBe(addMonths(today(), 12))
  })
})

describe('register of suspicious cases', () => {
  const facts = 'Der Mandant will 80.000 € bar über das Anderkonto der Kanzlei laufen lassen.'
  test('everybody reports, only the person in charge reads', async () => {
    const client = testClient(w.db, { name: 'Autohandel Test GmbH' })
    await clerk.call('practice.reportSuspicion', { clientId: client.id, facts, anonymous: true })
    await expect(clerk.call('practice.suspicions')).rejects.toThrow('zuständig')
    const [row] = await w.call('practice.suspicions')
    expect(row).toMatchObject({ status: 'open', clientName: 'Autohandel Test GmbH', facts, by: null })
    const stored = JSON.stringify(w.db.all('SELECT * FROM amlCases')) + JSON.stringify(w.db.all('SELECT * FROM auditLog')) + JSON.stringify(w.db.all('SELECT * FROM notices'))
    expect(stored).not.toContain('Anderkonto')
    expect(stored).not.toContain('Autohandel')
    expect(w.db.value("SELECT userId FROM auditLog WHERE entity = 'amlCase'")).toBeNull()
  })
  test('another partner gets in only by being named, and the one before hears of it', async () => {
    const { id } = (await w.call('practice.suspicions'))[0]
    await expect(w.call('practice.decideSuspicion', { id, decision: 'reported', reason: 'Herkunft des Geldes ist nicht erklärt.' })).rejects.toThrow('Wann')
    expect((await w.call('practice.decideSuspicion', { id, decision: 'reported', reason: 'Herkunft des Geldes ist nicht erklärt.', reportedAt: today(), reference: 'GO-1' })).holdUntil > today()).toBe(true)
    await w.call('practice.saveGwgSettings', { leadId: me, officerId: clerk.id, deputyId: null, trainingMonths: 12 })
    await expect(w.call('practice.suspicions')).rejects.toThrow('zuständig')
    expect((await clerk.call('practice.suspicions'))[0]).toMatchObject({ status: 'reported', reference: 'GO-1' })
    expect(w.db.value("SELECT COUNT(*) FROM notices WHERE userId = ? AND title LIKE 'Die Zuständigkeit%'", [clerk.id])).toBe(1)
  })
})

describe('staff', () => {
  let monday = addDays(today(), 8 - weekday(today()))
  // Not in the weeks around New Year, which are full of holidays.
  while (['12', '01'].includes(monday.slice(5, 7)) || monday.slice(8) < '08' || monday.slice(8) > '14') monday = addDays(monday, 7)
  test('days at home come from the week, single days override it', async () => {
    await expect(clerk.call('practice.saveStaffPlan', { userId: clerk.id, homeDays: [1], skills: [], trainingHours: 0 })).rejects.toThrow('Kanzleileitung')
    await w.call('practice.saveStaffPlan', { userId: clerk.id, homeDays: [1, 3], skills: ['payroll'], trainingHours: 20 })
    await clerk.call('practice.setPlace', { userId: clerk.id, date: addDays(monday, 2), place: 'office' })
    await clerk.call('practice.setPlace', { userId: clerk.id, date: addDays(monday, 3), place: 'home' })
    await expect(clerk.call('practice.setPlace', { userId: me, date: monday, place: 'home' })).rejects.toThrow('Kanzleileitung')
    await clerk.call('practice.saveAbsence', { userId: clerk.id, kind: 'vacation', start: addDays(monday, 4), end: addDays(monday, 4) })
    const row = (await w.call('practice.places', { from: monday, to: addDays(monday, 6) })).find((r: { id: number }) => r.id === clerk.id)
    expect(row.days.map((d: { place: string }) => d.place)).toEqual(['home', 'office', 'office', 'home', 'away', 'free', 'free'])
  })
  test('training hours count for the year, for the money laundering act and against the capacity', async () => {
    const at = (await w.call('practice.capacity', { from: monday.slice(0, 7), months: 1 })).people.find((p: { id: number }) => p.id === clerk.id).months[0]
    await w.call('practice.saveTraining', { userIds: [me, clerk.id], date: addDays(monday, 1), minutes: 240, kind: 'online', title: 'Lohnsteuer zum Jahreswechsel', aml: false })
    await w.call('practice.saveTraining', { userIds: [clerk.id], date: today(), minutes: 60, kind: 'internal', title: 'Geldwäsche für Kanzleien', aml: true })
    const after = (await w.call('practice.capacity', { from: monday.slice(0, 7), months: 1 })).people.find((p: { id: number }) => p.id === clerk.id).months[0]
    // 75 % of the time is meant to be billable, so four hours of training cost three.
    expect(at.available - after.available).toBe(monday.slice(0, 7) === today().slice(0, 7) ? 225 : 180)
    const trained = (await w.call('practice.gwgBoard')).trained
    expect(trained.find((t: { id: number }) => t.id === clerk.id)).toMatchObject({ date: today(), next: addMonths(today(), 12) })
    expect(trained.find((t: { id: number }) => t.id === me).date).toBeNull()
    expect((await clerk.call('practice.team', { year: Number(today().slice(0, 4)) })).find((p: { id: number }) => p.id === me)).toMatchObject({ full: false, trainings: [] })
  })
  test('work outside of what somebody does is named, open work finds its people', async () => {
    const client = testClient(w.db)
    const base = { clientId: client.id, year: Number(monday.slice(0, 4)), status: 'planned', start: monday, due: addDays(monday, 5), budgetMinutes: 600, billing: 'stbvv', fee: null }
    await w.call('practice.saveEngagement', { ...base, kind: 'accounts', title: 'Abschluss', userId: clerk.id })
    await w.call('practice.saveEngagement', { ...base, kind: 'payroll', title: 'Lohn ohne Zuständige', userId: null })
    const c = await w.call('practice.capacity', { from: monday.slice(0, 7), months: 1 })
    expect(c.people.find((p: { id: number }) => p.id === clerk.id).unfit.map((e: { title: string }) => e.title)).toEqual(['Abschluss'])
    expect(c.unassigned).toMatchObject([{ title: 'Lohn ohne Zuständige', minutes: 600, suits: [{ id: clerk.id }] }])
  })
})
