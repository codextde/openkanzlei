/** Payroll of a municipality: TVöD, supplementary pension, the municipal books and the cash office with its two signatures. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { makeSvNumber } from '../../src/core/payroll/checks.ts'
import { municipalAccounts } from '../../src/core/payroll/municipal.ts'
import type { Slip } from '../../src/core/payroll/slip.ts'
import { newPlace } from '../../src/core/payroll/tariff.ts'
import { financeAccount, isCurrent } from '../../src/core/public/flows.ts'
import { states } from '../../src/core/public/state.ts'
import { getClient } from '../../src/server/access.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { testClient, type World, world } from '../helpers.ts'
import { type Town, town } from '../public/town.ts'

const IBAN = 'DE89370400440532013000'
const [own, second] = ['DE75512108001245126199', 'DE02120300000000202051']
let w: World
let t: Town
let runId: number
let ids: number[]
const at = (extra: object = {}) => ({ clientId: t.clientId, ...extra })
const person = (o: object) => ({
  firstName: 'Eva', lastName: 'Kern', birthDate: '1988-04-02', sex: 'w', street: 'Weg 1', zip: '59999', city: 'Musterau', start: '2024-01-01', taxClass: 1, taxIdNumber: '40817264370', insurer: '15027365', svNumber: makeSvNumber('15', '1988-04-02', 'K', '01'), activityKey: '713022211', hazardClass: '310', iban: own,
  tariff: newPlace('tvoed-vka', 'E6', 3, '2025-03-01'), week: [7.8, 7.8, 7.8, 7.8, 7.8, 0, 0], ...o,
})
const sum = (sql: string, ...args: (string | number)[]) => w.db.value<number>(`SELECT COALESCE(SUM(p.debit - p.credit), 0) FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND ${sql}`, [t.clientId, ...args])!
const slips = () => w.db.all<{ gross: number; net: number; payout: number; tax: number; cost: number }>('SELECT gross, net, payout, tax, cost FROM payslips WHERE runId = ?', [runId])

beforeAll(async () => {
  w = await world()
  t = await town(w, { opening: { 1891: 500_000_00, 2011: -500_000_00 } })
  const client = getClient(w.db, t.clientId)
  w.db.run("UPDATE clients SET taxNumber = '303/5700/0016', taxOffice = '5303' WHERE id = ?", [t.clientId])
  saveClientSetting(w.db, t.clientId, 'payroll', {
    ...payrollSettings(client), companyNumber: '99000014', since: '2026-01', insurers: { '15027365': { iban: IBAN, debit: false } }, taxAccount: { iban: IBAN, debit: false },
    publicPay: { yearly: true, care: false, fund: 'vbl-west', fundName: '', fundMember: '410 22 08', fundIban: IBAN, rates: [], flatMonth: 92_03 },
  })
  ids = []
  for (const o of [{ costs: [{ nr: '111', percent: 60 }, { nr: '211', percent: 40 }] }, { firstName: 'Olaf', lastName: 'Lamm', sex: 'm', iban: second, svNumber: makeSvNumber('15', '1988-04-02', 'L', '02'), taxIdNumber: '43928377114' }]) ids.push((await w.call<{ id: number }>('payroll.createPerson', at({ record: person(o) }))).id)
}, 60_000)

test('every state: wages, contributions and the pension fund have an account in the chart and a row in the finance statement', () => {
  for (const [key, profile] of Object.entries(states)) {
    const frame = new Map(profile.frame.map((a) => [a.nr, a]))
    const a = municipalAccounts(profile)
    for (const nr of [a.pay, a.insurance, a.pension, a.other, a.travel]) {
      expect([key, nr, frame.get(nr)?.kind]).toEqual([key, nr, 'expense'])
      const paid = financeAccount(profile, (n) => frame.has(n), nr, false)
      expect([key, nr, paid !== null && isCurrent(profile, paid)]).toEqual([key, nr, true])
    }
    // In Rhineland-Palatinate 5012 is the pay of deputy mayors and 5032 the pension fund.
    expect([key, frame.get(a.pay)!.name, frame.get(a.insurance)!.name, frame.get(a.pension)!.name]).toEqual([key, expect.stringMatching(/Arbeitnehmer|[Bb]eschäftigte|Entgelte/), expect.stringMatching(/Sozialversicherung/), expect.stringMatching(/Versorgungskasse|Altersversorgung|Zusatzversorgung/)])
    for (const nr of [a.wages, a.tax, a.social, a.claims]) expect([key, nr, frame.get(nr)?.kind]).toEqual([key, nr, 'liability'])
    for (const nr of [a.people, a.agency]) expect([key, nr, frame.get(nr)?.kind]).toEqual([key, nr, 'asset'])
  }
})

test('§ 11 Abs. 1 Nr. 1 AAG, § 358 Abs. 1 SGB III: a municipality starts without U1 and the insolvency levy', () => {
  const s = payrollSettings(testClient(w.db, { legalForm: 'kommune' }))
  expect([s.u1, s.insolvency]).toEqual([false, false])
  const other = payrollSettings(testClient(w.db))
  expect([other.u1, other.insolvency]).toEqual([true, true])
})

describe('one month from the payslip to the finance statement', () => {
  test('a person without a product stops the lock by name', async () => {
    const run = await w.call('payroll.approve', at({ month: '2026-07' }))
    await expect(w.call('payroll.lock', at({ id: run.id }))).rejects.toThrow('Olaf Lamm')
    await w.call('payroll.reopen', at({ id: run.id }))
    await w.call('payroll.changePerson', at({ id: ids[1], validFrom: '2026-07-01', patch: { costs: [{ nr: '541', percent: 100 }] } }))
    runId = (await w.call('payroll.approve', at({ month: '2026-07' }))).id
    await w.call('payroll.lock', at({ id: runId }))
  }, 60_000)

  test('personnel costs stand on 5012, 5022 and 5032 of the products, the debts on 3711 and 3712', async () => {
    expect(sum("p.account LIKE '50%'")).toBe(slips().reduce((n, s) => n + s.cost, 0))
    expect(sum("p.account = '5012'")).toBeGreaterThan(slips().reduce((n, s) => n + s.gross, 0) - 1)
    // VBL West 2026: levy of the employer 5.49 % (§ 64 VBLS).
    expect(sum("p.account = '5022'")).toBeGreaterThan(0)
    const products = w.db.all<{ cost1: string; amount: number }>("SELECT e.cost1, SUM(p.debit - p.credit) AS amount FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND p.account = '5012' GROUP BY e.cost1 ORDER BY e.cost1", [t.clientId])
    expect(products.map((p) => p.cost1)).toEqual(['111', '211', '541'])
    expect(Math.abs(products[0]!.amount * 2 - products[1]!.amount * 3)).toBeLessThan(20)
    expect(sum("p.account IN ('3711', '3712')")).toBe(-sum("p.account LIKE '50%'"))
    expect(w.db.all('SELECT DISTINCT p.account FROM postings p JOIN entries e ON e.id = p.entryId WHERE e.origin = ? ORDER BY p.account', [`payroll:${runId}`]).map((r: any) => r.account)).toEqual(['3711', '3712', '5012', '5022', '5032'])
    const { items, checks } = await w.call('payroll.postings', at({ month: '2026-07', runId }))
    expect(checks.map((k: any) => k.run)).toEqual(checks.map((k: any) => k.ledger))
    expect(items.every((i: any) => i.debit !== i.credit && i.debitName && i.creditName)).toBe(true)
  })

  test('§ 93 Abs. 4 GO NRW, § 31 Abs. 3 KomHVO NRW: the cash office gets the payments only from somebody who may order', async () => {
    const list = await w.call<any[]>('payroll.payments', at({ runId }))
    expect(list.map((p) => [p.group, p.problem]).sort()).toEqual([['net', null], ['net', null], ['plan', null], ['social', null], ['tax', null]])
    const refs = list.map((p) => p.ref)
    await expect(w.call('payroll.pay', at({ runId, refs }))).rejects.toThrow()
    await w.call('public.saveOfficer', at({ userId: w.db.value<number>("SELECT id FROM users WHERE email = 'admin@test.example'")!, role: 'order' }))
    const done = await w.call('payroll.pay', at({ runId, refs }))
    expect(done.total).toBe(list.reduce((n, p) => n + p.amount, 0))
    expect(w.db.value('SELECT COUNT(*) FROM bankPayments WHERE clientId = ?', [t.clientId])).toBe(0)
    await expect(w.call('payroll.pay', at({ runId, refs }))).rejects.toThrow('nichts mehr')
    expect((await w.call<any[]>('payroll.payments', at({ runId }))).every((p) => p.done)).toBe(true)
  })

  test('taken back before the cash office pays, and handed over again', async () => {
    const list = await w.call<any[]>('payroll.payments', at({ runId }))
    await w.call('payroll.takeBack', at({ runId, ref: list.find((p) => p.group === 'net').ref }))
    const now = await w.call<any[]>('payroll.payments', at({ runId }))
    expect(now.filter((p) => !p.done).map((p) => p.group)).toEqual(['net', 'net'])
    await w.call('payroll.pay', at({ runId, refs: now.filter((p) => !p.done).map((p) => p.ref) }))
  })

  test('the cash office sees one sum for the wages and no names, two people pay, the file has every account', async () => {
    const due = await t.cashA.call<any[]>('public.dueItems', at({ direction: 'out', until: '2026-08-31' }))
    expect(due.filter((i) => i.problem)).toEqual([])
    expect(JSON.stringify(due)).not.toMatch(/Kern|Lamm/)
    const list = await w.call<any[]>('payroll.payments', at({ runId }))
    const total = list.reduce((n, p) => n + p.amount, 0)
    expect(due.reduce((n, i) => n + i.open, 0)).toBe(total)
    const { id } = await t.cashA.call<{ id: number }>('public.prepareRun', at({ direction: 'out', date: '2026-07-31', account: '1891', itemIds: due.map((i) => i.id) }))
    await expect(w.call('payroll.takeBack', at({ runId, ref: list[0].ref }))).rejects.toThrow('Zahlungslauf')
    await t.cashB.call('public.releaseRun', at({ id }))
    const xml = await (await w.fetch(`public/${t.clientId}/paymentrun/${id}`)).text()
    expect(xml).toContain(own)
    expect(xml).toContain(second)
    expect([...xml.matchAll(/<InstdAmt Ccy="EUR">([\d.]+)</g)].reduce((n, m) => n + Math.round(Number(m[1]) * 100), 0)).toBe(total)
    expect([...xml.matchAll(/<CdtTrfTxInf>/g)].length).toBe(list.length)
    await expect(w.call('payroll.takeBack', at({ runId, ref: list[0].ref }))).rejects.toThrow()
  })

  test('nothing stays on the debts, and the finance statement shows the costs by account and product', () => {
    expect([sum("p.account = '3711'"), sum("p.account = '3712'")]).toEqual([0, 0])
    // Payments stand on the credit side of the statistic accounts.
    for (const [paid, cost] of [['7012', '5012'], ['7022', '5022'], ['7032', '5032']]) for (const product of ['111', '211', '541']) {
      const costs = sum('p.account = ? AND e.cost1 = ?', cost!, product)
      expect(costs).toBeGreaterThan(0)
      expect([paid, product, sum('p.account = ? AND e.cost1 = ?', paid!, product)]).toEqual([paid, product, -costs])
    }
    expect(sum("p.account = '7799'")).toBe(0)
  })

  test('a product corrected for the month before moves the costs, and the debts still come out at zero', async () => {
    const before = sum("p.account LIKE '50%' AND e.cost1 = '541'")
    await w.call('payroll.changePerson', at({ id: ids[1], validFrom: '2026-07-01', patch: { costs: [{ nr: '111', percent: 100 }] } }))
    const run = await w.call('payroll.approve', at({ month: '2026-08' }))
    await w.call('payroll.lock', at({ id: run.id }))
    expect(before).toBeGreaterThan(0)
    expect(sum("p.account LIKE '50%' AND e.cost1 = '541'")).toBe(0)
    const list = await w.call<any[]>('payroll.payments', at({ runId: run.id }))
    await w.call('payroll.pay', at({ runId: run.id, refs: list.filter((p) => !p.other).map((p) => p.ref) }))
    const due = await t.cashA.call<any[]>('public.dueItems', at({ direction: 'out', until: '2026-09-30' }))
    const { id } = await t.cashA.call<{ id: number }>('public.prepareRun', at({ direction: 'out', date: '2026-08-31', account: '1891', itemIds: due.map((i) => i.id) }))
    await t.cashB.call('public.releaseRun', at({ id }))
    expect([sum("p.account = '3711'"), sum("p.account = '3712'")]).toEqual([0, 0])
    expect(sum("p.account LIKE '70%'")).toBe(-sum("p.account LIKE '50%'"))
  }, 60_000)
  test('another insurer from the 16th: both are paid, each from the contributions of its own days', async () => {
    const client = getClient(w.db, t.clientId)
    saveClientSetting(w.db, t.clientId, 'payroll', { ...payrollSettings(client), insurers: { '15027365': { iban: IBAN, debit: false }, '67450665': { iban: IBAN, debit: false } } })
    await w.call('payroll.changePerson', at({ id: ids[1], validFrom: '2026-09-16', patch: { insurer: '67450665' } }))
    const run = await w.call('payroll.approve', at({ month: '2026-09' }))
    await w.call('payroll.lock', at({ id: run.id }))
    const list = (await w.call<any[]>('payroll.payments', at({ runId: run.id }))).filter((p) => p.group === 'social')
    expect(list.map((p) => p.ref.split(':')[4]).sort()).toEqual(['15027365', '67450665'])
    await w.call('payroll.pay', at({ runId: run.id, refs: list.map((p) => p.ref) }))
    const slip = JSON.parse(w.db.value<string>('SELECT data FROM payslips WHERE runId = ? AND employeeId = ?', [run.id, ids[1]!])!) as Slip
    const firm = slip.sv.lines.filter((l) => l.part === 1).reduce((n, l) => n + l.arbeitgeber, 0)
    const aok = list.find((p) => p.ref.endsWith('67450665'))
    const items = w.db.all<{ account: string; amount: number }>('SELECT i.account, i.amount FROM publicItems i JOIN payCashLines c ON c.reference = i.reference AND c.clientId = i.clientId WHERE c.ref = ?', [aok.ref])
    expect([items.reduce((n, i) => n + i.amount, 0), items.filter((i) => i.account === '5032').reduce((n, i) => n + i.amount, 0)]).toEqual([aok.amount, firm])
  }, 60_000)
})
