import { describe, expect, test } from 'bun:test'
import { getClient } from '../../src/server/access.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { booksOf } from '../../src/server/modules/public/base.ts'
import { requireBudget } from '../../src/server/modules/public/budget.ts'
import { currentRates, statuteContent } from '../../src/server/modules/public/statute.ts'
import { world } from '../helpers.ts'
import { anna, order, town } from './town.ts'

const w = await world()
const line = (product: string, account: string, amount: number, more: object = {}) => ({ product, account, amount, ...more })

/** Budget of 2026: taxes 10,000, school 3,000 on 5241 and 1,000 on 5271, road works 20,000 with 5,000 to commit for 2027, loan 20,000. */
async function planned(adopted = true) {
  const t = await town(w, { opening: { '1891': 100_000_00, '2011': -80_000_00, '2041': -20_000_00 } })
  const { clientId } = t
  await t.clerk.call('public.saveMeasure', { clientId, nr: 'S1', name: 'Ausbau Bachstraße', product: '541', total: 25_000_00 })
  const { id } = await t.clerk.call('public.createBudget', { clientId, year: 2026 })
  await t.clerk.call('public.saveLines', { clientId, budgetId: id, lines: [
    line('611', '4012', 10_000_00, { plan1: 11_000_00 }), line('211', '5241', 3_000_00), line('211', '5271', 1_000_00), line('541', '7852', 20_000_00, { measure: 'S1', commit1: 5_000_00, plan1: 5_000_00 }), line('611', '6927', 20_000_00), line('611', '5517', 7_500_00),
  ] })
  if (adopted) await t.chief.call('public.adoptBudget', { clientId, id, adoptedOn: '2026-01-15' })
  return { ...t, budgetId: id as number }
}
const funds = (t: Awaited<ReturnType<typeof planned>>, product: string, account: string, measure = '') => t.clerk.call('public.funds', { clientId: t.clientId, year: 2026, product, account, measure })

describe('Haushaltsplan und Satzung', () => {
  test('Zahlungen folgen den Erträgen und Aufwendungen, Investitionen und Kredite stehen für sich', async () => {
    const t = await planned(false)
    const { totals } = await t.clerk.call('public.budget', { clientId: t.clientId, year: 2026 })
    expect(totals).toMatchObject({ income: 10_000_00, expenses: 11_500_00, result: -1_500_00, currentIn: 10_000_00, currentOut: 11_500_00, investOut: 20_000_00, loansIn: 20_000_00, loans: 20_000_00, commitments: 5_000_00, change: -1_500_00 })
    // § 79 Abs. 3 GO NRW: 2 percent of the ordinary expenses of 4,000 euros.
    expect(totals.cutLimit).toBe(80_00)
    const table = await t.clerk.call('public.planTable', { clientId: t.clientId, year: 2026, kind: 'finance' })
    expect(table.rows.find((r: { nr: string }) => r.nr === '1').values).toEqual([0, 0, 10_000_00, 11_000_00, 0, 0])
  })
  test('die Satzung nennt die festgesetzten Beträge', async () => {
    const t = await planned()
    const response = await t.clerk.fetch(`public/${t.clientId}/budget/${t.budgetId}`)
    expect(response.headers.get('content-type')).toBe('application/pdf')
    const books = booksOf(w.db, getClient(w.db, t.clientId))
    const text = JSON.stringify(statuteContent(books, requireBudget(books, t.budgetId)))
    for (const part of ['20.000,00', '5.000,00', '11.500,00', '1.500,00']) expect(text).toContain(part)
  })
  test('beschlossen ist beschlossen; danach hilft nur ein Nachtrag', async () => {
    const t = await planned()
    const { clientId, budgetId } = t
    await expect(t.clerk.call('public.saveLines', { clientId, budgetId, lines: [line('211', '5241', 9_000_00)] })).rejects.toThrow('beschlossen')
    const { id } = await t.clerk.call('public.createBudget', { clientId, year: 2026, supplement: true })
    await t.clerk.call('public.saveLines', { clientId, budgetId: id, lines: [line('211', '5241', 500_00)] })
    expect((await funds(t, '211', '5241')).available).toBe(3_000_00)
    await t.chief.call('public.adoptBudget', { clientId, id, adoptedOn: '2026-06-01' })
    expect((await funds(t, '211', '5241')).available).toBe(3_500_00)
    const report = await t.clerk.call('public.report', { clientId, year: 2026, kind: 'result' })
    expect(report.rows.find((r: { nr: string }) => r.nr === '13').values[1]).toBe(4_500_00)
  })
  test('nur wer anordnen darf, beschließt; ein zu hoher Minderaufwand geht nicht durch', async () => {
    const t = await planned(false)
    await expect(t.clerk.call('public.adoptBudget', { clientId: t.clientId, id: t.budgetId, adoptedOn: '2026-01-15' })).rejects.toThrow('Anordnungsbefugnis')
    await t.clerk.call('public.saveBudget', { clientId: t.clientId, id: t.budgetId, cut: 80_01, liquidityLimit: 0, concept: null, report: null })
    await expect(t.chief.call('public.adoptBudget', { clientId: t.clientId, id: t.budgetId, adoptedOn: '2026-01-15' })).rejects.toThrow('Minderaufwand')
  })
})

describe('Verfügbare Mittel', () => {
  test('Auftrag bindet, Rechnung verbraucht, ohne Mittel keine Feststellung und keine Buchung', async () => {
    const t = await planned()
    const { clientId } = t
    const { id } = await t.clerk.call('public.saveReservation', { clientId, kind: 'order', date: '2026-02-01', payYear: 2026, product: '211', account: '5241', amount: 2_000_00, text: 'Reinigung' })
    expect((await funds(t, '211', '5241')).available).toBe(1_000_00)
    await order(t, { direction: 'out', date: '2026-03-01', amount: 1_500_00, product: '211', account: '5241', reservationId: id })
    expect((await funds(t, '211', '5241')).available).toBe(1_000_00)
    const { id: draft } = await t.clerk.call('public.saveOrder', { clientId, direction: 'out', date: '2026-03-02', due: '2026-03-02', person: anna, amount: 1_000_01, text: 'Zu viel', product: '211', account: '5241' })
    await expect(t.clerk.call('public.determineOrder', { clientId, id: draft })).rejects.toThrow('Es fehlen 0,01')
    expect(() => post(w.db, clientId, [{ date: '2026-03-02', amount: 1_000_01, side: 'S', account: '5241', contra: '3511', cost1: '211' }])).toThrow('Es fehlen')
    await t.clerk.call('public.closeReservation', { clientId, id })
    expect((await funds(t, '211', '5241')).available).toBe(1_500_00)
  })
  test('ein Budget deckt gegenseitig; Mehrerträge weiten es aus', async () => {
    const t = await planned()
    const { clientId } = t
    await t.clerk.call('public.savePool', { clientId, name: 'Schule', products: ['211'], accounts: ['52', '44'], income: true })
    expect((await funds(t, '211', '5241')).available).toBe(4_000_00)
    await order(t, { direction: 'in', date: '2026-03-01', amount: 250_00, product: '211', account: '4461' })
    expect((await funds(t, '211', '5271')).available).toBe(4_250_00)
  })
  test('überplanmäßig nur mit Deckung und durch eine zweite Person, Sperre hält Mittel zurück', async () => {
    const t = await planned()
    const { clientId } = t
    const { id } = await t.clerk.call('public.requestChange', { clientId, year: 2026, kind: 'extra', product: '211', account: '5241', amount: 600_00, coverProduct: '211', coverAccount: '5271', reason: 'Heizung ausgefallen' })
    await expect(t.clerk.call('public.decideChange', { clientId, id, approved: true })).rejects.toThrow('Anordnungsbefugnis')
    await t.chief.call('public.decideChange', { clientId, id, approved: true })
    // It had a line in the budget, so it is above plan, not outside of it.
    expect((await t.clerk.call('public.changes', { clientId, year: 2026 }))[0].kind).toBe('over')
    expect([(await funds(t, '211', '5241')).available, (await funds(t, '211', '5271')).available]).toEqual([3_600_00, 400_00])
    const more = await t.clerk.call('public.requestChange', { clientId, year: 2026, kind: 'transfer', product: '211', account: '5241', amount: 400_01, coverProduct: '211', coverAccount: '5271', reason: 'Zu viel verlangt' })
    await expect(t.chief.call('public.decideChange', { clientId, id: more.id, approved: true })).rejects.toThrow('weniger verfügbar')
    const lock = await t.clerk.call('public.requestChange', { clientId, year: 2026, kind: 'lock', product: '211', account: '5241', amount: 1_000_00, reason: 'Haushaltssperre' })
    await t.chief.call('public.decideChange', { clientId, id: lock.id, approved: true })
    expect((await funds(t, '211', '5241')).available).toBe(2_600_00)
    await t.chief.call('public.liftLock', { clientId, id: lock.id })
    expect((await funds(t, '211', '5241')).available).toBe(3_600_00)
  })
  test('Verpflichtungsermächtigung begrenzt Aufträge für das nächste Jahr', async () => {
    const t = await planned()
    const { clientId } = t
    const input = { clientId, kind: 'order', date: '2026-05-01', payYear: 2027, product: '541', account: '0451', measure: 'S1', text: 'Zweiter Bauabschnitt' }
    await t.clerk.call('public.saveReservation', { ...input, amount: 4_000_00 })
    await expect(t.clerk.call('public.saveReservation', { ...input, amount: 1_000_01 })).rejects.toThrow('Verpflichtungsermächtigung')
    expect((await funds(t, '541', '0451', 'S1')).available).toBe(20_000_00)
  })
  test('Investition: das Anlagekonto verbraucht den Ansatz der Maßnahme', async () => {
    const t = await planned()
    await order(t, { direction: 'out', date: '2026-04-01', amount: 12_000_00, product: '541', account: '0912', measure: 'S1' })
    expect((await funds(t, '541', '0912', 'S1')).available).toBe(8_000_00)
    const finance = await t.clerk.call('public.report', { clientId: t.clientId, year: 2026, kind: 'finance' })
    // Ordered is not paid yet.
    expect(finance.rows.find((r: { nr: string }) => r.nr === '25').values.slice(1, 5)).toEqual([20_000_00, 0, 0, -20_000_00])
  })
  test('Ermächtigungsübertragung erhöht das neue Jahr und steht in beiden Rechnungen', async () => {
    const t = await planned()
    const { clientId } = t
    w.db.run("INSERT INTO fiscalYears (clientId, name, start, end) VALUES (?, '2027', '2027-01-01', '2027-12-31')", [clientId])
    const { id } = await t.clerk.call('public.requestChange', { clientId, year: 2027, kind: 'carry', product: '541', account: '7852', measure: 'S1', amount: 8_000_00, reason: 'Bau verzögert sich' })
    await t.chief.call('public.decideChange', { clientId, id, approved: true })
    const row = async (year: number) => (await t.clerk.call('public.report', { clientId, year, kind: 'finance' })).rows.find((r: { nr: string }) => r.nr === '25').values
    expect((await row(2026))[5]).toBe(8_000_00)
    expect((await row(2027)).slice(1, 3)).toEqual([8_000_00, 8_000_00])
  })
})

test('Neujahr ohne beschlossenen Haushalt: die Gemeinde legt das Jahr selbst an und arbeitet mit den Hebesätzen des Vorjahres weiter', async () => {
  const t = await planned()
  const { clientId, clerk, cashA } = t
  await clerk.call('public.saveRate', { clientId, key: 'gewerbesteuer', validFrom: '2026-01-01', value: 500 })
  const january = { direction: 'out', date: '2027-01-04', amount: 9_000_00, product: '211', account: '5241' } as const
  await expect(order(t, january)).rejects.toThrow('Für den 04.01.2027 ist kein Haushaltsjahr angelegt')
  await clerk.call('clients.addYear', { clientId })
  // The budget of 2026 has 3,000 euros for it; nothing is adopted for 2027, so the person decides (§ 82 GO NRW).
  await expect(order(t, { ...january, date: '2026-12-30' })).rejects.toThrow('Es fehlen')
  expect((await clerk.call('public.funds', { clientId, year: 2027, product: '211', account: '5241' })).status).toBeNull()
  await order(t, january)
  const [item] = await cashA.call('public.items', { clientId, direction: 'out' })
  expect(item).toMatchObject({ date: '2027-01-04', amount: 9_000_00 })
  expect(currentRates(booksOf(w.db, getClient(w.db, clientId)), '2027-01-01').gewerbesteuer).toBe(500)
})
