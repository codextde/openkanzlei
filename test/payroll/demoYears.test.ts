/** The demo and the pay run in a year whose rates the program does not know yet. */
import { afterAll, expect, setSystemTime, test } from 'bun:test'
import { payrollYears } from '../../src/core/payroll/params.ts'
import { createApp } from '../../src/server/app.ts'
import { Db } from '../../src/server/db.ts'
import { demoClient, demoEnd, seedDemo } from '../../src/server/demo.ts'
import { modules } from '../../src/server/modules/index.ts'
import { computeRun } from '../../src/server/modules/payroll/run.ts'

afterAll(() => void setSystemTime())

test('without rates the demo has people but no pay runs, and a run says what is missing', async () => {
  const next = Math.max(...payrollYears) + 1
  setSystemTime(new Date(`${next}-07-31T09:00:00Z`))
  const db = new Db(':memory:')
  createApp({ db, modules })
  await seedDemo(db, { payroll: modules.payroll })
  expect(db.value('SELECT count(*) FROM employees')).toBeGreaterThan(30)
  expect(db.value('SELECT count(*) FROM payRuns')).toBe(0)
  expect(() => computeRun(db, demoClient(db, 'brandt'), demoEnd().slice(0, 7), false)).toThrow('Bitte das Programm aktualisieren')
}, 30_000)
