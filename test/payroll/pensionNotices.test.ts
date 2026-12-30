/** Zahlstellen-Meldeverfahren after the Verfahrensbeschreibung of the GKV-Spitzenverband (11.05.2023, 2.4 to 2.10) and the principles valid from 01.01.2027. */
import { describe, expect, test } from 'bun:test'
import type { Pension } from '../../src/core/payroll/pensionKinds.ts'
import { newPensionAnswer, newPensionPart } from '../../src/core/payroll/pensionKinds.ts'
import { pensionNotices, type PensionNoticeInput } from '../../src/core/payroll/pensionNotices.ts'
import { type EmployeeRecord, type RecordInput, zRecord } from '../../src/core/payroll/record.ts'

const part = (own: Partial<Pension['list'][number]> = {}) => ({ ...newPensionPart('2026-03-16', '1'), amount: 400_00, firstMonth: 400_00, ...own })
const start = (own: Partial<RecordInput> = {}) => zRecord.parse({ firstName: 'Ute', lastName: 'Test', start: '2026-03-16', kind: 'companyPension', insurer: '67450665', pension: { cover: 'compulsory', list: [part()] }, ...own })
function input(changes: [string, Partial<EmployeeRecord>][], own: Partial<PensionNoticeInput> = {}): PensionNoticeInput {
  const record = (day: string) => Object.assign({}, ...changes.filter(([d], i) => i === 0 || d <= day).map(([, p]) => p)) as EmployeeRecord
  return { record, changes: changes.map(([d]) => d), movements: [], payDate: (m) => `${m}-28`, since: '2026-01', today: '2026-12-29', ...own }
}
const of = (...i: Parameters<typeof input>) => pensionNotices(input(...i)).map((n) => [n.reason, n.day, n.insurer, n.amount])
const pension = (own: Parameters<typeof part>[0]): Partial<EmployeeRecord> => ({ pension: { cover: 'compulsory', list: [part(own)] } })

describe('notices of the payer', () => {
  test('a beginning inside the month reports the full monthly amount', () => {
    expect(of([['2026-03-16', start()]])).toEqual([['1', '2026-03-16', '67450665', 400_00]])
  })
  test('a raise is a change from its day on; the end has no amount', () => {
    expect(of([['2026-03-16', start()], ['2026-07-01', pension({ amount: 412_00 })], ['2026-11-01', pension({ amount: 412_00, end: '2026-11-18' })]])).toEqual([
      ['1', '2026-03-16', '67450665', 400_00], ['2', '2026-07-01', '67450665', 412_00], ['3', '2026-11-18', '67450665', null],
    ])
  })
  test('extra pay counts as running pay: a change in its month and one back in the next', () => {
    expect(of([['2026-03-16', start()]], { movements: [{ month: '2026-11', nr: '1620', amount: 200_00, text: null }] })).toEqual([
      ['1', '2026-03-16', '67450665', 400_00], ['2', '2026-11-01', '67450665', 600_00], ['2', '2026-12-01', '67450665', 400_00],
    ])
  })
  test('changes are reported whatever the insurer answered, also below the limit (§ 202 Abs. 1 SGB V)', () => {
    const answer = { ...newPensionAnswer(), duty: 'none' as const, changes: false }
    expect(of([['2026-03-16', start({ pension: { cover: 'compulsory', list: [part({ amount: 100_00, answer })] } })], ['2026-07-01', pension({ answer, amount: 120_00 })]])).toEqual([['1', '2026-03-16', '67450665', 100_00], ['2', '2026-07-01', '67450665', 120_00]])
  })
  test('another file number: the pension ends under the old one and begins under the new one', () => {
    const list = pensionNotices(input([['2026-03-16', start()], ['2026-07-01', pension({ ref: 'NEU-1' })]]))
    expect(list.map((n) => [n.reason, n.ref, n.day, n.start, n.amount])).toEqual([['1', '1', '2026-03-16', '2026-03-16', 400_00], ['3', '1', '2026-06-30', '2026-03-16', null], ['1', 'NEU-1', '2026-07-01', '2026-07-01', 400_00]])
  })
  test('a pension that rests in full ends, and begins again when it is paid', () => {
    expect(of([['2026-03-16', start()], ['2026-05-01', pension({ amount: 0 })], ['2026-09-01', pension({ amount: 410_00 })]])).toEqual([
      ['1', '2026-03-16', '67450665', 400_00], ['3', '2026-04-30', '67450665', null], ['1', '2026-09-01', '67450665', 410_00],
    ])
  })
  test('another number of the payer ends and begins every pension; a merger of insurers reports nothing', () => {
    expect(of([['2026-03-16', start()]], { payerChanges: ['2026-07-01'] })).toEqual([['1', '2026-03-16', '67450665', 400_00], ['3', '2026-06-30', '67450665', null], ['1', '2026-07-01', '67450665', 400_00]])
    const successor = (insurer: string) => (insurer === '67450665' ? '15035218' : insurer)
    expect(of([['2026-03-16', start()], ['2026-10-01', { insurer: '15035218' }]], { successor })).toEqual([['1', '2026-03-16', '15035218', 400_00]])
  })
  test('pensions by law stop at the ceiling, which moves each January (§ 229 Abs. 1 Satz 1 Nr. 1 to 4 SGB V)', () => {
    // 66,150 / 12 = 5,512.50 in 2025, 69,750 / 12 = 5,812.50 in 2026.
    const own = { start: '2025-03-16', origin: 'official' as const, kind: 'orphan' as const, amount: 6_000_00 }
    const list = pensionNotices(input([['2025-03-16', start({ start: '2025-03-16', pension: { cover: 'compulsory', list: [part(own)] } })]], { since: '2025-01', today: '2026-06-30' }))
    expect(list).toMatchObject([{ reason: '1', amount: 5_512_50, byLaw: true, orphan: 1 }, { reason: '2', day: '2026-01-01', amount: 5_812_50 }])
    expect(of([['2025-03-16', start({ start: '2025-03-16', pension: { cover: 'compulsory', list: [part({ ...own, origin: 'company' })] } })]], { since: '2025-01' })).toEqual([['1', '2025-03-16', '67450665', 6_000_00]])
  })
  test('the end follows the death, unless the insurer has reported it', () => {
    const died = { end: '2026-06-17', endReason: 'death' as const }
    expect(of([['2026-03-16', start()], ['2026-06-17', died]]).at(-1)).toEqual(['3', '2026-06-17', '67450665', null])
    expect(of([['2026-03-16', start()], ['2026-06-17', { ...died, pension: { cover: 'compulsory', deathReported: true, list: [part()] } }]])).toHaveLength(1)
  })
  test('a lump sum beside a pension has a file number of its own', () => {
    const list = pensionNotices(input([['2026-03-16', start()]], { movements: [{ month: '2026-06', nr: '1640', amount: 5_000_00, text: null }, { month: '2026-08', nr: '1640', amount: 1_000_00, text: null }] }))
    expect(list.map((n) => [n.ref, n.of, n.capital?.amount])).toEqual([['1', undefined, undefined], ['1-K1', '1', 5_000_00], ['1-K2', '1', 1_000_00]])
  })
  test('change of the insurer: end to the old one, beginning to the new one without a gap', () => {
    expect(of([['2026-03-16', start()], ['2026-10-01', { insurer: '15035218' }]])).toEqual([['1', '2026-03-16', '67450665', 400_00], ['3', '2026-09-30', '67450665', null], ['1', '2026-10-01', '15035218', 400_00]])
  })
  test('a lump sum counts for 120 months from the month after the payment', () => {
    const list = pensionNotices({ record: () => start({ pension: { cover: 'compulsory', list: [part({ amount: 0 })] } }), changes: ['2026-03-16'], movements: [{ month: '2026-06', nr: '1640', amount: 24_000_00, text: null }], payDate: (m) => `${m}-30`, since: '2026-01', today: '2026-12-29' })
    expect(list).toMatchObject([{ reason: '1', start: '2026-07-01', amount: null, capital: { amount: 24_000_00, paid: '2026-06-30', from: '2026-07-01', to: '2036-06-30' } }])
  })
  test('a lump sum paid on another day than the pay day says so', () => {
    const list = pensionNotices(input([['2026-03-16', start()]], { movements: [{ month: '2026-06', nr: '1640', amount: 5_000_00, text: null, paidOn: '2026-05-29' }] }))
    expect(list.at(-1)).toMatchObject({ day: '2026-05-29', capital: { paid: '2026-05-29', from: '2026-06-01', to: '2036-05-31' } })
  })
  test('nothing for privately insured people and for months before the change of program', () => {
    expect(of([['2026-03-16', start({ pension: { cover: 'private', list: [part()] } })]])).toEqual([])
    expect(of([['2026-03-16', start()], ['2026-07-01', pension({ amount: 412_00 })]], { since: '2026-05' })).toEqual([['2', '2026-07-01', '67450665', 412_00]])
  })
  test('several pensions are told apart by their file number', () => {
    expect(of([['2026-03-16', start({ pension: { cover: 'compulsory', list: [part(), part({ ref: '2', amount: 90_00, kind: 'survivor' })] } })]], { movements: [{ month: '2026-06', nr: '1620', amount: 50_00, text: 'Aktenzeichen 2' }] })).toEqual([
      ['1', '2026-03-16', '67450665', 400_00], ['1', '2026-03-16', '67450665', 90_00], ['2', '2026-06-01', '67450665', 140_00], ['2', '2026-07-01', '67450665', 90_00],
    ])
  })
})
