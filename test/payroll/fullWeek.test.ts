import { expect, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { readPeople } from '../../src/core/payroll/imports.ts'
import { insurerList } from '../../src/core/payroll/params.ts'
import { newPlace } from '../../src/core/payroll/tariff.ts'
import { getClient } from '../../src/server/access.ts'
import type { Db } from '../../src/server/db.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { importPeople } from '../../src/server/modules/payroll/inputApi.ts'
import { findingsOf } from '../../src/server/modules/payroll/peopleApi.ts'
import { createEmployee } from '../../src/server/modules/payroll/service.ts'
import { testClient, world } from '../helpers.ts'

const days = (n: number) => [n, n, n, n, n, 0, 0]
const add = (db: Db, clientId: number, record: Partial<RecordInput>) => createEmployee(db, clientId, { firstName: 'Kim', lastName: 'Muster', start: '2024-01-01', salary: 3_000_00, ...record })
async function firm() {
  const w = await world()
  const { id } = testClient(w.db)
  add(w.db, id, { kind: 'trainee', start: '2027-08-01', salary: 500_00, week: days(6) })
  return { ...w, id, least: () => findingsOf(w.db, id, '2027-10').find((f) => f.text.includes('§ 17 BBiG'))?.text.match(/([\d,]+)\s€.* von ([\d,]+) Stunden/)?.slice(1) }
}

// 764 euros a month for a training begun in 2027, 30 hours a week.
test('the full week comes from the staff, a pay table or the settings', async () => {
  const { db, id, least } = await firm()
  // Nobody to compare with: 40, the most a week can have, so that no hint is wrong. 764 × 30 / 40
  expect(least()).toEqual(['573,00', '40'])
  add(db, id, { week: days(7.6) })
  add(db, id, { week: days(4) })
  expect(least()).toEqual(['603,16', '38'])
  // Two half posts under the TVöD, where 39 hours are full: 764 × 30 / 39
  for (let n = 0; n < 2; n++) add(db, id, { week: days(4), salary: 0, tariff: newPlace('tvoed-vka', 'E8', 3, '2026-01-01') })
  expect(least()).toEqual(['587,69', '39'])
  // Entered for the staff plan, then for the pay gap report: 764 × 30 / 37.5 and / 37
  saveClientSetting(db, id, 'hrPlan', { hours: 37.5 })
  expect(least()).toEqual(['611,20', '37,5'])
  saveClientSetting(db, id, 'payroll.payGap', { groups: {}, fullWeek: 37, criteria: null })
  expect(least()).toEqual(['619,46', '37'])
})

test('new people start with the usual week, the staff plan counts by it', async () => {
  const { db, id, call } = await firm()
  expect(await call('payroll.usualWeek', { clientId: id })).toEqual(days(8))
  for (let n = 0; n < 2; n++) add(db, id, { week: [8.5, 8.5, 8.5, 8.5, 4, 0, 0] })
  expect(await call('payroll.usualWeek', { clientId: id })).toEqual([8.5, 8.5, 8.5, 8.5, 4, 0, 0])
  expect((await call('hr.staffPlan', { clientId: id, year: 2027 })).fullWeek).toBe(38)
  saveClientSetting(db, id, 'hrPlan', { hours: 35 })
  expect((await call('hr.staffPlan', { clientId: id, year: 2027 })).fullWeek).toBe(35)
  expect(await call('payroll.usualWeek', { clientId: id })).toEqual(days(7))
})

test('a list without weekly hours: the usual week, and a hint', async () => {
  const { db } = await world()
  const { id } = testClient(db)
  const text = ['Nachname;Vorname;Eintritt;Wochenstunden', 'Muster;Kim;01.01.2024;38', 'Probe;Uli;01.01.2024;', 'Test;Alex;01.01.2024;20'].join('\n')
  const { rows } = importPeople(db, getClient(db, id), readPeople(text, insurerList), true, 1)
  expect(rows.map((r) => r.hints)).toEqual([[], ['Wochenstunden fehlen, eingetragen werden 38.'], []])
  expect(db.all<{ week: string }>("SELECT json_extract(patch, '$.week') AS week FROM employeeChanges ORDER BY id").map((r) => JSON.parse(r.week))).toEqual([days(7.6), days(7.6), days(4)])
})
