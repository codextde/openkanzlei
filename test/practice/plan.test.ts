import { describe, expect, test } from 'bun:test'
import { defaultServices } from '../../src/core/practice/fee.ts'
import { contributionNoticeDue, type PlanClient, planDefaults, planYear, socialSecurityDue } from '../../src/core/practice/plan.ts'

const gmbh: PlanClient = { id: 7, legalForm: 'gmbh', state: 'BW', vatMethod: 'soll', vatPeriod: 'month', vatExtension: false, vatId: 'DE123456788', tradeTaxRate: 400 }
const plan = (c: PlanClient, payroll = false, year = 2026) => planYear(c, year, planDefaults(c, payroll), [`${year - 1}-12-31`])
const due = (list: ReturnType<typeof plan>, ref: string) => list.find((d) => d.ref === ref)?.due

describe('standard deadlines of a year', () => {
  const list = plan(gmbh, true)
  test('§ 18 Abs. 1 UStG, § 108 Abs. 3 AO: tenth day of the next month, moved off a Saturday', () => {
    expect(due(list, 'ustva:7:2026-11')).toBe('2026-12-10')
    expect(due(list, 'ustva:7:2025-12')).toBe('2026-01-12')
    expect(list.filter((d) => d.kind === 'ustva')).toHaveLength(12)
  })
  test('§§ 46 to 48 UStDV: one more month, and a special prepayment on 10 February', () => {
    const extended = plan({ ...gmbh, vatExtension: true })
    expect(due(extended, 'ustva:7:2026-10')).toBe('2026-12-10')
    expect(due(extended, 'ustsva:7:2026')).toBe('2026-02-10')
  })
  test('§ 18a Abs. 1 UStG: the recapitulative statement is due on the 25th, no longer extension', () => {
    expect(due(list, 'zm:7:2026-10')).toBe('2026-11-25')
    expect(due(list, 'zm:7:2026-09')).toBe('2026-10-26')
  })
  test('§ 31 KStG with § 37 EStG, § 19 GewStG: quarterly prepayments', () => {
    expect(list.filter((d) => d.ref.includes(':kst:2026-Q')).map((d) => d.due)).toEqual(['2026-03-10', '2026-06-10', '2026-09-10', '2026-12-10'])
    expect(list.filter((d) => d.ref.includes(':gewst:2026-Q')).map((d) => d.due)).toEqual(['2026-02-16', '2026-05-15', '2026-08-17', '2026-11-16'])
  })
  test('§ 149 Abs. 3 AO, Art. 97 § 36 EGAO: returns for 2024 until 30 April 2026', () => {
    expect(list.filter((d) => d.kind === 'return').map((d) => [d.ref, d.due])).toEqual([['return:7:gewst:2024', '2026-04-30'], ['return:7:kst:2024', '2026-04-30'], ['return:7:ust:2024', '2026-04-30']])
  })
  test('§ 264 Abs. 1, § 325 Abs. 1a HGB: six months for small companies, publication after twelve', () => {
    expect(due(list, 'accounts:7:2025')).toBe('2026-06-30')
    expect(due(list, 'publication:7:2025')).toBe('2026-12-31')
    expect(due(planYear(gmbh, 2026, { ...planDefaults(gmbh, false), accounts: 'large' }, ['2025-12-31']), 'accounts:7:2025')).toBe('2026-03-31')
  })
  test('§ 336 Abs. 1, § 339 Abs. 1 HGB: five months for every cooperative; § 243 Abs. 3 HGB: no fixed day without a duty to disclose', () => {
    const coop: PlanClient = { ...gmbh, legalForm: 'eg' }
    for (const accounts of ['small', 'large'] as const) expect(due(planYear(coop, 2026, { ...planDefaults(coop, false), accounts }, ['2025-12-31']), 'accounts:7:2025')).toBe('2026-05-31')
    expect(plan(coop).filter((d) => ['accounts', 'publication'].includes(d.kind)).map((d) => [d.due, d.law])).toEqual([['2026-05-31', '§ 336 Abs. 1 HGB'], ['2026-12-31', '§ 339 Abs. 1 HGB']])
    for (const legalForm of ['ohg', 'kg', 'gbr', 'partg', 'einzelunternehmen', 'verein', 'stiftung', 'bga', 'kommune'] as const) expect([legalForm, plan({ ...gmbh, legalForm }).filter((d) => ['accounts', 'publication'].includes(d.kind))]).toEqual([legalForm, []])
  })
  test('§ 23 Abs. 1 SGB IV: third last bank day; 24 and 31 December do not count', () => {
    expect(['2026-01', '2026-11', '2026-12'].map(socialSecurityDue)).toEqual(['2026-01-28', '2026-11-26', '2026-12-28'])
    expect(contributionNoticeDue('2026-12')).toEqual({ arrives: '2026-12-22', due: '2026-12-21' })
  })
  test('§ 1 KStG: associations and foundations have corporation tax, a municipality has no return of its own', () => {
    for (const legalForm of ['verein', 'stiftung'] as const) expect(planDefaults({ ...gmbh, legalForm, tradeTaxRate: null }, false)).toMatchObject({ incomeTax: false, corporateTax: true, returns: ['kst', 'ust'] })
    expect(planDefaults({ ...gmbh, legalForm: 'kommune', vatMethod: 'none', vatPeriod: 'none', tradeTaxRate: null }, false)).toMatchObject({ incomeTax: false, corporateTax: false, tradeTax: false, returns: [] })
    const fees = (legalForm: PlanClient['legalForm']) => defaultServices('returns', { legalForm, profitMethod: 'euer', vatMethod: 'none', tradeTaxRate: null }).map((s) => s.service)
    expect([fees('privat'), fees('gbr'), fees('verein'), fees('stiftung'), fees('kommune')]).toEqual([['24.1.1'], ['24.1.2'], ['24.1.3'], ['24.1.3'], []])
  })
  test('a private couple has income tax and nothing of a company', () => {
    const kinds = new Set(plan({ ...gmbh, legalForm: 'privat', vatMethod: 'none', vatPeriod: 'none', vatId: null, tradeTaxRate: null }).map((d) => d.kind))
    expect([...kinds].sort()).toEqual(['payment', 'return'])
  })
  test('every ref is unique', () => expect(new Set(list.map((d) => d.ref)).size).toBe(list.length))
})
