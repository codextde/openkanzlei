import { describe, expect, test } from 'bun:test'
import { averageDay, checkDay, minutesBetween, noSupplements, recordedLate, supplementMinutes, workMinutes } from '../../src/core/hr/worktime.ts'
import { eachDay } from '../../src/core/hr/days.ts'
import { weekday } from '../../src/core/dates.ts'
import { logbookGaps, logbookSum } from '../../src/core/hr/logbook.ts'

const rules = (shift: Parameters<typeof checkDay>[0][number], more: Partial<Parameters<typeof checkDay>[1]> = {}) => checkDay([shift], { place: 'BW', ...more }).map((f) => `${f.rule}:${f.level}`)
const on = (from: string, to: string, breakMinutes = 0) => ({ start: `2026-03-03T${from}`, end: `2026-03-03T${to}`, breakMinutes })

describe('Arbeitszeitgesetz', () => {
  test('§ 3: more than ten hours are not allowed, more than eight need a balance', () => {
    expect(rules(on('07:00', '15:30', 30))).toEqual([])
    expect(rules(on('07:00', '16:30', 45))).toEqual([])
    expect(rules(on('07:00', '18:00', 45))).toEqual(['max:bad'])
  })
  test('§ 4: 30 minutes after six hours, 45 after nine, pieces of 15 minutes', () => {
    expect(rules(on('07:00', '13:00'))).toEqual([])
    expect(rules(on('07:00', '13:15'))).toEqual(['break:bad'])
    expect(rules(on('07:00', '16:35', 30))).toEqual(['break:bad'])
    const short = { start: '2026-03-03T07:00', end: '2026-03-03T15:00', breaks: [['2026-03-03T10:00', '2026-03-03T10:10'], ['2026-03-03T12:00', '2026-03-03T12:20']] as [string, string][] }
    expect(rules(short)).toEqual(['break:bad'])
  })
  test('§ 4 Satz 3: not more than six hours without a break', () => {
    expect(rules({ start: '2026-03-03T07:00', end: '2026-03-03T15:00', breaks: [['2026-03-03T13:30', '2026-03-03T14:00']] })).toEqual(['stretch:bad'])
  })
  test('§ 5: eleven hours of rest', () => {
    expect(rules(on('06:00', '12:00'), { previousEnd: '2026-03-02T19:00' })).toEqual([])
    expect(rules(on('06:00', '12:00'), { previousEnd: '2026-03-02T19:30' })).toEqual(['rest:bad'])
  })
  test('§ 9: Sundays and holidays of the state', () => {
    expect(rules({ start: '2026-01-06T08:00', end: '2026-01-06T12:00' })).toEqual(['sunday:warn'])
    expect(rules({ start: '2026-01-06T08:00', end: '2026-01-06T12:00' }, { place: 'HH' })).toEqual([])
  })
  test('JArbSchG: eight hours, an hour of break, twelve hours of rest, no night', () => {
    expect(rules(on('07:00', '15:30', 30), { youth: true })).toEqual(['break:bad'])
    expect(rules(on('08:00', '20:30', 60), { youth: true, previousEnd: '2026-03-02T20:30' })).toEqual(['max:bad', 'stretch:bad', 'rest:bad', 'night:bad'])
  })
  test('the average leaves out holidays and days off', () => {
    const worked = new Map([...eachDay('2026-01-01', '2026-12-31')].filter((d) => weekday(d) < 6).map((d) => [d, 576]))
    // Five days of 9.6 hours are 48 hours a week: exactly eight per Werktag.
    expect(averageDay(worked, '2026-06-30', 'HH', () => false)).toBeGreaterThan(480)
    expect(averageDay(new Map([['2026-03-02', 480]]), '2026-03-02', 'HH', (d) => d !== '2026-03-02')).toBe(480)
  })
  test('§ 17 MiLoG: written down within seven days', () => {
    expect(recordedLate('2026-03-02', '2026-03-09')).toBe(false)
    expect(recordedLate('2026-03-02', '2026-03-10')).toBe(true)
  })
  test('the night of the clock change has the right length', () => {
    expect(minutesBetween('2026-03-28T22:00', '2026-03-29T06:00')).toBe(420)
    expect(minutesBetween('2026-10-24T22:00', '2026-10-25T06:00')).toBe(540)
    expect(workMinutes({ start: '2026-03-03T22:00', end: '2026-03-04T06:00', breakMinutes: 30 })).toBe(450)
  })
})

describe('§ 3b EStG', () => {
  test('R 3b Abs. 4 LStR: night shift from Sunday 1 May 22:00 to 2 May 7:00', () => {
    // 175 % from 22 to 24, 190 % from 0 to 4, 25 % from 4 to 6
    expect(supplementMinutes([{ start: '2022-05-01T22:00', end: '2022-05-02T07:00' }], 'BW')).toEqual({ ...noSupplements(), night25: 240, night40: 240, holiday150: 360 })
  })
  test('Sunday to Monday: work until four still is Sunday work', () => {
    expect(supplementMinutes([{ start: '2026-03-01T20:00', end: '2026-03-02T06:00' }], 'BW')).toEqual({ ...noSupplements(), night25: 360, night40: 240, sunday50: 480 })
  })
  test('early shift that begins at three: 25 %, not 40 %', () => {
    expect(supplementMinutes([{ start: '2026-03-03T03:00', end: '2026-03-03T11:00' }], 'BW')).toEqual({ ...noSupplements(), night25: 180 })
  })
  test('24 and 31 December from 14:00', () => {
    expect(supplementMinutes([{ start: '2026-12-24T12:00', end: '2026-12-24T16:00' }], 'BW').holiday150).toBe(120)
    expect(supplementMinutes([{ start: '2026-12-31T12:00', end: '2026-12-31T16:00' }], 'BW').holiday125).toBe(120)
  })
  test('breaks do not count', () => {
    expect(supplementMinutes([{ start: '2026-03-01T08:00', end: '2026-03-01T14:00', breaks: [['2026-03-01T11:00', '2026-03-01T11:30']] }], 'BW').sunday50).toBe(330)
  })
})

describe('Fahrtenbuch', () => {
  const drive = (id: number, startKm: number, endKm: number, kind: 'business' | 'private' | 'commute' = 'business') => ({ id, date: '2026-03-02', startKm, endKm, kind, createdAt: '2026-03-02T18:00:00Z' })
  test('shares and gaps', () => {
    const list = [drive(1, 100, 160), drive(2, 160, 180, 'private'), drive(3, 200, 220, 'commute')]
    expect(logbookSum(list)).toEqual({ km: 100, business: 60, commute: 20, private: 20, privateShare: 0.2 })
    expect(logbookGaps(100, list)).toEqual([{ before: 3, date: '2026-03-02', from: 180, to: 200 }])
  })
})
