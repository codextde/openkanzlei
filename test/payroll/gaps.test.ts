import { describe, expect, test } from 'bun:test'
import { gapMonthEnd, payGaps } from '../../src/core/payroll/gaps.ts'
import type { AbsenceKind } from '../../src/core/payroll/kinds.ts'

const person = { start: '2020-01-01', week: [8, 8, 8, 8, 8, 0, 0], kind: 'employee' as const, personGroup: '101', contributionGroup: '1111', privateHealth: 0, privateSickPay: true }
const gaps = (list: [AbsenceKind, string, string][], more: object = {}) =>
  payGaps(() => ({ ...person, ...more }), list.map(([kind, start, end], id) => ({ id, kind, start, end }))).map((g) => [g.kind, g.from, g.to, g.insuredUntil])

test('a month counted from any day ends the day before the same day, or with the month (§ 7 Abs. 3 Satz 1 SGB IV, §§ 187, 188 BGB)', () => {
  expect(['2026-02-10', '2026-07-10', '2026-03-01', '2026-01-31', '2026-01-30', '2026-01-29', '2026-03-31', '2026-12-15'].map(gapMonthEnd)).toEqual(['2026-03-09', '2026-08-09', '2026-03-31', '2026-02-28', '2026-02-28', '2026-02-28', '2026-04-30', '2027-01-14'])
})

describe('days without pay from the employer', () => {
  test('sick for more than six weeks: Krankengeld from day 43 (§ 3 Abs. 1 EFZG)', () => {
    expect(gaps([['sick', '2026-02-10', '2026-06-20']])).toEqual([['benefit', '2026-03-24', '2026-06-20', '2026-03-23']])
    expect(gaps([['sick', '2026-02-10', '2026-03-23']])).toEqual([])
  })
  test('who has no claim to Krankengeld stays insured for a month without pay (§ 44 Abs. 2 SGB V, § 7 Abs. 3 Satz 1 SGB IV)', () => {
    const ill = (more: object) => gaps([['sick', '2026-02-10', '2026-06-20']], more).map(([kind, , , insured]) => [kind, insured])
    const [benefit, unpaid] = [[['benefit', '2026-03-23']], [['unpaid', '2026-04-23']]]
    const self = { contributionGroup: '0111', voluntary: { selfPays: true, subsidy: 'pay', reducedFrom: null } }
    // Voluntary members, with and without the claim; the firm or they themselves pay the contributions.
    expect(ill({ contributionGroup: '9111' })).toEqual(benefit)
    expect(ill({ contributionGroup: '9111', privateSickPay: false })).toEqual(unpaid)
    expect(ill(self)).toEqual(benefit)
    expect(ill({ ...self, privateSickPay: false })).toEqual(unpaid)
    // Private insurance with and without Krankentagegeld; the lower rate for pensioners has no claim either.
    expect(ill({ contributionGroup: '0111', privateHealth: 600_00 })).toEqual(benefit)
    expect(ill({ contributionGroup: '0111', privateHealth: 600_00, privateSickPay: false })).toEqual(unpaid)
    expect(ill({ personGroup: '120', contributionGroup: '3111' })).toEqual(unpaid)
    // The insurer had paid before the pension was granted for the past: what was drawn keeps the insurance (§ 7 Abs. 3 Satz 3 SGB IV, § 192 Abs. 1 Nr. 2 SGB V).
    const settled = payGaps(() => ({ ...person, contributionGroup: '3101' }), [{ id: 1, kind: 'sick', start: '2026-02-10', end: '2026-06-20', cause: 'settled' }])
    expect(settled.map((g) => [g.kind, g.insuredUntil])).toEqual(benefit)
  })
  test('two sick notes that follow each other are one illness', () => {
    expect(gaps([['sick', '2026-01-10', '2026-02-10'], ['sick', '2026-02-11', '2026-04-30']])).toEqual([['benefit', '2026-02-21', '2026-04-30', '2026-02-20']])
  })
  test('the first four weeks of a job have no continued pay (§ 3 Abs. 3 EFZG)', () => {
    expect(gaps([['sick', '2026-03-05', '2026-06-30']], { start: '2026-03-01' })).toEqual([['benefit', '2026-03-05', '2026-03-28', '2026-03-04'], ['benefit', '2026-05-10', '2026-06-30', '2026-05-09']])
  })
  test('benefits of different kinds that touch are one interruption', () => {
    expect(gaps([['childSick', '2026-03-24', '2026-04-15'], ['maternity', '2026-04-16', '2026-07-20'], ['parental', '2026-07-21', '2026-11-30']])).toEqual([['benefit', '2026-03-24', '2026-11-30', '2026-03-23']])
  })
  test('unpaid days of any kind are added up', () => {
    expect(gaps([['unpaid', '2026-03-10', '2026-03-25'], ['unexcused', '2026-03-26', '2026-05-31']])).toEqual([['unpaid', '2026-03-10', '2026-05-31', '2026-04-09']])
    expect(gaps([['unpaid', '2026-03-10', '2026-03-25']])).toEqual([['unpaid', '2026-03-10', '2026-03-25', '2026-03-25']])
  })
  test('unpaid leave after a benefit starts its own month, a benefit after more than a month finds no insurance', () => {
    expect(gaps([['sick', '2026-02-10', '2026-06-20'], ['unpaid', '2026-06-21', '2026-12-31']])).toEqual([['benefit', '2026-03-24', '2026-06-20', '2026-03-23'], ['unpaid', '2026-06-21', '2026-12-31', '2026-07-20']])
    expect(gaps([['unpaid', '2026-03-10', '2026-04-30'], ['maternity', '2026-05-01', '2026-08-10']])).toEqual([['unpaid', '2026-03-10', '2026-04-30', '2026-04-09'], ['benefit', '2026-05-01', '2026-08-10', '2026-04-09']])
    expect(gaps([['unpaid', '2026-03-10', '2026-04-30'], ['maternity', '2026-05-01', '2026-08-10'], ['unpaid', '2026-08-11', '2026-09-05']]).at(-1)).toEqual(['unpaid', '2026-08-11', '2026-09-05', '2026-04-09'])
    expect(gaps([['unpaid', '2026-03-10', '2026-03-25'], ['maternity', '2026-03-26', '2026-07-10']])).toEqual([['unpaid', '2026-03-10', '2026-03-25', '2026-03-25'], ['benefit', '2026-03-26', '2026-07-10', '2026-03-25']])
  })
})

describe('without a claim to Krankengeld the insurance goes on for one month (§ 7 Abs. 3 Satz 1 SGB IV)', () => {
  const sick: [AbsenceKind, string, string][] = [['sick', '2026-02-10', '2026-07-20']]
  const month = [['unpaid', '2026-03-24', '2026-07-20', '2026-04-23']]
  test('reduced rate, Minijob, full pension, private insurance without Krankentagegeld', () => {
    expect(gaps(sick, { contributionGroup: '3111' })).toEqual(month)
    expect(gaps(sick, { personGroup: '109', contributionGroup: '6500' })).toEqual(month)
    expect(gaps(sick, { personGroup: '119', contributionGroup: '3321' })).toEqual(month)
    expect(gaps(sick, { contributionGroup: '0110', privateHealth: 500_00, privateSickPay: false })).toEqual(month)
    expect(gaps(sick, { personGroup: '106', contributionGroup: '0100' })).toEqual(month)
  })
  test('private insurance with Krankentagegeld and voluntary members have one', () => {
    const benefit = [['benefit', '2026-03-24', '2026-07-20', '2026-03-23']]
    expect(gaps(sick, { contributionGroup: '0110', privateHealth: 500_00 })).toEqual(benefit)
    expect(gaps(sick, { contributionGroup: '9111' })).toEqual(benefit)
  })
  test('no Kinderkrankengeld for them (§ 45 SGB V), but Mutterschaft and Elternzeit count for all', () => {
    expect(gaps([['childSick', '2026-02-10', '2026-02-14']], { contributionGroup: '0110', privateHealth: 500_00 })).toEqual([['unpaid', '2026-02-10', '2026-02-14', '2026-02-14']])
    expect(gaps([['maternity', '2026-02-10', '2026-05-18']], { personGroup: '109', contributionGroup: '6500' })).toEqual([['benefit', '2026-02-10', '2026-05-18', '2026-02-09']])
  })
  test('civil servants keep their pay', () => {
    expect(gaps(sick, { kind: 'official', personGroup: '', contributionGroup: '0000' })).toEqual([])
  })
})
