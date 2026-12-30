import { describe, expect, test } from 'bun:test'
import { noticeEnd } from '../../src/core/hr/notice.ts'

const end = (start: string, received: string, by: 'employer' | 'employee' = 'employer', probationUntil: string | null = null) => noticeEnd({ start, received, by, probationUntil }).end

describe('§ 622 BGB', () => {
  test('Abs. 1: four weeks to the 15th or to the end of the month', () => {
    expect(end('2026-01-01', '2026-09-01')).toBe('2026-09-30')
    expect(end('2026-01-01', '2026-09-02')).toBe('2026-09-30')
    expect(end('2026-01-01', '2026-09-03')).toBe('2026-10-15')
    expect(end('2026-01-01', '2026-09-17')).toBe('2026-10-15')
    expect(end('2026-01-01', '2026-09-18')).toBe('2026-10-31')
  })
  test('Abs. 2: longer notice by years, only for the employer', () => {
    expect(end('2024-05-01', '2026-05-10')).toBe('2026-06-30')
    expect(end('2021-05-01', '2026-05-31')).toBe('2026-07-31')
    expect(end('2021-05-01', '2026-06-01')).toBe('2026-08-31')
    expect(end('2006-01-01', '2026-03-15')).toBe('2026-10-31')
    expect(end('2006-01-01', '2026-03-15', 'employee')).toBe('2026-04-15')
  })
  test('Abs. 2: the years count on the day the notice arrives', () => {
    expect(end('2024-05-02', '2026-05-01')).toBe('2026-05-31')
    expect(end('2024-05-01', '2026-05-01')).toBe('2026-06-30')
  })
  test('Abs. 3: two weeks in the probation period, at most six months', () => {
    expect(end('2026-01-01', '2026-03-10', 'employee', '2026-06-30')).toBe('2026-03-24')
    expect(end('2026-01-01', '2026-07-10', 'employer', '2026-12-31')).toBe('2026-08-15')
  })
})
