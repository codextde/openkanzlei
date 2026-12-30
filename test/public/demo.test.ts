import { expect, test } from 'bun:test'
import { getClient } from '../../src/server/access.ts'
import { booksOf, fiscalYearOf } from '../../src/server/modules/public/base.ts'
import { checks } from '../../src/server/modules/public/closing.ts'
import { demo } from '../../src/server/modules/public/demo.ts'
import { balanceSheet, liquidity, report } from '../../src/server/modules/public/statements.ts'
import { world } from '../helpers.ts'

test('Vorführgemeinde: Bilanz, Ergebnis- und Finanzrechnung gehen in beiden Jahren auf', async () => {
  const { db, call } = await world()
  await demo(db)
  const c = getClient(db, db.value<number>("SELECT id FROM clients WHERE legalForm = 'kommune'")!)
  const b = booksOf(db, c, 1)
  const years = db.all<{ start: string; status: string }>('SELECT start, status FROM fiscalYears WHERE clientId = ? ORDER BY start', [c.id])
  expect(years[0]!.status).toBe('closed')
  for (const { start } of years.slice(0, 2)) {
    const fy = fiscalYearOf(b, Number(start.slice(0, 4)))!
    const sheet = balanceSheet(b, fy)
    expect(sheet.gap).toBe(0)
    expect(sheet.total[0]).toBeGreaterThan(0)
    // Row 26 of the result statement is the profit in the balance sheet, the finance statement ends in the liquid funds.
    expect(report(b, 'result', fy).rows.find((r) => r.nr === '26')!.values[3]).toBe(sheet.result)
    const l = liquidity(b, fy)
    expect(l.opening + l.own + l.foreign + l.unclear).toBe(l.closing)
    expect(l.closing).toBe(sheet.assets.find((p) => p.id === '2.4')!.value)
    expect(checks(b, fy).filter((x) => x.state === 'error' && x.key !== 'depreciation')).toEqual([])
  }
  // Every return that was handed in is settled and ordered; what the year carries over counts once.
  for (const { start } of years.slice(0, 2)) {
    const { accounts, periods, doubts } = await call('public.townVat', { clientId: c.id, year: Number(start.slice(0, 4)) })
    expect(periods.filter((p: { state: string }) => p.state === 'filed').every((p: { order: object | null }) => p.order)).toBe(true)
    expect(doubts).toEqual([])
    if (start === years[1]!.start) expect(accounts.find((a: { nr: string }) => a.nr === '3714').balance).toBe(0)
  }
  // The first year compares with its opening balance.
  const first = balanceSheet(b, fiscalYearOf(b, Number(years[0]!.start.slice(0, 4)))!)
  const top = (rows: typeof first.assets) => rows.filter((p) => !p.id.includes('.')).reduce((n, p) => n + p.before, 0)
  expect(top(first.assets)).toBeGreaterThan(0)
  expect(top(first.assets)).toBe(top(first.liabilities))
}, 60_000)
