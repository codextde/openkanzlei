import { describe, expect, test } from 'bun:test'
import { maternity, miscarriage, parentalLeave, wholeCalendarMonths } from '../../src/core/hr/maternity.ts'
import { certificateDue, sickPay } from '../../src/core/hr/sick.ts'
import { isWorkday } from '../../src/core/tax/deadlines.ts'

const since = '2020-01-01'
describe('§ 3 EFZG', () => {
  test('six weeks are 42 calendar days', () => {
    expect(sickPay([{ id: 1, from: '2026-03-02', to: '2026-05-31' }], since)[0]).toMatchObject({ paidDays: 42, paidUntil: '2026-04-12', insurerFrom: '2026-04-13' })
  })
  test('the same illness goes on counting, another one starts again', () => {
    const [a, b, c] = sickPay([
      { id: 1, from: '2026-01-05', to: '2026-02-01', illness: 'a' },
      { id: 2, from: '2026-03-02', to: '2026-03-22', illness: 'a' },
      { id: 3, from: '2026-04-06', to: '2026-04-10' },
    ], since)
    expect(a).toMatchObject({ paidDays: 28, usedBefore: 0, insurerFrom: null })
    expect(b).toMatchObject({ paidDays: 14, usedBefore: 28, paidUntil: '2026-03-15', insurerFrom: '2026-03-16' })
    expect(c).toMatchObject({ paidDays: 5, usedBefore: 0 })
  })
  test('Satz 2 Nr. 1: six months without the illness give new six weeks', () => {
    const spells = (from: string, to: string) => [{ id: 1, from: '2026-01-01', to: '2026-02-11', illness: 'a' }, { id: 2, from, to, illness: 'a' }]
    expect(sickPay(spells('2026-08-11', '2026-08-20'), since)[1]!.paidDays).toBe(0)
    expect(sickPay(spells('2026-08-12', '2026-08-21'), since)[1]!.paidDays).toBe(10)
  })
  test('Satz 2 Nr. 2: twelve months after the first day give new six weeks', () => {
    const result = sickPay([
      { id: 1, from: '2025-03-01', to: '2025-04-11', illness: 'a' },
      { id: 2, from: '2025-09-15', to: '2025-09-20', illness: 'a' },
      { id: 3, from: '2026-03-01', to: '2026-03-05', illness: 'a' },
    ], since)
    expect(result.map((r) => r.paidDays)).toEqual([42, 0, 5])
  })
  test('a new illness during the first does not extend the six weeks', () => {
    expect(sickPay([{ id: 1, from: '2026-01-05', to: '2026-02-08' }, { id: 2, from: '2026-02-09', to: '2026-03-01' }], since).map((r) => r.paidDays)).toEqual([35, 7])
  })
  test('Abs. 3: no pay in the first four weeks, afterwards the full six', () => {
    expect(sickPay([{ id: 1, from: '2026-06-10', to: '2026-08-31' }], '2026-06-01')[0]).toMatchObject({ paidDays: 42, paidUntil: '2026-08-09', insurerFrom: '2026-06-10' })
  })
  test('§ 5 EFZG: certificate on the working day after the third day', () => {
    const work = (d: string) => isWorkday(d, 'BW')
    expect(certificateDue('2026-03-02', '2026-03-04', work)).toBeNull()
    expect(certificateDue('2026-03-02', '2026-03-05', work)).toBe('2026-03-05')
    // Ill from Thursday: the fourth day is a Sunday.
    expect(certificateDue('2026-03-05', '2026-03-13', work)).toBe('2026-03-09')
  })
})

describe('Mutterschutz und Elternzeit', () => {
  test('§ 3 MuSchG: six weeks before, eight weeks after', () => {
    expect(maternity({ expected: '2026-07-15' })).toMatchObject({ from: '2026-06-03', to: '2026-09-09', dismissalUntil: '2026-11-15' })
  })
  test('§ 3 Abs. 2 Satz 3: ten days too early are added after the birth', () => {
    expect(maternity({ expected: '2026-07-15', born: '2026-07-05' })).toMatchObject({ from: '2026-06-03', to: '2026-09-09', addedDays: 10 })
    expect(maternity({ expected: '2026-07-15', born: '2026-07-05', twelveWeeks: true }).to).toBe('2026-10-07')
    // Later than expected: still eight weeks from the birth.
    expect(maternity({ expected: '2026-07-15', born: '2026-07-20' })).toMatchObject({ to: '2026-09-14', addedDays: 0 })
  })
  test('§ 3 Abs. 5 MuSchG: 2, 6 and 8 weeks after a miscarriage', () => {
    expect([12, 13, 16, 17, 20].map((w) => miscarriage('2026-03-01', w)?.to ?? null)).toEqual([null, '2026-03-15', '2026-03-15', '2026-04-12', '2026-04-26'])
  })
  test('§ 16 BEEG: ask seven weeks before, thirteen after the third birthday', () => {
    expect(parentalLeave('2026-07-15', '2026-09-10', '2027-09-09', '2026-07-23')).toEqual({ askBy: '2026-07-23', weeks: 7, problems: [] })
    expect(parentalLeave('2026-07-15', '2026-09-10', '2027-09-09', '2026-07-24').problems).toHaveLength(1)
    expect(parentalLeave('2020-05-01', '2026-06-01', '2026-08-31', '2026-03-02')).toEqual({ askBy: '2026-03-02', weeks: 13, problems: [] })
    expect(parentalLeave('2020-05-01', '2028-04-01', '2028-05-01', '2027-01-01').problems).toHaveLength(1)
  })
  test('§ 17 BEEG: only whole calendar months count', () => {
    expect(wholeCalendarMonths('2026-09-10', '2027-09-09', 2026)).toBe(3)
    expect(wholeCalendarMonths('2026-09-10', '2027-09-09', 2027)).toBe(8)
  })
})
