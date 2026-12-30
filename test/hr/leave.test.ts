import { describe, expect, test } from 'bun:test'
import { fullMonths, leaveAccounts, leaveOf, roundLeave, statutoryLeave, carryUntil } from '../../src/core/hr/vacation.ts'
import { workingDays } from '../../src/core/hr/days.ts'

const five = (days: number) => [{ from: '2020-01-01', days, daysPerWeek: 5 }]

describe('Urlaubsanspruch', () => {
  test('§ 3 BUrlG: 24 Werktage are 20 days on a five-day week, 16 on four, 12 on three', () => {
    expect([5, 4, 3, 6].map((d) => statutoryLeave(d, 2026))).toEqual([20, 16, 12, 24])
  })
  test('§ 19 JArbSchG: 30, 27 and 25 Werktage by age on 1 January', () => {
    expect(statutoryLeave(6, 2026, '2010-01-02')).toBe(30)
    expect(statutoryLeave(6, 2026, '2010-01-01')).toBe(27)
    expect(statutoryLeave(6, 2026, '2008-06-01')).toBe(25)
    expect(statutoryLeave(6, 2026, '2008-01-01')).toBe(24)
  })
  test('§ 5 Abs. 2 BUrlG: half days and more are rounded up, smaller fractions stay', () => {
    expect(roundLeave(22.5)).toBe(23)
    expect(roundLeave(8.33)).toBe(8.33)
    expect(roundLeave(11.666)).toBe(12)
  })
  test('§ 5 Abs. 1 a BUrlG: entry on 1 July gives six twelfths, on 1 April the full minimum', () => {
    const july = leaveOf({ year: 2026, start: '2026-07-01', sections: five(30) })
    expect(july).toMatchObject({ statutory: 10, agreed: 15, twelfths: 6 })
    // Waiting time over on 30 September: 9/12 of 30 = 22.5, rounded up; the law asks for 20.
    expect(leaveOf({ year: 2026, start: '2026-04-01', sections: five(30) })).toMatchObject({ statutory: 20, agreed: 23 })
    expect(leaveOf({ year: 2026, start: '2026-04-01', sections: five(24) })).toMatchObject({ statutory: 20, agreed: 20 })
  })
  test('§ 5 Abs. 1 c BUrlG: leaving on 30 June halves it, leaving on 31 July keeps the full minimum', () => {
    expect(leaveOf({ year: 2026, start: '2020-01-01', end: '2026-06-30', sections: five(30) })).toMatchObject({ statutory: 10, agreed: 15 })
    expect(leaveOf({ year: 2026, start: '2020-01-01', end: '2026-07-31', sections: five(30) })).toMatchObject({ statutory: 20, agreed: 20 })
  })
  test('§ 208 SGB IX: five extra days, by twelfths when the disability begins during the year', () => {
    expect(leaveOf({ year: 2026, start: '2020-01-01', sections: five(28), disabled: {} }).total).toBe(33)
    // From 15 June: six full months, 2.5 days, rounded up.
    expect(leaveOf({ year: 2026, start: '2020-01-01', sections: five(28), disabled: { from: '2026-06-15' } }).disabled).toBe(3)
    expect(leaveOf({ year: 2026, start: '2020-01-01', sections: [{ from: '2020-01-01', days: 24, daysPerWeek: 4 }], disabled: {} }).disabled).toBe(4)
  })
  test('§ 17 BEEG: one twelfth less for each whole month of parental leave', () => {
    expect(leaveOf({ year: 2026, start: '2020-01-01', sections: five(30), parentalMonths: 4 }).total).toBe(20)
  })
  test('BAG 9 AZR 406/17: a change from five to three days a week counts by sections', () => {
    const leave = leaveOf({ year: 2026, start: '2020-01-01', sections: [{ from: '2020-01-01', days: 30, daysPerWeek: 5 }, { from: '2026-07-01', days: 18, daysPerWeek: 3 }] })
    // 181 of 365 days at 30, 184 at 18: 23.95
    expect(leave.agreed).toBe(24)
    expect(leave.statutory).toBe(16)
  })
  test('months are counted from the first day on', () => {
    expect(fullMonths('2026-03-15', '2026-12-31')).toBe(9)
    expect(fullMonths('2026-01-01', '2026-12-31')).toBe(12)
    expect(fullMonths('2026-02-01', '2026-02-27')).toBe(0)
  })
})

describe('Übertrag und Verfall', () => {
  const informed = { policy: 'march', informedAt: '2025-10-01' } as const
  test('§ 7 Abs. 3 BUrlG: until 31 March, but only when the employer gave notice', () => {
    expect(carryUntil(2025, informed).until).toBe('2026-03-31')
    expect(carryUntil(2025, { policy: 'march' }).until).toBeNull()
    expect(carryUntil(2025, { policy: 'none', informedAt: '2025-10-01' }).until).toBe('2025-12-31')
    expect(carryUntil(2025, { policy: 'march', informedAt: '2025-10-01', sickAtYearEnd: true }).until).toBe('2027-03-31')
    expect(carryUntil(2025, { policy: 'march', protectedUntil: '2026-08-10' }).until).toBe('2027-12-31')
  })
  const years = (until: string | null) => [
    { year: 2025, entitlement: 30, adjustment: 0, carry: { until, reason: '' } },
    { year: 2026, entitlement: 30, adjustment: 0, carry: { until: null, reason: '' } },
  ]
  const used = [...Array.from({ length: 24 }, (_, i) => ({ date: `2025-07-${String(i + 1).padStart(2, '0')}`, days: 1 })), { date: '2026-02-02', days: 1 }, { date: '2026-02-03', days: 1 }, { date: '2026-08-03', days: 5 }]
  test('six days are carried, two are used in time, four lapse', () => {
    const [last, now] = leaveAccounts(years('2026-03-31'), used, '2026-09-01')
    expect(last).toMatchObject({ taken: 24, rest: 6 })
    expect(now).toMatchObject({ carried: 6, lapsed: 4, taken: 7, rest: 25 })
  })
  test('before the day the carried days still count', () => {
    expect(leaveAccounts(years('2026-03-31'), used, '2026-03-01')[1]).toMatchObject({ carried: 6, lapsed: 0, carriedUntil: '2026-03-31', taken: 2, planned: 5 })
  })
  test('without notice nothing lapses', () => {
    expect(leaveAccounts(years(null), used, '2026-09-01')[1]).toMatchObject({ carried: 6, lapsed: 0, rest: 29 })
  })
  test('days taken in advance stay a debt', () => {
    const over = leaveAccounts([{ ...years(null)[0]!, entitlement: 20 }, years(null)[1]!], used, '2026-09-01')
    expect(over[0]!.rest).toBe(-4)
    expect(over[1]!.rest).toBe(19)
  })
})

describe('Urlaubstage', () => {
  const week = [8, 8, 8, 8, 8, 0, 0]
  const bw = { place: 'BW' as const, weekAt: () => week }
  test('holidays of the state cost no leave: Fronleichnam counts in Hamburg, not in Baden-Württemberg', () => {
    expect(workingDays({ from: '2026-06-01', to: '2026-06-05' }, bw)).toBe(4)
    expect(workingDays({ from: '2026-06-01', to: '2026-06-05' }, { ...bw, place: 'HH' })).toBe(5)
  })
  test('Christmas 2026: two days before, four between the years; half days on the eves by the rule of the employer', () => {
    // 24.12. Thursday, 25. and 26. holidays, 28. to 31. Monday to Thursday, 1.1. holiday
    expect(workingDays({ from: '2026-12-24', to: '2027-01-01' }, bw)).toBe(5)
    expect(workingDays({ from: '2026-12-24', to: '2027-01-01' }, { ...bw, eve: 0.5 })).toBe(4)
    expect(workingDays({ from: '2026-12-24', to: '2027-01-01' }, { ...bw, eve: 0 })).toBe(3)
  })
  test('half days at both ends', () => {
    expect(workingDays({ from: '2026-05-11', to: '2026-05-13', halfStart: true, halfEnd: true }, bw)).toBe(2)
    expect(workingDays({ from: '2026-05-11', to: '2026-05-11', halfStart: true }, bw)).toBe(0.5)
  })
})
