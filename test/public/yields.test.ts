import { describe, expect, test } from 'bun:test'
import { getClient } from '../../src/server/access.ts'
import { today } from '../../src/core/dates.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { kstFigures } from '../../src/server/modules/taxes/corporate.ts'
import { dueAfter, judgeLoss, type YieldYear, yieldsOf, yieldTax } from '../../src/core/public/yields.ts'
import { testClient, world, type World } from '../helpers.ts'
import { order, town, upToToday } from './town.ts'

const year = (y: number, change: Partial<YieldYear> = {}): YieldYear => ({ year: y, balance: true, turnover: 0, profit: 0, kept: 0, keptOn: null, invested: 0, paidOut: 0, paidOutOn: null, adoptedOn: null, released: 0, releasedOn: null, hidden: 0, paidIn: 0, equity: 0, nominal: 0, opening: null, certified: true, ...change })

describe('Kapitalertragsteuer auf den Gewinn eines Betriebs (§ 20 Abs. 1 Nr. 10 Buchst. b EStG)', () => {
  test('Beispiel des BMF, Rz 45: Unterjahr, Überjahr, Auflösung', () => {
    // 10.000 left in the business in a year below the limits, 40.000 put into reserves above them, all of it used outside in the third year.
    const [a, b, c] = yieldsOf('regie', [
      year(2023, { balance: false, turnover: 100_000_00, profit: 10_000_00, kept: 10_000_00 }),
      year(2024, { profit: 40_000_00, kept: 40_000_00, keptOn: '2025-06-30', equity: 10_000_00 }),
      year(2025, { released: 50_000_00, releasedOn: '2025-09-15', equity: 50_000_00 }),
    ])
    expect(a).toMatchObject({ applies: false, events: [], account: { added: 10_000_00, closing: 10_000_00 } })
    expect(b).toMatchObject({ applies: true, reserves: 40_000_00, events: [], account: { closing: 10_000_00 } })
    expect(c!.account).toMatchObject({ distributable: 40_000_00, used: 10_000_00, closing: 0 })
    expect(c!.events).toEqual([{ kind: 'released', year: 2025, service: 2025, arisesOn: '2025-09-16', amount: 50_000_00, used: 10_000_00, taxed: 40_000_00 }])
  })

  test('Regiebetrieb: ohne Beschluss gilt der Gewinn als abgeführt, spätestens nach acht Monaten entsteht die Steuer', () => {
    const [free] = yieldsOf('regie', [year(2025, { profit: 50_000_00 })])
    expect(free!.events[0]).toMatchObject({ amount: 50_000_00, taxed: 50_000_00, arisesOn: '2026-08-31', service: 2025 })
    expect(dueAfter('2026-08-31')).toBe('2026-09-10')
    expect(dueAfter('2026-12-31')).toBe('2027-01-10')
    expect(yieldTax(50_000_00)).toEqual({ taxed: 50_000_00, capitalTax: 7_500_00, soli: 412_50, total: 7_912_50 })
    const [late] = yieldsOf('regie', [year(2025, { profit: 50_000_00, kept: 30_000_00, keptOn: '2026-09-01', invested: 5_000_00 })])
    expect([late!.late, late!.reserves, late!.events[0]!.taxed]).toEqual([true, 5_000_00, 45_000_00])
    const [adopted] = yieldsOf('regie', [year(2025, { profit: 50_000_00, kept: 30_000_00, keptOn: '2026-08-31', adoptedOn: '2026-05-04' })])
    expect(adopted!.events[0]).toMatchObject({ taxed: 20_000_00, arisesOn: '2026-05-04' })
  })

  test('Grenzen von 350.000 € Umsatz und 30.000 € Gewinn für Betriebe ohne Bilanz (Rz 18)', () => {
    const applies = (turnover: number, profit: number) => yieldsOf('regie', [year(2025, { balance: false, turnover, profit })])[0]!.applies
    expect([applies(350_000_00, 30_000_00), applies(350_000_01, 0), applies(0, 30_000_01)]).toEqual([false, true, true])
    expect(yieldsOf('exempt', [year(2025, { profit: 90_000_00 })])[0]).toMatchObject({ applies: false, events: [] })
  })

  test('der ausgeglichene Verlust geht ins Einlagekonto und schützt spätere Gewinne, wenn er bescheinigt ist (Rz 42, 55)', () => {
    const years = [year(2024, { profit: -15_000_00 }), year(2025, { profit: 40_000_00 })]
    const [first, second] = yieldsOf('regie', years)
    expect(first!.account.closing).toBe(15_000_00)
    expect(second!.events[0]).toMatchObject({ used: 15_000_00, taxed: 25_000_00 })
    const [, open] = yieldsOf('regie', [years[0]!, { ...years[1]!, certified: false }])
    expect(open!.account).toMatchObject({ possible: 15_000_00, used: 0, closing: 15_000_00 })
    expect(open!.events[0]!.taxed).toBe(40_000_00)
  })

  test('Eigenbetrieb: nur der Beschluss über die Abführung löst Steuer aus und zählt im Jahr des Beschlusses (Rz 34, 47)', () => {
    const years = [year(2025, { profit: 60_000_00, paidOut: 20_000_00, paidOutOn: '2026-06-30', adoptedOn: '2026-06-30' }), year(2026, { equity: 60_000_00, released: 10_000_00, releasedOn: '2026-10-01' })]
    const [a, b] = yieldsOf('eigen', years)
    expect(a).toMatchObject({ reserves: 40_000_00, account: { services: 0, closing: 0 }, events: [{ kind: 'profit', service: 2026, taxed: 20_000_00, arisesOn: '2026-06-30' }] })
    expect(b).toMatchObject({ account: { services: 30_000_00, distributable: 60_000_00 }, events: [{ kind: 'released', taxed: 10_000_00 }] })
    expect(yieldsOf('eigen', [year(2025, { profit: -5_000_00 })])[0]!.account.closing).toBe(0)
  })
})

describe('Dauerverluste (§ 8 Abs. 7 KStG)', () => {
  test('nur die Gründe des Gesetzes und nur eigene Geschäfte', () => {
    const lasting = { lasting: true, reason: 'health', self: true } as const
    expect(judgeLoss(-80_000_00, lasting)).toBe('favoured')
    // Gains in single years do no harm (Rz 38).
    expect(judgeLoss(1_000_00, lasting)).toBe('favoured')
    expect(judgeLoss(-80_000_00, { ...lasting, self: false })).toBe('hidden')
    expect(judgeLoss(-80_000_00, { ...lasting, reason: 'none' })).toBe('hidden')
    expect(judgeLoss(-80_000_00, { lasting: false, reason: null, self: true })).toBe('temporary')
    expect(judgeLoss(-80_000_00, { lasting: null, reason: null, self: true })).toBe('open')
    expect(judgeLoss(80_000_00, { lasting: null, reason: null, self: true })).toBe('none')
  })
})

describe('Kapitalertragsteuer in der Gemeinde: Betrieb, Anmeldung, Anordnung', () => {
  const flags = { sovereign: false, assets: false, lease: false, competition: false, vatRule: '' }
  const empty = { profit: null, turnover: null, kept: 0, keptOn: null, invested: 0, paidOut: 0, paidOutOn: null, adoptedOn: null, released: 0, releasedOn: null, hidden: 0, paidIn: 0, equity: null, nominal: 0, opening: null, certified: false, note: null }
  async function business(w: World, income: number, expense: number) {
    const t = await town(w, { start: '2025-01-01', opening: { '1891': 300_000_00, '2011': -300_000_00 } })
    const { clientId, clerk } = t
    addFiscalYear(w.db, clientId, '2026-01-01')
    w.db.update('clients', clientId, { taxOffice: '5111', taxNumber: '5111081508154' })
    await w.call('public.saveProduct', { clientId, nr: '573', name: 'Parkhaus' })
    for (const [direction, amount, account] of [['in', income, '4411'], ['out', expense, '5241']] as const) if (amount) await order(t, { direction, date: '2025-05-10', amount, product: '573', account })
    const { id } = await clerk.call('public.saveActivity', { clientId, name: 'Parkhaus', products: ['573'], accounts: ['4411'], ...flags })
    const books = testClient(w.db, { name: 'Gemeinde Musterau, Parkhaus', legalForm: 'bga', vatMethod: 'none', vatPeriod: 'none', street: 'Markt 1', zip: '59999', city: 'Musterau', fiscalYearStart: '2025-01-01' })
    w.db.insert('clientAccess', { userId: clerk.id, clientId: books.id, perms: JSON.stringify({ rewe: 'write', steuern: 'write' }) })
    await clerk.call('public.linkBusiness', { clientId, id, booksId: books.id, settling: '1890', mapping: { '1771': '1410', '3511': '1610', '4411': '8200', '5241': '4240' } })
    await clerk.call('public.takeOverBusiness', { clientId, id, year: 2025 })
    return { ...t, id, books, view: () => clerk.call('public.businessYield', { clientId, id, year: 2025 }) }
  }

  test('Gewinn aus den Büchern, Rücklage durch Beschluss, eine Anmeldung, eine Anordnung zulasten der Gemeinde', async () => {
    const w = await world()
    const t = await business(w, 90_000_00, 50_000_00)
    const { clientId, clerk, id, view } = t
    expect((await view()).returns).toEqual([expect.objectContaining({ month: '2026-08', due: '2026-09-10', taxed: 40_000_00, capitalTax: 6_000_00, soli: 330_00, toOrder: 6_330_00 })])
    await expect(clerk.call('public.saveBusinessYield', { clientId, id, year: 2025, ...empty, kept: 41_000_00, keptOn: '2026-06-30' })).rejects.toThrow('höchstens der Gewinn')
    await clerk.call('public.saveBusinessYield', { clientId, id, year: 2025, ...empty, kept: 30_000_00, keptOn: '2026-06-30', adoptedOn: '2026-06-30' })
    const [row] = (await view()).returns
    expect(row).toMatchObject({ month: '2026-06', due: '2026-07-10', taxed: 10_000_00, total: 1_582_50, filed: null })
    await clerk.call('public.fileBusinessYield', { clientId, id, year: 2025, month: '2026-06', date: '2026-07-06' })
    await expect(clerk.call('public.fileBusinessYield', { clientId, id, year: 2025, month: '2026-06', date: '2026-07-06' })).rejects.toThrow('schon abgegeben')
    await expect(clerk.call('public.orderBusinessYield', { clientId, id, year: 2025, month: '2026-06', product: '573' })).rejects.toThrow('schuldet die Gemeinde')
    await upToToday(w, t)
    const { id: orderId } = await clerk.call('public.orderBusinessYield', { clientId, id, year: 2025, month: '2026-06', product: '611' })
    expect(w.db.one('SELECT direction, amount, account, product FROM publicOrders WHERE id = ?', [orderId])).toEqual({ direction: 'out', amount: 1_582_50, account: '5445', product: '611' })
    expect((await view()).returns[0]).toMatchObject({ toOrder: 0, changed: false })
    // A later audit finds a hidden distribution: the return is to be corrected, the difference to be paid.
    await clerk.call('public.saveBusinessYield', { clientId, id, year: 2025, ...empty, kept: 30_000_00, keptOn: '2026-06-30', adoptedOn: '2026-06-30', hidden: 2_000_00 })
    expect((await view()).returns[0]).toMatchObject({ changed: true, taxed: 12_000_00, toOrder: 316_50 })
  })

  test('die Frist folgt dem Beschluss: ein anderer Monat löst den alten ab, auch im selben Jahr', async () => {
    const w = await world()
    const { clientId, clerk, id } = await business(w, 90_000_00, 50_000_00)
    const next = Number(today().slice(0, 4)) + 1
    const release = (day: string) => clerk.call('public.saveBusinessYield', { clientId, id, year: next, ...empty, profit: 0, released: 5_000_00, releasedOn: `${next}-${day}` })
    const open = () => w.db.all<{ due: string }>("SELECT due FROM deadlines WHERE clientId = ? AND ref LIKE 'public:capital:%' AND status = 'open' ORDER BY due", [clientId]).map((d) => d.due.slice(0, 7))
    await release('03-10')
    expect(open()).toEqual([`${next}-04`])
    await release('05-12')
    expect(open()).toEqual([`${next}-06`])
    // Back again, and saved twice: the entry that came back stays.
    for (const _ of [1, 2]) await release('03-10')
    expect(open()).toEqual([`${next}-04`])
    await clerk.call('public.saveBusinessKind', { clientId, id, kind: 'exempt', lasting: null, lossReason: null, lossSelf: true, lossNote: null })
    expect(open()).toEqual([])
  })

  test('Dauerverlust ohne begünstigten Grund: verdeckte Gewinnausschüttung in der Körperschaftsteuer, Verlustausgleich im Einlagekonto', async () => {
    const w = await world()
    const { clientId, clerk, id, books, view } = await business(w, 40_000_00, 100_000_00)
    const kst = () => kstFigures(w.db, getClient(w.db, books.id), 2025)
    expect((await view()).loss.outcome).toBe('open')
    expect(kst().result.lossForward).toBe(60_000_00)
    const judge = (lossReason: string, lossSelf = true) => clerk.call('public.saveBusinessKind', { clientId, id, kind: 'regie', lasting: true, lossReason, lossSelf, lossNote: 'Preise decken die Kosten auf Dauer nicht.' })
    await judge('traffic')
    expect((await view()).loss.outcome).toBe('favoured')
    expect(kst().result.lossForward).toBe(60_000_00)
    await judge('none')
    expect(await view()).toMatchObject({ proposed: 60_000_00, loss: { outcome: 'hidden' } })
    expect([kst().input.hiddenDistributions, kst().result.lossForward]).toEqual([60_000_00, 0])
    await clerk.call('public.saveBusinessYield', { clientId, id, year: 2025, ...empty, hidden: 60_000_00 })
    const v = await view()
    expect(v.returns[0]).toMatchObject({ taxed: 60_000_00, capitalTax: 9_000_00 })
    expect(v.result.account).toMatchObject({ added: 60_000_00, closing: 60_000_00 })
    expect(kst().contribution.closing).toBe(60_000_00)
  })
})
