import { expect, test } from 'bun:test'
import { getClient } from '../../src/server/access.ts'
import { changeEmployee, createEmployee, removeMovement, addMovement, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { saveSurveyMonth, saveSurveySettings, surveyCsv, surveyMonth } from '../../src/server/modules/payroll/survey.ts'
import { testClient, world } from '../helpers.ts'
import { person } from './locked.ts'

const facts = { sex: 'w' as const, activityKey: '713021112', nationality: 'DE' }
const setup = async (record = {}) => {
  const w = await world()
  const p = person(w.db, { record: { ...facts, ...record } })
  const row = (month: string) => {
    const [r] = surveyMonth(w.db, getClient(w.db, p.client.id), month).people
    return r!.values && { hours: r!.values.hours, gross: r!.values.gross, once: r!.values.once }
  }
  return { ...w, ...p, row }
}

// Annex 1 of the Fachliche Spezifikation, version 8 (27.10.2026): 4,000 EUR for a week of 40 hours, 40 × 4.345 = 173.8.
test('the official examples: short-time work', async () => {
  const w = await setup()
  w.lock('2026-07')
  expect(w.row('2026-07')).toEqual({ hours: 173.8, gross: 4_000_00, once: 0 })
  // August 2026 has 21 working days: 168 hours, half of them lost. Then with 300 EUR on top from the employer.
  w.lock('2026-08', [{ nr: '6000', quantity: 84 }])
  expect(w.row('2026-08')).toEqual({ hours: 86.9, gross: 2_000_00, once: 0 })
  w.lock('2026-09', [{ nr: '6000', quantity: 88 }, { nr: '6010', amount: 300_00 }])
  expect(w.row('2026-09')).toEqual({ hours: 86.9, gross: 2_300_00, once: 300_00 })
  // No hour paid at all: the person is not reported.
  w.lock('2026-10', [{ nr: '6000', quantity: 176 }])
  expect(w.row('2026-10')).toBeNull()
})

test('the official examples: corrections count in the month they are paid', async () => {
  const down = await setup()
  down.lock('2026-07')
  changeEmployee(down.db, down.client.id, down.employeeId, { salary: 3_500_00 }, { validFrom: '2026-07-01' })
  changeEmployee(down.db, down.client.id, down.employeeId, { salary: 4_000_00 }, { validFrom: '2026-08-01' })
  down.lock('2026-08')
  expect(down.row('2026-08')).toEqual({ hours: 173.8, gross: 3_500_00, once: 0 })

  const up = await setup({ salary: 3_500_00 })
  up.lock('2026-07')
  changeEmployee(up.db, up.client.id, up.employeeId, { salary: 4_000_00 }, { validFrom: '2026-07-01' })
  up.lock('2026-08')
  expect(up.row('2026-08')).toEqual({ hours: 173.8, gross: 4_500_00, once: 0 })

  // Ten hours of July at 15 EUR, paid in August.
  const late = await setup()
  late.lock('2026-07')
  addMovement(late.db, late.client.id, { employeeId: late.employeeId, month: '2026-07', nr: '1010', quantity: 10, rate: 15_00 })
  late.lock('2026-08')
  expect(late.row('2026-08')).toEqual({ hours: 183.8, gross: 4_150_00, once: 0 })

  // 1,000 EUR of a bonus are taken back, 500 EUR are paid: minus 500.
  const back = await setup({ salary: 3_500_00 })
  back.lock('2026-07', [{ nr: '2000', amount: 1_000_00 }])
  removeMovement(back.db, back.client.id, { id: back.db.value<number>('SELECT id FROM payMovements')! })
  back.lock('2026-08', [{ nr: '2000', amount: 500_00 }])
  expect(back.row('2026-08')).toEqual({ hours: 173.8, gross: 3_000_00, once: -500_00 })
})

test('a whole month paid later brings its hours along', async () => {
  const w = await setup()
  w.lock('2026-07')
  const late = createEmployee(w.db, w.client.id, { firstName: 'Lea', lastName: 'Spät', birthDate: '1990-01-01', start: '2026-07-01', salary: 4_000_00, taxClass: 1, insurer: '67450665', ...facts })
  w.lock('2026-08')
  const y = surveyMonth(w.db, getClient(w.db, w.client.id), '2026-08').people.find((p) => p.id === late)!
  expect(y.values).toMatchObject({ hours: 347.6, gross: 8_000_00 })
})

test('overtime, surcharges, conversion, hourly pay and who is left out', async () => {
  const w = await setup()
  const add = (lastName: string, more = {}) => createEmployee(w.db, w.client.id, { firstName: 'Kim', lastName, birthDate: '1990-01-01', start: '2024-01-01', salary: 4_000_00, taxClass: 1, insurer: '67450665', ...facts, ...more })
  const hourly = add('Stunde', { payKind: 'hourly', salary: 20_00 })
  const only = add('Zuschlag')
  add('Neu', { start: '2026-07-15' })
  const away = add('Weg')
  add('Ohne', { activityKey: null, birthDate: null })
  setAbsence(w.db, w.client.id, { employeeId: away, kind: 'unpaid', start: '2026-07-06', end: '2026-07-10' })
  w.db.insert('payPlans', { employeeId: w.employeeId, clientId: w.client.id, kind: 'insurance', provider: 'V', employee: 100_00, employer: 15_00, start: '2024-01-01' })
  addMovement(w.db, w.client.id, { employeeId: only, month: '2026-07', nr: '1110', amount: 30_00 })
  addMovement(w.db, w.client.id, { employeeId: hourly, month: '2026-07', nr: '1010', quantity: 150 })
  w.lock('2026-07', [{ nr: '1100', quantity: 6.75, rate: 24_00 }, { nr: '1110', quantity: 6.75, rate: 24_00 }, { nr: '1200', quantity: 10, rate: 24_00 }])
  const y = surveyMonth(w.db, getClient(w.db, w.client.id), '2026-07')
  const of = (name: string) => y.people.find((p) => p.name.startsWith(name))!
  // 6.75 × 24 = 162.00 and a quarter of it, 40.50; night: 10 × 24 × 25 % = 60.
  expect(of('Muster').values).toMatchObject({ hours: 173.8, overtime: 6.75, overtimePay: 202_50, surcharges: 60_00, conversion: 100_00, gross: 4_000_00 + 202_50 + 60_00 })
  expect(of('Stunde').values).toMatchObject({ hours: 150, gross: 3_000_00 })
  // Only the surcharge is paid out: it stands with the surcharges, without hours.
  expect(of('Zuschlag').values).toMatchObject({ overtime: 0, overtimePay: 0, surcharges: 30_00 })
  expect(of('Neu')).toMatchObject({ values: null, left: 'Kein voller Monat: Eintritt oder Austritt' })
  expect(of('Weg').left).toBe('Tage ohne Entgelt im Monat')
  expect(of('Ohne').gaps).toEqual(['Geburtsdatum', 'Tätigkeitsschlüssel mit neun Stellen'])
  expect(y.due).toBe('2026-08-10')
})

test('the file in the order of the delivery agreement', async () => {
  const w = await setup({ lastName: 'Muster', nationality: 'TR', birthDate: '1988-04-02', start: '2019-10-01' })
  w.lock('2026-07', [{ nr: '1100', quantity: 6.75, rate: 24_00 }])
  const client = () => getClient(w.db, w.client.id)
  expect(() => surveyCsv(w.db, client(), '2026-07')).toThrow('Berichtseinheit')
  saveSurveySettings(w.db, w.client.id, { unit: '123456789', agreement: 3 })
  saveSurveyMonth(w.db, w.client.id, '2026-07', { merger: false, shortTime: true, seasonal: false, strike: false, other: false, note: 'Umzug; Halle 2' })
  expect(new TextDecoder().decode(surveyCsv(w.db, client(), '2026-07')).split('\r\n')).toEqual([
    '123456789;P;1;2;041988;163;102019;101;713021112;;173,80;6,75;4162,00;0,00;162,00;0,00;0,00',
    '123456789;B;3;0;1;0;0;0;Umzug, Halle 2', ''])

  const response = await w.fetch(`payroll/${w.client.id}/survey?month=2026-07`)
  expect(response.headers.get('content-disposition')).toContain('.csv')
  const other = testClient(w.db)
  expect((await w.call('payroll.survey', { clientId: other.id, month: '2026-07' })).people).toEqual([])
  expect((await w.fetch(`payroll/${other.id + 50}/survey?month=2026-07`)).ok).toBe(false)
})
