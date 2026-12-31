import { beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import type { NoticeDraft } from '../../src/core/payroll/deuev.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { getClient } from '../../src/server/access.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { saveCasualJob } from '../../src/server/modules/payroll/casual.ts'
import { listNotices, refreshNotices } from '../../src/server/modules/payroll/notices.ts'
import { approveRun, lockRun } from '../../src/server/modules/payroll/run.ts'
import { changeEmployee, removeMovement } from '../../src/server/modules/payroll/service.ts'
import type { PayrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))

const bg: PayrollSettings['bg'] = { name: 'VBG', member: '1', pin: '12345', classes: [{ nr: '100', name: 'Hafen', rate: 1 }], caps: [{ year: 2020, amount: 120_000_00 }] }
/** Somebody who works by the job; each job is one day of eight hours for 2,100 unless said otherwise. */
function make(record: Partial<RecordInput> = {}, settings: Partial<PayrollSettings> = {}) {
  const { db, call } = w
  const p = person(db, { record: { kind: 'casual', personGroup: '118', contributionGroup: '3101', salary: 0, start: '2026-01-01', hazardClass: '100', svNumber: '65020488M014', parent: true, ...record }, settings: { since: '2026-01', companyNumber: '12345671', bg, ...settings } })
  addFiscalYear(db, p.client.id, '2027-01-01')
  const { id } = p.client
  return {
    db, call, p, id,
    add: (...days: (string | [string, string, number])[]) => days.map((d) => saveCasualJob(db, id, typeof d === 'string' ? { employeeId: p.employeeId, from: d, to: d, hours: 8, pay: 2_100_00 } : { employeeId: p.employeeId, from: d[0], to: d[1], hours: 8, pay: d[2] })),
    lock: (...months: string[]) => months.forEach((m) => lockRun(db, getClient(db, id), approveRun(db, getClient(db, id), m, { userId: 1 }).id, 1, true)),
    words: (reasons?: string[]) => {
      refreshNotices(db, getClient(db, id))
      return db.all<{ data: string; state: string; cancels: number | null }>("SELECT data, state, cancels FROM payNotices WHERE clientId = ? ORDER BY start, reason, id", [id]).map((r) => ({ ...r, d: JSON.parse(r.data) as NoticeDraft })).filter((r) => (reasons ? reasons.includes(r.d.reason) : r.d.reason !== '92'))
        .map(({ d, state, cancels }) => `${cancels ? 'x' : state === 'replaced' ? '-' : ''}${d.reason} ${d.start}${d.end ? `..${d.end}` : ''}${d.pay === null ? '' : ` ${d.pay}`}`)
    },
    send: () => db.run("UPDATE payNotices SET state = 'submitted', submittedAt = '2026-12-30' WHERE clientId = ? AND state = 'open'", [id]),
  }
}
const on = async (day: string, run: () => Promise<void>) => {
  setSystemTime(new Date(`${day}T10:00:00Z`))
  try { await run() } finally { setSystemTime() }
}

describe('notices of unständig Beschäftigte (Gemeinsames Rundschreiben Meldeverfahren of 17 June 2026, 1.1.2.2)', () => {
  test('by profession: breaks of at most three weeks stay inside one notice of the end', async () => {
    await on('2026-05-10', async () => {
      const c = make()
      c.add('2026-01-07', '2026-01-16', '2026-01-20', '2026-02-06', '2026-02-24', '2026-03-03')
      c.lock('2026-01', '2026-02', '2026-03')
      expect(c.words()).toEqual(['10 2026-01-07', '30 2026-01-07..2026-03-03 12600'])
      // From 6 February to 3 March are 25 days, from 2 to 24 January 22.
      const gap = make()
      gap.add('2026-02-06', '2026-03-03')
      gap.lock('2026-02', '2026-03')
      expect(gap.words()).toEqual(['40 2026-02-06..2026-02-06 2100', '40 2026-03-03..2026-03-03 2100'])
    })
  })
  test('the notice of the end waits until the three weeks are over', async () => {
    const c = make()
    await on('2026-05-05', async () => {
      c.add('2026-04-14')
      c.lock('2026-04')
      expect(c.words()).toEqual(['10 2026-04-14'])
    })
    await on('2026-05-06', async () => expect(c.words()).toEqual(['40 2026-04-14..2026-04-14 2100']))
  })
  test('once the registration is out, the end is reported alone; a job that comes later prolongs it', async () => {
    const c = make()
    await on('2026-04-20', async () => {
      c.add('2026-04-14')
      c.lock('2026-04')
      c.words()
      c.send()
      // Entered for the next month, before that is settled.
      c.add('2026-05-04')
      expect(c.words()).toEqual(['10 2026-04-14'])
    })
    await on('2026-06-10', async () => {
      c.lock('2026-05')
      expect(c.words()).toEqual(['10 2026-04-14', '30 2026-04-14..2026-05-04 4200'])
    })
  })
  test('over the end of the year: a yearly notice and the end in the new year', async () => {
    await on('2027-02-20', async () => {
      const c = make()
      c.add('2026-12-01', '2026-12-20', '2027-01-05')
      c.lock('2026-12', '2027-01')
      expect(c.words()).toEqual(['10 2026-12-01', '50 2026-12-01..2026-12-31 4200', '30 2027-01-01..2027-01-05 2100'])
      expect(c.words(['92'])).toEqual(['92 2026-01-01..2026-12-31 4200'])
    })
  })
  test('not by profession, and short-term: each job on its own', async () => {
    await on('2026-05-10', async () => {
      const c = make({ personGroup: '117', contributionGroup: '3111' })
      c.add(['2026-03-03', '2026-03-04', 2_400_00], '2026-03-10')
      c.lock('2026-03')
      expect(c.words()).toEqual(['40 2026-03-03..2026-03-04 2400', '40 2026-03-10..2026-03-10 2100'])
      changeEmployee(c.db, c.id, c.p.employeeId, { personGroup: '110', contributionGroup: '0000', healthCover: 'statutory' }, { validFrom: '2026-04-01' })
      c.add(['2026-04-08', '2026-04-08', 300_00])
      c.lock('2026-04')
      expect(c.words().at(-1)).toBe('40 2026-04-08..2026-04-08 0')
    })
  })
  test('pay up to the ceiling of the month, and only once for all its jobs (DBME096, DBME216)', async () => {
    await on('2026-05-10', async () => {
      const c = make({ personGroup: '117', contributionGroup: '3111' })
      c.add(['2026-03-03', '2026-03-04', 6_000_00], ['2026-03-10', '2026-03-10', 9_000_00])
      c.lock('2026-03')
      expect(c.words()).toEqual(['40 2026-03-03..2026-03-04 3509', '40 2026-03-10..2026-03-10 4941'])
    })
  })
  test('another insurer between two jobs ends the row', async () => {
    await on('2026-05-10', async () => {
      const c = make()
      c.add('2026-03-03', '2026-03-17')
      changeEmployee(c.db, c.id, c.p.employeeId, { insurer: '15027365' }, { validFrom: '2026-03-10' })
      c.lock('2026-03')
      expect(c.words()).toEqual(['40 2026-03-03..2026-03-03 2100', '40 2026-03-17..2026-03-17 2100'])
    })
  })
  test('a job entered late for a closed month cancels the notice that is out (1.2.8)', async () => {
    await on('2026-05-20', async () => {
      const c = make()
      c.add('2026-03-03')
      c.lock('2026-03')
      expect(c.words()).toEqual(['40 2026-03-03..2026-03-03 2100'])
      c.send()
      c.add('2026-03-12')
      c.lock('2026-04')
      expect(c.words()).toEqual(['-40 2026-03-03..2026-03-03 2100', 'x40 2026-03-03..2026-03-03 2100', '40 2026-03-03..2026-03-12 4200'])
    })
  })
  test('the Sofortmeldung comes with every job and goes with it (§ 28a Abs. 4 SGB IV)', async () => {
    await on('2026-03-02', async () => {
      const c = make({}, { instantReport: true })
      const [, second] = c.add('2026-03-03', '2026-03-10')
      expect(c.words(['20'])).toEqual(['20 2026-03-03', '20 2026-03-10'])
      removeMovement(c.db, c.id, { id: second! })
      expect(c.words(['20'])).toEqual(['20 2026-03-03'])
    })
  })
  test('GKV-Monatsmeldung: the days worked, the pay up to the ceiling of the whole month (meeting of the insurers of 19 June 2019, no. 8)', async () => {
    await on('2026-05-10', async () => {
      for (const [personGroup, contributionGroup, expected] of [['118', '3101', [['2026-03-03', '2026-03-17', 3, 5_812_50, 7_000_00, 0]]], ['117', '3111', []]] as const) {
        const c = make({ personGroup, contributionGroup })
        c.add(['2026-03-03', '2026-03-04', 4_900_00], ['2026-03-17', '2026-03-17', 2_100_00])
        c.lock('2026-03')
        await c.call('payroll.saveRequest', { clientId: c.id, employeeId: c.p.employeeId, kind: 'multi', start: '2026-03-01', end: '2026-03-31', data: { asked: '2026-05-01' } })
        refreshNotices(c.db, getClient(c.db, c.id))
        const list = c.db.all<{ data: string }>("SELECT data FROM payNotices WHERE clientId = ? AND reason = '58'", [c.id]).map((r) => JSON.parse(r.data) as NoticeDraft)
        expect(list.map((d) => [d.start, d.end, d.month!.days, d.month!.health, d.month!.pension, d.month!.unemployment])).toEqual(expected.map((x) => [...x]))
      }
    })
  })
  test('months without a job are settled too; nothing is missing in the notices, and hours and pay reach the accident insurance (§ 28a Abs. 2a SGB IV)', async () => {
    await on('2027-01-20', async () => {
      const c = make({ activityKey: '513123421', street: 'Kai 1', zip: '20457', city: 'Hamburg', birthPlace: 'Hamburg' })
      c.add('2026-05-05', '2026-12-08')
      c.lock('2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12')
      refreshNotices(c.db, getClient(c.db, c.id))
      const list = listNotices(c.db, getClient(c.db, c.id))
      expect(list.map((n) => [n.reason, n.gaps])).toEqual([['40', []], ['40', []], ['92', []]])
      const yearly = c.db.value<string>("SELECT data FROM payNotices WHERE clientId = ? AND reason = '92'", [c.id])!
      expect(JSON.parse(yearly)).toMatchObject({ hours: 16, pay: 4200 })
    })
  })
})
