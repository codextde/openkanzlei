import { describe, expect, test } from 'bun:test'
import type { NoticeDraft } from '../../src/core/payroll/deuev.ts'
import { newPensionPart } from '../../src/core/payroll/pensionKinds.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { getClient } from '../../src/server/access.ts'
import { addFiscalYear, saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { accidentProofs } from '../../src/server/modules/payroll/accidentProof.ts'
import { contentOf, proofRows, refreshProofs } from '../../src/server/modules/payroll/accidentLog.ts'
import { decideReview, listNotices, noticeReviews, noticeRows, refreshNotices } from '../../src/server/modules/payroll/notices.ts'
import { changeEmployee, createEmployee, employee, recalcFrom, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { type PayrollSettings, payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { svItems } from '../../src/server/modules/payroll/svFiles.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

const next = (m: string) => (m.endsWith('-12') ? `${Number(m.slice(0, 4)) + 1}-01` : `${m.slice(0, 5)}${String(Number(m.slice(5)) + 1).padStart(2, '0')}`)
const months = (from: string, to: string): string[] => (from > to ? [] : [from, ...months(next(from), to)])
const bg: PayrollSettings['bg'] = { name: 'VBG', member: '1', pin: '12345', classes: [{ nr: '100', name: 'Büro', rate: 1 }], caps: [{ year: 2020, amount: 120_000_00 }] }
const number = '65020488M014'
const second = { firstName: 'Kim', lastName: 'Muster', birthDate: '1988-04-02', svNumber: number, taxClass: 1, insurer: '67450665', sex: 'x', hazardClass: '100' } as const
const owner = { kind: 'owner', personGroup: '', contributionGroup: '0000' } as const

/** One employee with 4,000 a month since 2024, and what the notices say about everybody. */
async function make(record: Partial<RecordInput> = {}) {
  const { db } = await world()
  const p = person(db, { record: { hazardClass: '100', svNumber: number, ...record }, settings: { since: '2026-01', companyNumber: '12345671', bg } })
  addFiscalYear(db, p.client.id, '2027-01-01')
  const { id } = p.client
  const drafts = (reasons?: string[]) => {
    refreshNotices(db, getClient(db, id))
    return db.all<{ id: number; employeeId: number; cancels: number | null; state: string; due: string; data: string }>('SELECT id, employeeId, cancels, state, due, data FROM payNotices WHERE clientId = ? ORDER BY start, reason, id', [id])
      .map((r) => ({ ...r, d: JSON.parse(r.data) as NoticeDraft })).filter((r) => !reasons || reasons.includes(r.d.reason))
  }
  const words = (reasons?: string[]) => drafts(reasons).map(({ cancels, state, d }) => `${cancels ? 'x' : state === 'replaced' ? '-' : ''}${d.reason} ${d.start}${d.end ? `..${d.end.slice(5)}` : ''}${d.pay === null ? '' : ` ${d.pay}`}`)
  const send = () => db.run("UPDATE payNotices SET state = 'submitted', submittedAt = '2027-02-10' WHERE clientId = ? AND state = 'open'", [id])
  return {
    db, p, id, drafts, words, send, client: () => getClient(db, id),
    add: (more: Partial<RecordInput>) => createEmployee(db, id, { ...second, start: '2026-01-01', salary: 4_000_00, ...more }),
    change: (patch: Partial<RecordInput>, validFrom: string) => changeEmployee(db, id, p.employeeId, patch as Parameters<typeof changeEmployee>[3], { validFrom }),
    lock: (from: string, to: string) => months(from, to).forEach((m) => p.lock(m)),
    proof: () => { const [a] = accidentProofs(db, getClient(db, id), 2026); return { people: a!.people.length, pay: a!.rows.reduce((n, r) => n + r.pay, 0) / 100, others: a!.others.length } },
  }
}
const companyPension = (amount: number) => ({ kind: 'companyPension', personGroup: '', contributionGroup: '0000', salary: 0, pension: { cover: 'compulsory', list: [{ ...newPensionPart('2026-07-01', 'A1'), amount }] } }) as Partial<RecordInput>

describe('one accident report for a person and a year, from the times with accident insurance (§ 28a Abs. 2a SGB IV, § 153 SGB VII)', () => {
  test('a later record without accident insurance does not swallow it', async () => {
    for (const later of [{ ...owner, salary: 5_000_00 }, companyPension(300_00)]) {
      const c = await make({ end: '2026-06-30' })
      c.add({ start: '2026-07-01', ...later })
      c.lock('2026-01', '2026-12')
      expect(c.words(['92'])).toEqual(['92 2026-01-01..12-31 24000'])
      expect(c.drafts(['92'])[0]!.employeeId).toBe(c.p.employeeId)
    }
  })
  test('a company pension is no pay for work (§ 14 SGB IV)', async () => {
    const c = await make({ end: '2026-06-30' })
    c.add({ start: '2026-07-01', ...companyPension(1_000_00) })
    const mini = c.add({ start: '2026-09-01', kind: 'minijob', personGroup: '109', contributionGroup: '6500', salary: 500_00, taxMode: 'flat2' })
    c.lock('2026-01', '2026-12')
    // 6 x 4,000 and 4 x 500.
    expect(c.words(['92'])).toEqual(['92 2026-01-01..12-31 26000'])
    expect(c.drafts(['92'])[0]!.employeeId).toBe(mini)
    expect(c.proof()).toMatchObject({ people: 1, pay: 26_000 })
  })
  test('the record itself turns into a company pension or into that of an owner in July', async () => {
    for (const later of [companyPension(300_00), owner]) {
      const c = await make()
      c.change(later, '2026-07-01')
      c.lock('2026-01', '2026-12')
      expect(c.words(['92'])).toEqual(['92 2026-01-01..12-31 24000'])
      // The group of the last day with insurance.
      expect(c.drafts(['92'])[0]!.d).toMatchObject({ personGroup: '101', contributionGroup: '1111' })
    }
  })
  test('none for a year after the last day of work, but one with 0 for a year of parental leave', async () => {
    const c = await make()
    c.lock('2026-01', '2027-01')
    c.change({ end: '2026-11-30' }, '2026-11-30')
    expect(c.words(['92'])).toEqual(['92 2026-01-01..12-31 44000'])
    c.p.lock('2027-02')
    expect(c.words(['92'])).toEqual(['92 2026-01-01..12-31 44000'])
    const away = await make()
    setAbsence(away.db, away.id, { employeeId: away.p.employeeId, kind: 'parental', start: '2025-11-10', end: '2027-03-31' })
    away.lock('2026-01', '2026-12')
    expect(away.words(['92'])).toEqual(['92 2026-01-01..12-31 0'])
  })
  test('the insurance number in only one of two records: name and birth date tell that it is one person', async () => {
    const c = await make({ salary: 9_000_00, svNumber: null })
    c.add({ salary: 5_000_00 })
    c.lock('2026-01', '2026-12')
    // 168,000 up to the yearly limit of 120,000.
    expect(c.words(['92'])).toEqual(['92 2026-01-01..12-31 120000'])
    expect(c.proof()).toMatchObject({ people: 1, pay: 120_000 })
  })
  test('hours without public holidays, as in the Lohnnachweis', async () => {
    const c = await make()
    c.lock('2026-01', '2026-12')
    const [proof] = accidentProofs(c.db, c.client(), 2026)
    expect(c.drafts(['92'])[0]!.d.hours).toBe(proof!.rows[0]!.hours)
  })
})

describe('Lohnnachweis: insurance is judged by the month (§ 165 SGB VII)', () => {
  test('who loses it during the year counts with the time before', async () => {
    for (const later of [owner, companyPension(300_00)]) {
      const c = await make()
      c.add({ firstName: 'Toni', lastName: 'Zwei', birthDate: '1985-06-07', svNumber: '15070685C108' })
      c.change(later, '2026-07-01')
      c.lock('2026-01', '2026-12')
      expect(c.proof()).toEqual({ people: 2, pay: 72_000, others: 0 })
      // 252 working days without holidays in the year, 121 until June, and 8 hours each.
      expect(accidentProofs(c.db, c.client(), 2026)[0]!.rows[0]!.hours).toBe(2_016 + 968)
    }
  })
  test('the only one: query and Lohnnachweis up to the last day with insurance', async () => {
    const c = await make()
    c.change(owner, '2026-07-01')
    c.lock('2026-01', '2026-12')
    refreshProofs(c.db, c.client())
    const rows = proofRows(c.db, c.id)
    expect(rows.map((r) => r.kind).sort()).toEqual(['proof', 'query'])
    const proof = contentOf(rows.find((r) => r.kind === 'proof')!)
    expect([proof.from, proof.to, proof.people, proof.rows[0]!.pay]).toEqual(['2026-01-01', '2026-06-30', 1, 24_000_00])
  })
})

describe('an exit holds from the last day of work, however late it is entered (§ 28a Abs. 1 SGB IV)', () => {
  test('the yearly notice is withdrawn and the end reported', async () => {
    const c = await make()
    c.lock('2026-01', '2027-01')
    c.words()
    c.send()
    c.change({ end: '2026-12-31', endReason: 'employee' }, '2027-02-01')
    expect(c.words(['50', '30'])).toEqual(['30 2026-01-01..12-31 48000', '-50 2026-01-01..12-31 48000', 'x50 2026-01-01..12-31 48000'])
    expect(noticeReviews(c.db, c.client())).toEqual([])
    // January was paid without a job.
    c.p.lock('2027-02')
    expect(c.db.value("SELECT json_extract(data, '$.gross') FROM payslips WHERE employeeId = ? AND month = '2027-01' ORDER BY id DESC LIMIT 1", [c.p.employeeId])).toBe(0)
  })
  test('the last entry counts, an earlier day and an exit that is taken back as well', async () => {
    const c = await make()
    const end = (day: string) => employee(c.db, c.id, c.p.employeeId, day).end
    c.change({ end: '2026-12-31' }, '2027-02-01')
    c.change({ end: '2026-11-30' }, '2027-02-01')
    expect([end('2026-11-30'), end('2026-12-31'), end('2027-02-01')]).toEqual(['2026-11-30', '2026-11-30', '2026-11-30'])
    c.change({ end: null }, '2027-02-01')
    expect([end('2026-11-30'), end('2026-12-31'), end('2027-02-01')]).toEqual([null, null, null])
    // Pay keeps the day it is entered for.
    c.change({ end: '2026-10-31', salary: 5_000_00 }, '2027-02-01')
    expect(employee(c.db, c.id, c.p.employeeId, '2026-12-31')).toMatchObject({ end: '2026-10-31', salary: 4_000_00 })
  })
})

describe('corrections (§ 14 DEÜV)', () => {
  /** The year is reported, then 1,000 more a month from October are entered and paid. */
  async function raised() {
    const c = await make()
    c.lock('2026-01', '2027-01')
    c.words()
    c.send()
    c.change({ salary: 5_000_00 }, '2026-10-01')
    c.p.lock('2027-02')
    return c
  }
  test('every cancellation has an id of its own, also those of one moment', async () => {
    const c = await raised()
    expect(c.drafts().filter((r) => r.cancels)).toHaveLength(2)
    c.db.run("UPDATE payNotices SET createdAt = '2027-03-01T08:00:00.000Z' WHERE clientId = ? AND cancels IS NOT NULL", [c.id])
    const ids = svItems(c.db, c.client(), '2027-02', '2027-03-01T10:00:00').filter((i) => i.about.what === 'notice').map((i) => i.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
  test('cancellations come first, the latest report before the earlier one; the new day to hand it in stays', async () => {
    const c = await raised()
    refreshNotices(c.db, c.client())
    const open = () => listNotices(c.db, c.client()).filter((n) => n.state === 'open')
    expect(open().map((n) => `${n.cancels ? 'x' : ''}${n.reason}`)).toEqual(['x92', 'x50', '92', '50'])
    const due = open().map((n) => n.due)
    refreshNotices(c.db, c.client())
    refreshNotices(c.db, c.client())
    expect(open().map((n) => n.due)).toEqual(due)
    expect(new Set(due).size).toBe(1)
  })
})

describe('what waits before it can go out', () => {
  test('pay that the next run corrects (late sick note, § 9 Abs. 1 DEÜV)', async () => {
    const c = await make()
    c.lock('2026-01', '2027-01')
    setAbsence(c.db, c.id, { employeeId: c.p.employeeId, kind: 'sick', start: '2026-10-01', end: '2026-12-31' })
    const gaps = () => { refreshNotices(c.db, c.client()); return noticeRows(c.db, c.client(), true).filter((n) => n.row.reason === '51').map((n) => [n.draft.pay, n.gaps.filter((g) => g.startsWith('Nachberechnung'))]) }
    expect(gaps()[0]![1]).toEqual(['Nachberechnung für November 2026: Sie kommt mit der nächsten Abrechnung'])
    c.p.lock('2027-02')
    // Six weeks from 1 October: ten months, and 8 of 21 working days of November.
    expect(gaps()).toEqual([[41_524, []]])
  })
  test('an exit that changes no pay does not wait', async () => {
    const c = await make()
    c.lock('2026-01', '2026-12')
    c.change({ end: '2026-12-31', endReason: 'employee' }, '2027-01-01')
    c.words()
    expect(noticeRows(c.db, c.client(), true).filter((n) => ['30', '92'].includes(n.row.reason)).flatMap((n) => n.gaps.filter((g) => g.startsWith('Nachberechnung')))).toEqual([])
  })
  test('nor do months without a job', async () => {
    const c = await make({ end: '2026-06-30' })
    c.add({ firstName: 'Toni', lastName: 'Zwei', birthDate: '1985-06-07', svNumber: '15070685C108' })
    c.lock('2026-01', '2026-12')
    recalcFrom(c.db, c.id, c.p.employeeId, '2026-01-01', 'Stammdaten geändert')
    c.words()
    expect(noticeRows(c.db, c.client(), true).flatMap((n) => n.gaps.filter((g) => g.startsWith('Nachberechnung')))).toEqual([])
  })
  test('without an insurance number only registrations (§ 28a Abs. 3 SGB IV)', async () => {
    const c = await make({ svNumber: null, start: '2026-02-01', birthPlace: 'Ulm' })
    c.lock('2026-02', '2026-12')
    refreshNotices(c.db, c.client())
    expect(noticeRows(c.db, c.client(), true).map((n) => [n.row.reason, n.gaps.filter((g) => g.startsWith('Versicherungsnummer'))])).toEqual([['10', []], ['50', ['Versicherungsnummer']], ['92', ['Versicherungsnummer']]])
  })
})

describe('after an update from 0.2.0', () => {
  test('a month that is not split yet has to be calculated again first', async () => {
    const c = await make({ kind: 'trainee', personGroup: '102', salary: 1_100_00 })
    c.change({ kind: 'employee', personGroup: '101', salary: 3_000_00 }, '2026-07-10')
    c.lock('2026-01', '2026-12')
    // 7 of 23 working days of 1,100 and 16 of 3,000: 334.78 and 2,086.96.
    expect(c.words(['33', '50'])).toEqual(['33 2026-01-01..07-09 6935', '50 2026-07-10..12-31 17087'])
    // 0.2.0 kept one sum for July.
    c.db.run('DROP TRIGGER payslipsLocked')
    const july = c.db.one<{ id: number; data: string }>("SELECT id, data FROM payslips WHERE employeeId = ? AND month = '2026-07'", [c.p.employeeId])!
    const slip = JSON.parse(july.data)
    delete slip.sv.parts
    for (const l of slip.sv.lines) delete l.part
    c.db.update('payslips', july.id, { data: JSON.stringify(slip) })
    const gaps = () => noticeRows(c.db, c.client(), true).filter((n) => ['33', '50'].includes(n.row.reason)).map((n) => n.gaps.filter((g) => g.startsWith('Nachrechnung für Juli 2026')).length)
    c.words()
    expect(gaps()).toEqual([1, 1])
    // What went out with the whole of July in both.
    for (const [reason, pay] of [['33', 9_022], ['50', 17_422]] as const) c.db.run("UPDATE payNotices SET state = 'submitted', submittedAt = '2027-01-20', source = '', data = json_remove(json_set(data, '$.pay', ?), '$.undivided') WHERE clientId = ? AND reason = ?", [pay, c.id, reason])
    c.words()
    const [ask] = noticeReviews(c.db, c.client())
    expect(ask).toMatchObject({ wait: 'Juli 2026', now: [] })
    expect(() => decideReview(c.db, c.client(), ask!.ids, true)).toThrow('Juli 2026')
    recalcFrom(c.db, c.id, c.p.employeeId, '2026-07-01', 'Nachrechnung nach einer Aktualisierung')
    c.p.lock('2027-01')
    expect(c.words(['33', '50']).filter((l) => !l.startsWith('-'))).toEqual(['x33 2026-01-01..07-09 9022', '33 2026-01-01..07-09 6935', 'x50 2026-07-10..12-31 17422', '50 2026-07-10..12-31 17087'])
  })
  test('the registration after an interruption waits for the decision about it', async () => {
    const c = await make({ contributionGroup: '3111' })
    setAbsence(c.db, c.id, { employeeId: c.p.employeeId, kind: 'sick', start: '2026-02-10', end: '2026-05-31' })
    c.lock('2026-01', '2026-12')
    expect(c.words().map((l) => l.split(' ')[0])).toEqual(['34', '92', '13', '50'])
    // 0.2.0 reported an interruption with a benefit.
    c.db.run("DELETE FROM payNotices WHERE clientId = ? AND reason = '13'", [c.id])
    c.db.run("UPDATE payNotices SET key = '51:2026-01-01', reason = '51', data = json_set(data, '$.reason', '51', '$.end', '2026-03-23') WHERE clientId = ? AND reason = '34'", [c.id])
    c.db.run("UPDATE payNotices SET state = 'submitted', submittedAt = '2027-01-20', source = '' WHERE clientId = ?", [c.id])
    expect(c.words(['13', '34'])).toEqual([])
    const [ask] = noticeReviews(c.db, c.client())
    expect(ask!.now.map((t) => t.slice(0, 2))).toEqual(['34', '13'])
    decideReview(c.db, c.client(), ask!.ids, false)
    expect(c.words(['13', '34'])).toEqual([])
    expect(noticeReviews(c.db, c.client())).toEqual([])
  })
})

describe('two things on one day', () => {
  const reasons = (c: Awaited<ReturnType<typeof make>>) => c.words().filter((l) => !l.startsWith('92')).map((l) => l.replace(/(^| )2026-/g, '$1').replace('..', ' bis '))
  test('back from unpaid leave in another group: one registration, for the new group (§§ 8, 12 DEÜV)', async () => {
    const c = await make()
    setAbsence(c.db, c.id, { employeeId: c.p.employeeId, kind: 'unpaid', start: '2026-03-10', end: '2026-05-31' })
    c.change({ contributionGroup: '3111' }, '2026-06-01')
    c.lock('2026-01', '2026-12')
    expect(reasons(c).map((l) => l.replace(/ \d+$/, ''))).toEqual(['34 01-01 bis 04-09', '12 06-01', '50 06-01 bis 12-31'])
    expect(c.drafts(['12'])[0]!.d.contributionGroup).toBe('3111')
  })
  test('back from Krankengeld in another group: the time with the benefit ends with the old one', async () => {
    const c = await make()
    setAbsence(c.db, c.id, { employeeId: c.p.employeeId, kind: 'sick', start: '2026-02-10', end: '2026-05-31' })
    c.change({ contributionGroup: '3111' }, '2026-06-01')
    c.lock('2026-01', '2026-12')
    expect(reasons(c)).toEqual(['51 01-01 bis 03-23 10909', '32 03-24 bis 05-31 0', '12 06-01', '50 06-01 bis 12-31 28000'])
  })
  test('released from the day of the insolvency: the accident report has the pay of the notice up to the day before, at once and in the end (§ 28a Abs. 2a SGB IV)', async () => {
    const c = await make({ end: '2026-07-31' })
    saveClientSetting(c.db, c.id, 'payroll', { ...payrollSettings(c.client()), events: [{ kind: 'insolvency', day: '2026-05-14' }] })
    setAbsence(c.db, c.id, { employeeId: c.p.employeeId, kind: 'released', start: '2026-05-14', end: '2026-07-31' })
    // Four months, and 13 of the 31 days of May.
    for (const to of ['2026-05', '2026-07']) {
      c.lock(to === '2026-05' ? '2026-01' : '2026-06', to)
      expect(c.words(['71', '92'])).toEqual(['71 2026-01-01..05-13 17677', '92 2026-01-01..12-31 17677'])
    }
  })
})

test('ill without a benefit in a workshop: the membership ends with the activity, not after a month (§ 190 Abs. 6 and 8 SGB V)', async () => {
  const shop = { personGroup: '107', contributionGroup: '3001', birthDate: '1955-02-15', svNumber: null, salary: 480_00, oldAge: { kind: 'full', start: '2020-12-01', waiver: false } } as const
  const c = await make(shop)
  setAbsence(c.db, c.id, { employeeId: c.p.employeeId, kind: 'sick', start: '2026-02-10', end: '2026-06-30' })
  c.lock('2026-01', '2026-12')
  // Twelve times the least base of 20 percent of 3,955.
  expect(c.words().filter((l) => !l.startsWith('92'))).toEqual(['50 2026-01-01..12-31 9492'])
  // An Inklusionsbetrieb is a job like others.
  const other = await make({ ...shop, personGroup: '127', contributionGroup: '3111' })
  setAbsence(other.db, other.id, { employeeId: other.p.employeeId, kind: 'sick', start: '2026-02-10', end: '2026-06-30' })
  other.lock('2026-01', '2026-12')
  expect(other.words(['34', '13']).map((l) => l.split(' ')[0])).toEqual(['34', '13'])
})
