import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { addFiscalYear, type FiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { saveDeferral } from '../../src/server/modules/closing/helpers/deferrals.ts'
import { saveWorkInput } from '../../src/server/modules/closing/helpers/frame.ts'
import { bookHelper, type HelperKey, helperOverview, helperView } from '../../src/server/modules/closing/helpers/index.ts'
import { provisionKinds, provisionLines, saveProvision } from '../../src/server/modules/closing/helpers/provisions.ts'
import { carryForward } from '../../src/server/modules/closing/service.ts'
import { balances, type Batch, commitBatch, post } from '../../src/server/modules/ledger/service.ts'
import { allowances } from '../../src/server/modules/opos/allowance.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const yearOf = (c: Client, name = '2026'): FiscalYear => fiscalYears(w.db, c.id).find((y) => y.name === name)!
const balance = (c: Client, account: string, book: 'hgb' | 'tax' = 'hgb', name = '2026') => balances(w.db, c.id, yearOf(c, name), { book }).get(account)?.balance ?? 0
const book = (c: Client, key: HelperKey, name = '2026') => bookHelper(w.db, c, yearOf(c, name), key, null)
const count = (c: Client, key: string) => w.db.value<number>('SELECT COUNT(*) FROM entries WHERE clientId = ? AND origin LIKE ?', [c.id, `closing:${key}:%`])

describe('Abschlussbuchungen', () => {
  test('§ 240 Abs. 2 HGB: Bestand laut Inventur, zweiter Lauf ändert nichts, Festgeschriebenes wird nur ergänzt', () => {
    const c = testClient(w.db)
    post(w.db, c.id, [{ date: '2026-01-01', amount: 10_000_00, side: 'S', account: '3980', contra: '9000', phase: 'open' }])
    const count1 = (value: number) => saveWorkInput(w.db, yearOf(c), 'inventory', { counts: [{ kind: 'goods', value, note: '' }] }, null)
    count1(12_500_00)
    expect(book(c, 'inventory')).toBe(1)
    expect([balance(c, '3980'), balance(c, '3950')]).toEqual([12_500_00, -2_500_00])
    expect(book(c, 'inventory')).toBe(0)
    count1(12_000_00)
    book(c, 'inventory')
    expect([balance(c, '3980'), count(c, 'inventory')]).toEqual([12_000_00, 1])
    const batch = w.db.one<Batch>("SELECT * FROM batches WHERE clientId = ? AND origin = 'closing'", [c.id])!
    commitBatch(w.db, c.id, batch.id)
    count1(9_000_00)
    expect(helperView(w.db, c, yearOf(c), 'inventory').state).toBe('changed')
    book(c, 'inventory')
    expect([balance(c, '3980'), balance(c, '3950'), count(c, 'inventory')]).toEqual([9_000_00, 1_000_00, 2])
    expect(helperView(w.db, c, yearOf(c), 'inventory').state).toBe('booked')
  })

  test('§ 250 Abs. 1 HGB: Jahresbeitrag ab Oktober, neun Zwölftel gehen ins Folgejahr und lösen sich dort auf', () => {
    const c = testClient(w.db)
    post(w.db, c.id, [{ date: '2026-10-01', amount: 1_200_00, side: 'S', account: '4360', contra: '1200', taxKey: '40' }])
    saveDeferral(w.db, c.id, { side: 'active', title: 'Versicherung', amount: 1_200_00, start: '2026-10-01', end: '2027-09-30', byDay: false, account: '4360', booked: '2026-10-01', entryId: null })
    book(c, 'deferrals')
    expect([balance(c, '0980'), balance(c, '4360')]).toEqual([900_00, 300_00])
    carryForward(w.db, c.id, yearOf(c).id)
    book(c, 'deferrals', '2027')
    expect([balance(c, '0980', 'hgb', '2027'), balance(c, '4360', 'hgb', '2027')]).toEqual([0, 900_00])
  })

  test('§ 4 Abs. 5 Satz 1 Nr. 2 EStG: 30 % der Bewirtung werden umgebucht', () => {
    const c = testClient(w.db)
    post(w.db, c.id, [{ date: '2026-03-01', amount: 1_000_00, side: 'S', account: '4650', contra: '1200', taxKey: '40' }])
    book(c, 'entertainment')
    expect([balance(c, '4650'), balance(c, '4654')]).toEqual([700_00, 300_00])
  })

  test('§ 5a Abs. 3 GmbHG: ein Viertel des Jahresüberschusses nach Verlustvortrag in die Rücklage', () => {
    const c = testClient(w.db, { legalForm: 'ug' })
    post(w.db, c.id, [
      { date: '2026-01-01', amount: 2_000_00, side: 'S', account: '0868', contra: '9000', phase: 'open' },
      { date: '2026-05-01', amount: 10_000_00, side: 'S', account: '1200', contra: '8200', taxKey: '40' },
    ])
    book(c, 'appropriation')
    expect(balance(c, '0846')).toBe(-2_000_00)
  })

  test('Ausschüttung: Kapitalertragsteuer mit Kirchensteuer wie im Steuerbereich (§ 32d Abs. 1 EStG), dort schon Gebuchtes kommt nicht doppelt', async () => {
    const c = testClient(w.db, { state: 'BW' })
    post(w.db, c.id, [{ date: '2026-01-01', amount: 50_000_00, side: 'H', account: '0860', contra: '9000', phase: 'open' }])
    const holder = { name: 'Kim Muster', street: '', city: '', numerator: 1, denominator: 1, church: true }
    await w.call('taxes.saveDistribution', { clientId: c.id, profitYear: 2025, resolvedOn: '2026-06-01', paidOn: '2026-06-15', amount: 10_000_00, holders: [holder], note: null, book: false })
    saveWorkInput(w.db, yearOf(c), 'appropriation', { distributions: [{ date: '2026-06-01', amount: 10_000_00, kind: 'previous' }] }, null)
    // 10.000 € / 4,08 = 2.450,98 €, Soli 134,80 €, Kirchensteuer 8 % 196,07 €.
    const amounts = () => helperView(w.db, c, yearOf(c), 'appropriation').drafts.map((d) => [d.key, d.amount])
    expect(amounts()).toEqual([['pay:0', 7_218_15], ['tax:0', 2_781_85]])
    const [{ id }] = (await w.call('taxes.distributions', { clientId: c.id })).rows
    await w.call('taxes.bookOpen', { clientId: c.id, items: [{ kind: 'distribution', id }] })
    expect(amounts()).toEqual([])
    const steps = helperView(w.db, c, yearOf(c), 'appropriation').steps
    expect(steps.find((x) => x.label === 'Höchstens auszuschütten')).toMatchObject({ amount: 40_000_00 })
  })

  test('GmbH mit 100.000 € Gewinn, Hebesatz 400: Gewerbesteuer 14.000 €, Körperschaftsteuer 15.000 €, Soli 825 €', () => {
    const c = testClient(w.db, { tradeTaxRate: 400 })
    post(w.db, c.id, [{ date: '2026-05-01', amount: 100_000_00, side: 'S', account: '1200', contra: '8200', taxKey: '40' }])
    book(c, 'taxes')
    expect([balance(c, '0956'), balance(c, '0963')]).toEqual([-14_000_00, -15_825_00])
    expect(book(c, 'taxes')).toBe(0)
  })

  test('§ 7 Abs. 4 KStG, § 10 Abs. 2 GewStG: enden zwei Wirtschaftsjahre in einem Kalenderjahr, trägt jedes die Steuer auf sein Ergebnis', () => {
    const c = testClient(w.db, { tradeTaxRate: 400, fiscalYearStart: '2025-07-01' })
    addFiscalYear(w.db, c.id, '2026-07-01', '2026-12-31')
    post(w.db, c.id, [
      { date: '2025-10-01', amount: 100_000_00, side: 'S', account: '1200', contra: '8200', taxKey: '40' },
      { date: '2026-10-01', amount: 20_000_00, side: 'S', account: '1200', contra: '8200', taxKey: '40' },
    ])
    const [short, long] = fiscalYears(w.db, c.id) as [FiscalYear, FiscalYear]
    const provisions = (fy: FiscalYear) => {
      bookHelper(w.db, c, fy, 'taxes', null)
      const all = balances(w.db, c.id, fy)
      return ['4320', '2200', '2208'].map((nr) => all.get(nr)?.balance ?? 0)
    }
    expect(provisions(long)).toEqual([14_000_00, 15_000_00, 825_00])
    expect(provisions(short)).toEqual([2_800_00, 3_000_00, 165_00])
    expect(helperView(w.db, c, long, 'taxes').state).toBe('booked')
  })

  test('§ 6 Abs. 1 Nr. 4 Satz 2 EStG: 1 % je Monat vom Listenpreis, Umsatzsteuer auf 80 % (Abschn. 15.23 UStAE)', () => {
    const c = testClient(w.db, { legalForm: 'einzelunternehmen' })
    saveWorkInput(w.db, yearOf(c), 'privateUse', { cars: [{ name: 'Kombi', acquired: '2025-01-10', listPrice: 40_000_00, costs: 12_000_00, costsWithVat: 9_000_00 }] }, null)
    book(c, 'privateUse')
    expect([balance(c, '1880'), balance(c, '8921'), balance(c, '8924'), balance(c, '1776')]).toEqual([5_529_60, -3_840_00, -960_00, -729_60])
  })

  test('Rückstellungsspiegel: Verbrauch, Auflösung und Zuführung im zweiten Jahr, Vortrag aus dem ersten', () => {
    const c = testClient(w.db)
    const item = { name: 'Abschlusskosten', kind: 'accounts', account: '0977', expenseAccount: '4957', yearly: true, taxRule: 'same' as const, note: null }
    const year = { opening: 0, used: 0, usedBooked: false, need: 5_000_00, due: null, rate: null, note: null }
    const id = saveProvision(w.db, yearOf(c), item, year)
    book(c, 'provisions')
    carryForward(w.db, c.id, yearOf(c).id)
    saveProvision(w.db, yearOf(c, '2027'), item, { ...year, used: 4_600_00, need: 5_300_00 }, id)
    const [line] = provisionLines(w.db, yearOf(c, '2027'))
    expect(line).toMatchObject({ opening: 5_000_00, used: 4_600_00, released: 400_00, added: 5_300_00, closing: 5_300_00 })
    book(c, 'provisions', '2027')
    expect([balance(c, '0977', 'hgb', '2027'), balance(c, '2735', 'hgb', '2027')]).toEqual([-5_300_00, -400_00])
  })

  test('§ 5 Abs. 4a EStG: Drohverluste stehen nur in der Handelsbilanz', () => {
    const c = testClient(w.db)
    saveProvision(w.db, yearOf(c), { name: 'Auftrag Müller', kind: 'onerous', account: '0970', expenseAccount: '4900', yearly: false, taxRule: 'none', note: null }, { opening: 0, used: 0, usedBooked: false, need: 8_000_00, due: null, rate: null, note: null })
    book(c, 'provisions')
    expect([balance(c, '0970', 'hgb'), balance(c, '0970', 'tax')]).toEqual([-8_000_00, 0])
  })

  test('Aufbewahrung von Unterlagen wird steuerlich nicht abgezinst (§ 6 Abs. 1 Nr. 3a Buchst. e Satz 2 EStG), Deckel ist die Handelsbilanz', () => {
    const c = testClient(w.db)
    expect(provisionKinds.archive!.taxRule).toBe('same')
    saveProvision(w.db, yearOf(c), { name: 'Aufbewahrung', kind: 'archive', account: '0966', expenseAccount: '4900', yearly: false, taxRule: provisionKinds.archive!.taxRule, note: null }, { opening: 0, used: 0, usedBooked: false, need: 1_800_00, due: '2033-12-31', rate: 2, note: null })
    book(c, 'provisions')
    expect(balance(c, '0966', 'hgb')).toBe(-1_566_84)
    expect(balance(c, '0966', 'tax')).toBe(-1_566_84)
  })

  test('§ 277 Abs. 5 HGB: Ertrag aus Abzinsung steht auf dem Zinskonto, nicht bei den Auflösungen', () => {
    const c = testClient(w.db)
    const item = { name: 'Rückbau', kind: 'other', account: '0970', expenseAccount: '4900', yearly: false, taxRule: 'same' as const, note: null }
    const year = { opening: 0, used: 0, usedBooked: false, need: 10_000_00, due: '2031-12-30', rate: 2, note: null }
    const id = saveProvision(w.db, yearOf(c), item, year)
    book(c, 'provisions')
    carryForward(w.db, c.id, yearOf(c).id)
    saveProvision(w.db, yearOf(c, '2027'), item, { ...year, rate: 3 }, id)
    book(c, 'provisions', '2027')
    const [line] = provisionLines(w.db, yearOf(c, '2027'))
    expect(line).toMatchObject({ released: 0 })
    expect([balance(c, '2684', 'hgb', '2027'), balance(c, '2144', 'hgb', '2027'), balance(c, '2735', 'hgb', '2027')]).toEqual([-line!.discount, line!.interest, 0])
    expect(line!.discount).toBeGreaterThan(300_00)
  })
})

describe('Eröffnung des Jahres noch nicht gebucht', () => {
  const second = (overrides = {}) => {
    const c = testClient(w.db, { fiscalYearStart: '2025-01-01', ...overrides })
    addFiscalYear(w.db, c.id, '2026-01-01')
    return c
  }
  test('Bestand des Vorjahres zählt als Buchwert vorher; nach dem Vortrag ändert sich nichts', () => {
    const c = second()
    post(w.db, c.id, [{ date: '2025-12-31', amount: 120_000_00, side: 'S', account: '3980', contra: '3950', phase: 'close' }])
    saveWorkInput(w.db, yearOf(c), 'inventory', { counts: [{ kind: 'goods', value: 118_000_00, note: '' }] }, null)
    const view = () => helperView(w.db, c, yearOf(c), 'inventory')
    expect(view().steps[0]).toMatchObject({ amount: 120_000_00 })
    expect(view().drafts).toMatchObject([{ amount: -2_000_00 }])
    book(c, 'inventory')
    carryForward(w.db, c.id, yearOf(c, '2025').id)
    expect(view().state).toBe('booked')
    expect(balance(c, '3980')).toBe(118_000_00)
  })
  test('Wertberichtigungen des Vorjahres zählen als vorhanden', () => {
    const c = second()
    post(w.db, c.id, [{ date: '2025-12-31', amount: 1_000_00, side: 'S', account: '2450', contra: '0996', phase: 'close' }])
    expect(allowances(w.db, c, yearOf(c)).general).toMatchObject({ target: 0, current: 1_000_00, change: -1_000_00 })
  })
  test('Rückstellungsspiegel und Konten stimmen auch vor dem Vortrag überein', () => {
    const c = second()
    saveProvision(w.db, yearOf(c, '2025'), { name: 'Prozess', kind: 'lawsuit', account: '0970', expenseAccount: '4950', yearly: false, taxRule: 'same', note: null }, { opening: 0, used: 0, usedBooked: false, need: 5_000_00, due: null, rate: null, note: null })
    book(c, 'provisions', '2025')
    expect(helperView(w.db, c, yearOf(c), 'provisions').notes).toEqual([])
  })
  test('Verlustvortrag des Vorjahres mindert die gesetzliche Rücklage der UG', () => {
    const c = second({ legalForm: 'ug' })
    post(w.db, c.id, [{ date: '2025-05-01', amount: 2_000_00, side: 'S', account: '4900', contra: '1200', taxKey: '40' }, { date: '2026-05-01', amount: 10_000_00, side: 'S', account: '1200', contra: '8200', taxKey: '40' }])
    book(c, 'appropriation')
    expect(balance(c, '0846')).toBe(-2_000_00)
  })

  test('Rücklage nach § 6b EStG steht mit ihrer Frist in der Liste und wird im letzten Jahr offen', () => {
    const c = testClient(w.db)
    expect(helperOverview(w.db, c, yearOf(c)).some((h) => h.key === 'reserves')).toBe(false)
    w.db.insert('assetReserves', { clientId: c.id, kind: 'gain', sold: 'land', name: 'Lagerplatz', date: '2022-05-01', price: 90_000_00, costs: 0, bookValue: 50_000_00, amount: 40_000_00, carried: 1, urban: 0, building: 0, extended: 0, createdAt: '2026-01-01' })
    // Four fiscal years after 2022 (§ 6b Abs. 3 Satz 2 EStG).
    expect(helperOverview(w.db, c, yearOf(c)).find((h) => h.key === 'reserves')).toMatchObject({ state: 'open', page: 'anlagen/7g', text: '40.000,00 € bis 31.12.2026 übertragen oder auflösen' })
  })
})
