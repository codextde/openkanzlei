import { describe, expect, test } from 'bun:test'
import { bonusOf, reached } from '../../src/core/hr/goals.ts'
import { monthlyPay, orgTree, plannedCost, yearMonths } from '../../src/core/hr/planning.ts'
import { applicantUntil, riskyWords } from '../../src/core/hr/applicants.ts'

describe('staff plan', () => {
  const post = { fte: 1, salary: 3_000_00, salaries: 13, extra: 21, start: null, end: null }
  test('a full year: 3,000 x 13 with 21 % on top', () => {
    expect(plannedCost(post, 2026)).toBe(47_190_00)
    expect(plannedCost({ ...post, fte: 0.5 }, 2026)).toBe(23_595_00)
  })
  test('only the months the position exists', () => {
    expect(yearMonths(2026, '2026-07-01', null)).toBe(6)
    expect(yearMonths(2026, '2025-03-01', '2026-02-28')).toBe(2)
    expect(yearMonths(2026, '2026-04-16', null)).toBe(8.5)
    expect(yearMonths(2026, '2027-01-01', null)).toBe(0)
    expect(plannedCost({ ...post, start: '2026-07-01' }, 2026)).toBe(23_595_00)
  })
  test('hourly pay for a month: 13 weeks in three months', () => {
    expect(monthlyPay({ payKind: 'hourly', salary: 18_00, week: [8, 8, 8, 8, 8, 0, 0] })).toBe(3_120_00)
    expect(monthlyPay({ payKind: 'salary', salary: 3_420_00, week: [8, 8, 8, 8, 8, 0, 0] })).toBe(3_420_00)
  })
  test('the chart survives gaps and circles', () => {
    const tree = orgTree([{ id: 1, managerId: null }, { id: 2, managerId: 1 }, { id: 3, managerId: 2 }, { id: 4, managerId: 99 }, { id: 5, managerId: 6 }, { id: 6, managerId: 5 }])
    expect(tree.map((n) => n.id)).toEqual([1, 4, 5])
    expect(tree[0]!.children[0]!.children[0]!.id).toBe(3)
    expect(tree[2]!.children.map((n) => n.id)).toEqual([6])
  })
})

describe('target agreement', () => {
  test('weighted result and bonus', () => {
    const goals = [{ weight: 60, achieved: 100 }, { weight: 40, achieved: 50 }]
    expect(reached(goals)).toBe(80)
    expect(bonusOf(2_000_00, goals)).toBe(1_600_00)
  })
  test('open until every goal is judged and the weights are 100', () => {
    expect(reached([{ weight: 100, achieved: null }])).toBeNull()
    expect(reached([{ weight: 70, achieved: 100 }])).toBeNull()
    expect(reached([])).toBeNull()
  })
})

describe('applicants', () => {
  test('two months to claim (§ 15 Abs. 4 AGG) and three to sue (§ 61b ArbGG) fit into six', () => {
    expect(applicantUntil('2026-03-10', 6, null)).toBe('2026-09-10')
    expect(applicantUntil('2026-08-31', 6, null)).toBe('2027-02-28')
  })
  test('with consent they stay longer', () => {
    expect(applicantUntil('2026-03-10', 6, '2027-03-31')).toBe('2027-03-31')
    expect(applicantUntil('2026-03-10', 6, '2026-04-01')).toBe('2026-09-10')
  })
  test('words that hint at a reason of § 1 AGG', () => {
    expect(riskyWords('Wir suchen jemanden für unser junges Team.').map((r) => r.reason)).toEqual(['Alter'])
    expect(riskyWords('Deutsch ist nicht Ihre Muttersprache, und Sie sind schwanger.').map((r) => r.reason).sort()).toEqual(['Geschlecht', 'Herkunft'])
    expect(riskyWords('Wegen Ihrer Schwerbehinderung und Ihres Kopftuchs.').map((r) => r.reason).sort()).toEqual(['Behinderung', 'Religion'])
    expect(riskyWords('Vielen Dank für Ihre Bewerbung als Tischlerin. Wir können Ihnen die Stelle leider nicht anbieten. Alternativen verwalten wir gemeinsam.')).toEqual([])
  })
})
