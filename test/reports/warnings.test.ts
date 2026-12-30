import { expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { checkLimits, defaultLimits, type WarningFacts } from '../../src/core/reports/warnings.ts'
import { getClient } from '../../src/server/access.ts'
import { fiscalYearAt, saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { commitBatch, post } from '../../src/server/modules/ledger/service.ts'
import { checkAll, checkMonth, factsOf } from '../../src/server/modules/reports/warnings.ts'
import { testClient, world } from '../helpers.ts'

const { db, call, fetch } = await world()
const at = (date: string, account: string, contra: string, amount: number, extra: Partial<EntryInput> = {}): EntryInput => ({ date, amount: amount * 100, side: 'S', account, contra, ...extra })
const calm: WarningFacts = { month: '2026-05', money: 5_000_000, monthlyCosts: 1_000_000, monthlyTurnover: 2_000_000, result: 500_000, planned: null, equity: 4_000_000, total: 10_000_000, overdue: 0, vat: 100_000, cashBelowZero: [] }
const kinds = (change: Partial<WarningFacts>, limits = {}) => checkLimits({ ...defaultLimits, ...limits }, { ...calm, ...change }).map((f) => f.kind)

test('nothing to say when all is well, or when a limit is switched off', () => {
  expect(kinds({})).toEqual([])
  expect(kinds({ money: 0, equity: -5 }, { reach: null, equity: null, vat: null })).toEqual([])
})

test('every limit: just inside stays quiet, just outside speaks', () => {
  // One month of costs is 10,000 euros.
  expect([kinds({ money: 1_000_000 }), kinds({ money: 999_999 })]).toEqual([[], ['reach']])
  // 20 % below a plan of 1,000 is 800; a planned loss of 1,000 may become 1,200.
  expect([kinds({ planned: 100_000, result: 80_000 }), kinds({ planned: 100_000, result: 79_999 })]).toEqual([[], ['plan']])
  expect([kinds({ planned: -100_000, result: -120_000 }), kinds({ planned: -100_000, result: -120_001 })]).toEqual([[], ['plan']])
  expect([kinds({ equity: 1_500_000 }), kinds({ equity: 1_499_999 })]).toEqual([[], ['equity']])
  expect([kinds({ overdue: 1_000_000 }), kinds({ overdue: 1_000_001 })]).toEqual([[], ['overdue']])
  expect([kinds({ vat: 2_500_000 }), kinds({ vat: 2_500_001 })]).toEqual([[], ['vat']])
  expect(kinds({ cashBelowZero: [{ nr: '1000', name: 'Kasse', day: '2026-05-04', amount: -100 }] })).toEqual(['cash'])
})

test('without a balance sheet or a plan these limits do not apply; no money at all counts for liquidity and VAT', () => {
  expect(kinds({ equity: null, total: null, planned: null })).toEqual([])
  expect(kinds({ money: -100 })).toEqual(['reach', 'vat'])
  expect(kinds({ monthlyCosts: 0, money: 0, vat: 0 })).toEqual([])
})

const client = testClient(db, { name: 'Knapp GmbH' })
const fy = fiscalYearAt(db, client.id, '2026-01-01')!
post(db, client.id, [
  at('2026-01-02', '1000', '0800', 100), at('2026-01-02', '1200', '0800', 900),
  at('2026-01-10', '10001', '8400', 11_900, { doc1: 'R1', dueDate: '2026-01-20' }),
  at('2026-01-12', '4210', '1200', 700), at('2026-01-13', '4120', '1200', 100),
  at('2026-01-15', '4930', '1000', 150), at('2026-01-20', '1000', '1200', 80),
  at('2026-02-03', '4210', '1200', 700),
])

test('figures of a month by hand', () => {
  expect(factsOf(db, client, fy, '2026-01')).toEqual({
    // Bank 900 - 700 - 100 - 80 = 20, cash 100 - 150 + 80 = 30.
    month: '2026-01', money: 5_000, monthlyCosts: 95_000, monthlyTurnover: 1_000_000, result: 905_000, planned: null, equity: 1_005_000, total: 1_195_000,
    overdue: 1_190_000, vat: 190_000, cashBelowZero: [{ nr: '1000', name: 'Kasse', day: '2026-01-15', amount: -5_000 }],
  })
  // February: rent only; the average of two months.
  expect(factsOf(db, client, fy, '2026-02')).toMatchObject({ money: -65_000, monthlyCosts: 82_500, monthlyTurnover: 500_000 })
})

test('a month is checked once it is locked, at the latest on the 15th of the next month, and people are told once', () => {
  const told = () => db.value<number>("SELECT COUNT(*) FROM notices WHERE clientId = ? AND title LIKE 'Frühwarnung%'", [client.id])
  checkAll(db, '2026-02-10')
  expect(db.value('SELECT COUNT(*) FROM reportChecks WHERE clientId = ?', [client.id])).toBe(0)
  checkAll(db, '2026-02-15')
  checkAll(db, '2026-02-16')
  expect(db.all('SELECT month, locked FROM reportChecks WHERE clientId = ?', [client.id])).toEqual([{ month: '2026-01', locked: 0 }])
  expect(told()).toBe(1)

  // Locked early: no waiting for the 15th.
  const early = testClient(db, { name: 'Früh GmbH' })
  post(db, early.id, [at('2026-01-05', '4210', '1200', 500)])
  commitBatch(db, early.id, db.value<number>('SELECT id FROM batches WHERE clientId = ?', [early.id])!)
  checkAll(db, '2026-02-02')
  expect(db.value('SELECT locked FROM reportChecks WHERE clientId = ?', [early.id])).toBe(1)
})

test('several clients in one night are one line, not one line each', () => {
  const lines = () => db.all<{ clientId: number | null; title: string; text: string; href: string }>("SELECT clientId, title, text, href FROM notices WHERE title LIKE 'Frühwarnung%' ORDER BY id")
  const before = lines().length
  const two = ['Erle GmbH', 'Fichte GmbH'].map((name) => testClient(db, { name }))
  for (const c of two) post(db, c.id, [at('2026-01-05', '4210', '1200', 500)])
  checkAll(db, '2026-02-20')
  for (const c of two) expect(db.value('SELECT COUNT(*) FROM reportChecks WHERE clientId = ?', [c.id])).toBe(1)
  expect(lines().slice(before)).toEqual([{ clientId: null, title: 'Frühwarnung: Kennzahlen von 2 Mandanten', text: 'Erle GmbH, Fichte GmbH', href: '/auswertungen?ansicht=fruehwarnung' }])
  checkAll(db, '2026-02-21')
  expect(lines()).toHaveLength(before + 1)
})

test('a new client starts with the latest month, books that come late are checked too', () => {
  const late = testClient(db)
  const rent = (...months: string[]) => post(db, late.id, months.map((m) => at(`${m}-05`, '4210', '1200', 500)))
  const months = () => db.all<{ month: string }>('SELECT month FROM reportChecks WHERE clientId = ? ORDER BY month', [late.id]).map((r) => r.month)
  rent('2026-01', '2026-02', '2026-03')
  checkAll(db, '2026-04-20')
  checkAll(db, '2026-04-21')
  expect(months()).toEqual(['2026-03'])
  rent('2026-04', '2026-05')
  checkAll(db, '2026-06-20')
  expect(months()).toEqual(['2026-03', '2026-04', '2026-05'])
})

test('switched off for a client nothing runs by itself; own limits go before those of the firm', () => {
  const off = testClient(db)
  post(db, off.id, [at('2026-01-05', '4210', '1200', 500)])
  saveClientSetting(db, off.id, 'reportWarnings', { active: false, toClient: false, limits: null })
  checkAll(db, '2026-02-20')
  expect(db.value('SELECT COUNT(*) FROM reportChecks WHERE clientId = ?', [off.id])).toBe(0)
  saveClientSetting(db, off.id, 'reportWarnings', { active: true, toClient: false, limits: { reach: null, plan: null, equity: null, overdue: null, vat: null, cash: false } })
  expect(checkMonth(db, getClient(db, off.id), '2026-01').findings).toEqual([])
})

test('the client reads only what was sent, in own words, and changes nothing', async () => {
  const { invite } = await call('system.saveUser', { email: 'knapp@test.example', name: 'Knapp', kind: 'client', role: 'client', clients: [{ clientId: client.id, perms: { rewe: 'write' } }] })
  const accepted = await fetch('system.acceptInvite', { method: 'POST', headers: { cookie: '', 'content-type': 'application/json' }, body: JSON.stringify({ token: invite, password: 'noch-geheimer-2' }) })
  const cookie = accepted.headers.get('set-cookie')!.split(';')[0]!
  const as = async (name: string, input: object) => { const r = await fetch(name, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ clientId: client.id, ...input }) }); return { status: r.status, body: await r.json() as any } }
  expect((await as('reports.warnings', {})).body.checks).toEqual([])
  const checks = (await call('reports.warnings', { clientId: client.id })).checks.filter((x: { month: string }) => x.month === '2026-01')
  expect(checks[0].findings.map((f: { kind: string }) => f.kind)).toEqual(['reach', 'overdue', 'cash', 'vat'])
  await call('reports.sendWarning', { clientId: client.id, id: checks[0].id })
  const { body } = await as('reports.warnings', {})
  expect(body.checks).toHaveLength(1)
  expect(body.settings).toBeNull()
  expect(body.checks[0].findings[0].text).toBe(checks[0].findings[0].forClient)
  expect(body.checks[0].note).toBeNull()
  expect(db.value("SELECT COUNT(*) FROM notices n JOIN users u ON u.id = n.userId WHERE u.email = 'knapp@test.example' AND n.title = 'Ihre Zahlen im Januar 2026'")).toBe(1)
  for (const [name, input] of [['checkNow', { month: '2026-01' }], ['sendWarning', { id: checks[0].id }], ['finishWarning', { id: checks[0].id, note: '' }], ['saveWarnings', { active: false, toClient: false, limits: null }]] as const) expect([name, (await as(`reports.${name}`, input)).status]).toEqual([name, 403])
})

test('another client: neither checks nor their ids are reachable', async () => {
  const stranger = testClient(db)
  const id = db.value<number>('SELECT id FROM reportChecks WHERE clientId = ?', [client.id])
  for (const name of ['sendWarning', 'finishWarning']) await expect(call(`reports.${name}`, { clientId: stranger.id, id, note: '' })).rejects.toThrow('gibt es nicht')
})
