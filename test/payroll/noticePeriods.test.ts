import { describe, expect, test } from 'bun:test'
import { type AbsenceKind, newCar, type RecordInput } from '../../src/core/payroll/record.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { listNotices, refreshNotices } from '../../src/server/modules/payroll/notices.ts'
import { changeEmployee, createEmployee, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

type P = ReturnType<typeof person>
const months = (from: string, to: string): string[] => (from > to ? [] : [from, ...months(from.endsWith('-12') ? `${Number(from.slice(0, 4)) + 1}-01` : `${from.slice(0, 5)}${String(Number(from.slice(5)) + 1).padStart(2, '0')}`, to)])
const year = (p: P, to = '2026-12') => months('2026-01', to).forEach((m) => p.lock(m))

async function case_(record: Partial<RecordInput> = {}, away: [AbsenceKind, string, string][] = []) {
  const { db } = await world()
  const p = person(db, { record, settings: { since: '2026-01' } })
  addFiscalYear(db, p.client.id, '2027-01-01')
  for (const [kind, start, end] of away) setAbsence(db, p.client.id, { employeeId: p.employeeId, kind, start, end })
  const list = (reasons?: string[]) => {
    refreshNotices(db, p.client)
    return listNotices(db, p.client).filter((n) => n.employeeId === p.employeeId && n.reason !== '92' && (!reasons || reasons.includes(n.reason))).sort((a, b) => a.start.localeCompare(b.start) || a.reason.localeCompare(b.reason))
      .map((n) => { const d = JSON.parse(db.value<string>('SELECT data FROM payNotices WHERE id = ?', [n.id])!); return `${n.cancels ? 'x' : ''}${d.reason} ${d.start.slice(5)}${d.end ? `..${d.end.slice(5)}` : ''}${d.pay === null ? '' : ` ${d.pay}`}` })
  }
  return { db, p, list }
}

describe('an interruption ends the period on the last day with contributions (§ 9 DEÜV)', () => {
  test('months with contributions beside the benefit belong to the period (§ 23c SGB IV)', async () => {
    const sick: [AbsenceKind, string, string][] = [['sick', '2026-03-01', '2026-12-31']]
    // A company car goes on, the daily benefit of the private insurance is not known: 600 a month are due.
    const all = await case_({ salary: 7_000_00, contributionGroup: '0110', privateHealth: 700_00, car: newCar(60_000_00) }, sick)
    year(all.p)
    // Paid until 11 April: 3 x 7,600, 8 of 22 working days of 7,000, and 9 x 600 for the car.
    expect(all.list()).toEqual(['50 01-01..12-31 30745'])
    // Only October has more than the net pay.
    const once = await case_({ salary: 3_500_00 }, sick)
    months('2026-01', '2026-12').forEach((m) => once.p.lock(m, m === '2026-10' ? [{ nr: '6030', amount: 1_500_00 }, { nr: '6032', rate: 65_00 }] : []))
    const list = once.list()
    expect(list.map((n) => n.split(' ').slice(0, 2).join(' '))).toEqual(['51 01-01..04-11', '51 10-01..10-31'])
  })
  test('two sick notes in a row are one illness, one of the first four weeks has no pay', async () => {
    const a = await case_({}, [['sick', '2026-01-10', '2026-02-10'], ['sick', '2026-02-11', '2026-04-30']])
    year(a.p)
    expect(a.list()).toEqual(['51 01-01..02-20 7000', '50 05-01..12-31 32000'])
    const b = await case_({ start: '2026-03-01' }, [['sick', '2026-03-05', '2026-06-30']])
    months('2026-03', '2026-12').forEach((m) => b.p.lock(m))
    expect(b.list(['51', '50', '10']).map((l) => l.replace(/ \d+$/, ''))).toEqual(['10 03-01', '51 03-01..05-09', '50 07-01..12-31'])
  })
  test('maternity and the parental leave after it are one interruption: 51, no 52', async () => {
    const { p, list } = await case_({}, [['maternity', '2026-02-10', '2026-05-18'], ['parental', '2026-05-19', '2026-11-30']])
    year(p)
    expect(list(['51', '52', '50'])).toEqual(['51 01-01..02-09 5200', '50 12-01..12-31 4000'])
  })
  test('unpaid days of different kinds are added up (§ 7 Abs. 3 SGB IV)', async () => {
    const { p, list } = await case_({}, [['unpaid', '2026-03-10', '2026-03-25'], ['unexcused', '2026-03-26', '2026-05-31']])
    year(p)
    expect(list().map((l) => l.replace(/ \d+$/, ''))).toEqual(['34 01-01..04-09', '13 06-01', '50 06-01..12-31'])
  })
  test('without a claim to Krankengeld: 34 after one month, 13 at the return', async () => {
    const { p, list } = await case_({ contributionGroup: '3111' }, [['sick', '2026-02-10', '2026-07-20']])
    year(p)
    expect(list().map((l) => l.replace(/ \d+$/, ''))).toEqual(['34 01-01..04-23', '13 07-21', '50 07-21..12-31'])
  })
  test('sick on the first day: registered when the pay begins (§ 186 Abs. 1 SGB V)', async () => {
    const { p, list } = await case_({ start: '2026-03-01' }, [['sick', '2026-03-01', '2026-04-10']])
    months('2026-03', '2026-12').forEach((m) => p.lock(m))
    expect(list().map((l) => l.replace(/ \d+$/, ''))).toEqual(['10 03-29', '50 03-29..12-31'])
  })
})

describe('the end of the job is always reported (§§ 8, 9 Abs. 1 Satz 2 DEÜV)', () => {
  test('during sick pay, on its last day and with a note that is longer than the job', async () => {
    for (const end of ['2026-08-31', '2026-10-31']) {
      const { p, list } = await case_({ end: '2026-08-31' }, [['sick', '2026-02-10', end]])
      year(p, '2026-08')
      expect(list()).toEqual(['51 01-01..03-23 10909', '30 03-24..08-31 0'])
    }
  })
  test('in the month after the pay has stopped both are due (§ 9 Abs. 2 DEÜV)', async () => {
    const { p, list } = await case_({ end: '2026-04-15' }, [['sick', '2026-02-10', '2026-04-15']])
    year(p, '2026-04')
    expect(list()).toEqual(['51 01-01..03-23 10909', '30 03-24..04-15 0'])
  })
  test('an interruption that has not lasted a month is part of the last period', async () => {
    const { p, list } = await case_({ end: '2026-03-31' }, [['sick', '2026-02-10', '2026-03-31']])
    year(p, '2026-03')
    expect(list()).toEqual(['30 01-01..03-31 10909'])
  })
  test('in the year after: the period begins on 1 January (§ 5 Abs. 3 DEÜV)', async () => {
    const { p, list } = await case_({ end: '2027-01-31' }, [['parental', '2026-02-10', '2027-01-31']])
    year(p, '2027-01')
    expect(list(['30', '50', '52'])).toEqual(['52 01-01..02-09 5200', '30 01-01..01-31 0'])
  })
  test('unpaid leave up to the end: 34 after a month and nothing more', async () => {
    const { p, list } = await case_({ end: '2026-08-31' }, [['unpaid', '2026-02-10', '2026-08-31']])
    year(p, '2026-08')
    expect(list()).toEqual(['34 01-01..03-09 5200'])
  })
})

test('a new insurer during an interruption: the old one gets the days since the last report without pay (§ 12 Abs. 1 DEÜV)', async () => {
  const { db, p, list } = await case_({}, [['sick', '2026-02-10', '2026-10-31']])
  changeEmployee(db, p.client.id, p.employeeId, { insurer: '15027365' }, { validFrom: '2026-06-01' })
  year(p)
  expect(list()).toEqual(['51 01-01..03-23 10909', '31 03-24..05-31 0', '11 06-01', '50 11-01..12-31 8000'])
})

test('a month cut in two counts once: March 6 of 22 days, April 12 of 22 after the leave', async () => {
  const { p, list } = await case_({}, [['unpaid', '2026-03-10', '2026-04-14']])
  year(p)
  // 8,000 + 1,090.91 and 2,181.82 + 32,000
  expect(list()).toEqual(['34 01-01..04-09 9091', '13 04-15', '50 04-15..12-31 34182'])
})

describe('one-time pay on its own (§ 11 DEÜV, § 23a Abs. 2 SGB IV)', () => {
  const bonus = [{ nr: '2030', amount: 1_000_00 }]
  test('paid while the job rests: 54 for the month of the payment', async () => {
    const { p, list } = await case_({}, [['parental', '2026-02-10', '2026-12-31']])
    for (const m of months('2026-01', '2026-12')) p.lock(m, m === '2026-11' ? bonus : [])
    expect(list(['50', '52', '54'])).toEqual(['52 01-01..02-09 5200', '54 11-01..11-30 1000'])
  })
  test('paid after the end: 54 for the last month of the job', async () => {
    const { db, p, list } = await case_({ end: '2026-05-31' })
    createEmployee(db, p.client.id, { firstName: 'Toni', lastName: 'Anders', birthDate: '1990-01-01', start: '2026-06-01', salary: 0, contributionGroup: '0000', personGroup: '' })
    year(p, '2026-06')
    p.lock('2026-07', bonus)
    expect(list(['30', '54'])).toEqual(['30 01-01..05-31 20000', '54 05-01..05-31 1000'])
  })
  test('in a month with contributions it goes along with the pay', async () => {
    const { p, list } = await case_({}, [['sick', '2026-02-10', '2026-06-20']])
    for (const m of months('2026-01', '2026-12')) p.lock(m, m === '2026-03' ? bonus : [])
    expect(list(['51', '54'])).toEqual(['51 01-01..03-23 11909'])
  })
})

describe('groups and moments with reports of their own', () => {
  test('insured against accidents only (190): the yearly notice names no pay for the pension (GemRS, Anlage 3)', async () => {
    const { p, list } = await case_({ personGroup: '190', contributionGroup: '0000' })
    year(p)
    expect(list(['50'])).toEqual(['50 01-01..12-31 0'])
  })
  test('short-term jobs have a registration and a deregistration, no interruption and no yearly notice (GemRS 2.1.2)', async () => {
    const { p, list } = await case_({ kind: 'shortterm', taxMode: 'flat25', personGroup: '110', contributionGroup: '0000', start: '2026-03-01', end: '2026-12-31' }, [['sick', '2026-05-01', '2026-09-30']])
    months('2026-03', '2026-12').forEach((m) => p.lock(m))
    expect(list().map((l) => l.slice(0, 2))).toEqual(['10', '30'])
  })
  test('40 only while neither beginning nor end is out (§ 28a Abs. 3 SGB IV, § 8 DEÜV)', async () => {
    const job = { start: '2026-03-01', end: '2026-03-31', activityKey: '714012111' } as const
    const open = await case_(job)
    open.p.lock('2026-03')
    expect(open.list()).toEqual(['40 03-01..03-31 4000'])
    const sent = await case_({ ...job, end: null, svNumber: '15070685C108', street: 'Weg 1', zip: '70173', city: 'Stuttgart' })
    sent.list()
    const ten = listNotices(sent.db, sent.p.client).find((n) => n.reason === '10')!
    sent.db.update('payNotices', ten.id, { state: 'submitted', submittedAt: '2026-03-05' })
    changeEmployee(sent.db, sent.p.client.id, sent.p.employeeId, { end: '2026-03-31' }, { validFrom: '2026-03-01' })
    sent.p.lock('2026-03')
    expect(sent.list()).toEqual(['10 03-01', '30 03-01..03-31 4000'])
  })
  test('work on call without work for months: the notice says so and waits', async () => {
    const { db, p, list } = await case_({ payKind: 'hourly', salary: 20_00, week: [0, 0, 0, 0, 0, 0, 0] })
    for (const m of months('2026-01', '2026-12')) p.lock(m, ['2026-04', '2026-05'].includes(m) ? [] : [{ nr: '1010', quantity: 100 }])
    list()
    expect(listNotices(db, p.client).find((n) => n.reason === '50')!.gaps.find((g) => g.startsWith('Abrechnung oder Fehlzeit'))).toContain('April 2026 bis Mai 2026')
    setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'unpaid', start: '2026-04-01', end: '2026-05-31' })
    expect(list(['34', '13', '50']).map((l) => l.replace(/ \d+$/, ''))).toEqual(['34 01-01..04-30', '13 06-01', '50 06-01..12-31'])
    // Nobody misses pay in a prescribed internship without any (§ 5 Abs. 3 SGB VI).
    const intern = await case_({ personGroup: '190', contributionGroup: '0000', salary: 0 })
    year(intern.p)
    expect([intern.list(['50']), listNotices(intern.db, intern.p.client).flatMap((n) => n.gaps).filter((g) => g.startsWith('Abrechnung'))]).toEqual([['50 01-01..12-31 0'], []])
    // Free without pay for a month at most: known, and part of the period.
    const short = await case_({}, [['unpaid', '2026-02-01', '2026-02-28']])
    year(short.p)
    expect([short.list(['34', '50']), listNotices(short.db, short.p.client).flatMap((n) => n.gaps).filter((g) => g.startsWith('Abrechnung'))]).toEqual([['50 01-01..12-31 44000'], []])
  })
})
