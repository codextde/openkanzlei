import { describe, expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { shipped, states } from '../../src/core/public/state.ts'
import { getClient } from '../../src/server/access.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { testClient, world } from '../helpers.ts'
import { order, productIn, town } from './town.ts'

const w = await world()
/** Accounts of the example: tax, office costs, road, loan and the enterprise among the assets of the town. */
const accounts: Record<string, [tax: string, office: string, road: string, loan: string, enterprise: string]> = {
  NW: ['4012', '5431', '0451', '3271', '1211'], NI: ['3012', '4431', '0350', '2317', '1211'], BB: ['4012', '5431', '0451', '3217', '1211'], BY: ['4012', '5431', '0482', '3217', '1210'], SN: ['3012', '4431', '0380', '2317', '1210'],
  BW: ['3012', '4431', '0350', '2317', '1211'], HE: ['5552', '6810', '0610', '4201', '1130'], RP: ['4012', '5631', '0482', '3151', '1211'], MV: ['4012', '5631', '0482', '3151', '1211'], ST: ['4012', '5431', '0421', '3217', '1211'],
}

describe('Gesamtabschluss in jedem Land', () => {
  test('jedes ausgelieferte Land hat ein Beispiel', () => expect(shipped.toSorted()).toEqual(Object.keys(accounts).toSorted()))

  for (const state of shipped) test(`${states[state]!.name}: Eigenbetrieb mit Lieferung, eigener Straße und Vortrag ins zweite Jahr`, async () => {
    const [tax, office, road, loan, enterprise] = accounts[state]!
    const { bank, generalReserve } = states[state]!.accounts
    const t = await town(w, { state, start: '2025-01-01', opening: { [road]: 100_000_00, [enterprise]: 30_000_00, [bank]: 50_000_00, [generalReserve]: -140_000_00, [loan]: -40_000_00 } })
    const { clientId } = t
    addFiscalYear(w.db, clientId, '2026-01-01')
    const yard = testClient(w.db, { name: 'Bauhof Musterau', legalForm: 'bga', vatMethod: 'none', vatPeriod: 'none', fiscalYearStart: '2025-01-01', state: 'NW' }).id
    addFiscalYear(w.db, yard, '2026-01-01')
    const book = (id: number, list: [date: string, debit: string, credit: string, amount: number][], more: Partial<EntryInput> = {}) => post(w.db, id, list.map(([date, account, contra, amount]): EntryInput => ({ date, account, contra, side: 'S', amount: amount * 100, text: 'Test', ...more })), { userId: null })
    book(yard, [['2025-01-01', '0210', '9000', 20_000], ['2025-01-01', '1200', '9000', 10_000], ['2025-01-01', '9000', '0800', 30_000]], { phase: 'open' })
    book(yard, [['2025-06-30', '1200', '8200', 3_000], ['2025-06-30', '4120', '1200', 2_000]])
    book(clientId, [['2025-06-30', bank, tax, 1_000]], { cost1: productIn(state, '611') })
    await w.call('public.carryForward', { clientId, year: 2025 })

    const person = { name: 'Bauhof Musterau', street: 'Hof 1', zip: '59999', city: 'Musterau' }
    await order(t, { direction: 'out', date: '2026-03-01', amount: 5_000_00, product: productIn(state, '111'), account: office, person })
    await order(t, { direction: 'out', date: '2026-03-01', amount: 2_000_00, product: productIn(state, '541'), account: road, person })
    const account = '10001'
    savePartner(w.db, getClient(w.db, yard), { kind: 'customer', name: 'Gemeinde Musterau', account })
    book(yard, [['2026-03-01', account, '8200', 7_000], ['2026-06-30', '4120', '1200', 4_000]])

    await w.call('public.saveBody', { clientId, kind: 'enterprise', bodyId: yard, name: 'Bauhof Musterau', influence: 'control', share: 100, price: 30_000_00, texts: {}, member: { acquired: '2025-01-01', equity: 30_000_00 } })
    const [first, second] = [await w.call('public.groupAccounts', { clientId, year: 2025 }), await w.call('public.groupAccounts', { clientId, year: 2026 })]
    for (const r of [first, second]) expect(r.checks.filter((c: { ok: boolean }) => !c.ok)).toEqual([])
    const row = (r: typeof first, test: (x: { key: string; label: string }) => boolean) => r.rows.filter(test).map((x: { group: number }) => x.group / 100)
    const total = `r:${states[state]!.rows.result}`
    // 2025: 1,000 of taxes, 1,000 of the yard. 2026: what one charges the other falls away, 4,000 of wages less 2,000 of own work stay.
    expect([row(first, (x) => x.key === total), row(second, (x) => x.key === total)]).toEqual([[2_000], [-2_000]])
    const cash = second.cash.find((x: { id: string }) => x.id === 'closing').amount / 100
    expect(cash).toBe(50_000 + 1_000 + 10_000 + 1_000 - 4_000)
    // The value of the enterprise and the debts to it are gone, in every column of the state.
    const shares = second.rows.filter((x: { key: string; companies: number[] }) => x.key.startsWith('a:') && x.companies[0] === 30_000_00)
    expect([shares.length > 0, shares.every((x: { group: number }) => x.group === 0)]).toEqual([true, true])
    expect(second.mutual.map((m: { group: string; eliminated: number; difference: number }) => [m.group, m.eliminated / 100, m.difference])).toEqual([['debts', 7_000, 0], ['operating', 7_000, 0]])
  })
})
