/** Notices beyond the periods of pay: parental leave, insolvency, transfer, change of program, corrections. Paragraphs of the DEÜV and the Gemeinsame Rundschreiben Meldeverfahren (GemRS); sums by hand from 4,000 euros a month. */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { AbsenceKind, EmployeeRecord } from '../../src/core/payroll/record.ts'
import { getClient } from '../../src/server/access.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { addFirmEvent, removeFirmEvent } from '../../src/server/modules/payroll/firmEvents.ts'
import { decideReview, listNotices, noticeReviews, noticeRows, refreshNotices, submitNotice } from '../../src/server/modules/payroll/notices.ts'
import { approveRun, lockRun, storedRun } from '../../src/server/modules/payroll/run.ts'
import { changeEmployee, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { type PayrollSettings, payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

const months = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `2026-${String(from + i).padStart(2, '0')}`)
const complete = { hazardClass: '100', street: 'Weg 1', zip: '70173', city: 'Stuttgart', activityKey: '71401', birthPlace: 'Ulm', svNumber: '15070685C108' } as const
let w: World
beforeAll(async () => void (w = await world()))
async function make(o: { record?: Partial<EmployeeRecord>; away?: [AbsenceKind, string, string][]; settings?: Partial<PayrollSettings> } = {}) {
  const { db } = w
  const p = person(db, { record: { ...complete, ...o.record }, settings: { since: '2026-01', companyNumber: '12345671', bg: { name: 'VBG', member: '1', pin: '12345', classes: [{ nr: '100', name: 'Büro', rate: 1 }] }, ...o.settings } })
  addFiscalYear(db, p.client.id, '2027-01-01')
  for (const [kind, start, end] of o.away ?? []) setAbsence(db, p.client.id, { employeeId: p.employeeId, kind, start, end })
  const client = () => getClient(db, p.client.id)
  const rows = () => {
    refreshNotices(db, client())
    return listNotices(db, client()).toSorted((a, b) => a.start.localeCompare(b.start) || a.reason.localeCompare(b.reason) || a.id - b.id)
  }
  const data = (id: number) => JSON.parse(db.value<string>('SELECT data FROM payNotices WHERE id = ?', [id])!)
  const list = (...reasons: string[]) => rows().filter((n) => !reasons.length || reasons.includes(n.reason)).map((n) => { const d = data(n.id); return `${n.cancels ? 'x' : ''}${d.reason} ${d.start.slice(5)}${d.end ? `..${d.end.slice(5)}` : ''}${d.pay === null ? '' : ` ${d.pay}`}` })
  const send = (reason: string) => submitNotice(db, client(), rows().find((n) => n.reason === reason && n.state === 'open')!.id, { ticket: 'T', date: '2026-12-30', userId: 1 })
  const change = (record: Partial<EmployeeRecord>, validFrom = '2026-01-01') => changeEmployee(db, p.client.id, p.employeeId, record, { validFrom })
  return { ...p, db, client, rows, data, list, send, change, year: (from = 1, to = 12) => months(from, to).forEach((m) => p.lock(m)) }
}

describe('parental leave (§ 28a Abs. 1 SGB IV, GemRS 1.1.14)', () => {
  test('beginning and end for members of the statutory insurance, not for private and marginal jobs', async () => {
    const leave: [AbsenceKind, string, string][] = [['parental', '2026-02-10', '2026-11-30']]
    expect((await make({ away: leave })).list('17', '37')).toEqual(['17 02-10', '37 11-30'])
    expect((await make({ away: leave, record: { contributionGroup: '0110' } })).list('17', '37')).toEqual([])
    expect((await make({ away: leave, record: { kind: 'minijob', personGroup: '109', contributionGroup: '6500', salary: 500_00, taxMode: 'flat2' } })).list('17', '37')).toEqual([])
  })
  test('less than a calendar month counts only for voluntary members', async () => {
    const leave: [AbsenceKind, string, string][] = [['parental', '2026-02-10', '2026-02-25']]
    expect((await make({ away: leave })).list('17', '37')).toEqual([])
    expect((await make({ away: leave, record: { contributionGroup: '9111', salary: 7_000_00 } })).list('17', '37')).toEqual(['17 02-10', '37 02-25'])
  })
  test('a new insurer hears of it from its first day', async () => {
    const c = await make({ away: [['parental', '2026-02-10', '2026-11-30']] })
    c.change({ insurer: '15027365' }, '2026-06-01')
    expect(c.list('17', '37')).toEqual(['17 02-10', '17 06-01', '37 11-30'])
    expect(c.data(c.rows().find((n) => n.reason === '37')!.id)).toMatchObject({ insurer: '15027365', leaveFrom: '2026-06-01' })
  })
})

test('part-time work for the same employer ends the parental leave the day before, afterwards it begins anew', async () => {
  const c = await make({})
  const leave = (start: string, end: string, data = {}) => w.call('hr.addAbsence', { clientId: c.client().id, employeeId: c.employeeId, kind: 'parental', start, end, data })
  await leave('2026-02-10', '2026-05-31')
  await leave('2026-06-01', '2026-08-31', { partTime: true })
  await leave('2026-09-01', '2026-11-30')
  expect(c.list('17', '37')).toEqual(['17 02-10', '37 05-31', '17 09-01', '37 11-30'])
})

describe('insolvency (GemRS 1.1.7 and Anlage 3, I.6)', () => {
  test('who goes on working: 33 up to the day before, 13 from the day on, the yearly accident report at once', async () => {
    const c = await make({ settings: { events: [{ kind: 'insolvency', day: '2026-05-01' }] } })
    c.year(1, 5)
    expect(c.list()).toEqual(['33 01-01..04-30 16000', '92 01-01..12-31 16000', '13 05-01'])
    expect(c.rows().find((n) => n.reason === '92')!.due).toBe('2026-06-12')
    c.year(6, 12)
    expect(c.list('50', '92')).toEqual(['92 01-01..12-31 48000', '50 05-01..12-31 32000'])
  })
  test('the insolvency levy ends the day before the opening (§ 358 SGB III), and is back when the entry was a mistake', async () => {
    const c = await make()
    c.lock('2026-05')
    addFirmEvent(c.db, c.client(), { kind: 'insolvency', day: '2026-06-14' }, 1)
    const levy = (month: string, entered: Parameters<typeof c.lock>[1] = []) => c.lock(month, entered).slip.sv.lines.filter((l) => l.branch === 'insolvenzgeld').map((l) => [l.basis, l.gesamt])
    // 4,000 × 13/30; one-time pay comes with the wages after the opening. 0.15 percent.
    expect(levy('2026-06', [{ nr: '2030', amount: 1_000_00 }])).toEqual([[1_733_33, 2_60]])
    expect(levy('2026-07')).toEqual([])
    // Entered by mistake: the next run charges both months.
    removeFirmEvent(c.db, c.client(), 'insolvency')
    expect(levy('2026-08')).toEqual([[5_000_00, 7_50]])
    expect(payrollSettings(c.client()).insolvency).toBe(true)
  })
  test('the base of the month of the opening is the pay the notice 33 names, in a short and in a long month', async () => {
    for (const [day, base, levy, sum] of [
      // 4,000 × 14/28 and × 30/31, at 0.15 percent; the notice adds the months before, in euros.
      ['2026-02-15', 2_000_00, 3_00, 6000], ['2026-03-31', 3_870_97, 5_81, 11871],
    ] as const) {
      const c = await make()
      addFirmEvent(c.db, c.client(), { kind: 'insolvency', day }, 1)
      c.year(1, Number(day.slice(5, 7)) - 1)
      expect(c.lock(day.slice(0, 7)).slip.sv.lines.filter((l) => l.branch === 'insolvenzgeld').map((l) => [l.basis, l.gesamt])).toEqual([[base, levy]])
      expect(c.list('33').map((t) => Number(t.split(' ')[2]))).toEqual([sum])
    }
  })
  test('unpaid leave after the opening: all pay was earned before it', async () => {
    const c = await make({ away: [['unpaid', '2026-06-15', '2026-07-05']] })
    addFirmEvent(c.db, c.client(), { kind: 'insolvency', day: '2026-06-15' }, 1)
    const { slip } = c.lock('2026-06')
    expect(slip.sv.lines.find((l) => l.branch === 'insolvenzgeld')!.basis).toBe(slip.sv.regular)
  })
  test('entered after the month was closed, the levy of the days since comes back', async () => {
    const c = await make()
    c.lock('2026-06')
    c.lock('2026-07')
    addFirmEvent(c.db, c.client(), { kind: 'insolvency', day: '2026-06-14' }, 1)
    const run = approveRun(c.db, c.client(), '2026-08')
    expect(storedRun(c.db, run).map((r) => [r.month, r.slip.sv.lines.find((l) => l.branch === 'insolvenzgeld')?.gesamt ?? 0])).toEqual([['2026-06', 2_60], ['2026-07', 0], ['2026-08', 0]])
  })
  test('who is released: 71 up to the day before, 72 at the end', async () => {
    const c = await make({ record: { end: '2026-07-31' }, settings: { events: [{ kind: 'insolvency', day: '2026-05-01' }] }, away: [['released', '2026-05-01', '2026-07-31']] })
    c.year(1, 7)
    expect(c.list('33', '13', '71', '72', '30')).toEqual(['71 01-01..04-30 16000', '72 05-01..07-31 12000'])
  })
  test('nothing to divide while a fund pays: the interruption is reported already', async () => {
    // Six weeks of pay until 11 April.
    const ill: [AbsenceKind, string, string][] = [['sick', '2026-03-01', '2026-07-31']]
    const settings: Partial<PayrollSettings> = { events: [{ kind: 'insolvency', day: '2026-06-10' }] }
    const back = await make({ settings, away: ill })
    back.year()
    expect(back.list('33', '13', '51', '50').map((t) => t.split(' ').slice(0, 2).join(' '))).toEqual(['51 01-01..04-11', '50 08-01..12-31'])
    const released = await make({ record: { end: '2026-08-31' }, settings, away: [...ill, ['released', '2026-08-01', '2026-08-31']] })
    released.year(1, 8)
    expect(released.list('33', '13', '51', '71', '72').map((t) => t.split(' ').slice(0, 2).join(' '))).toEqual(['51 01-01..04-11', '72 08-01..08-31'])
  })
})

test('transfer of the business: 30 on the day before; unpaid days before it end with 34 (§ 613a BGB, § 7 Abs. 3 SGB IV)', async () => {
  const c = await make()
  addFirmEvent(c.db, c.client(), { kind: 'transfer', day: '2026-07-01' }, 1)
  c.year(1, 6)
  expect(c.list()).toEqual(['30 01-01..06-30 24000', '92 01-01..12-31 24000'])
  const idle = await make({ away: [['unpaid', '2026-06-20', '2026-07-31']] })
  addFirmEvent(idle.db, idle.client(), { kind: 'transfer', day: '2026-07-01' }, 1)
  idle.year(1, 6)
  expect(idle.list('30', '34').map((t) => t.split(' ')[0])).toEqual(['34'])
})

describe('change of the program in the year', () => {
  const carry = (c: Awaited<ReturnType<typeof make>>, more: object) => c.db.run('INSERT INTO payCarry (employeeId, clientId, year, data) VALUES (?, ?, 2026, ?)', [c.employeeId, c.client().id, JSON.stringify({ svDays: 180, taxRegular: 0, taxOnce: 0, counted: { kv: 0, pv: 0, rvAlv: 0 }, lines: {}, ...more })])
  test('what the old one has not reported goes into the first report made here', async () => {
    const c = await make({ settings: { since: '2026-07' } })
    carry(c, { report: { from: '2026-01-01', pay: 24_000_00, pension: null }, accident: { pay: 24_600_00, hours: 980 } })
    c.year(7)
    expect(c.list()).toEqual(['50 01-01..12-31 48000', '92 01-01..12-31 48600'])
    expect(c.rows().flatMap((n) => n.gaps)).toEqual([])
    // Reported up to 31 March by the old one, with a change of the insurer.
    const part = await make({ settings: { since: '2026-07' } })
    carry(part, { report: { from: '2026-04-01', pay: 12_000_00, pension: null } })
    part.year(7)
    expect(part.list('50')).toEqual(['50 04-01..12-31 36000'])
  })
  test('without these figures it says so instead of reporting half a year', async () => {
    const c = await make({ settings: { since: '2026-07' } })
    c.year(7)
    expect(c.rows().map((n) => n.gaps)).toEqual([
      ['Noch nicht gemeldetes Entgelt aus dem früheren Lohnprogramm, Januar 2026 bis Juni 2026 (beim Mitarbeiter unter „Vortrag“)'],
      ['Entgelt für die Unfallversicherung aus dem früheren Lohnprogramm, Januar 2026 bis Juni 2026 (beim Mitarbeiter unter „Vortrag“)'],
    ])
    expect(() => c.send('50')).toThrow('Es fehlt noch')
  })
})

test('insurers that have merged: the members go along without notices', async () => {
  // BKK Voralb is part of mkk since 1 January 2026.
  const c = await make({ record: { insurer: '97352653' } })
  c.change({ insurer: '87954699' })
  expect(c.list('11', '31')).toEqual([])
  c.change({ insurer: '15027365' }, '2026-06-01')
  c.year(1, 6)
  expect(c.list('11', '31')).toEqual(['31 01-01..05-31 20000', '11 06-01'])
})

describe('directors of a GmbH (§ 7a Abs. 1 SGB IV)', () => {
  test('the registration waits for whether they hold shares', async () => {
    const c = await make({ record: { kind: 'director', start: '2026-03-01', salary: 5_000_00 } })
    const gaps = () => c.rows().find((n) => n.reason === '10')!.gaps
    expect(gaps()).toEqual(['Ist der Geschäftsführer an der GmbH beteiligt? (Mitarbeiter, Sozialversicherung)'])
    c.change({ shareholder: true }, '2026-03-01')
    expect(gaps()).toEqual([])
  })
})

describe('after a notice has gone out (GemRS 1.2.8)', () => {
  test('a new address needs no cancellation and goes along with the next notice', async () => {
    const c = await make({ record: { start: '2026-03-01' } })
    c.send('10')
    c.change({ street: 'Neue Gasse 9' }, '2026-12-01')
    expect(c.rows().filter((n) => n.cancels)).toEqual([])
    c.year(3)
    const next = noticeRows(c.db, c.client()).find((n) => n.row.reason === '50')!
    expect([next.draft.address, next.record.street]).toEqual([true, 'Neue Gasse 9'])
  })
  test('the cancellation repeats what was sent, the new notice says what holds now', async () => {
    const c = await make({ record: { start: '2026-03-01' } })
    c.send('10')
    c.change({ activityKey: '71402' }, '2026-03-01')
    const [old, back, now] = noticeRowsOf(c)
    expect([old!.row.state, back!.row.cancels, now!.row.state]).toEqual(['replaced', old!.row.id, 'open'])
    expect([old!.record.activityKey, back!.record.activityKey, now!.record.activityKey]).toEqual(['71401', '71401', '71402'])
  })
  test('a program that works it out differently only asks; new data correct it by themselves', async () => {
    const c = await make()
    c.year()
    c.send('50')
    const row = c.db.one<{ id: number; data: string }>("SELECT id, data FROM payNotices WHERE reason = '50' AND clientId = ?", [c.client().id])!
    // As if an earlier version had reported 47,000.
    c.db.update('payNotices', row.id, { data: JSON.stringify({ ...JSON.parse(row.data), pay: 47_000 }), source: '' })
    expect(c.list('50')).toEqual(['50 01-01..12-31 47000'])
    const [ask] = noticeReviews(c.db, c.client())
    expect(ask).toMatchObject({ ids: [row.id], name: 'Kim Muster' })
    expect([ask!.sent[0], ask!.now[0]].map((t) => t!.match(/[\d.]+ EUR/)?.[0])).toEqual(['47000 EUR', '48000 EUR'])
    decideReview(c.db, c.client(), [row.id], false)
    expect(noticeReviews(c.db, c.client())).toEqual([])
    expect(c.list('50')).toEqual(['50 01-01..12-31 47000'])
    // Pay of December was wrong: this is new data.
    c.change({ salary: 4_500_00 }, '2026-12-01')
    lockRun(c.db, c.client(), approveRun(c.db, c.client(), '2027-01', { userId: 1 }).id, 1, true)
    expect(c.list('50')).toEqual(['50 01-01..12-31 47000', 'x50 01-01..12-31 47000', '50 01-01..12-31 48500'])
  })
  test('a change on 1 January turns the yearly notice that is out into a deregistration', async () => {
    const c = await make()
    c.year()
    c.send('50')
    c.change({ contributionGroup: '1121' }, '2027-01-01')
    expect(c.list('50', '32', '12')).toEqual(['32 01-01..12-31 48000', '50 01-01..12-31 48000', 'x50 01-01..12-31 48000', '12 01-01'])
    expect(noticeReviews(c.db, c.client())).toEqual([])
  })
  test('chosen to correct: cancellation and new notice', async () => {
    const c = await make()
    c.year()
    c.send('50')
    const row = c.db.one<{ id: number; data: string }>("SELECT id, data FROM payNotices WHERE reason = '50' AND clientId = ?", [c.client().id])!
    c.db.update('payNotices', row.id, { data: JSON.stringify({ ...JSON.parse(row.data), pay: 47_000 }), source: '' })
    c.rows()
    decideReview(c.db, c.client(), [row.id], true)
    expect(c.list('50')).toEqual(['50 01-01..12-31 47000', 'x50 01-01..12-31 47000', '50 01-01..12-31 48000'])
    expect(() => decideReview(c.db, c.client(), [row.id], true)).toThrow('hat sich inzwischen etwas geändert')
  })
})
const noticeRowsOf = (c: Awaited<ReturnType<typeof make>>) => (c.rows(), noticeRows(c.db, c.client()).filter((n) => n.row.reason === '10').sort((a, b) => a.row.id - b.row.id))

test('the Sofortmeldung is there as soon as the person is entered (§ 28a Abs. 4 SGB IV)', async () => {
  const c = await make({ settings: { instantReport: true } })
  const { id } = await w.call('payroll.createPerson', { clientId: c.client().id, record: { firstName: 'Ida', lastName: 'Sofort', birthDate: '1990-01-01', start: '2027-01-04', salary: 3_000_00, taxClass: 1, insurer: '67450665' } })
  expect(listNotices(c.db, c.client()).filter((n) => n.employeeId === id).filter((n) => n.reason === '20').map((n) => n.due)).toEqual(['2027-01-04'])
})
