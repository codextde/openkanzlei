import { describe, expect, test } from 'bun:test'
import { payGaps } from '../../src/core/payroll/gaps.ts'
import type { AbsenceKind, SickCause } from '../../src/core/payroll/kinds.ts'
import { type MonthAbsence, monthDays } from '../../src/core/payroll/month.ts'

const person = { start: '2020-01-01', end: null, week: [8, 8, 8, 8, 8, 0, 0], kind: 'employee' as const, personGroup: '101', contributionGroup: '1111', privateHealth: 0, privateSickPay: true }
type Entry = [AbsenceKind, string, string, SickCause?]
const list = (entries: Entry[]): MonthAbsence[] => entries.map(([kind, start, end, cause], id) => ({ id, kind, start, end, cause }))
const sv = (month: string, entries: Entry[], more: object = {}) => monthDays({ ...person, ...more }, month, list(entries)).svDays
const gaps = (entries: Entry[], more: object = {}) => payGaps(() => ({ ...person, ...more }), list(entries)).map((g) => [g.kind, g.from, g.insuredUntil])

describe('unpaid leave: insured for one more month, counted from the first day (§ 7 Abs. 3 Satz 1 SGB IV, § 188 BGB)', () => {
  test('from 10 July until 9 August, from 10 February until 9 March', () => {
    const july: Entry[] = [['unpaid', '2026-07-10', '2026-09-30']]
    expect(['2026-07', '2026-08', '2026-09'].map((m) => sv(m, july))).toEqual([30, 9, 0])
    expect(['2026-02', '2026-03'].map((m) => sv(m, [['unpaid', '2026-02-10', '2026-04-30']]))).toEqual([30, 9])
    expect(['2026-01', '2026-02', '2026-03'].map((m) => sv(m, [['unpaid', '2026-01-31', '2026-03-31']]))).toEqual([30, 30, 0])
  })
  test('leaves that follow each other are added up, also over a weekend', () => {
    expect(sv('2026-08', [['unpaid', '2026-07-10', '2026-07-31'], ['unpaid', '2026-08-01', '2026-08-31']])).toBe(9)
    expect(sv('2026-08', [['strike', '2026-07-10', '2026-07-24'], ['unpaid', '2026-07-27', '2026-08-31']])).toBe(9)
    expect(sv('2026-08', [['unpaid', '2026-07-10', '2026-07-24'], ['unpaid', '2026-07-28', '2026-08-31']])).toBe(27)
  })
})

describe('sickness after six weeks of pay', () => {
  const sick: Entry[] = [['sick', '2026-02-10', '2026-07-31']]
  test('Krankengeld: contributions stop on 23 March', () => {
    expect(sv('2026-03', sick)).toBe(23)
    expect(sv('2026-04', sick)).toBe(0)
  })
  test('nobody pays in a Minijob, with a full pension or a private insurance without Krankentagegeld: one month more', () => {
    for (const e of [{ personGroup: '109', contributionGroup: '6500' }, { personGroup: '119', contributionGroup: '3321' }, { contributionGroup: '0110', privateHealth: 500_00, privateSickPay: false }]) {
      expect(['2026-03', '2026-04', '2026-05'].map((m) => sv(m, sick, e))).toEqual([30, 23, 0])
    }
  })
  test('after an accident at work the Berufsgenossenschaft pays, also in a Minijob (§ 45 SGB VII); after a cure the pension insurance', () => {
    const mini = { personGroup: '109', contributionGroup: '6500' }
    expect(sv('2026-04', [['sick', '2026-02-10', '2026-07-31', 'accident']], mini)).toBe(0)
    expect(monthDays({ ...person, ...mini }, '2026-04', list([['sick', '2026-02-10', '2026-07-31', 'accident']])).notes).toEqual(['Verletztengeld: 30 Tage'])
    expect(monthDays(person, '2026-04', list([['sick', '2026-02-10', '2026-07-31', 'cure']])).notes).toEqual(['Übergangsgeld: 30 Tage'])
  })
  test('a donation of an organ is paid from the first day of a job (§ 3a EFZG)', () => {
    const e = { start: '2026-02-01' }
    expect(monthDays({ ...person, ...e }, '2026-02', list([['sick', '2026-02-10', '2026-02-20', 'donation']])).states.sick?.calendar).toBe(11)
    expect(monthDays({ ...person, ...e }, '2026-02', list([['sick', '2026-02-10', '2026-02-20']])).states.sickPay?.calendar).toBe(11)
  })
  test('ill while the whole firm works short time: Krankengeld from the first day (§ 47b Abs. 4 SGB V)', () => {
    expect(sv('2026-02', [['sick', '2026-02-10', '2026-02-28', 'shortTime']])).toBe(9)
  })
  test('the Krankengeld runs out: insured for one month without it, not at all with Arbeitslosengeld', () => {
    expect(gaps([['sick', '2026-02-10', '2026-07-31'], ['sickEnded', '2026-08-01', '2026-12-31']])).toEqual([['benefit', '2026-03-24', '2026-03-23'], ['unpaid', '2026-08-01', '2026-08-31']])
    expect(gaps([['sick', '2026-02-10', '2026-07-31'], ['jobless', '2026-08-01', '2026-12-31']])).toEqual([['benefit', '2026-03-24', '2026-03-23'], ['ended', '2026-08-01', '2026-07-31']])
  })
})

describe('other time off', () => {
  test('benefits stop the contributions at once: Kinderkrankengeld, the escort of a patient, Pflegeunterstützungsgeld, Wehrdienst', () => {
    for (const kind of ['childSick', 'escort', 'careShort', 'military'] as const) expect(sv('2026-03', [[kind, '2026-03-09', '2026-03-13']])).toBe(26)
  })
  test('without a claim to Krankengeld the escort is unpaid leave, Pflegeunterstützungsgeld is not (§ 44a SGB XI)', () => {
    const mini = { personGroup: '109', contributionGroup: '6500' }
    expect(sv('2026-03', [['escort', '2026-03-09', '2026-03-13']], mini)).toBe(30)
    expect(sv('2026-03', [['careShort', '2026-03-09', '2026-03-13']], mini)).toBe(26)
  })
  test('Pflegezeit ends the insurance (§ 7 Abs. 3 Satz 4 SGB IV)', () => {
    expect(['2026-03', '2026-04', '2026-05'].map((m) => sv(m, [['care', '2026-03-16', '2026-05-10']]))).toEqual([15, 0, 21])
  })
  test('release until the end of the job is paid and insured', () => {
    const d = monthDays(person, '2026-03', list([['released', '2026-03-01', '2026-05-31']]))
    expect([d.svDays, d.unpaidDays, d.notes]).toEqual([30, 0, []])
  })
  test('time off for hours worked before: insured for three months (§ 7 Abs. 1a Satz 2 SGB IV)', () => {
    const flex: Entry[] = [['flex', '2026-02-10', '2026-06-30']]
    expect(['2026-04', '2026-05', '2026-06'].map((m) => sv(m, flex))).toEqual([30, 9, 0])
    expect(monthDays(person, '2026-06', list(flex)).unpaidDays).toBe(0)
  })
})
