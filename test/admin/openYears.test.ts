import { beforeAll, describe, expect, test } from 'bun:test'
import { getClient } from '../../src/server/access.ts'
import { addFiscalYear, createClient, fiscalYears, openYears } from '../../src/server/modules/clients/index.ts'
import { closeChecks, closeYear } from '../../src/server/modules/closing/close.ts'
import { carryDifferences } from '../../src/server/modules/closing/service.ts'
import { moveYears } from '../../src/server/modules/exchange/move.ts'
import { commitBatch, post } from '../../src/server/modules/ledger/service.ts'
import { today, year } from '../../src/core/dates.ts'
import { type World, world } from '../helpers.ts'

let w: World
let number = 0
beforeAll(async () => void (w = await world()))
const make = (start: string, extra: object = {}) => createClient(w.db, { number: ++number, name: `Firma ${number}`, legalForm: 'gmbh', chart: 'skr03', profitMethod: 'bilanz', vatMethod: 'soll', vatPeriod: 'month', fiscalYearStart: start, state: 'BW', ...extra })
const names = (id: number) => fiscalYears(w.db, id).map((y) => `${y.start} ${y.end} ${y.name}`)
const Y = year(today())

describe('the next financial year opens by itself', () => {
  test('on the last day of the old one, for everybody who stays', () => {
    const calendar = make('2026-01-01')
    const summer = make('2025-07-01')
    const short = make('2026-10-01', { fiscalYearEnd: '2026-12-31' })
    const gone = make('2026-01-01', { until: '2026-12-31' })
    const leaving = make('2026-01-01', { until: '2027-03-31' })
    const shelved = make('2026-01-01')
    w.db.update('clients', shelved, { archived: 1 })
    const left = make('2023-01-01')
    expect(openYears(w.db, '2026-12-30')).toBe(0)
    expect(openYears(w.db, '2026-12-31')).toBe(3)
    expect(openYears(w.db, '2027-01-01')).toBe(0)
    expect(names(calendar)).toEqual(['2027-01-01 2027-12-31 2027', '2026-01-01 2026-12-31 2026'])
    expect(names(short)[0]).toBe('2027-01-01 2027-12-31 2027')
    expect(names(leaving)).toHaveLength(2)
    for (const id of [gone, shelved, left, summer]) expect(names(id)).toHaveLength(1)
    // A program that was switched off over the turn of the year catches up.
    expect(openYears(w.db, '2026-08-15')).toBe(1)
    expect(names(summer)[0]).toBe('2026-07-01 2027-06-30 2026/27')
    expect(w.db.all("SELECT id FROM auditLog WHERE entity = 'fiscalYear'").length).toBe(4)
  })
  test('a year somebody deleted stays deleted, the one after a short year is left to a person', async () => {
    const deleted = make('2026-01-01')
    openYears(w.db, '2026-12-31')
    await w.call('clients.removeYear', { clientId: deleted, id: fiscalYears(w.db, deleted)[0]!.id })
    openYears(w.db, '2027-01-01')
    expect(names(deleted)).toHaveLength(1)
    const changed = make('2025-01-01')
    addFiscalYear(w.db, changed, '2026-01-01', '2026-10-31')
    openYears(w.db, '2026-10-31')
    expect(names(changed)).toHaveLength(2)
    // Back in the old rhythm it goes on by itself.
    addFiscalYear(w.db, changed, '2026-11-01', '2026-12-31')
    addFiscalYear(w.db, changed, '2027-01-01')
    openYears(w.db, '2027-12-31')
    expect(names(changed)[0]).toBe('2028-01-01 2028-12-31 2028')
  })
})

describe('an empty next year stands in nobody’s way', () => {
  test('closing carries the balances into it; an opening typed in by hand still has to fit', async () => {
    const close = (id: number) => closeChecks(w.db, getClient(w.db, id), fiscalYears(w.db, id).find((y) => y.name === String(Y - 1))!).find((c) => c.key === 'carry')!
    const id = make(`${Y - 1}-01-01`)
    post(w.db, id, [{ date: `${Y - 1}-03-01`, amount: 1_000_00, side: 'S', account: '1200', contra: '0800' }])
    addFiscalYear(w.db, id, `${Y}-01-01`)
    expect(close(id)).toMatchObject({ state: 'ok', text: 'Die Salden werden beim Abschließen vorgetragen' })
    for (const b of w.db.all<{ id: number }>('SELECT id FROM batches WHERE clientId = ?', [id])) commitBatch(w.db, id, b.id, null)
    const fy = fiscalYears(w.db, id)[1]!
    closeYear(w.db, getClient(w.db, id), fy, null)
    expect(carryDifferences(w.db, id, fy.id)).toEqual([])
    expect(w.db.value('SELECT COUNT(*) FROM entries WHERE clientId = ? AND fiscalYearId = ? AND phase = ?', [id, fiscalYears(w.db, id)[0]!.id, 'open'])).toBeGreaterThan(0)

    const typed = make(`${Y - 1}-01-01`)
    post(w.db, typed, [{ date: `${Y - 1}-03-01`, amount: 1_000_00, side: 'S', account: '1200', contra: '0800' }])
    addFiscalYear(w.db, typed, `${Y}-01-01`)
    post(w.db, typed, [{ date: `${Y}-01-01`, amount: 900_00, side: 'S', account: '1200', contra: '9000', phase: 'open' }])
    expect(close(typed)).toMatchObject({ state: 'block' })
  })
  test('group accounts, tax account and a move from other software look at the years that have begun', async () => {
    const id = make(`${Y - 2}-01-01`)
    for (const y of [Y - 1, Y, Y + 1]) addFiscalYear(w.db, id, `${y}-01-01`)
    const group = await w.call('costing.saveGroup', { name: 'Konzern', parentId: id, taxRate: 30 })
    expect((await w.call('costing.group', { id: group.id })).years[0]).toEqual({ name: String(Y + 1), start: `${Y + 1}-01-01`, end: `${Y + 1}-12-31` })
    const dueId = w.db.insert('taxDues', { clientId: id, tax: 'gewst', kind: 'prepayment', year: Y - 2, quarter: 4, due: `${Y - 2}-11-15`, main: 1_000_00, createdAt: 'x' })
    w.db.insert('taxPayments', { clientId: id, dueId, date: `${Y - 2}-11-15`, amount: 1_000_00, createdAt: 'x' })
    expect((await w.call('taxes.ledger', { clientId: id })).open).toHaveLength(1)
    expect(moveYears(w.db, getClient(w.db, id), { firstYear: null } as never).map((y) => y.name)).toEqual([Y - 2, Y - 1, Y].map(String))
  })
})
