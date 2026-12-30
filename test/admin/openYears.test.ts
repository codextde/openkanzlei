import { expect, test } from 'bun:test'
import { createClient, fiscalYears, openYears } from '../../src/server/modules/clients/index.ts'
import { world } from '../helpers.ts'

test('the next financial year is there a month before the last one ends', async () => {
  const { db } = await world()
  let number = 0
  const make = (start: string, extra: object = {}) => createClient(db, { number: ++number, name: `Firma ${number}`, legalForm: 'gmbh', chart: 'skr03', profitMethod: 'bilanz', vatMethod: 'soll', vatPeriod: 'month', fiscalYearStart: start, state: 'BW', ...extra })
  const names = (id: number) => fiscalYears(db, id).map((y) => `${y.start} ${y.end} ${y.name}`)
  const calendar = make('2026-01-01')
  const summer = make('2025-07-01')
  const short = make('2026-10-01', { fiscalYearEnd: '2026-12-31' })
  const gone = make('2026-01-01', { until: '2026-12-31' })
  const leaving = make('2026-01-01', { until: '2027-03-31' })
  const shelved = make('2026-01-01')
  db.update('clients', shelved, { archived: 1 })
  const left = make('2023-01-01')

  expect(openYears(db, '2026-11-29')).toBe(0)
  expect(openYears(db, '2026-11-30')).toBe(3)
  expect(openYears(db, '2026-12-01')).toBe(0)
  expect(names(calendar)).toEqual(['2027-01-01 2027-12-31 2027', '2026-01-01 2026-12-31 2026'])
  expect(names(short)[0]).toBe('2027-01-01 2027-12-31 2027')
  expect(names(leaving)).toHaveLength(2)
  for (const id of [gone, shelved, left, summer]) expect(names(id)).toHaveLength(1)
  // A program that was switched off over the turn of the year catches up.
  expect(openYears(db, '2026-08-15')).toBe(1)
  expect(names(summer)[0]).toBe('2026-07-01 2027-06-30 2026/27')
  expect(db.all("SELECT userId, clientId FROM auditLog WHERE entity = 'fiscalYear' ORDER BY clientId").length).toBe(4)
})
