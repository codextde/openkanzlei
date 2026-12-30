import { describe, expect, test } from 'bun:test'
import { type Asset, type Contract, credit, filingDeadline, type Person, type Project, research, type ResearchInput, segmentsOf, wageHours } from '../../src/core/tax/reliefs/research.ts'

const euro = (n: number) => Math.round(n * 100)
const project = (id: number, start: string, aid = 0): Project => ({ id, start, aid })
const year = (y: number) => ({ start: `${y}-01-01`, end: `${y}-12-31` })
const run = (i: Partial<ResearchInput>) => research({ year: year(2025), projects: [project(1, '2025-01-01')], persons: [], contracts: [], assets: [], fundings: [], sme: false, capShare: null, deMinimis: 0, ...i })
const wages = (segment: string, amount: number, agreed: number, hours: Record<number, number>): Person => ({ kind: 'wages', segment, amount: euro(amount), agreed, months: 12, hours })
const contract = (segment: string, ordered: string, fee: number): Contract => ({ project: 1, segment, ordered, fee: euro(fee) })

describe('Löhne, BMF-Schreiben vom 27.10.2026', () => {
  test('Beispiel 11: maßgebliche Jahresarbeitszeit', () => {
    expect(wageHours({ weekHours: 30, weekDays: 5, weeks: 52, absent: 29 + 2 + 6 })).toBe(1338)
    expect(wageHours({ weekHours: 30, weekDays: 5, weeks: 52, absent: 29 + 2 + 6 + 20 })).toBe(1218)
  })
  test('Beispiel 11: mehr Stunden als vereinbart zählen höchstens zu 100 %', () => {
    const r = run({ persons: [wages('2025-01-01', 60_000, 1338, { 1: 1354 })] })
    expect(r.base).toBe(euro(60_000))
    expect(r.persons[0]).toMatchObject({ capped: true, parts: [{ project: 1, hours: 1338, percent: 100, amount: euro(60_000) }] })
  })
  test('Beispiel 12: Anteil auf zwei Stellen, drei Personen', () => {
    const r = run({ persons: [wages('2025-01-01', 80_000, 1840, { 1: 1500 }), wages('2025-01-01', 65_000, 1610, { 1: 1610 }), wages('2025-01-01', 50_000, 920, { 1: 500 })] })
    expect(r.persons.map((p) => p.parts[0]!.amount)).toEqual([euro(65_216), euro(65_000), euro(27_175)])
    expect(r.base).toBe(euro(157_391))
  })
  test('zwei Vorhaben zusammen nicht mehr als der ganze Lohn', () => {
    const r = run({ projects: [project(1, '2025-01-01'), project(2, '2025-01-01')], persons: [wages('2025-01-01', 60_000, 1000, { 1: 900, 2: 300 })] })
    expect(r.persons[0]!.parts.map((p) => p.amount)).toEqual([euro(45_000), euro(15_000)])
  })
  test('Beispiel 15: anders geförderte Löhne fallen heraus, Auftragsforschung zu 60 %', () => {
    const r = run({ year: year(2023), projects: [project(1, '2023-01-01')], persons: [wages('2023-01-01', 750_000, 1600, { 1: 1600 })], contracts: [contract('2023-01-01', '2023-02-01', 500_000)], fundings: [{ project: 1, segment: '2023-01-01', kind: 'wages', costs: euro(100_000) }] })
    expect(r.projects[0]!.costs).toMatchObject({ wages: euro(650_000), contract: euro(300_000) })
    expect(r.base).toBe(euro(950_000))
    expect(r.allowance).toBe(euro(237_500))
  })
})

describe('Eigenleistung und Mitunternehmer, § 3 Abs. 3 FZulG', () => {
  const partner = (segment: string, amount: number, hours: Record<number, number>, months = 12): Person => ({ kind: 'partner', segment, amount: euro(amount), agreed: 0, months, hours })
  test('Beispiel 13: Stundensatz und 2.080 Stunden begrenzen die Vergütung', () => {
    const r = run({ year: year(2021), projects: [project(1, '2021-01-01'), project(2, '2021-01-01')], persons: [partner('2021-01-01', 100_000, { 1: 1240, 2: 660 }), partner('2021-01-01', 88_000, { 1: 1000, 2: 1200 })] })
    expect(r.persons.map((p) => p.amount)).toEqual([euro(76_000), euro(83_200)])
  })
  test('Beispiel 13a: 2024 mit 40 und 70 Euro', () => {
    const r = run({ year: year(2024), projects: [project(1, '2023-01-01'), project(2, '2023-01-01')], persons: [partner('2024-01-01', 30_000, { 1: 240, 2: 160 }, 3), partner('2024-03-28', 70_000, { 1: 600, 2: 300 }, 9)] })
    expect(r.persons.map((p) => p.amount)).toEqual([euro(16_000), euro(63_000)])
    expect(r.base).toBe(euro(79_000))
  })
  test('ab 2026 100 Euro je Stunde, höchstens 1/12 von 2.080 je Monat', () => {
    const own: Person = { kind: 'own', segment: '2026-01-01', amount: 0, agreed: 0, months: 6, hours: { 1: 1200 } }
    const r = run({ year: year(2026), projects: [project(1, '2025-01-01')], persons: [own] })
    expect(r.base).toBe(euro(104_000))
  })
})

describe('Wertminderung, § 3 Abs. 3a FZulG', () => {
  const machine: Asset = { project: 1, segment: '2024-03-28', acquired: '2024-05-01', opening: euro(50_000), closing: euro(46_667), idle: 0, percent: 100 }
  test('Beispiele 13b und 13c', () => {
    const p = [project(1, '2024-04-01')]
    expect(run({ year: year(2024), projects: p, assets: [machine] }).base).toBe(euro(3_333))
    expect(run({ projects: p, assets: [{ ...machine, segment: '2025-01-01', opening: euro(46_667), closing: euro(43_334) }] }).base).toBe(euro(3_333))
  })
  test('ein Zwölftel weniger je vollem Monat, nur der Anteil der Nutzung, nie negativ', () => {
    const p = [project(1, '2024-04-01')]
    expect(run({ projects: p, assets: [{ ...machine, segment: '2025-01-01', opening: euro(12_000), closing: 0, idle: 3, percent: 50 }] }).base).toBe(euro(4_500))
    expect(run({ projects: p, assets: [{ ...machine, segment: '2025-01-01', opening: euro(1_000), closing: euro(2_000) }] }).base).toBe(0)
  })
  test('zu früh gekauft, zu frühes Vorhaben', () => {
    const early = run({ projects: [project(1, '2024-04-01')], assets: [{ ...machine, segment: '2025-01-01', acquired: '2024-03-27' }] })
    expect(early.base).toBe(0)
    expect(early.assets[0]!.reason).toContain('nach dem 27.03.2024 angeschafft')
    expect(run({ projects: [project(1, '2024-03-27')], assets: [{ ...machine, segment: '2025-01-01' }] }).assets[0]!.reason).toContain('nach dem 27.03.2024 begonnen')
  })
})

describe('Auftragsforschung, § 3 Abs. 4 FZulG', () => {
  test('60 oder 70 % je nach Auftragstag', () => {
    expect(run({ contracts: [contract('2025-01-01', '2024-03-27', 100_000)] }).base).toBe(euro(60_000))
    expect(run({ contracts: [contract('2025-01-01', '2024-03-28', 100_000)] }).base).toBe(euro(70_000))
  })
  test('anders geförderter Teil des Entgelts zuerst abziehen', () => {
    expect(run({ contracts: [contract('2025-01-01', '2025-01-01', 100_000)], fundings: [{ project: 1, segment: '2025-01-01', kind: 'contract', costs: euro(40_000) }] }).base).toBe(euro(42_000))
  })
})

describe('Gemeinkosten, Höchstbetrag und Satz', () => {
  const lump = (segment: string, amount: number): Person => wages(segment, amount, 1000, { 1: 1000 })
  test('Beispiel 19: 20 % nur für Vorhaben ab 2026, De-minimis-Anteil', () => {
    const input: Partial<ResearchInput> = { year: year(2026), persons: [lump('2026-01-01', 250_000), { kind: 'own', segment: '2026-01-01', amount: 0, agreed: 0, months: 12, hours: { 1: 800 } }] }
    const r = run({ ...input, projects: [project(1, '2026-01-01')] })
    expect(r.projects[0]!.costs.overhead).toBe(euro(66_000))
    expect(r.base).toBe(euro(396_000))
    expect(r.allowance).toBe(euro(99_000))
    expect(r.deMinimis).toMatchObject({ value: euro(24_000), cut: 0 })
    expect(run({ ...input, projects: [project(1, '2025-12-31')] }).base).toBe(euro(330_000))
    // 285.000 Euro in three years leave room for 15.000.
    const capped = run({ ...input, projects: [project(1, '2026-01-01')], deMinimis: euro(285_000) })
    expect(capped.deMinimis.cut).toBe(euro(9_000))
    expect(capped.allowance).toBe(euro(90_000))
    expect(run({ ...input, projects: [project(1, '2026-01-01')], deMinimis: euro(400_000) }).allowance).toBe(euro(75_000))
  })
  test('Beispiel 16: zwei Höchstbeträge im Jahr 2020', () => {
    const of = (first: number, second: number) => run({ year: { start: '2020-01-01', end: '2020-12-31' }, projects: [project(1, '2020-01-02')], persons: [lump('2020-01-01', first), lump('2020-07-01', second)] }).base
    expect(of(2_200_000, 1_700_000)).toBe(euro(3_700_000))
    expect(of(1_800_000, 3_000_000)).toBe(euro(4_000_000))
    expect(of(2_800_000, 5_000_000)).toBe(euro(4_000_000))
  })
  test('2024: KMU-Satz nur für Aufwendungen nach dem 27.03.2024', () => {
    const r = run({ year: year(2024), projects: [project(1, '2023-01-01')], persons: [lump('2024-01-01', 100_000), lump('2024-03-28', 200_000)], sme: true })
    expect(r.segments.map((s) => s.allowance)).toEqual([euro(25_000), euro(70_000)])
    expect(r.allowance).toBe(euro(95_000))
  })
  test('höchstens 3 Mio. Euro, für KMU 4,2 Mio. Euro (Rn. 190)', () => {
    const big = { year: year(2026), projects: [project(1, '2025-01-01')], persons: [lump('2026-01-01', 13_000_000)] }
    expect(run(big).allowance).toBe(euro(3_000_000))
    expect(run({ ...big, sme: true }).allowance).toBe(euro(4_200_000))
  })
  test('Anteil am Höchstbetrag bei verbundenen Unternehmen', () => {
    expect(run({ persons: [lump('2025-01-01', 5_000_000)], capShare: euro(4_000_000) }).base).toBe(euro(4_000_000))
  })
  test('Beihilfegrenze je Vorhaben: 15 Mio. Euro, ab 2026 25 Mio. Euro (§ 4 Abs. 3 FZulG)', () => {
    const at = (y: number, aid: number) => run({ year: year(y), projects: [project(1, '2023-01-01', euro(aid))], persons: [lump(`${y}-01-01`, 4_000_000)] })
    expect(at(2025, 14_500_000)).toMatchObject({ allowance: euro(500_000), projects: [{ limit: euro(15_000_000), cut: euro(500_000) }] })
    expect(at(2026, 14_500_000).allowance).toBe(euro(1_000_000))
    expect(at(2026, 25_000_000).allowance).toBe(0)
  })
  test('abweichendes Wirtschaftsjahr wird am Stichtag geteilt', () => {
    expect(segmentsOf({ start: '2025-07-01', end: '2026-06-30' }).map((s) => [s.from, s.to, s.hour])).toEqual([['2025-07-01', '2025-12-31', 70], ['2026-01-01', '2026-06-30', 100]])
    expect(segmentsOf(year(2025))).toHaveLength(1)
  })
})

describe('Anrechnung und Frist', () => {
  test('Beispiel 18: Erstattung bei der Veranlagung', () => {
    expect(credit({ tax: euro(250_000), prepaid: euro(200_000), allowance: euro(100_000), reduce: false })).toEqual({ prepaid: euro(200_000), refundNow: 0, payable: euro(-50_000) })
  })
  test('Beispiel 18a: Vorauszahlungen mindern, § 10 Abs. 2a FZulG', () => {
    expect(credit({ tax: euro(2_000_000), prepaid: euro(2_000_000), allowance: euro(500_000), reduce: true })).toEqual({ prepaid: euro(1_500_000), refundNow: euro(500_000), payable: 0 })
    expect(credit({ tax: euro(400_000), prepaid: euro(400_000), allowance: euro(500_000), reduce: true })).toEqual({ prepaid: 0, refundNow: euro(400_000), payable: euro(-100_000) })
  })
  test('vier Jahre nach dem Jahr, in dem das Wirtschaftsjahr endet', () => {
    expect(filingDeadline('2022-12-31', [])).toEqual({ due: '2026-12-31', open: false })
    expect(filingDeadline('2023-06-30', [])).toEqual({ due: '2027-12-31', open: false })
  })
  test('§ 12 Abs. 2 FZulG: zwei Jahre nach der Entscheidung über die Bescheinigung', () => {
    expect(filingDeadline('2022-12-31', [{ applied: '2026-12-30', decided: '2027-03-15' }])).toEqual({ due: '2029-12-31', open: false })
    expect(filingDeadline('2022-12-31', [{ applied: '2026-12-31', decided: null }])).toEqual({ due: '2026-12-31', open: true })
    expect(filingDeadline('2022-12-31', [{ applied: '2027-01-02', decided: '2027-03-15' }])).toEqual({ due: '2026-12-31', open: false })
    // Decided early: the four years are longer.
    expect(filingDeadline('2025-12-31', [{ applied: '2025-05-01', decided: '2025-08-01' }]).due).toBe('2029-12-31')
    // Already lapsed when the new rule came in (§ 16 Abs. 4 FZulG).
    expect(filingDeadline('2021-12-31', [{ applied: '2024-05-01', decided: '2025-01-10' }]).due).toBe('2025-12-31')
  })
})
