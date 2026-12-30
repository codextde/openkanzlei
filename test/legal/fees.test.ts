import { expect, test } from 'bun:test'
import { aidFee, frameFees, type FrameInput } from '../../src/core/legal/frameFees.ts'
import { assess, type AssessmentInput } from '../../src/core/legal/assessment.ts'

const euro = (n: number) => Math.round(n * 100)
const calc = (change: Partial<FrameInput> & Pick<FrameInput, 'positions'>) => frameFees({ area: 'criminal', appointed: false, clients: 1, vatPercent: 0, ...change })
const amounts = (r: ReturnType<typeof frameFees>) => r.lines.map((l) => [l.no, l.amount])

test('defence up to the trial: middle of the frames, one flat sum for each matter (§ 17 Nr. 10 RVG)', () => {
  // (48+432)/2, (48+348)/2, (48+348)/2, two days of (84+576)/2
  const r = calc({ positions: [{ no: 4100 }, { no: 4104 }, { no: 4106 }, { no: 4108, days: 2 }, { no: 7002 }], vatPercent: 19 })
  expect(amounts(r)).toEqual([[4100, euro(240)], [4104, euro(198)], [4106, euro(198)], [4108, euro(660)], [7002, euro(20)], [7002, euro(20)], [7008, euro(253.84)]])
  expect(r.total).toBe(euro(1_589.84))
})
test('appointed lawyer: fixed fees from the treasury, long trial days, client in custody', () => {
  const r = calc({ appointed: true, positions: [{ no: 4100, extra: true }, { no: 4112, extra: true }, { no: 4114, extra: true, days: 3 }, { no: 4116, days: 1 }, { no: 7002 }] })
  expect(amounts(r)).toEqual([[4101, euro(235)], [4113, euro(216)], [4115, euro(1_122)], [4116, euro(154)], [7002, euro(20)]])
  // Nr. 4116 is only for the appointed lawyer, Nr. 4303 only for the chosen one.
  expect(() => calc({ positions: [{ no: 4116 }] })).toThrow(/gerichtlich bestellt/)
  expect(() => calc({ appointed: true, positions: [{ no: 4303 }] })).toThrow(/Wahlanwalt/)
})
test('amount within the frame, outside it only with a warning', () => {
  expect(calc({ positions: [{ no: 4108, amount: euro(400) }] })).toMatchObject({ total: euro(400), warnings: [] })
  expect(calc({ positions: [{ no: 4108, amount: euro(600) }] }).warnings).toEqual(['Nr. 4108: Der Betrag liegt außerhalb des Rahmens von 84,00 bis 576,00 €.'])
  // The surcharge raises only the upper end.
  expect(calc({ positions: [{ no: 4108, extra: true, amount: euro(600) }] }).warnings).toEqual([])
})
test('Nr. 4141 and 5115: middle of the frame without surcharge and without the raise for several clients', () => {
  const r = calc({ clients: 2, positions: [{ no: 4104, extra: true, amount: euro(435) }, { no: 4141 }] })
  expect(amounts(r)).toEqual([[4105, euro(565.5)], [4141, euro(198)]])
  expect(amounts(calc({ appointed: true, positions: [{ no: 4124 }, { no: 4141 }] }))).toEqual([[4124, euro(307)], [4141, euro(307)]])
  expect(amounts(calc({ area: 'fine', positions: [{ no: 5100 }, { no: 5103 }, { no: 5115 }] }))).toEqual([[5100, euro(120)], [5103, euro(192)], [5115, euro(192)]])
  expect(() => calc({ positions: [{ no: 4141 }] })).toThrow(/Verfahrensgebühr/)
})
test('Nr. 1008: 30 % for each further person, at most twice the fee on top', () => {
  expect(calc({ clients: 3, positions: [{ no: 4104 }] }).total).toBe(euro(198 * 1.6))
  expect(calc({ clients: 12, positions: [{ no: 4104 }] }).total).toBe(euro(198 * 3))
  expect(calc({ clients: 3, positions: [{ no: 4108 }] }).total).toBe(euro(330))
})
test('social law: the Geschäftsgebühr is credited by half, at most 225 €, on the next step', () => {
  const r = calc({ area: 'social', positions: [{ no: 2302, stage: 'admin', amount: euro(391) }, { no: 2302, stage: 'objection', amount: euro(500) }, { no: 3102 }, { no: 3106 }, { no: 7002 }] })
  expect(amounts(r)).toEqual([[2302, euro(391)], [2302, euro(500)], [2302, -euro(195.5)], [3102, euro(392)], [3102, -euro(225)], [3106, euro(365)], [7002, euro(20)], [7002, euro(20)], [7002, euro(20)]])
  expect(r.warnings).toEqual(['Nr. 2302: mehr als 391,00 € nur, wenn die Tätigkeit umfangreich oder schwierig war.'])
  // Billed earlier: credited here as well.
  expect(amounts(calc({ area: 'social', earlier: euro(391), positions: [{ no: 3102 }] }))).toEqual([[3102, euro(392)], [3102, -euro(195.5)]])
})
test('social law without a hearing and with a settlement', () => {
  const r = calc({ area: 'social', clients: 2, positions: [{ no: 3102, amount: euro(400) }, { no: 3106, written: true }, { no: 1006 }] })
  // 90 % of the fee without the raise for several clients; the settlement at the same height.
  expect(amounts(r)).toEqual([[3102, euro(520)], [3106, euro(360)], [1006, euro(400)]])
})
test('leave to appeal: its fee is credited in full on the appeal', () => {
  expect(amounts(calc({ area: 'social', positions: [{ no: 3511 }, { no: 3204, amount: euro(600) }] }))).toEqual([[3511, euro(483.5)], [3204, euro(600)], [3204, -euro(483.5)]])
})
test('an earlier Grundgebühr 5100 is credited in full on 4100', () => {
  expect(amounts(calc({ earlier: euro(120), positions: [{ no: 4100 }] }))).toEqual([[4100, euro(240)], [4100, -euro(120)]])
})
test('fees by value: § 13 for the chosen, § 49 RVG for the appointed lawyer', () => {
  expect([aidFee(euro(4_000)), aidFee(euro(4_000.01)), aidFee(euro(25_000)), aidFee(euro(80_000)), aidFee(euro(90_000))]).toEqual([euro(295), euro(319), euro(449), euro(739), euro(786)])
  expect(calc({ appointed: true, positions: [{ no: 4143, value: euro(9_000) }] }).total).toBe(euro(726))
  expect(calc({ positions: [{ no: 4142, value: euro(20) }] })).toMatchObject({ total: 0, warnings: ['Nr. 4142 entsteht nicht bei einem Wert unter 30,00 €.'] })
})
test('trial reopened: the fee follows the court of the first instance', () => {
  expect(calc({ positions: [{ no: 4137, of: 4112 }] }).total).toBe(euro(222))
  expect(calc({ appointed: true, positions: [{ no: 4140, of: 4120, days: 2 }] }).total).toBe(euro(1_016))
})

// 1.0 fee of 18,640 €: 51.50 + 3 × 41.50 + 8 × 59.50 + 3 × 55.00 = 817.00 €
const source = { kind: 'rvg' as const, input: { value: euro(18_640), positions: [{ no: 2300, rate: 1.3 }, { no: 3100 }, { no: 3104 }, { no: 7002 }], vatPercent: 19 } }
const base: AssessmentInput = { kind: 'opponent', source, credit: false, vat: true, court: [{ text: 'Gerichtskosten', amount: euro(1_000) }], quota: 100, others: 0, paid: 0, consent: false }

test('costs against the opponent: only court fees, the Geschäftsgebühr credited when it was paid or awarded (§ 15a Abs. 3 RVG)', () => {
  const r = assess(base)
  expect(r.lines.map((l) => [l.no, l.amount])).toEqual([[3100, euro(1_062.1)], [3104, euro(980.4)], [7002, euro(20)]])
  expect([r.net, r.vat, r.court, r.claim]).toEqual([euro(2_062.5), euro(391.88), euro(1_000), euro(3_454.38)])
  // 0.65 of 817.00 €
  expect(assess({ ...base, credit: true, vat: false }).claim).toBe(euro(2_062.5 - 531.05 + 1_000))
})
test('treasury after a Mahnverfahren: its fee is credited there too (Anmerkung zu Nr. 3305 VV), § 15 Abs. 3 RVG with the table of § 49', () => {
  const treasury = (positions: { no: number; value?: number }[]) => assess({ ...base, kind: 'treasury', court: [], source: { kind: 'rvg', input: { value: euro(10_000), positions } } })
  // § 49: 374.00 up to 10,000 euro, 319.00 up to 5,000, 404.00 up to 16,000.
  expect(treasury([{ no: 3305 }, { no: 3100 }]).lines.map((l) => l.amount)).toEqual([euro(374), euro(486.2), -euro(374)])
  expect(treasury([{ no: 3100 }, { no: 3101, value: euro(5_000) }]).net).toBe(euro(525.2)) // 1.3 x 404, not 486.20 + 255.20
})
test('costs divided by quota: both sides are set off (§ 106 ZPO)', () => {
  const r = assess({ ...base, vat: false, quota: 70, others: euro(2_400) })
  expect(r.claim).toBe(euro(1_423.75))
  expect(assess({ ...base, vat: false, quota: 20, others: euro(2_400) }).claim).toBe(euro(-1_307.5))
})
test('own client, § 11 RVG: always with VAT, payments taken off, frame fees only at the minimum without consent', () => {
  expect(assess({ ...base, kind: 'client', vat: false, paid: euro(500) }).claim).toBe(euro(2_954.38))
  const frames = { kind: 'frame' as const, input: { area: 'criminal' as const, appointed: false, clients: 1, vatPercent: 0, positions: [{ no: 4100 }, { no: 4106 }, { no: 4108 }] } }
  expect(assess({ ...base, kind: 'client', source: frames, court: [] }).net).toBe(euro(48 + 48 + 84))
  expect(assess({ ...base, kind: 'client', source: frames, court: [], consent: true }).net).toBe(euro(240 + 198 + 330))
})
test('treasury: fees of § 49 RVG; payments count on the difference to the full fee first (§ 58 Abs. 2 RVG)', () => {
  const treasury = { ...base, kind: 'treasury' as const, court: [], vat: true }
  // § 49: up to 19,000 € 419.00 €; 1.3 and 1.2 of it
  expect(assess(treasury).lines.map((l) => l.amount)).toEqual([euro(544.7), euro(502.8), euro(20)])
  // Full fees 2,042.50 €, treasury 1,047.50 €: the first 995.00 € do not reduce the claim.
  expect(assess({ ...treasury, paid: euro(995) }).deducted).toBe(0)
  expect(assess({ ...treasury, paid: euro(1_095) }).deducted).toBe(euro(100))
  // Appointed defence: nothing is taken off until the payments exceed the fixed fees (§ 58 Abs. 3 RVG).
  const defence = { ...treasury, source: { kind: 'frame' as const, input: { area: 'criminal' as const, appointed: true, clients: 1, vatPercent: 0, positions: [{ no: 4100 }, { no: 4106 }, { no: 7002 }] } } }
  expect([assess({ ...defence, paid: euro(350) }).deducted, assess({ ...defence, paid: euro(400) }).deducted]).toEqual([0, euro(50)])
})
