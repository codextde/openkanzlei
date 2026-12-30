import { describe, expect, test } from 'bun:test'
import { getClient } from '../../src/server/access.ts'
import { today, year } from '../../src/core/dates.ts'
import { shipped, states } from '../../src/core/public/state.ts'
import { financeAccount } from '../../src/core/public/flows.ts'
import { vatAccounts } from '../../src/core/public/vat.ts'
import { booksOf, fiscalYearOf } from '../../src/server/modules/public/base.ts'
import { balanceSheet, booked, liquidity } from '../../src/server/modules/public/statements.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { returnFiled } from '../../src/server/modules/vat/filed.ts'
import { getFiling } from '../../src/server/modules/elster/service.ts'
import { accountCheck, annualView } from '../../src/server/modules/vat/annual.ts'
import { joinedVat, lineEntries, vatFiler, vatOf } from '../../src/server/modules/vat/service.ts'
import { zmYear } from '../../src/server/modules/vat/zm.ts'
import { testClient, world, type World } from '../helpers.ts'
import { anna, order, productIn, town, type Town, upToToday } from './town.ts'

const w = await world()
const setup = (state = 'NW') => { const { received, refunded, paid, remitted } = vatAccounts[state]!; return { method: 'soll', period: 'month', extension: false, product: productIn(state, '111'), received, refunded, paid, remitted } }
async function withVat(method: 'soll' | 'ist' = 'soll'): Promise<Town> {
  const t = await town(w, { opening: { '1891': 300_000_00, '2011': -300_000_00 } })
  await w.call('public.setUpVat', { clientId: t.clientId, ...setup(), method })
  w.db.update('clients', t.clientId, { taxOffice: '5111', taxNumber: '5111081508154' })
  await w.call('public.saveProduct', { clientId: t.clientId, nr: '424', name: 'Freibad' })
  await t.clerk.call('public.saveVatKey', { clientId: t.clientId, product: '424', year: 2026, basis: 'area', share: null, used: 400, total: 1000 })
  return t
}
const lines = (t: Town, origin = '%') => w.db.all<{ account: string; amount: number }>("SELECT p.account, SUM(p.debit - p.credit) AS amount FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND e.origin LIKE ? AND p.phase <> 'open' AND p.account < '6' GROUP BY 1 HAVING amount <> 0 ORDER BY 1", [t.clientId, origin]).map((r) => [r.account, r.amount])
const clientOf = (t: Town) => getClient(w.db, t.clientId)
const file = (world: World, clientId: number, period: string) => {
  const { filingId } = world.db.one<{ filingId: number }>("SELECT filingId FROM vatReturns WHERE clientId = ? AND period = ? AND status = 'prepared'", [clientId, period])!
  returnFiled(world.db, getFiling(world.db, clientId, filingId), 1)
}

describe('Umsatzsteuer der Gemeinde (§ 2 Abs. 1, § 15 Abs. 4 UStG)', () => {
  test('Anordnungen teilen Steuer und Vorsteuer ab; der Haushalt trägt nur, was nicht abziehbar ist', async () => {
    const t = await withVat()
    const { clientId, clerk, cashA } = t
    await order(t, { direction: 'in', date: '2026-02-10', amount: 11_900_00, product: '424', account: '4411', vat: 'UST19' } as never)
    await order(t, { direction: 'out', date: '2026-02-12', amount: 1_190_00, product: '424', account: '5241', vat: 'VST19' } as never)
    await order(t, { direction: 'out', date: '2026-02-13', amount: 1_000_00, product: '424', account: '5242', vat: 'RC13B19' } as never)
    // Sale: 10.000 + 1.900. Invoice: 40 % of 190 is 76, cost 1.114. § 13b: 190 owed, 76 deducted, cost 1.114.
    expect(lines(t, 'public:item:%')).toEqual([['1771', 11_900_00], ['1792', 152_00], ['3511', -2_190_00], ['3713', -2_090_00], ['4411', -10_000_00], ['5241', 1_114_00], ['5242', 1_114_00]])
    await expect(order(t, { direction: 'out', date: '2026-02-12', amount: 119_00, product: '211', account: '5241', vat: 'VST19' } as never)).rejects.toThrow('steht noch nicht fest')
    await expect(order(t, { direction: 'in', date: '2026-02-12', amount: 119_00, product: '424', account: '4411', vat: 'VST19' } as never)).rejects.toThrow('Richtung')
    const [o] = await clerk.call('public.orders', { clientId, year: 2026, direction: 'out' })
    expect([o.share, o.cost]).toEqual([40, 1_114_00])

    const f = vatOf(w.db, clientOf(t), '2026-02')
    expect(f.values).toMatchObject({ '81': 10_000_00, '84': 1_000_00, '85': 190_00, '66': 76_00, '67': 76_00 })
    expect(f.payable).toBe(1_938_00)

    // Money: half of the claim, then the rest; the tax inside goes to its own account of the finance statement.
    const [claim] = await cashA.call('public.items', { clientId, direction: 'in' })
    for (const amount of [5_000_00, 6_900_00]) await cashA.call('public.receive', { clientId, date: '2026-02-20', account: '1891', amount, reference: claim.reference })
    const b = booksOf(w.db, clientOf(t))
    const fy = fiscalYearOf(b, 2026)!
    const cells = new Map(booked(b, fy).map((c) => [c.account, c.amount]))
    expect([cells.get('6411'), cells.get('6522')]).toEqual([10_000_00, 1_900_00])
    expect(balanceSheet(b, fy).gap).toBe(0)
    const l = liquidity(b, fy)
    expect(l.opening + l.own + l.foreign + l.unclear).toBe(l.closing)
  })

  test('eine Erklärung für Gemeinde und Betriebe: eigene Buchungen des Betriebs zählen mit, Übernommenes nicht doppelt', async () => {
    const t = await withVat()
    const { clientId, clerk } = t
    await order(t, { direction: 'in', date: '2026-03-10', amount: 1_190_00, product: '424', account: '4411', vat: 'UST19' } as never)
    const pool = testClient(w.db, { name: 'Gemeinde Musterau, Freibad', legalForm: 'bga', vatMethod: 'soll', vatPeriod: 'month', street: 'Badweg 1', zip: '59999', city: 'Musterau', fiscalYearStart: '2026-01-01' })
    w.db.insert('clientAccess', { userId: clerk.id, clientId: pool.id, perms: JSON.stringify({ rewe: 'write' }) })
    const { id } = await clerk.call('public.saveActivity', { clientId, name: 'Freibad', products: ['424'], accounts: ['4411'], sovereign: false, assets: false, lease: false, competition: false, vatRule: '' })
    await clerk.call('public.linkBusiness', { clientId, id, booksId: pool.id, settling: '1890', mapping: { '1771': '1410', '4411': '8200' } })
    expect(getClient(w.db, pool.id).vatPeriod).toBe('none')
    // The tax goes to the settlement with the municipality: 1.000 € revenue against 1.190 € claim and 190 € owed.
    await clerk.call('public.takeOverBusiness', { clientId, id, year: 2026 })
    const inBooks = () => Object.fromEntries(w.db.all<{ account: string; n: number }>('SELECT account, SUM(debit - credit) AS n FROM postings WHERE clientId = ? GROUP BY 1', [pool.id]).map((r) => [r.account, r.n]))
    expect(inBooks()).toMatchObject({ '1410': 1_190_00, '1890': -190_00, '8200': -1_000_00 })
    // The kiosk keeps its own till in the books of the business: 7 %.
    post(w.db, pool.id, [{ date: '2026-03-31', amount: 535_00, side: 'S', account: '1000', contra: '8300', text: 'Kiosk' }, { date: '2026-03-31', amount: 119_00, side: 'S', account: '4980', contra: '1000', taxKey: '9', text: 'Reinigung' }])
    const f = vatOf(w.db, clientOf(t), '2026-03')
    expect(f.values).toMatchObject({ '81': 1_000_00, '86': 500_00, '66': 19_00 })
    expect(f.payable).toBe(190_00 + 35_00 - 19_00)
    expect(lineEntries(w.db, clientOf(t), '2026-03', '86', () => true)[0]!.books).toEqual({ id: pool.id, name: pool.name })
    await expect(w.call('vat.prepare', { clientId: pool.id, period: '2026-03' })).rejects.toThrow('steht in der Erklärung der Gemeinde')

    // Filed, settled in both books, paid by order.
    await w.call('vat.prepare', { clientId, period: '2026-03' })
    file(w, clientId, '2026-03')
    expect(await clerk.call('public.settleVat', { clientId, period: '2026-03' })).toEqual({ count: 4 })
    expect(await clerk.call('public.settleVat', { clientId, period: '2026-03' })).toEqual({ count: 0 })
    const view = await clerk.call('public.townVat', { clientId, year: 2026 })
    expect(view.accounts.map((a: { nr: string; balance: number }) => [a.nr, a.balance])).toEqual([['1792', 0], ['3713', 0], ['3714', 206_00], ['3715', 0], ['1793', 0]])
    expect(inBooks()['1890']).toBe(-190_00 - 35_00 + 19_00)
    const march = view.periods.find((p: { period: string }) => p.period === '2026-03')
    expect(march).toMatchObject({ toSettle: false, owed: 206_00, order: null })
    await upToToday(w, t)
    const { id: orderId } = await clerk.call('public.orderVat', { clientId, period: '2026-03' })
    await expect(clerk.call('public.orderVat', { clientId, period: '2026-03' })).rejects.toThrow('schon die Anordnung')
    await clerk.call('public.determineOrder', { clientId, id: orderId })
    await t.chief.call('public.approveOrder', { clientId, id: orderId })
    expect((await clerk.call('public.townVat', { clientId, year: year(today()) })).accounts[2].balance).toBe(0)
    // Settling moved tax between accounts, so the return stays as it was filed.
    expect(vatOf(w.db, clientOf(t), '2026-03').payable).toBe(206_00)
    expect(zmYear(w.db, clientOf(t), 2026).every((z) => z.total === 0)).toBe(true)
  })

  test('endgültiger Schlüssel: die Berichtigung steht nur in der Jahreserklärung und bucht sich einmal', async () => {
    const t = await withVat()
    const { clientId, clerk } = t
    await order(t, { direction: 'out', date: '2026-04-12', amount: 11_900_00, product: '424', account: '5241', vat: 'VST19' } as never)
    await clerk.call('public.saveVatKey', { clientId, product: '424', year: 2026, basis: 'area', share: null, used: 400, total: 1000, final: 55 })
    const row = () => clerk.call('public.townVat', { clientId, year: 2026 }).then((v: { keys: { product: string }[] }) => v.keys.find((k) => k.product === '424'))
    expect(await row()).toMatchObject({ whole: 1_900_00, deducted: 760_00, share: 40, final: 55, correction: 285_00 })
    expect(await clerk.call('public.bookFinalKeys', { clientId, year: 2026 })).toEqual({ amount: 285_00 })
    expect(await clerk.call('public.bookFinalKeys', { clientId, year: 2026 })).toEqual({ amount: 0 })
    expect(lines(t, 'vat:15a:annual:key:%')).toEqual([['1792', 285_00], ['5241', -285_00]])
    expect(vatOf(w.db, clientOf(t), '2026-12').values['66']).toBeUndefined()
    expect(annualView(w.db, clientOf(t), 2026, () => true).tax).toBe(-1_045_00)
    await expect(clerk.call('public.saveVatKey', { clientId, product: '538', year: 2026, basis: 'turnover', share: 30 })).rejects.toThrow('nichts Genaueres')
  })

  test('nach vereinnahmten Entgelten (§ 20 UStG): fällig wird die Steuer erst mit der Zahlung', async () => {
    const t = await withVat('ist')
    const { clientId, cashA } = t
    await order(t, { direction: 'in', date: '2026-05-10', amount: 1_190_00, product: '424', account: '4411', vat: 'UST19' } as never)
    const due = (period: string) => vatOf(w.db, clientOf(t), period).payable
    expect([due('2026-05'), due('2026-06')]).toEqual([0, 0])
    const [claim] = await cashA.call('public.items', { clientId, direction: 'in' })
    await cashA.call('public.receive', { clientId, date: '2026-06-03', account: '1891', amount: 595_00, reference: claim.reference })
    expect([due('2026-05'), due('2026-06')]).toEqual([0, 95_00])
    expect(vatOf(w.db, clientOf(t), '2026-06').values['81']).toBe(500_00)
    expect(lines(t)).toEqual([['1771', 595_00], ['1891', 595_00], ['3713', -95_00], ['3715', -95_00], ['4411', -1_000_00]])
    // Taken back: the tax waits again.
    const account = await cashA.call('public.account', { clientId, reference: claim.reference })
    await cashA.call('public.unsettle', { clientId, settlementId: account.settlements[0].id, date: '2026-06-05' })
    expect(due('2026-06')).toBe(0)
  })

  test('Niederschlagung mindert die Umsatzsteuer (§ 17 Abs. 2 Nr. 1 UStG); Wassergebühr mit 7 % im Bescheid', async () => {
    const t = await withVat()
    const { clientId, clerk, chief, cashA } = t
    await order(t, { direction: 'in', date: '2026-02-10', amount: 119_00, product: '424', account: '4411', vat: 'UST19' } as never)
    const [claim] = await cashA.call('public.items', { clientId, direction: 'in' })
    const { id } = await cashA.call('public.requestRelief', { clientId, kind: 'writeoff', reference: claim.reference, itemIds: [claim.id], date: '2026-07-01', reason: 'Zahlungsunfähig, fruchtlos gepfändet' })
    await chief.call('public.decideRelief', { clientId, id, approved: true })
    expect(vatOf(w.db, clientOf(t), '2026-07').values).toMatchObject({ '81': -100_00, '50': 100_00 })

    await clerk.call('public.saveTariff', { clientId, key: 'wasser', name: 'Trinkwasser', levy: 'wasser', unit: 'm³', mode: 'use', product: '538', vat: 'UST7' })
    await clerk.call('public.saveRate', { clientId, key: 'tarif:wasser', validFrom: '2026-01-01', value: 214 })
    const { id: objectId } = await clerk.call('public.saveObject', { clientId, start: '2020-01-01', person: anna, kind: 'fee', name: 'Am Bach 3', data: { items: [{ tariff: 'wasser', quantity: 0 }] } })
    await clerk.call('public.saveBasis', { clientId, objectId, kind: 'use', year: 2025, amount: 100 })
    const run = await clerk.call('public.prepareLevies', { clientId, kind: 'annual', year: 2026, date: '2026-01-12' })
    await chief.call('public.releaseLevies', { clientId, id: run.id })
    // 100 m³ at 2,14 € are 214 €, tax inside 14 €.
    expect(vatOf(w.db, clientOf(t), '2026-01').values).toMatchObject({ '86': 200_00, '83': 14_00 })
    const [notice] = w.db.all<{ lines: string }>('SELECT lines FROM publicNotices WHERE clientId = ?', [clientId])
    expect(notice!.lines).toContain('darin 7 % Umsatzsteuer 14,00')
    await expect(clerk.call('public.saveTariff', { clientId, key: 'hund', name: 'Hund', levy: 'hundesteuer', product: '611', vat: 'UST7' })).rejects.toThrow('keine Umsatzsteuer')
  })

  test('jedes Land: Rechnung und Einnahme mit Steuer gehen in Büchern, Finanzrechnung und Voranmeldung auf', async () => {
    for (const state of shipped) {
      const p = states[state]!
      const t = await town(w, { state })
      await w.call('public.setUpVat', { clientId: t.clientId, ...setup(state) })
      const product = productIn(state, '538')
      await t.clerk.call('public.saveVatKey', { clientId: t.clientId, product, year: 2026, basis: 'full', share: null })
      const income = p.levies.abwasser!
      const expense = p.frame.find((a) => a.kind === 'expense' && p.budget.checked.some((c) => a.nr.startsWith(c)))!.nr
      await order(t, { direction: 'in', date: '2026-02-10', amount: 1_190_00, product, account: income, vat: 'UST19' } as never)
      await order(t, { direction: 'out', date: '2026-02-12', amount: 238_00, product, account: expense, vat: 'VST19' } as never)
      const c = clientOf(t)
      expect([state, vatOf(w.db, c, '2026-02').payable]).toEqual([state, 152_00])
      const [claim] = await t.cashA.call('public.items', { clientId: t.clientId, direction: 'in' })
      await t.cashA.call('public.receive', { clientId: t.clientId, date: '2026-02-20', account: p.accounts.bank, amount: 1_190_00, reference: claim.reference })
      // Money of others passes through in every state without breaking the chain to the liquid funds.
      post(w.db, t.clientId, [{ date: '2026-02-21', amount: 50_00, side: 'S', account: p.accounts.bank, contra: p.accounts.foreign, text: 'Fremdes Geld' }])
      const b = booksOf(w.db, c)
      const fy = fiscalYearOf(b, 2026)!
      expect([state, balanceSheet(b, fy).gap]).toEqual([state, 0])
      const cells = booked(b, fy)
      const shared = financeAccount(p, () => true, p.accounts.foreign, true) === vatAccounts[state]!.received
      expect([state, cells.filter((x) => x.account === vatAccounts[state]!.received).reduce((n, x) => n + x.amount, 0)]).toEqual([state, shared ? 240_00 : 190_00])
      const l = liquidity(b, fy)
      expect([state, l.unclear, l.opening + l.own + l.foreign]).toEqual([state, 0, l.closing])
      expect(await t.clerk.call('public.settleVat', { clientId: t.clientId, period: '2026-02' })).toEqual({ count: 2 })
      expect([state, balanceSheet(b, fy).gap]).toEqual([state, 0])
    }
  }, 60_000)
})

test('wer das Land wechselt, richtet die Umsatzsteuer neu ein: die Konten gehören zum alten Rahmen', async () => {
  const { clientId } = await town(w)
  await w.call('public.setUpVat', { clientId, ...setup() })
  await w.call('public.setUp', { clientId, state: 'NI' })
  expect((await w.call('public.townVat', { clientId, year: 2026 })).ready).toBe(false)
  expect(getClient(w.db, clientId)).toMatchObject({ vatMethod: 'none', vatPeriod: 'none' })
  await w.call('public.setUpVat', { clientId, ...setup('NI') })
  expect((await w.call('public.townVat', { clientId, year: 2026 })).ready).toBe(true)
})

/** A business of the municipality with an account of its own for the turnover of the product. */
async function withBooks(t: Town, revenue: string) {
  const { clientId, clerk } = t
  const pool = testClient(w.db, { name: 'Gemeinde Musterau, Freibad', legalForm: 'bga', vatMethod: 'soll', vatPeriod: 'month', taxOffice: '5111', taxNumber: '5111081508154', fiscalYearStart: '2026-01-01' })
  w.db.insert('clientAccess', { userId: clerk.id, clientId: pool.id, perms: JSON.stringify({ rewe: 'write', steuern: 'write' }) })
  const { id } = await clerk.call('public.saveActivity', { clientId, name: 'Freibad', products: ['424'], accounts: ['4411'], sovereign: false, assets: false, lease: false, competition: false, vatRule: '' })
  await clerk.call('public.linkBusiness', { clientId, id, booksId: pool.id, settling: '1890', mapping: { '1771': '1410', '4411': revenue } })
  return { pool, id }
}
const balances = (clientId: number) => Object.fromEntries(w.db.all<{ account: string; n: number }>("SELECT account, SUM(debit - credit) AS n FROM postings WHERE clientId = ? AND account NOT GLOB '[67][0-9][0-9][0-9]' GROUP BY 1 HAVING n <> 0", [clientId]).map((r) => [r.account, r.n]))

test('Erlöskonto des Betriebs mit Automatik: die Übernahme rechnet keine Steuer und zählt in der Erklärung nicht noch einmal', async () => {
  const t = await withVat()
  const { clientId, clerk } = t
  await order(t, { direction: 'in', date: '2026-03-10', amount: 1_190_00, product: '424', account: '4411', vat: 'UST19' } as never)
  // 8400 takes 19 % out of whatever is booked on it.
  const { pool, id } = await withBooks(t, '8400')
  const values = () => vatOf(w.db, clientOf(t), '2026-03').values
  for (const count of [2, 0]) {
    expect(await clerk.call('public.takeOverBusiness', { clientId, id, year: 2026 })).toEqual({ count })
    expect(balances(pool.id)).toEqual({ '1410': 1_190_00, '1890': -190_00, '8400': -1_000_00 })
    expect(values()).toEqual({ '81': 1_000_00, '83': 190_00 })
  }
  // Books from before, where the account took the tax out: the return leaves them out as well.
  post(w.db, pool.id, [{ date: '2026-03-31', amount: 1_190_00, side: 'S', account: '1410', contra: '8400', text: 'Übernahme', origin: 'public:town:2026-03' }])
  expect(values()).toEqual({ '81': 1_000_00, '83': 190_00 })
  expect(accountCheck(w.db, clientOf(t), 2026, () => true).filter((a) => a.name.includes('Freibad'))).toEqual([])
})

test('erst das Jahr verrechnen, dann einen Monat: die Steuer wandert nur einmal', async () => {
  const t = await town(w, { start: '2025-01-01', opening: { '1891': 300_000_00, '2011': -300_000_00 } })
  const { clientId, clerk } = t
  await w.call('public.setUpVat', { clientId, ...setup() })
  await order(t, { direction: 'in', date: '2025-03-10', amount: 1_190_00, product: '111', account: '4411', vat: 'UST19' } as never)
  const settle = (period: string) => clerk.call('public.settleVat', { clientId, period }).then((r: { count: number }) => r.count)
  const toSettle = async () => (await clerk.call('public.townVat', { clientId, year: 2025 })).periods.filter((p: { toSettle: boolean }) => p.toSettle).map((p: { period: string }) => p.period)
  expect(await toSettle()).toEqual(['2025-03', '2025'])
  expect([await settle('2025'), await toSettle(), await settle('2025-03')]).toEqual([1, [], 0])
  expect(balances(clientId)).toMatchObject({ '3714': -190_00 })
  expect(balances(clientId)['3713']).toBeUndefined()
  // Something late in a month goes with the year.
  await order(t, { direction: 'in', date: '2025-04-10', amount: 119_00, product: '111', account: '4411', vat: 'UST19' } as never)
  expect([await toSettle(), await settle('2025-04'), await settle('2025')]).toEqual([['2025'], 0, 1])
  expect(balances(clientId)).toMatchObject({ '3714': -209_00 })
})

test('solange die Gemeinde keine Umsatzsteuer anmeldet, meldet der Betrieb selbst', async () => {
  const t = await town(w)
  const { clientId, clerk } = t
  await w.call('public.saveProduct', { clientId, nr: '424', name: 'Freibad' })
  const { pool, id } = await withBooks(t, '8400')
  const business = () => getClient(w.db, pool.id)
  post(w.db, pool.id, [{ date: '2026-03-05', amount: 1_190_00, side: 'S', account: '1200', contra: '8400' }])
  expect([business().vatPeriod, vatFiler(w.db, business()), joinedVat(w.db, clientOf(t)).length]).toEqual(['month', null, 0])
  expect(vatOf(w.db, business(), '2026-03').payable).toBe(190_00)
  // What comes over from the municipality belongs into this return too, so here the account takes the tax out.
  await order(t, { direction: 'in', date: '2026-03-10', amount: 595_00, product: '424', account: '4411' })
  await clerk.call('public.takeOverBusiness', { clientId, id, year: 2026 })
  expect(vatOf(w.db, business(), '2026-03').payable).toBe(285_00)
  await w.call('vat.prepare', { clientId: pool.id, period: '2026-03' })
  await w.call('public.setUpVat', { clientId, ...setup() })
  expect([business().vatPeriod, vatFiler(w.db, business())?.id, vatOf(w.db, clientOf(t), '2026-03').payable]).toEqual(['none', clientId, 190_00])
  await expect(w.call('vat.prepare', { clientId: pool.id, period: '2026-04' })).rejects.toThrow('steht in der Erklärung der Gemeinde')
})

test('die Besteuerung wechselt nur ohne offene Rechnungen: keine Steuer doppelt (§ 20 Satz 3 UStG)', async () => {
  const t = await withVat()
  const { clientId, cashA } = t
  await order(t, { direction: 'in', date: '2026-03-10', amount: 1_190_00, product: '424', account: '4411', vat: 'UST19' } as never)
  const change = () => w.call('public.setUpVat', { clientId, ...setup(), method: 'ist' })
  await expect(change()).rejects.toThrow('offene Rechnungen mit Umsatzsteuer')
  const [claim] = await cashA.call('public.items', { clientId, direction: 'in' })
  await cashA.call('public.receive', { clientId, date: '2026-04-20', account: '1891', amount: 1_190_00, reference: claim.reference })
  await change()
  expect(['2026-03', '2026-04'].map((p) => vatOf(w.db, clientOf(t), p).payable)).toEqual([190_00, 0])
})

test('steuerfreie Einnahmen stehen auch bei vereinnahmten Entgelten im Zeitraum der Leistung (Anleitung USt 1 E 2026, Zeile 23)', async () => {
  const t = await withVat('ist')
  const { clientId, cashA } = t
  await order(t, { direction: 'in', date: '2026-05-10', amount: 500_00, product: '424', account: '4411', vat: 'SF' } as never)
  const [claim] = await cashA.call('public.items', { clientId, direction: 'in' })
  await cashA.call('public.receive', { clientId, date: '2026-06-03', account: '1891', amount: 500_00, reference: claim.reference })
  expect(['2026-05', '2026-06'].map((p) => vatOf(w.db, clientOf(t), p).values['48'])).toEqual([500_00, undefined])
})
