import { describe, expect, test } from 'bun:test'
import type { State } from '../../src/core/tax/est.ts'
import {
  annualReturn,
  assessmentInterest,
  calendar,
  deemedDelivery,
  easter,
  ecSalesList,
  holidays,
  interestStart,
  isWorkday,
  lateFeeMandatoryAfter,
  lateFilingFee,
  latePaymentCharge,
  nextWorkday,
  objectionDeadline,
  prepayments,
  publication,
  vatReturn,
  vatRhythm,
  vatSpecialPrepayment,
  wageTaxReturn,
  wageTaxRhythm,
} from '../../src/core/tax/deadlines.ts'

const e = (euro: number) => Math.round(euro * 100)
const has = (date: string, state: State) => holidays(Number(date.slice(0, 4)), state).some((h) => h.date === date)

describe('holidays', () => {
  test('Easter Sunday 2024 to 2028 and the latest possible date', () => {
    expect([2024, 2025, 2026, 2027, 2028, 2038].map(easter)).toEqual(['2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28', '2028-04-16', '2038-04-25'])
  })

  test('holiday acts of the states: number of holidays in 2026', () => {
    const count = (state: State) => holidays(2026, state).length
    const nationwide = 9
    expect((['BW', 'BY', 'BE', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH'] as const).map(count)).toEqual(
      [12, 12, 10, 10, 10, 10, 11, 10, 11, 11, 12, 11, 11, 10, 11],
    )
    expect(count('BB')).toBe(nationwide + 3) // Reformation Day, Easter Sunday and Whit Sunday
  })

  test('holiday acts of the states: moving and one-time days', () => {
    expect(has('2026-11-18', 'SN')).toBe(true) // Buß- und Bettag
    expect(has('2023-11-22', 'SN')).toBe(true)
    expect(has('2026-06-04', 'NW')).toBe(true) // Fronleichnam
    expect(has('2026-06-04', 'BE')).toBe(false)
    expect(has('2025-05-08', 'BE')).toBe(true)
    expect(has('2026-05-08', 'BE')).toBe(false)
    expect(has('2028-06-17', 'BE')).toBe(true)
    expect(has('2022-03-08', 'MV')).toBe(false)
    expect(has('2023-03-08', 'MV')).toBe(true)
    expect(has('2017-10-31', 'BY')).toBe(true)
  })

  test('Art. 1 Abs. 1 Nr. 2 BayFTG: Assumption Day depends on the municipality', () => {
    expect(isWorkday('2025-08-15', 'BY')).toBe(true)
    expect(isWorkday('2025-08-15', { state: 'BY', local: ['assumption'] })).toBe(false)
    expect(isWorkday('2025-08-15', 'SL')).toBe(false)
  })

  test('§ 193 BGB, § 108 Abs. 3 AO: weekend and holidays in a row', () => {
    expect(nextWorkday('2026-12-25', 'NW')).toBe('2026-12-28')
    expect(nextWorkday('2026-04-03', 'NW')).toBe('2026-04-07')
    expect(nextWorkday('2026-12-28', 'NW')).toBe('2026-12-28')
  })
})

describe('recurring dates', () => {
  test('§ 18 Abs. 1 UStG, § 240 Abs. 3 AO: November 2026 with a grace period that ends on a Sunday', () => {
    expect(vatReturn({ year: 2026, rhythm: 'month', number: 11 }, 'NW')).toMatchObject({ statutory: '2026-12-10', due: '2026-12-10', grace: '2026-12-14' })
  })
  test('§ 46 UStDV: one month more with the extension, also over the turn of the year', () => {
    expect(vatReturn({ year: 2026, rhythm: 'month', number: 11 }, 'NW', true).due).toBe('2027-01-11') // 10 January 2027 is a Sunday
    expect(vatReturn({ year: 2026, rhythm: 'month', number: 12 }, 'NW', true).due).toBe('2027-02-10')
    expect(vatReturn({ year: 2026, rhythm: 'quarter', number: 3 }, 'NW', true).due).toBe('2026-11-10')
  })
  test('§ 47, § 48 UStDV: special prepayment of one eleventh', () => {
    expect(vatSpecialPrepayment(2027, e(11_000.5), 'NW')).toMatchObject({ due: '2027-02-10', amount: e(1_000.04) })
    expect(vatSpecialPrepayment(2027, e(-500), 'NW').amount).toBe(0)
  })
  test('§ 18 Abs. 2 UStG: thresholds of 9,000 and 2,000 euro since 2025, founders monthly again from 2027', () => {
    expect(vatRhythm(e(9_000), 2025)).toBe('quarter')
    expect(vatRhythm(e(9_000.01), 2025)).toBe('month')
    expect(vatRhythm(e(9_000), 2024)).toBe('month')
    expect(vatRhythm(e(2_000), 2026)).toBe('exempt')
    expect(vatRhythm(e(3_000), 2026, true)).toBe('quarter')
    expect(vatRhythm(e(3_000), 2027, true)).toBe('month')
  })
  test('§ 18a UStG: EC sales list on the 25th', () => {
    expect(ecSalesList({ year: 2026, rhythm: 'month', number: 3 }, 'NW').due).toBe('2026-04-27') // 25 April is a Saturday
    const last = ecSalesList({ year: 2026, rhythm: 'quarter', number: 4 }, 'NW')
    expect(last.due).toBe('2027-01-25')
    expect(last.grace).toBeUndefined()
  })
  test('§ 41a EStG: wage tax return', () => {
    expect(wageTaxReturn({ year: 2026, rhythm: 'month', number: 12 }, 'NW').due).toBe('2027-01-11')
    expect(wageTaxReturn({ year: 2026, rhythm: 'year' }, 'NW').statutory).toBe('2027-01-10')
    expect([5_000.01, 5_000, 1_080].map((x) => wageTaxRhythm(e(x)))).toEqual(['month', 'quarter', 'year'])
  })
  test('§ 37 EStG and § 19 GewStG: quarterly prepayments 2026', () => {
    expect(prepayments('est', 2026, 'NW').map((x) => x.due)).toEqual(['2026-03-10', '2026-06-10', '2026-09-10', '2026-12-10'])
    expect(prepayments('gewst', 2026, 'NW').map((x) => x.due)).toEqual(['2026-02-16', '2026-05-15', '2026-08-17', '2026-11-16'])
    expect(prepayments('kst', 2026, 'NW')[0]!.law).toContain('§ 31')
  })
  test('calendar: all dates of a monthly filer in one year, sorted', () => {
    const list = calendar(2027, 'NW', { vat: 'month', vatExtension: true, wageTax: 'month', corporateTax: true, tradeTax: true })
    expect(list.filter((x) => x.label.startsWith('Umsatzsteuer'))).toHaveLength(12)
    expect(list.filter((x) => x.label.startsWith('Lohnsteuer'))).toHaveLength(12)
    expect(list.some((x) => x.label.startsWith('Steuererklärungen 2025') && x.due === '2027-03-01')).toBe(true)
    expect(list.some((x) => x.label === 'Offenlegung Jahresabschluss' && x.due === '2027-12-31')).toBe(true)
    expect(list.map((x) => x.due)).toEqual(list.map((x) => x.due).toSorted())
  })
})

describe('annual returns', () => {
  test('§ 149 Abs. 3 AO, Art. 97 § 36 EGAO: advised filers, tax years 2019 to 2026', () => {
    const due = [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026].map((year) => annualReturn(year, { advised: true }, 'NW').due)
    expect(due).toEqual(['2021-08-31', '2022-08-31', '2023-08-31', '2024-07-31', '2025-06-02', '2026-04-30', '2027-03-01', '2028-02-29'])
  })
  test('§ 149 Abs. 2 AO, Art. 97 § 36 EGAO: filers without adviser', () => {
    const due = [2020, 2021, 2022, 2023, 2024, 2025, 2026].map((year) => annualReturn(year, { advised: false }, 'BE').due)
    expect(due).toEqual(['2021-11-01', '2022-10-31', '2023-10-02', '2024-09-02', '2025-07-31', '2026-07-31', '2027-08-02'])
  })
  test('§ 149 Abs. 2 Satz 2, Abs. 3 AO: farming with a different business year', () => {
    expect(annualReturn(2024, { advised: true, farming: true }, 'NW').due).toBe('2026-09-30')
    expect(annualReturn(2025, { advised: true, farming: true }, 'NW').statutory).toBe('2027-07-31')
    expect(annualReturn(2025, { advised: false, farming: true }, 'NW').statutory).toBe('2027-01-31')
  })
  test('§ 152 Abs. 2 AO: mandatory late filing fee after 14 months, longer until 2024', () => {
    expect([2022, 2023, 2024, 2025].map((year) => lateFeeMandatoryAfter(year, false, 'NW'))).toEqual(['2024-07-31', '2025-06-02', '2026-04-30', '2027-03-01'])
  })
  test('§ 325 Abs. 1a HGB: publication within twelve months', () => {
    expect(publication('2025-12-31').due).toBe('2026-12-31')
    expect(publication('2026-02-28').due).toBe('2027-02-28')
    expect(publication('2027-02-28').due).toBe('2028-02-29')
    expect(publication('2025-12-31', true).due).toBe('2026-04-30')
  })
})

describe('objection', () => {
  test('§ 122 Abs. 2 Nr. 1, § 355 AO: fourth day since 2025, end moved by Corpus Christi', () => {
    expect(objectionDeadline('2026-04-30', 'NW')).toMatchObject({ delivered: '2026-05-04', end: '2026-06-05' })
    expect(objectionDeadline('2026-04-30', 'BE').end).toBe('2026-06-04')
  })
  test('§ 122 Abs. 2 AO until 2024: third day, both ends moved', () => {
    expect(objectionDeadline('2024-12-27', 'NW')).toMatchObject({ delivered: '2024-12-30', end: '2025-01-30' })
    expect(objectionDeadline('2024-12-30', 'NW')).toMatchObject({ delivered: '2025-01-02', end: '2025-02-03' })
  })
  test('§ 108 Abs. 3 AO: the fourth day is a Saturday', () => {
    expect(deemedDelivery('2026-06-16', 'electronic', 'NW')).toBe('2026-06-22')
  })
  test('§ 188 Abs. 3 BGB: end of a short month', () => {
    expect(objectionDeadline('2025-01-27', 'NW')).toMatchObject({ delivered: '2025-01-31', end: '2025-02-28' })
  })
  test('§ 122 Abs. 2, § 356 Abs. 2 AO: later receipt and missing instruction', () => {
    expect(objectionDeadline('2026-04-30', 'NW', { received: '2026-05-08' }).end).toBe('2026-06-08')
    expect(objectionDeadline('2026-04-30', 'NW', { missingInstruction: true }).end).toBe('2027-05-04')
    expect(objectionDeadline('2026-04-30', 'NW', { delivery: 'served' }).delivered).toBe('2026-04-30')
  })
})

describe('charges and interest', () => {
  test('§ 240 AO: nothing within three days, then 1 % per started month on 50 euro steps', () => {
    expect(latePaymentCharge(e(1_049), '2026-03-10', '2026-03-13', 'NW').charge).toBe(0)
    expect(latePaymentCharge(e(1_049), '2026-03-10', '2026-03-14', 'NW')).toEqual({ months: 1, charge: e(10) })
    expect(latePaymentCharge(e(1_049), '2026-03-10', '2026-04-10', 'NW').months).toBe(1)
    expect(latePaymentCharge(e(1_049), '2026-03-10', '2026-04-11', 'NW')).toEqual({ months: 2, charge: e(20) })
    expect(latePaymentCharge(e(1_000), '2026-03-10', '2026-03-11', 'NW', true).charge).toBe(e(10))
  })
  test('§ 152 Abs. 5 AO: 0.25 % of the remaining tax per started month, at least 25 euro', () => {
    const late = { due: '2027-03-01', filed: '2027-05-15', kind: 'annual' } as const
    expect(lateFilingFee({ ...late, tax: e(10_000), credited: e(4_000) })).toEqual({ months: 3, fee: e(75) })
    expect(lateFilingFee({ ...late, tax: e(50_000) })).toEqual({ months: 3, fee: e(375) })
    expect(lateFilingFee({ ...late, tax: e(50_000_000) }).fee).toBe(e(25_000))
    // 3 x 0.25 % of 53,466.67 is 401.00; only the total is cut to full euros (§ 152 Abs. 10 AO)
    expect(lateFilingFee({ ...late, tax: 5_346_667 }).fee).toBe(e(401))
    expect(lateFilingFee({ ...late, filed: '2027-03-01', tax: e(50_000) }).fee).toBe(0)
  })
  test('§ 152 Abs. 6, 7 AO: trade tax base 25 euro, assessment of income 0.0625 %', () => {
    const late = { due: '2027-03-01', filed: '2027-03-02' }
    expect(lateFilingFee({ ...late, kind: 'tradeTaxBase' }).fee).toBe(e(25))
    expect(lateFilingFee({ ...late, kind: 'assessment', income: e(100_000) }).fee).toBe(e(62))
  })
  test('§ 233a Abs. 2 AO, Art. 97 § 36 EGAO: start of the interest period', () => {
    expect([2019, 2021, 2022, 2023, 2024, 2025].map((year) => interestStart(year))).toEqual(['2021-10-01', '2023-10-01', '2024-09-01', '2025-07-01', '2026-06-01', '2027-04-01'])
    expect(interestStart(2025, true)).toBe('2027-12-01')
  })
  test('§ 238 Abs. 1a AO: 0.15 % per full month', () => {
    const r = assessmentInterest({ taxYear: 2023, difference: e(10_030), effective: '2025-12-31' })
    expect(r).toMatchObject({ start: '2025-07-01', months: 6, interest: e(90) })
    expect(assessmentInterest({ taxYear: 2023, difference: e(10_030), effective: '2025-12-30' }).months).toBe(5)
  })
  test('§ 238 Abs. 1a Nr. 3, Abs. 1b AO (JStG 2026): 0.3 % from 1 January 2027, split period', () => {
    const r = assessmentInterest({ taxYear: 2024, difference: e(10_000), effective: '2027-03-15' })
    expect(r.months).toBe(9)
    expect(r.parts.map((p) => [p.days, p.rate, p.interest])).toEqual([[210, 15, e(105)], [60, 30, e(60)]])
    expect(r.interest).toBe(e(165))
  })
  test('§ 233a Abs. 3 Satz 3, § 239 Abs. 2 AO: refund from the day of payment, rounded up, small amounts dropped', () => {
    const refund = { taxYear: 2023, difference: e(-7_000), effective: '2026-01-31' }
    expect(assessmentInterest(refund).interest).toBe(e(-74)) // 7 x 0.15 % x 7,000 = 73.50
    expect(assessmentInterest({ ...refund, paidOn: '2025-10-15' })).toMatchObject({ start: '2025-10-15', months: 3, interest: e(-32) })
    expect(assessmentInterest({ ...refund, difference: e(-500) }).interest).toBe(0)
    // From 30 November three months end on the last day of February (§ 108 AO, § 188 Abs. 3 BGB): 3 x 0.15 % x 10,000, each month 30 days (§ 238 Abs. 1b AO)
    const late = { taxYear: 2023, difference: e(-10_000), paidOn: '2025-11-30' }
    expect(assessmentInterest({ ...late, effective: '2026-02-28' })).toMatchObject({ months: 3, interest: e(-45) })
    expect(assessmentInterest({ ...late, effective: '2026-02-27' })).toMatchObject({ months: 2, interest: e(-30) })
  })
})
