import { describe, expect, test } from 'bun:test'
import { claimInterest, dayAfterDue, fullInterest, lateCharge, lateFee, litigationInterest, runInterest, suspensionInterest } from '../../src/core/tax/charges.ts'
import { INTEREST_RATES } from '../../src/core/tax/deadlines.ts'

const e = (euro: number) => Math.round(euro * 100)
const paid = (...list: [string, number][]) => list.map(([date, euro]) => ({ date, amount: e(euro) }))
const est2018 = { taxYear: 2018, farming: false }

describe('§ 238 AO: full months and rates (AEAO zu § 238 and § 234)', () => {
  test('AEAO zu § 238 Nr. 3: 10,000 euro from 1.4.2018 to 3.8.2022', () => {
    const run = runInterest(e(10_000), '2018-04-01', '2022-08-03', INTEREST_RATES)
    expect(run.months).toBe(52)
    expect(run.parts.map((p) => [p.from, p.to, p.days, p.rate, p.cents])).toEqual([['2018-04-01', '2018-12-31', 270, 50, e(450)], ['2019-01-01', '2022-07-31', 1290, 15, e(645)]])
    expect(run.cents).toBe(e(1_095))
  })
  test('AEAO zu § 234 Nr. 6: when a month is full', () => {
    expect(runInterest(e(100), '2004-05-14', '2004-06-14').months).toBe(1)
    expect(runInterest(e(100), '2004-05-14', '2004-06-11').months).toBe(0)
    expect(runInterest(e(100), '2005-02-01', '2005-02-28').months).toBe(1)
    expect(runInterest(e(100), '2020-04-01', '2020-04-30').months).toBe(1) // AEAO zu § 233a Nr. 6
  })
  test('§ 188 Abs. 3 BGB: a month that starts on the 31st ends on the last day of a short month', () => {
    expect(runInterest(e(100), '2026-01-31', '2026-02-27').months).toBe(0)
    expect(runInterest(e(100), '2026-01-31', '2026-02-28').months).toBe(1)
    // three full months are 1.5 %, however long February is
    expect(runInterest(e(10_000), '2025-11-30', '2026-02-28').cents).toBe(e(150))
  })
  test('§ 238 Abs. 1a Nr. 2, 3 AO: 0.15 % until 2026, 0.3 % from 2027', () => {
    const run = runInterest(e(10_000), '2026-10-01', '2027-03-31', INTEREST_RATES)
    expect(run.parts.map((p) => [p.days, p.rate, p.cents])).toEqual([[90, 15, e(45)], [90, 30, e(90)]])
  })
})

describe('§ 233a AO: official examples of the AEAO zu § 233a', () => {
  test('Beispiel 1 and 14, 15: additional payment, voluntary payment before the assessment', () => {
    const step = { effective: '2020-12-11', target: e(20_000), special: [] }
    const base = { ...est2018, prepayments: e(13_000), steps: [step] }
    expect(fullInterest({ ...base, payments: paid(['2018-12-10', 13_000]) })[0]).toMatchObject({ fixed: e(84), waived: 0 })
    expect(fullInterest({ ...base, payments: paid(['2018-12-10', 13_000], ['2020-04-27', 4_025]) })[0]).toMatchObject({ fixed: e(84), waived: e(42) })
    expect(fullInterest({ ...base, payments: paid(['2018-12-10', 13_000], ['2020-04-27', 8_025]) })[0]).toMatchObject({ fixed: e(84), waived: e(74) })
  })
  test('Beispiel 2: only what was paid earns interest, from the day of payment', () => {
    const [r] = fullInterest({ ...est2018, prepayments: e(13_000), steps: [{ effective: '2020-12-11', target: 0, special: [] }], payments: paid(['2020-06-08', 5_000]) })
    expect(r!.fixed).toBe(e(-45))
  })
  test('Beispiel 3: a voluntary overpayment earns nothing', () => {
    const [r] = fullInterest({ ...est2018, prepayments: e(23_000), steps: [{ effective: '2020-07-24', target: e(12_000), special: [] }], payments: paid(['2018-12-10', 23_000], ['2020-06-18', 7_000]) })
    expect(r!.fixed).toBe(e(-50)) // 49.50
  })
  test('Beispiel 4: split into parts with their own start', () => {
    const [r] = fullInterest({ ...est2018, prepayments: e(10_550), steps: [{ effective: '2020-12-11', target: e(14_801), special: [{ amount: e(-3_566), arose: 2019 }, { amount: e(1_167), arose: 2020 }] }], payments: paid(['2018-12-10', 10_550]) })
    expect(r!.parts.map((p) => [p.start, p.amount])).toEqual([['2020-04-01', e(6_650)], ['2021-04-01', e(-3_566)], ['2022-04-01', e(1_167)]])
  })
  test('Beispiel 6: two parts in favour of the office', () => {
    const [r] = fullInterest({ ...est2018, prepayments: e(12_000), steps: [{ effective: '2021-12-13', target: e(16_924), special: [{ amount: e(1_209), arose: 2019 }] }], payments: paid(['2018-12-10', 12_000]) })
    expect(r!.parts.map((p) => p.cents)).toEqual([e(111), e(14.4)])
    expect(r!.fixed).toBe(e(125))
  })
  test('Beispiel 7: refund, the start of the second part is not reached', () => {
    const [r] = fullInterest({ ...est2018, prepayments: e(12_750), steps: [{ effective: '2020-12-14', target: e(259), special: [{ amount: e(-1_910), arose: 2019 }] }], payments: paid(['2018-03-10', 3_000], ['2018-06-10', 3_250], ['2018-09-10', 3_250], ['2018-12-10', 3_250]) })
    expect(r!.fixed).toBe(e(-127))
  })
  test('Beispiel 8: the last payment is refunded first', () => {
    const [r] = fullInterest({ ...est2018, prepayments: e(12_650), steps: [{ effective: '2021-12-13', target: e(276), special: [{ amount: e(-2_087), arose: 2019 }] }], payments: paid(['2018-03-10', 1_250], ['2018-06-10', 1_250], ['2018-09-10', 2_500], ['2018-12-10', 2_500], ['2021-09-03', 5_000]) })
    expect(r!.parts.map((p) => p.lines.map((l) => [l.run.base, l.run.months, l.cents]))).toEqual([[[e(5_000), 3, e(-22.5)], [e(5_100), 20, e(-153)]], [[e(2_050), 8, e(-24.6)]]])
    expect(r!.fixed).toBe(e(-201))
  })
  const example9 = {
    ...est2018, prepayments: e(9_550), payments: paid(['2018-03-10', 1_000], ['2018-06-10', 2_000], ['2018-09-10', 2_000], ['2018-12-10', 2_000], ['2021-06-02', 2_550]),
    steps: [{ effective: '2022-12-12', target: e(7_376), special: [{ amount: e(1_171), arose: 2019 }, { amount: e(-7_474), arose: 2020 }] }],
  }
  test('Beispiel 9: earlier interest falls away from the start of the later part', () => {
    const [r] = fullInterest(example9)
    expect(r!.parts.map((p) => p.cents)).toEqual([e(196.8), e(34.5), e(-25.8 - 49.2 - 13.8)])
    expect(r!.fixed).toBe(e(142))
  })
  test('Beispiel 13: the next amendment builds on what is left of the payments', () => {
    const r = fullInterest({ ...example9, steps: [...example9.steps, { effective: '2024-03-29', target: e(4_297), special: [{ amount: e(-3_079), arose: 2019 }] }] })[1]!
    expect(r.carried).toBe(e(142))
    expect(r.parts[0]!.lines.map((l) => [l.run.base, l.run.months])).toEqual([[e(376), 33], [e(2_674), 35]])
    expect(r.fixed).toBe(e(-17))
  })
  test('Beispiel 11: a second additional payment adds up', () => {
    const r = fullInterest({ ...est2018, prepayments: e(13_000), payments: paid(['2018-12-10', 13_000]), steps: [{ effective: '2020-12-14', target: e(20_000), special: [] }, { effective: '2021-10-04', target: e(21_000), special: [] }] })
    expect(r.map((s) => s.fixed)).toEqual([e(84), e(111)])
  })
  test('Beispiel 12: refund after an additional payment, under 10 euro nothing is fixed (§ 239 Abs. 2 Satz 2 AO)', () => {
    const r = fullInterest({ ...est2018, prepayments: e(13_000), payments: paid(['2018-12-10', 13_000], ['2021-06-15', 7_000]), steps: [{ effective: '2020-12-14', target: e(20_000), special: [] }, { effective: '2021-10-15', target: e(15_000), special: [] }] })
    expect(r[1]).toMatchObject({ total: e(-6), fixed: 0 })
  })
  test('Nr. 40: what was refunded only on paper counts as a payment on the day of the assessment', () => {
    // 1st step: part one -5,000, part two +3,000 from 2019. Only 2,000 go back, so 3,000 stay in place, paid on 14.12.2020.
    const r = fullInterest({
      ...est2018, prepayments: e(13_000), payments: paid(['2018-12-10', 13_000]),
      steps: [{ effective: '2020-12-14', target: e(11_000), special: [{ amount: e(3_000), arose: 2019 }] }, { effective: '2021-10-15', target: e(8_000), special: [] }],
    })
    expect(r[1]!.parts[0]!.lines[0]!.run).toMatchObject({ from: '2020-12-14', base: e(3_000), months: 10 })
  })
  test('VAT with a surplus of input tax: the refund earns interest from the start', () => {
    const [r] = fullInterest({ taxYear: 2024, farming: false, prepayments: e(-5_000), payments: paid(['2024-12-31', -5_000]), steps: [{ effective: '2026-12-01', target: e(-15_000), special: [] }] })
    expect(r!.fixed).toBe(e(-90)) // 10,000 x 6 x 0.15 %
  })
})

describe('§§ 234, 235 AO', () => {
  const place = 'BY' as const
  const start = (due: string) => dayAfterDue(due, place)
  test('AEAO zu § 234 Nr. 4: the start follows the extended day of payment', () => {
    expect([start('2004-03-12'), start('2004-03-13')]).toEqual(['2004-03-13', '2004-03-16'])
  })
  const months = (first: string, count: number) => Array.from({ length: count }, (_, i) => `${2004 + Math.floor((3 + i) / 12)}-${String(((3 + i) % 12) + 1).padStart(2, '0')}-01`).map((date) => ({ date, amount: e(300) })).filter((d) => d.date >= first)
  test('AEAO zu § 234 Nr. 3: twelve instalments of 300 euro, 117 euro; revoked, 85 euro', () => {
    expect(claimInterest({ start: start('2004-02-25'), instalments: months('2004-04-01', 12), place })).toMatchObject({ fixed: e(117) })
    expect(claimInterest({ start: start('2004-02-25'), instalments: [...months('2004-04-01', 5), { date: '2004-09-01', amount: e(2_100) }], place })).toMatchObject({ total: e(85.5), fixed: e(85) })
  })
  test('AEAO zu § 234 Nr. 8: rounding goes to the last instalment', () => {
    const plan = (...euros: number[]) => euros.map((n, i) => ({ date: `2026-0${i + 4}-14`, amount: e(n) }))
    const first = claimInterest({ start: '2026-03-15', instalments: plan(1_400, 1_400, 1_415), place })
    expect(first.lines.map((l) => l.cents)).toEqual([e(7), e(14), e(21)])
    const second = claimInterest({ start: '2026-03-15', instalments: plan(1_405, 1_405, 1_405), place })
    expect(second.lines.map((l) => l.cents)).toEqual([e(7.02), e(14.05), e(20.85)])
    expect([first.fixed, second.fixed]).toEqual([e(42), e(41)])
  })
  test('AEAO zu § 234 Nr. 9: several claims in one plan', () => {
    const one = (due: string, ...list: [string, number][]) => claimInterest({ start: start(due), instalments: paid(...list), place }).fixed
    expect(one('2004-12-10', ['2005-07-14', 850])).toBe(e(29))
    expect(one('2005-03-10', ['2005-07-14', 300])).toBe(0)
    expect(one('2005-05-18', ['2005-09-14', 11_150])).toBe(e(167))
    expect(one('2005-05-18', ['2005-07-14', 800], ['2005-08-14', 3_000], ['2005-09-14', 4_000])).toBe(e(94))
  })
  test('AEAO zu § 235 Nr. 6: evaded income tax 2011, less the interest under § 233a for the same time', () => {
    const run = (amount: number, credited = 0) => claimInterest({ start: '2012-07-19', instalments: paid(['2013-07-17', amount]), credited: e(credited) })
    expect(run(10_000, 100)).toMatchObject({ fixed: e(450) })
    expect(run(550)).toMatchObject({ fixed: e(30) })
    expect(claimInterest({ start: '2012-09-11', instalments: paid(['2013-07-17', 275]) }).fixed).toBe(e(12))
    expect(claimInterest({ start: '2012-12-11', instalments: paid(['2013-07-17', 275]) }).fixed).toBe(0)
  })
  test('AEAO zu § 235 Nr. 6: evaded VAT, July and the year 2017', () => {
    const one = (from: string, to: string, amount: number, credited = 0) => claimInterest({ start: from, instalments: paid([to, amount]), credited: e(credited) }).fixed
    expect(one('2017-08-11', '2018-06-18', 1_900)).toBe(e(95))
    expect(one('2018-06-19', '2019-08-26', 1_900, 8)).toBe(e(125))
    expect(one('2017-08-15', '2018-06-11', 5_700)).toBe(e(256))
    expect(one('2018-06-12', '2019-08-26', 5_700, 25)).toBe(e(374))
    expect(one('2018-06-12', '2019-08-26', 19_000, 85)).toBe(e(1_245))
  })
})

describe('§§ 236, 237 AO', () => {
  test('§ 236 Abs. 1 AO: from the day of the action, for later payments from their day, rounded in favour of the taxpayer', () => {
    // 4,000 x 14 x 0.5 % = 280; 1,020 is cut to 1,000 because the shortest term carries the rounding (AEAO zu § 236 Nr. 3): 1,000 x 9 x 0.5 % = 45
    const r = litigationInterest({ pending: '2025-02-10', refunded: '2026-04-15', payments: paid(['2024-11-20', 4_000], ['2025-07-01', 1_020]) })
    expect(r.lines.map((l) => [l.run.from, l.run.months, l.cents])).toEqual([['2025-02-10', 14, e(-280)], ['2025-07-01', 9, e(-45)]])
    expect(r.fixed).toBe(e(-325))
    expect(litigationInterest({ pending: '2025-02-10', refunded: '2026-04-15', payments: paid(['2024-11-20', 1_050]), credited: e(10) }).fixed).toBe(e(-64)) // 73.50 - 10 = 63.50
  })
  test('§ 237 Abs. 2 AO: from the objection, not before the due date or the start of the suspension', () => {
    const base = { amount: e(6_430), objection: '2025-03-12', due: '2025-04-03', end: '2026-10-05' }
    expect(suspensionInterest(base)).toMatchObject({ start: '2025-04-03', fixed: e(576) }) // 6,400 x 18 x 0.5 %
    expect(suspensionInterest({ ...base, effectiveFrom: '2025-05-20' })).toMatchObject({ start: '2025-05-20', fixed: e(512) }) // 16 months
    expect(suspensionInterest({ ...base, credited: e(30) }).fixed).toBe(e(546))
  })
})

describe('§ 240 AO', () => {
  const base = { amount: e(2_070), due: '2026-03-10', place: 'BW' as const }
  test('1 % per started month on the amount cut to 50 euro, nothing within three days', () => {
    expect(lateCharge({ ...base, payments: paid(['2026-03-13', 2_070]), asOf: '2026-12-29' }).charge).toBe(0)
    expect(lateCharge({ ...base, payments: paid(['2026-04-11', 2_070]), asOf: '2026-12-29' })).toMatchObject({ months: 2, charge: e(41) }) // 2,050 x 2 %
    expect(lateCharge({ ...base, payments: [], asOf: '2026-06-01' })).toMatchObject({ months: 3, charge: e(61.5) })
  })
  test('part payments: every started month counts what was open', () => {
    // month 1: 2,050; months 2 and 3: 1,070 -> 1,050
    expect(lateCharge({ ...base, payments: paid(['2026-04-02', 1_000], ['2026-05-20', 1_070]), asOf: '2026-12-29' })).toMatchObject({ months: 3, charge: e(20.5 + 10.5 + 10.5) })
  })
  test('§ 240 Abs. 1 Satz 3 AO: no default before the return was filed', () => {
    expect(lateCharge({ ...base, filed: '2026-04-20', payments: paid(['2026-04-23', 2_070]), asOf: '2026-12-29' }).charge).toBe(0)
    expect(lateCharge({ ...base, filed: '2026-04-20', payments: paid(['2026-04-24', 2_070]), asOf: '2026-12-29' })).toMatchObject({ months: 1, charge: e(20.5) })
  })
})

describe('§ 152 AO', () => {
  const annual = { kind: 'annual' as const, taxYear: 2024, advised: true, place: 'BW' as const, tax: e(12_000), credited: e(4_000) }
  test('Abs. 2, 5: mandatory after 16 months for 2024, 25 euro at least', () => {
    // due 30.4.2026; 3.9.2026 is the fifth started month; 0.25 % of 8,000 are 20 euro
    expect(lateFee({ ...annual, filed: '2026-09-03' })).toMatchObject({ deadline: '2026-04-30', mandatoryAfter: '2026-04-30', duty: 'mandatory', months: 5, fee: e(125) })
    expect(lateFee({ ...annual, filed: '2026-04-30' })).toMatchObject({ duty: 'none', months: 0, fee: 0 })
  })
  test('Abs. 1: without adviser there is a time in which the office decides', () => {
    // due 31.7.2025, mandatory after 30.4.2026; 0.25 % of 20,000 are 50 euro a month
    expect(lateFee({ ...annual, advised: false, tax: e(24_000), filed: '2026-01-15' })).toMatchObject({ deadline: '2025-07-31', duty: 'discretion', months: 6, fee: e(300) })
    expect(lateFee({ ...annual, advised: false, tax: e(24_000), filed: '2026-05-04' })).toMatchObject({ duty: 'mandatory', months: 10, fee: e(500) })
  })
  test('Abs. 3: extension, zero tax and refunds take away the duty, not the fee', () => {
    expect(lateFee({ ...annual, filed: '2026-09-03', extended: '2026-07-31' })).toMatchObject({ deadline: '2026-07-31', duty: 'discretion', months: 2, fee: e(50) })
    expect(lateFee({ ...annual, filed: '2026-09-03', tax: 0, credited: 0 })).toMatchObject({ duty: 'discretion', fee: e(125) })
    expect(lateFee({ ...annual, filed: '2026-09-03', credited: e(12_000) })).toMatchObject({ duty: 'discretion', fee: e(125) })
    expect(lateFee({ ...annual, filed: '2026-07-31', extended: '2026-07-31' })).toMatchObject({ duty: 'none', fee: 0 })
  })
  test('Abs. 2 Nr. 3: a return asked for early is mandatory from that day', () => {
    expect(lateFee({ ...annual, ordered: '2026-01-31', filed: '2026-02-10' })).toMatchObject({ deadline: '2026-02-02', duty: 'mandatory', months: 1, fee: e(25) })
  })
  test('Abs. 5 Satz 3: who did not have to expect a duty counts from the day in the letter', () => {
    expect(lateFee({ ...annual, advised: false, requested: '2026-06-30', filed: '2026-08-05' })).toMatchObject({ deadline: '2026-06-30', months: 2, fee: e(50) })
  })
  test('Abs. 9: without a return the months run until the assessment', () => {
    expect(lateFee({ ...annual, filed: null, effective: '2026-10-14' })).toMatchObject({ months: 6, fee: e(150) })
  })
  test('Abs. 6, 7: trade tax base and assessments of income', () => {
    expect(lateFee({ ...annual, kind: 'base', filed: '2026-09-03' })).toMatchObject({ duty: 'mandatory', fee: e(125) })
    expect(lateFee({ ...annual, kind: 'income', income: e(180_000), filed: '2026-09-03' })).toMatchObject({ fee: e(562) }) // 112.50 x 5
  })
  test('Abs. 5 Satz 1, AEAO zu § 152 Nr. 8: § 48a, § 50a and capital gains tax take 0.25 % of the whole tax, 10 euro at least', () => {
    expect(lateFee({ kind: 'event', due: '2026-10-12', filed: '2026-12-01', tax: e(9_000), place: 'BW' })).toMatchObject({ duty: 'discretion', months: 2, fee: e(45) })
    expect(lateFee({ kind: 'event', due: '2026-10-12', filed: '2026-12-01', tax: e(900), place: 'BW' })).toMatchObject({ fee: e(20) })
  })
  test('Abs. 8: no formula for monthly and quarterly returns', () => {
    expect(lateFee({ kind: 'periodic', due: '2026-11-10', filed: '2026-12-20', tax: e(9_000), place: 'BW' })).toMatchObject({ duty: 'discretion', months: 2, fee: null })
  })
  test('Abs. 10: full euros, 25,000 euro at most; the rounding comes last', () => {
    expect(lateFee({ ...annual, tax: e(3_000_000), credited: 0, filed: '2026-09-03' }).fee).toBe(e(25_000))
    // 10,026 x 0.25 % x 16 = 401.04
    expect(lateFee({ ...annual, taxYear: 2025, tax: e(10_026), credited: 0, filed: '2028-06-20' })).toMatchObject({ deadline: '2027-03-01', months: 16, fee: e(401) })
  })
})
