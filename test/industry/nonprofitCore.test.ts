import { describe, expect, test } from 'bun:test'
import { ageOn, averages, dueFor, periodOf } from '../../src/core/industry/nonprofit/dues.ts'
import { freeMaximum, freeReserve, fundsStatement } from '../../src/core/industry/nonprofit/funds.ts'
import { businessTax, profitWithFlatAds, sportsState } from '../../src/core/industry/nonprofit/limits.ts'
import { amountInWords, noticeText, noticeUntil, numberInWords, receiptProblems, useText } from '../../src/core/industry/nonprofit/receipts.ts'
import { keyProblem, splitBySphere, targetOf } from '../../src/core/industry/nonprofit/spheres.ts'
import { nonprofit } from '../../src/core/industry/packs/nonprofit.ts'
import { rateAt } from '../../src/core/industry/rates.ts'

const e = (euro: number) => Math.round(euro * 100)
const rate = (key: string, day: string) => rateAt(nonprofit.rates!, key, day)

describe('Bereiche', () => {
  test('ein Schlüssel verteilt ohne Rundungsrest', () => {
    const keys = new Map([[1, { ideell: 33, zweck: 33, geschaeft: 34 }]])
    const r = splitBySphere(10_001, 'key:1', keys)
    expect(r.ideell + r.zweck + r.geschaeft).toBe(10_001)
    expect(r.vermoegen).toBe(0)
    expect(splitBySphere(-500, 'zweck', keys)).toEqual({ ideell: 0, vermoegen: 0, zweck: -500, geschaeft: 0 })
    expect(keyProblem({ ideell: 60, zweck: 30 })).toContain('90')
    expect(keyProblem({ ideell: 33.3, zweck: 33.3, geschaeft: 33.4 })).toBeNull()
  })
  test('die Buchung geht vor Kostenstelle, Kostenstelle vor Konto', () => {
    expect(targetOf({ entry: 'zweck', center: 'ideell', account: 'geschaeft' })).toEqual({ target: 'zweck', source: 'entry' })
    expect(targetOf({ center: 'ideell', account: 'geschaeft' })).toEqual({ target: 'ideell', source: 'center' })
    expect(targetOf({ usual: 'vermoegen' })).toEqual({ target: 'vermoegen', source: 'usual' })
    expect(targetOf({})).toBeNull()
  })
})

describe('Grenzen', () => {
  test('§ 64 Abs. 3 AO: 45.000 Euro bis 2025, 50.000 Euro ab 2026', () => {
    expect([rate('businessLimit', '2025-12-31'), rate('businessLimit', '2026-12-31')]).toEqual([e(45_000), e(50_000)])
    expect([rate('sportsLimit', '2025-12-31'), rate('sportsLimit', '2026-12-31')]).toEqual([e(45_000), e(50_000)])
  })
  test('§ 24 KStG, § 11 GewStG: Steuer erst über der Grenze, dann ab dem ersten Euro nach dem Freibetrag', () => {
    const rates = { corporateAllowance: e(5_000), corporateTax: 15, tradeAllowance: e(5_000), tradeRate: 3.5, municipal: 400 }
    expect(businessTax({ income: e(50_000), profit: e(20_000), limit: e(50_000) }, rates)).toMatchObject({ taxed: false, corporateTax: 0, tradeTax: 0 })
    // 12,480.90 - 5,000 = 7,480 -> 1,122.00; 5.5 % = 61.71. Trade: 12,400 - 5,000 = 7,400 x 3.5 % = 259 x 400 % = 1,036.
    expect(businessTax({ income: e(50_000.01), profit: e(12_480.9), limit: e(50_000) }, rates)).toMatchObject({ taxed: true, taxable: e(7_480), corporateTax: e(1_122), surcharge: e(61.71), tradeBase: e(7_400), tradeTax: e(1_036) })
    expect(businessTax({ income: e(60_000), profit: e(-500), limit: e(50_000) }, rates)).toMatchObject({ taxed: true, corporateTax: 0, tradeTax: 0 })
  })
  test('§ 64 Abs. 6 AO: 15 Prozent der Werbeeinnahmen statt ihres Gewinns', () => {
    // 20,000 profit in total, 15,000 of it ads income less 1,000 costs.
    expect(profitWithFlatAds({ profit: e(20_000), adsIncome: e(15_000), adsCosts: e(1_000) }, 15)).toBe(e(6_000 + 2_250))
  })
  test('§ 67a AO: Sportveranstaltungen über der Grenze und nach dem Verzicht', () => {
    expect([sportsState(e(50_000), e(50_000), false), sportsState(e(50_001), e(50_000), false), sportsState(e(100), e(50_000), true)]).toEqual(['below', 'above', 'optedOut'])
  })
})

describe('Rücklagen, § 62 AO', () => {
  test('§ 62 Abs. 1 Nr. 3 und 4 AO: Beispiel des AEAO zu § 62 Nr. 10 über zwei Jahre', () => {
    const one = freeMaximum({ assets: e(3_000), income: e(10_000), purpose: e(2_500), business: e(3_000) }, 10)
    const two = freeMaximum({ assets: e(6_000), income: e(20_000), purpose: e(1_000), business: e(5_000) }, 10)
    expect([one.total, two.total]).toEqual([e(2_550), e(4_600)])
    const rows = freeReserve([{ year: 1, own: one.total, shares: e(3_000), used: 0 }, { year: 2, own: two.total, shares: e(1_000), used: e(3_150) }])
    expect(rows[0]).toMatchObject({ available: 0, left: 0 })
    expect(rows[1]).toMatchObject({ overhang: e(450), available: e(3_150), left: 0, over: 0 })
  })
  test('Verluste mindern die Bemessung nicht', () => {
    expect(freeMaximum({ assets: e(-4_000), income: e(8_000), purpose: e(-900), business: e(1_000) }, 10)).toMatchObject({ third: 0, share: e(900) })
  })
  test('Nachholen nur in den zwei folgenden Jahren', () => {
    const used = (list: [number, number][]) => freeReserve(list.map(([own, u], i) => ({ year: 2020 + i, own: e(own), shares: 0, used: e(u) })))
    // 5,000 allowed and 1,000 used; year three has 6,000 of its own and 4,000 from year one.
    expect(used([[5_000, 1_000], [0, 0], [6_000, 0]])[2]).toMatchObject({ carried: e(4_000), available: e(10_000) })
    expect(used([[5_000, 1_000], [0, 0], [6_000, 0], [100, 0]])[3]).toMatchObject({ carried: e(6_000), available: e(6_100) })
    expect(used([[30_000, 25_000], [10_000, 15_000]])[1]).toMatchObject({ over: 0, left: 0 })
    expect(used([[1_000, 1_500]])[0]).toMatchObject({ over: e(500) })
  })
  test('§ 55 Abs. 1 Nr. 5 AO: der Rest verteilt sich auf dieses und das vorige Jahr, älteres ist überfällig', () => {
    const base = { limit: e(100_000), income: e(130_000), released: 0, inflow: e(60_000), inflowBefore: e(20_000) }
    const s = fundsStatement({ ...base, accounts: [{ use: 'mittel', amount: e(120_000) }, { use: 'mittel', amount: e(-5_000) }, { use: 'zweck', amount: e(200_000) }, { use: 'vermoegen', amount: e(10_000) }], reserves: [{ kind: 'projekt', amount: e(20_000) }, { kind: 'vermoegen', amount: e(15_000) }] })
    // 115,000 money - 20,000 reserves - 5,000 additions to the assets that are not invested yet.
    expect(s).toMatchObject({ total: e(325_000), reserves: e(20_000), capital: e(5_000), rest: e(90_000), fromThisYear: e(60_000), fromLastYear: e(20_000), overdue: e(10_000), duty: true })
    expect(fundsStatement({ ...base, income: e(100_000), accounts: [{ use: 'mittel', amount: e(120_000) }], reserves: [] })).toMatchObject({ duty: false, overdue: 0 })
    expect(fundsStatement({ ...base, released: e(110_000), accounts: [{ use: 'mittel', amount: e(120_000) }], reserves: [] })).toMatchObject({ released: e(110_000), rest: e(10_000), overdue: 0 })
  })
})

describe('Zuwendungsbestätigung', () => {
  test('Beträge in Buchstaben', () => {
    expect([0, 1, 16, 21, 30, 101, 111, 1_234, 21_000, 100_001].map(numberInWords)).toEqual(['null', 'eins', 'sechzehn', 'einundzwanzig', 'dreißig', 'einhunderteins', 'einhundertelf', 'eintausendzweihundertvierunddreißig', 'einundzwanzigtausend', 'einhunderttausendeins'])
    expect([amountInWords(e(1)), amountInWords(e(250)), amountInWords(e(1_201.5)), amountInWords(e(12.01))]).toEqual(['ein Euro', 'zweihundertfünfzig Euro', 'eintausendzweihundertein Euro und fünfzig Cent', 'zwölf Euro und ein Cent'])
  })
  const notice = { kind: 'freistellung' as const, office: 'Schwäbisch Hall', taxNumber: '84085/12345', date: '2024-08-14', period: '2023', purposes: 'des Sports' }
  test('Wortlaut der amtlichen Muster', () => {
    expect(noticeText(notice)).toBe('Wir sind wegen Förderung des Sports nach dem Freistellungsbescheid des Finanzamtes Schwäbisch Hall, StNr. 84085/12345, vom 14.08.2024 für den letzten Veranlagungszeitraum 2023 nach § 5 Abs. 1 Nr. 9 des Körperschaftsteuergesetzes von der Körperschaftsteuer und nach § 3 Nr. 6 des Gewerbesteuergesetzes von der Gewerbesteuer befreit.')
    expect(noticeText({ ...notice, kind: 'satzung' })).toContain('nach § 60a AO gesondert festgestellt')
    expect(useText({ purposes: 'Förderung des Sports' })).toBe('Es wird bestätigt, dass die Zuwendung nur zur Förderung des Sports verwendet wird.')
  })
  test('§ 63 Abs. 5 AO: fünf Jahre nach dem Freistellungsbescheid, drei nach dem Bescheid nach § 60a AO', () => {
    const years = { notice: 5, statute: 3 }
    expect(noticeUntil(notice, years)).toBe('2029-08-14')
    expect(noticeUntil({ kind: 'satzung', date: '2024-02-29' }, years)).toBe('2027-02-28')
  })
  test('was eine Bestätigung verhindert', () => {
    const gift = { kind: 'money' as const, amount: 100, donor: 'A', street: 'Weg 1', city: '1 Ort', goods: null, origin: null, receiptId: null }
    const rules = { until: '2029-08-14', feesDeductible: false }
    expect(receiptProblems([gift], notice, '2026-12-29', rules)).toEqual([])
    expect(receiptProblems([{ ...gift, kind: 'fee' }], notice, '2026-12-29', rules)[0]).toContain('§ 10b Abs. 1 Satz 8')
    expect(receiptProblems([gift], notice, '2029-08-15', rules)[0]).toContain('§ 63 Abs. 5 AO')
    expect(receiptProblems([gift, { ...gift, donor: 'B' }], notice, '2026-12-29', rules)).toHaveLength(1)
    expect(receiptProblems([{ ...gift, kind: 'goods' }], notice, '2026-12-29', rules)[0]).toContain('Alter')
    expect(receiptProblems([gift], null, '2026-12-29', rules)[0]).toContain('Bescheid')
  })
})

describe('Beiträge', () => {
  const fee = { amount: e(120), interval: 'year' as const, prorated: true }
  test('Zeiträume beginnen mit dem Kalenderjahr', () => {
    expect(periodOf('quarter', '2026-05-17')).toEqual({ from: '2026-04-01', to: '2026-07-01', label: '2. Quartal 2026' })
    expect(periodOf('half', '2026-12-31')).toEqual({ from: '2026-07-01', to: '2027-01-01', label: '2. Halbjahr 2026' })
    expect(periodOf('year', '2026-03-01').to).toBe('2027-01-01')
  })
  test('wer unter dem Jahr kommt oder geht, zahlt die angefangenen Monate', () => {
    const due = (joined: string, left: string | null, prorated = true) => dueFor({ ...fee, prorated }, { joined, left }, '2026-01-01', '2027-01-01')
    expect(due('2019-04-01', null)).toBe(e(120))
    expect(due('2026-07-15', null)).toBe(e(60))
    expect(due('2020-01-01', '2026-03-31')).toBe(e(30))
    expect(due('2026-07-15', null, false)).toBe(e(120))
    expect(due('2027-01-01', null)).toBe(0)
    expect(due('2020-01-01', '2025-12-31')).toBe(0)
  })
  test('Alter und Durchschnitt nach AEAO zu § 52', () => {
    expect([ageOn('2008-12-30', '2026-12-29'), ageOn('2008-12-29', '2026-12-29')]).toEqual([17, 18])
    expect(averages({ dues: e(12_000), members: 100, entryFees: e(90), joined: 0 })).toEqual({ fee: e(120), entry: null })
  })
})
