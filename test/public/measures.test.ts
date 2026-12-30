import { describe, expect, test } from 'bun:test'
import { enforcementRules } from '../../src/core/public/enforcement.ts'
import { askAgain, avertedFee, earliestAppointment, entryDue, leastBid, mayEnter, mortgageFee, mortgageProblem, saleFee, saleFrom } from '../../src/core/public/measures.ts'

const { NW, BB, SN, NI, BW, BY } = enforcementRules as Record<string, (typeof enforcementRules)[string]>

describe('Vollstreckung: Vermögensauskunft, Versteigerung, Sicherungshypothek', () => {
  test('Fristen der Vermögensauskunft (§ 284 AO, §§ 802f, 882d ZPO)', () => {
    // Served on 5 March, the month ends with 5 April (§ 108 AO, §§ 187, 188 BGB): the appointment is on the 6th at the earliest.
    expect([earliestAppointment(NW!.disclosure, '2026-03-05'), earliestAppointment(NW!.disclosure, '2026-03-31'), earliestAppointment(NW!.disclosure, '2026-01-31')]).toEqual(['2026-04-06', '2026-05-01', '2026-03-01'])
    expect(earliestAppointment(BY!.disclosure, '2026-03-31')).toBe('2026-04-15')
    expect(askAgain('2026-04-30')).toBe('2028-05-01')
    expect([entryDue(NI!.disclosure, '2026-05-10'), entryDue(BY!.disclosure, '2026-05-10')]).toEqual(['2026-06-11', '2026-05-25'])
    expect([mayEnter('absent', 'refused', '2026-04-30', '2026-04-30'), mayEnter('unpaid', 'given', '2026-04-30', '2026-05-30'), mayEnter('unpaid', 'given', '2026-04-30', '2026-05-31'), mayEnter('hopeless', 'absent', '2026-04-30', '2026-05-31')]).toEqual([true, false, true, false])
  })

  test('Gebühren der Verwertung in den Ländern', () => {
    // NRW: 25 € and 2 % of 1.234 €, cut to full euros; online 20 € and 1,5 % for each thing; above three hours 4 € for each quarter begun.
    expect(saleFee(NW!, 'onSite', [1_234_50], 5_000_00)).toBe(49_00)
    expect(saleFee(NW!, 'onSite', [1_234_50], 1_000_00)).toBe(45_00)
    expect(saleFee(NW!, 'onSite', [1_000_00], 5_000_00, 3.6)).toBe(45_00 + 12_00)
    expect(saleFee(NW!, 'online', [1_000_00, 200_00], 5_000_00)).toBe(35_00 + 23_00)
    expect(avertedFee(NW!, 'onSite', [1_000_00], 5_000_00)).toBe(22_50)
    expect([saleFee(BB!, 'onSite', [500_00], 9_000_00), saleFee(BB!, 'onSite', [2_500_00], 9_000_00), saleFee(BB!, 'onSite', [], 9_000_00)]).toEqual([40_00, 85_00, 40_00])
    expect(saleFee(SN!, 'online', [2_500_00], 9_000_00)).toBe(95_00)
    expect([saleFee(NI!, 'onSite', [500_00], 9_000_00), saleFee(NI!, 'onSite', [5_000_00], 9_000_00)]).toEqual([80_00, 215_00])
    expect([saleFee(BW!, 'onSite', [5_000_00], 9_000_00), saleFee(BW!, 'onSite', [6_100_00], 9_000_00), avertedFee(BW!, 'onSite', [5_000_00], 9_000_00)]).toEqual([150_00, 175_00, 30_00])
    expect([saleFee(BY!, 'onSite', [500_00], 9_000_00), saleFee(null, 'onSite', [500_00], 9_000_00)]).toEqual([null, null])
  })

  test('Mindestgebot und Wartezeit (§§ 298, 300 AO, § 817a ZPO)', () => {
    expect(saleFrom('2026-06-10')).toBe('2026-06-18')
    expect([leastBid(301_00, 0, BW!.sale.least), leastBid(300_00, 200_00, BW!.sale.least), leastBid(300_00, 0, NW!.sale.least)]).toEqual([150_50, 200_00, 0])
  })

  test('Sicherungshypothek erst über 750 € ohne Zinsen, bei mehreren Grundstücken für jeden Teil (§§ 866, 867 ZPO)', () => {
    expect(mortgageProblem([760_00], 760_00, 10_00)).toContain('mehr als 750 €')
    expect(mortgageProblem([760_01], 760_01, 10_00)).toBeNull()
    expect(mortgageProblem([1_000_00, 750_00], 1_750_00, 0)).toContain('jeder Teil')
    expect(mortgageProblem([1_000_00, 700_00], 1_750_00, 0)).toContain('zusammen nicht')
    expect([mortgageFee(NW!, 1_500_00), mortgageFee(NI!, 1_500_00), mortgageFee(BB!, 1_500_00), mortgageFee(null, 1_500_00)]).toEqual([60_00, 40_00, 0, null])
  })
})
