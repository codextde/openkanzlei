import { describe, expect, test } from 'bun:test'
import { calculateGlobe, chargedParents, emptyGlobe, emptyGlobeState, emptyUnit, type Globe, type GlobeState, type GlobeUnit, substance, unitFigures } from '../../src/core/tax/reliefs/globe.ts'
import { emptyState, safeHarbour } from '../../src/core/tax/reliefs/minimumTax.ts'

const euro = (n: number) => n * 100
/** Income and taxes stand for the finished figures of the unit. */
const unit = (id: string, country: string, income: number, taxes: number, more: Partial<GlobeUnit> = {}): GlobeUnit => ({ ...emptyUnit(id, country), name: id, income: euro(income - taxes), taxExpense: euro(taxes), current: euro(taxes), holders: id === 'top' ? [] : [{ unit: 'top', share: 100 }], ...more })
const globe = (units: GlobeUnit[], states: (Partial<GlobeState> & { country: string })[] = [], more: Partial<Globe> = {}): Globe => ({ ...emptyGlobe(), units, states: states.map((s) => ({ ...emptyGlobeState(s.country), ...s })), ...more })
const stateOf = (g: Globe, country: string, year = 2026) => calculateGlobe(g, year).blocks.find((b) => b.country === country)!
const top = unit('top', 'DE', 0, 0)

describe('MinStG, Einheit', () => {
  test('§§ 15, 18, 19: Jahresüberschuss vor Steuern mit Korrekturen', () => {
    // 800.000 after 200.000 of taxes, a fine of 60.000 back, a dividend of 100.000 out: 960.000.
    const u = { ...emptyUnit('a'), income: euro(800_000), taxExpense: euro(200_000), corrections: [{ item: 'fines' as const, amount: euro(60_000), other: '', note: '' }, { item: 'dividends' as const, amount: euro(-100_000), other: '', note: '' }] }
    expect(unitFigures(u).income).toBe(euro(960_000))
  })
  test('§ 44, § 50 Abs. 1: latente Steuern höchstens zu 15 %', () => {
    // Deferred 50.000 at 25 % become 30.000 at 15 %; 10.000 of them do not count: (50.000 - 10.000) x 15 / 25 = 24.000.
    const u = { ...emptyUnit('a'), current: euro(150_000), deferred: euro(50_000), deferredRate: 25 }
    expect(unitFigures(u)).toMatchObject({ deferred: euro(30_000), recast: euro(20_000), taxes: euro(180_000) })
    expect(unitFigures({ ...u, corrections: [{ item: 'excluded', amount: euro(-10_000), other: '', note: '' }] }).taxes).toBe(euro(174_000))
    // At 9 % they stay as booked; uncertain taxes go out (§ 48 Nr. 4).
    expect(unitFigures({ ...u, deferredRate: 9, corrections: [{ item: 'uncertain', amount: euro(-20_000), other: '', note: '' }] }).taxes).toBe(euro(180_000))
  })
})

describe('MinStG, Staat', () => {
  test('§§ 53, 54, 58, 62: effektiver Satz, Freibetrag des Jahres, Steuererhöhungsbetrag', () => {
    // Income 10.000.000 - 2.000.000, taxes 900.000 + 60.000: 12 %, so 3 %. Allowance 2026: 5 m x 9,4 % + 10 m x 7,4 % = 1.210.000. 6.790.000 x 3 % = 203.700.
    const b = stateOf(globe([top, unit('a', 'IE', 10_000_000, 900_000, { payroll: euro(5_000_000) }), unit('b', 'IE', -2_000_000, 60_000, { assets: euro(10_000_000) })]), 'IE')
    expect(b).toMatchObject({ income: euro(8_000_000), taxes: euro(960_000), rate: 0.12, topUpRate: 0.03, allowance: euro(1_210_000), excess: euro(6_790_000), topUp: euro(203_700) })
    expect(b.units.map((u) => u.topUp)).toEqual([euro(203_700), 0])
  })
  test('§ 58 mit § 62: Sätze von 2024 und ab 2033', () => {
    expect(substance(euro(1_000), euro(1_000), 2024)).toBe(euro(98 + 78))
    expect(substance(euro(1_000), euro(1_000), 2033)).toBe(euro(100))
  })
  test('§ 53 Abs. 1 Satz 2, § 54 Abs. 4: vier Stellen, Aufteilung nach dem Gewinn', () => {
    // 1.000.000 / 7.000.000 = 14,29 %, so 0,71 %: 49.700 in the ratio 5 to 2.
    const b = stateOf(globe([top, unit('a', 'IE', 5_000_000, 700_000), unit('b', 'IE', 2_000_000, 300_000)]), 'IE')
    expect(b).toMatchObject({ rate: 0.1429, topUp: euro(49_700) })
    expect(b.units.map((u) => u.topUp)).toEqual([euro(35_500), euro(14_200)])
  })
  test('§ 54 Abs. 3 Satz 3: negative Steuern zählen als null und gehen ins nächste Jahr', () => {
    expect(stateOf(globe([top, unit('a', 'IE', 1_000_000, -50_000)]), 'IE')).toMatchObject({ taxes: 0, rate: 0, topUp: euro(150_000), carry: euro(50_000) })
    // Next year 200.000 - 50.000 = 150.000 of 1.000.000: exactly 15 %.
    expect(stateOf(globe([top, unit('a', 'IE', 1_000_000, 200_000)], [{ country: 'IE', carried: euro(50_000) }]), 'IE')).toMatchObject({ rate: 0.15, topUp: 0, carry: 0, carryUsed: euro(50_000) })
  })
  test('§ 46, § 57 Abs. 3: Gesamtverlust mit zu niedrigen Steuern', () => {
    // Expected -1.000.000 x 15 % = -150.000, booked -200.000: 50.000 now or later.
    const units = [top, unit('a', 'IE', -1_000_000, -200_000)]
    expect(stateOf(globe(units, [{ country: 'IE', payLoss: true }]), 'IE')).toMatchObject({ rate: null, additional: euro(50_000), topUp: euro(50_000), carry: 0 })
    expect(stateOf(globe(units), 'IE')).toMatchObject({ topUp: 0, carry: euro(50_000) })
    // Taxes above zero: nothing.
    expect(stateOf(globe([top, unit('a', 'IE', -1_000_000, 10_000)], [{ country: 'IE', payLoss: true }]), 'IE').topUp).toBe(0)
  })
  test('§ 51: Verlustwahlrecht statt latenter Steuern', () => {
    // A loss of 400.000 gives a claim of 60.000; next year 300.000 x 15 % = 45.000 are used: (10.000 + 45.000) / 300.000 = 18,33 %.
    expect(stateOf(globe([top, unit('a', 'IE', -400_000, 0, { deferred: euro(-99_000) })], [{ country: 'IE', lossClaim: 0 }]), 'IE')).toMatchObject({ lossClaim: euro(60_000), topUp: 0, carry: 0 })
    expect(stateOf(globe([top, unit('a', 'IE', 300_000, 10_000)], [{ country: 'IE', lossClaim: euro(60_000) }]), 'IE')).toMatchObject({ rate: 0.1833, lossClaim: euro(15_000), topUp: 0 })
  })
  test('§ 56: Wesentlichkeitsgrenze im Durchschnitt von drei Jahren', () => {
    const units = [top, unit('a', 'IE', 1_500_000, 0, { revenue: euro(12_000_000) })]
    const before = [{ revenue: euro(8_000_000), income: euro(700_000), result: 0 }, { revenue: euro(9_000_000), income: euro(600_000), result: 0 }]
    // (12 + 8 + 9) / 3 = 9,67 m and (1,5 + 0,7 + 0,6) / 3 = 0,93 m.
    expect(stateOf(globe(units, [{ country: 'IE', small: true, before }]), 'IE')).toMatchObject({ relief: 'small', topUp: 0 })
    expect(stateOf(globe(units, [{ country: 'IE', small: true, before: [before[0]!, null] }]), 'IE')).toMatchObject({ relief: null, topUp: euro(225_000) })
  })
  test('§ 57 Abs. 1: Neuberechnung eines Vorjahres', () => {
    // 150.000 - 30.000 = 120.000 of 1.000.000: 3 % of (1.000.000 - 200.000) = 24.000 more. Without income this year it follows the income of that year.
    const recalculations = [{ year: 2024, law: 'less' as const, income: euro(1_000_000), taxes: euro(150_000), allowance: euro(200_000), incomeChange: 0, taxChange: euro(-30_000) }]
    const b = stateOf(globe([top, unit('a', 'IE', -100, 0, { earlier: euro(1) }), unit('b', 'IE', -100, 0, { earlier: euro(3) })], [{ country: 'IE', recalculations }]), 'IE')
    expect(b).toMatchObject({ recalculated: euro(24_000), topUp: euro(24_000) })
    expect(b.units.map((u) => u.topUp)).toEqual([euro(6_000), euro(18_000)])
  })
  test('§ 55, § 72: Minderheitseigentum und Investmenteinheiten rechnen für sich', () => {
    const g = globe([top, unit('a', 'IE', 1_000_000, 200_000), unit('m', 'IE', 1_000_000, 50_000, { kind: 'minority', part: 'Nord', holders: [{ unit: 'top', share: 30 }] }), unit('f', 'IE', 1_000_000, 0, { kind: 'investment', payroll: euro(100_000), holders: [{ unit: 'top', share: 80 }] })])
    const { blocks, primary } = calculateGlobe(g, 2026)
    const of = (kind: string) => blocks.find((b) => b.kind === kind)!
    expect(of('company').topUp).toBe(0)
    expect(of('minority')).toMatchObject({ rate: 0.05, topUp: euro(100_000) })
    // Share of the group 80 %: 800.000 less 80.000 x 9,4 % = 792.480 x 15 % = 118.872.
    expect(of('investment')).toMatchObject({ income: euro(800_000), allowance: euro(7_520), topUp: euro(118_872) })
    // § 9: 30 % of the first, the second is already the share of the group.
    expect(primary).toBe(euro(30_000 + 118_872))
  })
  test('§ 81, § 84, § 54 Abs. 2: Safe Harbours und ausländische Ergänzungssteuer', () => {
    const units = [top, unit('a', 'IE', 1_000_000, 50_000)]
    expect(stateOf(globe(units, [{ country: 'IE', nationalRule: 'credit', national: euro(40_000) }]), 'IE').topUp).toBe(euro(60_000))
    expect(stateOf(globe(units, [{ country: 'IE', nationalRule: 'harbour' }]), 'IE')).toMatchObject({ relief: 'national', topUp: 0 })
    const harbours = { IE: safeHarbour({ ...emptyState('1', 'IE'), revenue: euro(50_000_000), profit: euro(1_000_000), tax: euro(170_000) }, 2027) }
    expect(harbours.IE).toMatchObject({ ok: true, test: 'rate', needed: 17 })
    expect(calculateGlobe(globe(units, [{ country: 'IE', report: true }]), 2027, harbours).total).toBe(0)
    // Without a request or after a gap the full calculation applies (§ 84 Abs. 3).
    expect(calculateGlobe(globe(units, [{ country: 'IE', report: false }]), 2027, harbours).total).toBe(euro(100_000))
  })
})

describe('MinStG, Verteilung in der Gruppe', () => {
  const low = (holders: GlobeUnit['holders'], country = 'IE') => unit('low', country, 1_000_000, 50_000, { holders })
  test('§ 8 Abs. 1, § 9: die oberste Muttergesellschaft trägt ihren Anteil', () => {
    const r = calculateGlobe(globe([top, low([{ unit: 'top', share: 85 }])]), 2026)
    expect(r).toMatchObject({ national: 0, primary: euro(85_000), secondary: 0, total: euro(85_000) })
  })
  test('§ 8 Abs. 3, § 10: Muttergesellschaft im Teileigentum geht vor', () => {
    // 60 % of the holding, the holding has 90 % of the unit, 10 % are held directly.
    const g = globe([top, unit('mid', 'DE', 0, 0, { holders: [{ unit: 'top', share: 60 }] }), low([{ unit: 'mid', share: 90 }, { unit: 'top', share: 10 }])])
    const r = calculateGlobe(g, 2026)
    expect(r.charges.map((c) => [c.parent.id, c.amount])).toEqual([['top', euro(10_000)], ['mid', euro(90_000)]])
    // From 80 % on it is an ordinary intermediate parent below a charged one: 85 % x 90 % + 10 % = 86,5 %.
    const full = globe(g.units.map((u) => (u.id === 'mid' ? { ...u, holders: [{ unit: 'top', share: 85 }] } : u)))
    expect(calculateGlobe(full, 2026).charges.map((c) => [c.parent.id, c.amount])).toEqual([['top', euro(86_500)]])
  })
  test('§ 8 Abs. 2: zwischengeschaltete Muttergesellschaft nur ohne Regelung darüber', () => {
    const units = [unit('top', 'US', 0, 0), unit('mid', 'DE', 0, 0), unit('sub', 'DE', 0, 0, { holders: [{ unit: 'mid', share: 100 }] }), low([{ unit: 'sub', share: 100 }])]
    expect(chargedParents(globe(units)).map((u) => u.id)).toEqual(['mid'])
    expect(calculateGlobe(globe(units), 2026)).toMatchObject({ primary: euro(100_000), rest: 0, secondary: 0 })
    const austria = globe(units.map((u) => (u.id === 'top' ? { ...u, country: 'AT' } : u)), [{ country: 'AT', iir: true }])
    expect(calculateGlobe(austria, 2026)).toMatchObject({ primary: 0, rest: 0, total: 0 })
    // § 81a: the parent's state has a recognised side-by-side regime.
    expect(calculateGlobe({ ...globe(units), parentRegime: 'side' }, 2026).total).toBe(0)
    expect(calculateGlobe({ ...globe(units), parentRegime: 'side' }, 2025).total).toBe(euro(100_000))
  })
  test('§§ 11, 12: Sekundärergänzungssteuer nach Beschäftigten und Sachanlagen', () => {
    // 100.000 from Ireland; Germany 300 of 400 people and 40 of 50 m: 0,5 x 75 % + 0,5 x 80 % = 77,5 %.
    const g = globe([unit('top', 'US', 0, 0), low([{ unit: 'top', share: 100 }]), unit('d1', 'DE', 0, 0, { employees: 200, assets: euro(40_000_000) }), unit('d2', 'DE', 0, 0, { employees: 100 }), unit('f', 'FR', 0, 0, { employees: 100, assets: euro(10_000_000) })], [{ country: 'FR', utpr: true }])
    const r = calculateGlobe(g, 2026)
    expect(r).toMatchObject({ rest: euro(100_000), quota: 0.775, secondary: euro(77_500) })
    // d1: 0,5 x 2/3 + 0,5 = 83,33 %.
    expect(r.payable.map((p) => p.secondary)).toEqual([6_458_333, 1_291_667])
    // § 101 Abs. 2: not before 2025. § 89: nothing for the parent's own state.
    expect(calculateGlobe(g, 2024).total).toBe(0)
    const own = globe([unit('top', 'US', 1_000_000, 50_000), unit('d1', 'DE', 0, 0, { employees: 1 })])
    expect(calculateGlobe(own, 2025).rest).toBe(euro(100_000))
    expect(calculateGlobe({ ...own, parentRegime: 'parent' }, 2025).rest).toBe(0)
  })
  test('§§ 90, 93: nationale Ergänzungssteuer ohne Primärergänzungssteuer im Inland, § 83 Befreiung', () => {
    const g = globe([unit('top', 'DE', 2_000_000, 200_000), unit('d', 'DE', 2_000_000, 200_000), low([{ unit: 'top', share: 100 }])], [{ country: 'DE', national: euro(999) }])
    const r = calculateGlobe(g, 2026)
    // 4.000.000 x 5 % = 200.000, half each; Ireland 100.000 to the parent.
    expect(r).toMatchObject({ national: euro(200_000), primary: euro(100_000), total: euro(300_000) })
    expect(r.payable.map((p) => [p.unit.id, p.national, p.primary])).toEqual([['top', euro(100_000), euro(100_000)], ['d', euro(100_000), 0]])
    // § 83 Abs. 1 Satz 2: the primary tax on units abroad stays.
    expect(calculateGlobe({ ...g, minor: true }, 2026)).toMatchObject({ national: 0, total: euro(100_000) })
  })
  test('§ 72 mit §§ 9, 10: Investmenteinheit unter einer Muttergesellschaft im Teileigentum, zusammen nie mehr als der Betrag', () => {
    const mid = unit('mid', 'DE', 0, 0, { holders: [{ unit: 'top', share: 60 }] })
    const fund = (holders: GlobeUnit['holders']) => unit('fonds', 'LU', 1_000_000, 0, { kind: 'investment', holders })
    const paid = (g: Globe) => { const r = calculateGlobe(g, 2026); return [r.primary, r.charges.map((c) => [c.parent.id, Number(c.share.toFixed(6)), c.amount])] }
    // The amount counts only the 60 % of the group: 600.000 x 15 % = 90.000. All of it runs through the holding.
    expect(paid(globe([top, mid, fund([{ unit: 'mid', share: 100 }])]))).toEqual([euro(90_000), [['mid', 1, euro(90_000)]]])
    // 50 % directly and 50 % x 60 % = 30 %: 800.000 x 15 % = 120.000 in the ratio 5 to 3.
    expect(paid(globe([top, mid, fund([{ unit: 'top', share: 50 }, { unit: 'mid', share: 50 }])]))).toEqual([euro(120_000), [['top', 0.625, euro(75_000)], ['mid', 0.375, euro(45_000)]]])
    // A parent abroad without the rule: the holding with 90 % pays the whole amount, 900.000 x 15 %.
    expect(paid(globe([unit('top', 'US', 0, 0), { ...mid, holders: [{ unit: 'top', share: 90 }] }, fund([{ unit: 'mid', share: 100 }])]))).toEqual([euro(135_000), [['mid', 1, euro(135_000)]]])
  })
  test('§ 67: Joint Venture rechnet für sich, die Gruppe trägt ihren Anteil', () => {
    const g = globe([top, unit('jv', 'IE', 1_000_000, 50_000, { kind: 'venture', part: 'JV', holders: [{ unit: 'top', share: 50 }] })])
    expect(calculateGlobe(g, 2026)).toMatchObject({ primary: euro(50_000) })
  })
})
