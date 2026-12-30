/**
 * Arbeitsbescheinigung and Nebeneinkommen: place of work, reasons for other hours, absences and what an earlier program settled.
 * Expected values: Verfahrensbeschreibung BEA of 01.09.2026 (DBAB, DBAZ, DBEN, DBFZ, DBKE, DBSA) and its keys of 01.01.2025, counted by hand.
 */
import { beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import { endOfMonth } from '../../src/core/dates.ts'
import { gapsOf, payPeriods, reported } from '../../src/core/payroll/agencyPay.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import type { Answers } from '../../src/core/payroll/requestKinds.ts'
import type { Request } from '../../src/server/modules/payroll/requests.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import type { PayrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { type World, world } from '../helpers.ts'
import { agencyPerson, all, only } from './bea.ts'

let w: World
beforeAll(async () => void (w = await world()))
const make = (record: Partial<RecordInput> = {}, settings: Partial<PayrollSettings> = {}) => agencyPerson(w, record, settings)
const left: Answers = { endedBy: '2', givenOn: '2026-03-31', notice: 4, noticeUnit: '3', noticeTo: '7', limited: 'N', settled: true, benefits: 'N' }
const lock = (p: ReturnType<typeof make>, from: number, to: number) => {
  for (let m = from; m <= to; m++) p.lock(`2026-${String(m).padStart(2, '0')}`)
}

describe('last place of work', () => {
  const sites = [{ number: '11100004', name: 'Werk Ulm', street: 'Donaustr. 1', zip: '89073', city: 'Ulm' }]
  test('a site in another town goes into its own block', async () => {
    const p = make({ start: '2026-01-01', end: '2026-04-30', site: '11100004' }, { sites })
    lock(p, 1, 4)
    const v = await p.written('work', '2026-04-30', '2026-04-30', left)
    expect(v).toMatchObject({ bbnrvu: '11100004', mmab: 'J' })
    expect(only(v, 'DBAB')).toMatchObject({ bortldkz: '', bplz: '89073', bort: 'Ulm' })
  })
  test('in the town of the firm there is none; what is typed counts before the site', async () => {
    const p = make({ start: '2026-01-01', end: '2026-04-30' })
    lock(p, 1, 4)
    expect(await p.written('work', '2026-04-30', '2026-04-30', left)).toMatchObject({ mmab: 'N' })
    const q = make({ start: '2026-01-01', end: '2026-04-30', site: '11100004' }, { sites })
    lock(q, 1, 4)
    const v = await q.written('work', '2026-04-30', '2026-04-30', { ...left, placeCountry: 'AT', placeZip: '6900', placeCity: 'Bregenz' })
    expect(only(v, 'DBAB')).toMatchObject({ bortldkz: 'A', bplz: '6900', bort: 'Bregenz' })
  })
})

describe('other working hours', () => {
  const change = (p: ReturnType<typeof make>, validFrom: string, hours: number) => w.call('payroll.changePerson', { clientId: p.client.id, id: p.employeeId, validFrom, patch: { week: [hours, hours, hours, hours, hours, 0, 0] } })
  test('Familienpflegezeit has key 9, and its days stand in every month with less pay', async () => {
    const p = make({ start: '2026-01-01', end: '2026-06-30' })
    await change(p, '2026-03-16', 4)
    await change(p, '2026-06-01', 8)
    lock(p, 1, 6)
    const v = await p.written('work', '2026-06-30', '2026-06-30', { ...left, hours: [{ from: '2026-03-16', reason: '9' }] })
    expect(all(v, 'DBAZ')).toMatchObject([{ azwoech: '4000', azaegr: '00' }, { azwoech: '2000', azaegr: '09', azaebeg: '20260316' }, { azwoech: '4000', azaegr: '07', azaebeg: '20260601' }])
    expect(all(v, 'DBEN').map((x) => [x.monatbeg, x.mia, x.miabeg, x.miaend])).toEqual([
      ['20260101', 'N', '00000000', '00000000'], ['20260201', 'N', '00000000', '00000000'], ['20260301', 'J', '20260316', '20260331'],
      ['20260401', 'J', '20260401', '20260430'], ['20260501', 'J', '20260501', '20260531'], ['20260601', 'N', '00000000', '00000000'],
    ])
  })
  test('a reason for a day without a change is refused; the hours before make it one', async () => {
    const p = make({ start: '2023-01-01', end: '2026-12-31', week: [5, 5, 5, 5, 5, 0, 0] })
    lock(p, 1, 12)
    const typed = { ...left, givenOn: '2026-10-31' }
    await p.saved('work', '2026-12-31', '2026-12-31', { ...typed, hours: [{ from: '2025-07-01', reason: '3' }] })
    expect(await p.open('2026-12')).toEqual(['Stunden bis zum 30.06.2025: Beim Mitarbeiter steht für den 01.07.2025 keine Änderung'])
    const q = make({ start: '2023-01-01', end: '2026-12-31', week: [5, 5, 5, 5, 5, 0, 0] })
    lock(q, 1, 12)
    const v = await q.written('work', '2026-12-31', '2026-12-31', { ...typed, hours: [{ from: '2025-07-01', was: 40, reason: '3' }] })
    expect(all(v, 'DBAZ')).toMatchObject([{ azwoech: '4000', azaegr: '00' }, { azwoech: '2500', azaegr: '03', azaebeg: '20250701' }])
  })
  test('part-time work counts for 42 months, a change to full time for 24', async () => {
    // Before 1 January 2025 the change to full time is too old, that to part-time work is not (from 1 July 2023 on).
    const at = async (from: string, before: number, now: number) => {
      const p = make({ start: '2020-01-01', end: '2026-12-31', week: [now, now, now, now, now, 0, 0] })
      lock(p, 1, 12)
      const v = await p.written('work', '2026-12-31', '2026-12-31', { ...left, givenOn: '2026-10-31', hours: [{ from, was: before * 5 }] })
      return all(v, 'DBAZ').map((x) => [x.azwoech, x.azaegr])
    }
    expect(await at('2024-10-01', 4, 8)).toEqual([['4000', '00']])
    expect(await at('2025-02-01', 4, 8)).toEqual([['2000', '00'], ['4000', '07']])
    expect(await at('2024-10-01', 6, 4)).toEqual([['3000', '00'], ['2000', '06']])
    expect(await at('2023-06-01', 6, 4)).toEqual([['2000', '00']])
  })
  test('the leave from a Wertguthaben is a change to no hours (key 2)', async () => {
    const p = make({ start: '2026-01-01', end: '2026-06-30', timeCredit: { start: '2026-01-01', saving: 0, leave: '2026-04-01', end: '2026-06-30', pay: 2_500_00, carried: { credit: 20_000_00, health: 20_000_00, unemployment: 20_000_00, pension: 20_000_00 }, security: null, shown: null } })
    lock(p, 1, 6)
    const v = await p.written('work', '2026-06-30', '2026-06-30', left)
    expect(all(v, 'DBAZ')).toMatchObject([{ azwoech: '4000', azaegr: '00' }, { azwoech: '0000', azaegr: '02', azaebeg: '20260401' }])
  })
})

describe('absences', () => {
  test('every absence without pay has its key', () => {
    const at = (n: number) => `2026-0${n}-01`
    const kinds = [['escort', 1], ['careShort', 13], ['care', 5], ['strike', 10], ['military', 8], ['quarantine', 15], ['workBan', 10], ['sickEnded', 11], ['parental', 6]] as const
    expect(gapsOf(kinds.map(([kind], n) => ({ id: n, kind, start: at(n + 1), end: at(n + 1) })), new Map(), null).map((g) => g.kind)).toEqual(kinds.map(([, key]) => key))
  })
  test('a quarantine leaves the month whole; a month of nothing else is sent with 0 (DBEN)', () => {
    const gap = [{ kind: 15, start: '2025-01-16', end: '2025-02-28' }]
    const month = (m: string, to: string, regular: number, paid: string[]) => ({ month: m, from: `${m}-01`, to, pay: { regular, once: 0, other: null }, settled: '9999-12-31', paid })
    const list = payPeriods([month('2025-01', '2025-01-31', 1_500_00, ['2025-01-02']), month('2025-02', '2025-02-28', 0, []), month('2025-03', '2025-03-31', 3_000_00, ['2025-03-03'])], gap)
    expect(reported(list, '2025-03-31', false).map((p) => [p.from, p.to, p.regular])).toEqual([['2025-01-01', '2025-01-31', 1_500_00], ['2025-02-01', '2025-02-28', 0], ['2025-03-01', '2025-03-31', 3_000_00]])
  })
  test('sick pay has run out but the day is not entered', async () => {
    const p = make({ start: '2026-01-01' })
    lock(p, 1, 2)
    setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'sickEnded', start: '2026-03-01', end: '2026-12-31' })
    await p.saved('work', '2026-02-28', '2026-02-28', { ...left, givenOn: '2026-01-31' })
    expect(await p.open('2026-02')).toEqual(['Krankengeld ausgeschöpft seit: laut Abwesenheiten seit 01.03.2026'])
  })
})

test('the agency of the social selection has three digits', async () => {
  const social: Answers = { endedBy: '1', givenOn: '2026-02-27', delivered: '1', lawsuit: 'N', social: 'J', notice: 4, noticeUnit: '3', noticeTo: '3', limited: 'N', settled: true, benefits: 'N', written: true }
  const at = async (socialAgency: string | null) => {
    const p = make({ start: '2026-01-01', end: '2026-03-31' })
    lock(p, 1, 3)
    await p.saved('work', '2026-03-31', '2026-03-31', { ...social, socialAgency })
    return p
  }
  expect(await (await at('67')).open('2026-03')).toEqual(['Nummer der Agentur für Arbeit mit drei oder fünf Ziffern'])
  const p = make({ start: '2026-01-01', end: '2026-03-31' })
  lock(p, 1, 3)
  expect(only(await p.written('work', '2026-03-31', '2026-03-31', { ...social, socialAgency: '67100' }), 'DBKE')).toMatchObject({ saw: 'J', sawprsc: '671' })
})

test('months from an earlier program are asked for and stand before the own ones', async () => {
  const p = make({ start: '2024-02-01', end: '2026-06-30' })
  lock(p, 1, 6)
  await p.saved('work', '2026-06-30', '2026-06-30', left)
  // Twelve months go back to July 2025.
  expect(await p.open('2026-06')).toEqual(['Entgelt aus dem früheren Lohnprogramm, Juli 2025 bis Dezember 2025'])
  const q = make({ start: '2024-02-01', end: '2026-06-30' })
  lock(q, 1, 6)
  const months = [7, 8, 9, 10, 11, 12].map((m) => ({ from: `2025-${String(m).padStart(2, '0')}-01`, to: `2025-${String(m).padStart(2, '0')}-${m === 9 || m === 11 ? 30 : 31}`, gross: 3_900_00, once: m === 11 ? 3_900_00 : null }))
  const v = await q.written('work', '2026-06-30', '2026-06-30', { ...left, earlierPay: months })
  expect(all(v, 'DBEN').length).toBe(12)
  expect(all(v, 'DBEN')[4]).toMatchObject({ monatbeg: '20251101', svbreglf: '0000390000', svbrege: '0000390000' })
})

describe('Nebeneinkommen', () => {
  const small: Partial<RecordInput> = { salary: 300_00, personGroup: '109', contributionGroup: '6500', week: [0, 0, 2, 2, 2, 0, 0], taxMode: 'flat2', start: '2026-01-01' }
  test('the contribution group is that of the month (DBSA)', async () => {
    const p = make({ ...small })
    lock(p, 1, 2)
    await w.call('payroll.changePerson', { clientId: p.client.id, id: p.employeeId, validFrom: '2026-03-01', patch: { salary: 900_00, personGroup: '101', contributionGroup: '1111', taxMode: 'elstam', taxClass: 1, week: [0, 4, 4, 4, 4, 0, 0] } })
    lock(p, 3, 3)
    expect(only(await p.written('sideIncome', '2026-03-01', '2026-03-31', { same: true }), 'DBSA')).toMatchObject({ bygra: '1111' })
  })
  const suggestions = async (p: ReturnType<typeof make>) => (await w.call('payroll.requests', { clientId: p.client.id })).suggestions.filter((s: { kind: string }) => s.kind === 'sideIncome')
  const sent = async (p: ReturnType<typeof make>, month: string, data: Answers) => w.call('payroll.submitRequests', { clientId: p.client.id, ids: [await p.saved('sideIncome', `${month}-01`, endOfMonth(`${month}-01`), data)], date: '2026-06-10', ticket: null })
  test('after "stays the same" a month with other pay or hours wants a new one', async () => {
    setSystemTime(new Date('2026-06-10T10:00:00Z'))
    const p = make({ ...small })
    lock(p, 1, 2)
    await sent(p, '2026-02', { same: true })
    lock(p, 3, 3)
    expect(await suggestions(p)).toEqual([])
    p.lock('2026-04', [{ nr: '1300', amount: 50_00 }])
    expect(await suggestions(p)).toMatchObject([{ start: '2026-04-01', end: '2026-04-30', reason: expect.stringContaining('Nebeneinkommen im April 2026 geändert') }])
    await sent(p, '2026-04', { same: false })
    // Now every month has to be certified, whatever it holds.
    lock(p, 5, 5)
    expect(await suggestions(p)).toMatchObject([{ start: '2026-05-01' }])
    setSystemTime()
  })
  test('after "at most 165 euros" only a month above it or with fifteen hours a week does', async () => {
    setSystemTime(new Date('2026-06-10T10:00:00Z'))
    const p = make({ ...small, salary: 100_00 })
    lock(p, 1, 2)
    await sent(p, '2026-02', { same: false, low: true })
    p.lock('2026-03', [{ nr: '1300', amount: 40_00 }])
    expect(await suggestions(p)).toEqual([])
    p.lock('2026-04', [{ nr: '1300', amount: 80_00 }])
    expect(await suggestions(p)).toMatchObject([{ start: '2026-04-01' }])
    setSystemTime()
  })
})
test('certificates that are out keep their sheet', async () => {
  const p = make({ start: '2026-01-01', end: '2026-03-31' })
  lock(p, 1, 3)
  const id = await p.saved('work', '2026-03-31', '2026-03-31', { ...left, givenOn: '2026-02-27' })
  const row = (await w.call('payroll.requests', { clientId: p.client.id })).rows.find((r: Request) => r.id === id) as Request
  expect(row.gaps).toEqual([])
})
