import { beforeAll, describe, expect, test } from 'bun:test'
import { interestScale } from '../../src/core/closing/accountInterest.ts'
import { eaterShare, goodsTaken } from '../../src/core/closing/ownGoods.ts'
import type { Client } from '../../src/server/module.ts'
import { type FiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { saveWorkInput } from '../../src/server/modules/closing/helpers/frame.ts'
import { bookHelper, type HelperKey, helperView } from '../../src/server/modules/closing/helpers/index.ts'
import { balances, post } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const yearOf = (c: Client): FiscalYear => fiscalYears(w.db, c.id)[0]!
const balance = (c: Client, account: string) => balances(w.db, c.id, yearOf(c)).get(account)?.balance ?? 0
const drafts = (c: Client, key: HelperKey) => helperView(w.db, c, yearOf(c), key).drafts.map((d) => [d.debit, d.credit, d.amount])
const total = (list: { reduced: number; full: number }[] | null) => [list!.reduce((n, m) => n + m.reduced, 0), list!.reduce((n, m) => n + m.full, 0)]

describe('Pauschbeträge für Sachentnahmen (BMF 12.02.2024, 21.01.2025, 23.12.2025)', () => {
  const adult = { name: 'Inhaber', birth: null }
  test('Jahreswerte je Person: Bäckerei und Gaststätte in drei Jahren', () => {
    expect(total(goodsTaken('bakery', [adult], '2024-01-01', '2024-12-31'))).toEqual([1_605_00, 206_00])
    expect(total(goodsTaken('warm', [adult, adult], '2025-01-01', '2025-12-31'))).toEqual([4_584_00, 3_506_00])
    expect(total(goodsTaken('food', [adult], '2026-01-01', '2026-12-31'))).toEqual([1_395_00, 368_00])
  })
  test('Kinder: bis zwei Jahre nichts, bis zwölf die Hälfte', () => {
    expect([eaterShare('2024-07-10', '2026-07-01'), eaterShare('2024-07-10', '2026-08-01'), eaterShare('2014-03-01', '2026-02-01'), eaterShare('2014-03-01', '2026-03-01')]).toEqual([0, 0.5, 0.5, 1])
    // Two months half, ten months whole: 1,671 × 11/12.
    expect(total(goodsTaken('bakery', [{ name: 'Kind', birth: '2014-03-01' }], '2026-01-01', '2026-12-31'))[0]).toBe(1_531_75)
  })
  test('Ein Jahr ohne veröffentlichte Werte wird nicht geschätzt', () => {
    expect(goodsTaken('bakery', [adult], '2027-01-01', '2027-12-31')).toBeNull()
  })
})

describe('Abschlussbuchung Sachentnahmen', () => {
  const shop = (more = {}) => testClient(w.db, { legalForm: 'einzelunternehmen', ...more })
  const input = (c: Client, more = {}) => saveWorkInput(w.db, yearOf(c), 'ownGoods', { trade: 'bakery', people: [{ name: 'Inhaber', birth: null }], ...more }, null)
  test('getrennt nach Steuersatz an Privat, die Umsatzsteuer kommt dazu', () => {
    const c = shop()
    input(c)
    bookHelper(w.db, c, yearOf(c), 'ownGoods', null)
    expect([balance(c, '8915'), balance(c, '8910')]).toEqual([-1_671_00, -214_00])
    // 1,671.00 + 7 % 116.97 + 214.00 + 19 % 40.66
    expect(balance(c, '1880')).toBe(2_042_63)
  })
  test('schon gebuchte Monate zählen mit, Kleinunternehmer buchen ohne Umsatzsteuer', () => {
    const c = shop()
    post(w.db, c.id, [{ date: '2026-01-31', amount: 149_00, side: 'S', account: '1880', contra: '8915' }])
    input(c)
    bookHelper(w.db, c, yearOf(c), 'ownGoods', null)
    expect(balance(c, '8915')).toBe(-1_671_00)
    const small = shop({ vatMethod: 'none' })
    input(small)
    expect(drafts(small, 'ownGoods')).toEqual([['1880', '8919', 1_885_00]])
  })
  test('auf Wunsch monatlich', () => {
    const c = shop()
    input(c, { monthly: true })
    const list = helperView(w.db, c, yearOf(c), 'ownGoods').drafts
    expect([list.length, list[0]!.date, list.at(-1)!.date]).toEqual([24, '2026-01-31', '2026-12-31'])
    bookHelper(w.db, c, yearOf(c), 'ownGoods', null)
    expect([balance(c, '8915'), balance(c, '8910')]).toEqual([-1_671_00, -214_00])
  })
})

describe('Zinsstaffel', () => {
  const terms = { debit: 5, credit: 2, count: '30/360' } as const
  test('10.000 € zu 5 % für ein Jahr, nach 180 Tagen 4.000 € zurückgezahlt: 250 € + 150 €', () => {
    const s = interestScale(10_000_00, [{ date: '2026-06-30', amount: -4_000_00 }], '2026-01-01', '2026-12-31', terms)
    expect(s.rows).toEqual([{ from: '2025-12-31', days: 180, balance: 10_000_00, number: 18_000, interest: 250_00 }, { from: '2026-06-30', days: 180, balance: 6_000_00, number: 10_800, interest: 150_00 }])
    expect([s.debit, s.credit]).toEqual([400_00, 0])
  })
  test('Guthaben und Schuld haben eigene Sätze und werden nicht vermischt', () => {
    const s = interestScale(0, [{ date: '2026-03-30', amount: 3_600_00 }, { date: '2026-09-30', amount: -7_200_00 }], '2026-01-01', '2026-12-31', terms)
    // 180 days × 3,600 × 5 % and 90 days × 3,600 × 2 %.
    expect([s.debit, s.credit]).toEqual([90_00, 18_00])
  })
  test('taggenau zählt das Jahr 365 Tage', () => {
    expect(interestScale(10_000_00, [], '2026-01-01', '2026-12-31', { ...terms, count: 'act/365' }).debit).toBe(500_00)
  })
  test('Verrechnungskonto eines Gesellschafters: Zinsen auf das Konto, eigene Buchung zählt nicht mit', () => {
    const c = testClient(w.db)
    post(w.db, c.id, [{ date: '2026-01-01', amount: 10_000_00, side: 'S', account: '1507', contra: '9000', phase: 'open' }, { date: '2026-06-30', amount: 4_000_00, side: 'H', account: '1507', contra: '1200' }])
    saveWorkInput(w.db, yearOf(c), 'accountInterest', { accounts: [{ account: '1507', debit: 5, credit: 0 }] }, null)
    expect(drafts(c, 'accountInterest')).toEqual([['1507', '2650', 400_00]])
    bookHelper(w.db, c, yearOf(c), 'accountInterest', null)
    expect(helperView(w.db, c, yearOf(c), 'accountInterest').state).toBe('booked')
    expect(balance(c, '1507')).toBe(6_400_00)
  })
})
