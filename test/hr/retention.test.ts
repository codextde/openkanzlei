import { describe, expect, test } from 'bun:test'
import { isDue, keptUntil } from '../../src/core/hr/retention.ts'

describe('how long papers stay', () => {
  test('claims end three years after the year of leaving (§§ 195, 199 BGB)', () => {
    const rule = { from: 'leaving', years: 3, audit: false } as const
    expect(keptUntil(rule, '2016-04-01', null, null)).toEqual({ until: null, open: 'employed' })
    const kept = keptUntil(rule, '2016-04-01', '2022-06-30', null)
    expect(kept).toEqual({ until: '2025-12-31', open: null })
    expect(isDue(kept, '2025-12-31')).toBe(false)
    expect(isDue(kept, '2026-01-01')).toBe(true)
    // A reference written after the last day starts later.
    expect(keptUntil(rule, '2023-01-10', '2022-12-31', null).until).toBe('2026-12-31')
  })
  test('refunds of continued pay lapse four years after the year (§ 6 AAG)', () => {
    expect(keptUntil({ from: 'date', years: 4, audit: false }, '2021-02-11', null, null).until).toBe('2025-12-31')
  })
  test('payroll papers wait for the audit and the year after it (§ 28f Abs. 1 SGB IV)', () => {
    const rule = { from: 'date', years: 2, audit: true } as const
    expect(keptUntil(rule, '2022-03-31', null, null)).toEqual({ until: null, open: 'audit' })
    expect(keptUntil(rule, '2022-03-31', null, { on: '2025-05-20', until: '2024-12-31' }).until).toBe('2026-12-31')
    expect(keptUntil(rule, '2025-01-31', null, { on: '2025-05-20', until: '2024-12-31' })).toEqual({ until: null, open: 'audit' })
    // Vouchers for the books stay eight years (§ 147 Abs. 3 AO), the audit was earlier.
    expect(keptUntil({ from: 'date', years: 8, audit: true }, '2020-12-31', null, { on: '2021-06-01', until: '2020-12-31' }).until).toBe('2028-12-31')
  })
  test('a contract is a payroll paper too: the audit must cover the last day', () => {
    const rule = { from: 'leaving', years: 3, audit: true } as const
    expect(keptUntil(rule, '2016-04-01', '2022-06-30', { on: '2022-02-01', until: '2021-12-31' }).open).toBe('audit')
    expect(keptUntil(rule, '2016-04-01', '2022-06-30', { on: '2024-10-08', until: '2023-12-31' }).until).toBe('2025-12-31')
  })
})
