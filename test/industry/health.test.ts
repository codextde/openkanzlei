import { describe, expect, test } from 'bun:test'
import { doctorTable } from '../../src/core/industry/health/doctors.ts'
import { occupancy, pbvDuty, pbvLimits } from '../../src/core/industry/health/care.ts'
import { healthAccounts, kindsByAccount, own, pbvByAccount } from '../../src/core/industry/health/accounts.ts'
import { grantMovement, annex3 } from '../../src/core/industry/health/annex3.ts'
import { careCosts } from '../../src/core/industry/health/costing.ts'
import { classify, guessHouse, usualRules } from '../../src/core/industry/health/kinds.ts'
import { buildPbv, pbvRow, pbvRows } from '../../src/core/industry/health/pbv.ts'
import { prescriptionClaim } from '../../src/core/industry/health/pharmacy.ts'
import { pbvProfit, pharmacyReport, practiceReport } from '../../src/core/industry/health/reports.ts'
import { smallBusiness } from '../../src/core/industry/health/smallBusiness.ts'
import { health } from '../../src/core/industry/packs/health.ts'
import { rateAt } from '../../src/core/industry/rates.ts'
import { parseRanges } from '../../src/core/reports/custom.ts'
import type { ReportAccount } from '../../src/core/reports/statements.ts'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { saveGrant } from '../../src/server/modules/assets/grants.ts'
import { saveAsset } from '../../src/server/modules/assets/register.ts'
import { fiscalYears } from '../../src/server/modules/clients/index.ts'
import { standardChart } from '../../src/server/modules/ledger/chart.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { person } from '../admin/actors.ts'
import { testClient, world } from '../helpers.ts'

const rate = (key: string, date: string) => rateAt(health.rates!, key, date)

describe('Einnahmen zuordnen', () => {
  const rules = usualRules.map((r) => ({ ...r, account: null }))
  const kinds = kindsByAccount('skr03')
  const kind = (account: string, text: string | null) => classify({ account, text }, rules, (nr) => kinds.get(nr))
  test('nach Buchungstext, sonst nach Konto', () => {
    expect(kind('8100', 'Kassenzahnärztliche Vereinigung')).toBe('kv')
    expect(kind('8100', 'KZV Restzahlung II/2026')).toBe('kv')
    expect(kind('8100', 'Privatliquidation')).toBe('privat')
    expect(kind('8100', 'Abgabe Material')).toBeNull()
    expect(kind('5520', 'Bleaching')).toBe('kosmetik')
    expect(kind('8100', null)).toBeNull()
  })
  test('Art der Einrichtung aus der Branche', () => expect(['Zahnarztpraxis', 'Pflegeheim', 'Stadt-Apotheke', 'Hausarzt', 'Physiotherapie'].map(guessHouse)).toEqual(['zahnarzt', 'pflege', 'apotheke', 'arzt', 'andere']))
})

describe('Kleinunternehmer (§ 19 Abs. 1 UStG)', () => {
  const limits = { previousLimit: rate('smallPrevious', '2026-06-30'), currentLimit: rate('smallCurrent', '2026-06-30') }
  test('Grenzen 25.000 und 100.000 Euro', () => expect(limits).toEqual({ previousLimit: 2_500_000, currentLimit: 10_000_000 }))
  test('genau auf der Grenze bleibt es steuerfrei', () => expect(smallBusiness({ previous: 2_500_000, turnover: [{ date: '2026-05-01', amount: 10_000_000 }], ...limits })).toMatchObject({ exempt: true, crossedOn: null, nextYear: false }))
  test('Vorjahr einen Cent darüber', () => expect(smallBusiness({ previous: 2_500_001, turnover: [], ...limits }).exempt).toBe(false))
  test('der Umsatz, der die 100.000 überschreitet, ist schon steuerpflichtig', () => {
    const turnover = [{ date: '2026-09-02', amount: 100 }, { date: '2026-03-01', amount: 6_000_000 }, { date: '2026-08-15', amount: 4_000_001 }]
    expect(smallBusiness({ previous: 0, turnover, ...limits })).toMatchObject({ exempt: false, crossedOn: '2026-08-15', current: 10_000_101 })
  })
  test('ohne Vorjahr keine Aussage', () => expect(smallBusiness({ previous: null, turnover: [], ...limits }).exempt).toBeNull())
})

test('Behandler: eigene Kosten direkt, gemeinsame nach Einnahmen auf den Cent', () => {
  const lines = [{ cost1: 'A', income: true, amount: 300_00 }, { cost1: 'B', income: true, amount: 100_00 }, { cost1: null, income: true, amount: 5_00 }, { cost1: 'A', income: false, amount: 50_00 }, { cost1: null, income: false, amount: 100_01 }]
  const t = doctorTable([{ id: 1, name: 'Dr. A', cost1: 'A', percent: 50, hours: 10, cases: 4 }, { id: 2, name: 'Dr. B', cost1: 'B', percent: 50, hours: 0, cases: 0 }], lines, 'income')
  expect(t.openIncome).toBe(5_00)
  expect(t.rows.map((r) => r.common).reduce((a, b) => a + b)).toBe(100_01)
  expect(t.rows[0]).toMatchObject({ income: 300_00, own: 50_00, common: 75_01, result: 174_99, perHour: 30_00, perCase: 75_00 })
  expect(t.rows[1]).toMatchObject({ perHour: null, perCase: null })
})

describe('Rezeptabrechnung (§ 130 SGB V)', () => {
  test('2,00 Euro bis Januar 2025, danach 1,77 Euro je Packung', () => expect(['2025-01-31', '2025-02-01', '2026-12-29'].map((d) => rate('packDiscount', d))).toEqual([200, 177, 177]))
  test('Abschlag, Zuzahlung und Gebühr mindern die Auszahlung', () => {
    const p = prescriptionClaim({ packs: 100, rx: 1_000_000, other: 50_000, copay: 60_000, fee: 1_190 }, { pack: 177, other: 5, vat: 19 })
    // 100 × 1,77 € + 5 % von 500 € = 202 €, darin 19/119 Umsatzsteuer.
    expect(p).toEqual({ discountPacks: 17_700, discountOther: 2_500, discount: 20_200, discountTax: 3_225, claim: 969_800, payout: 968_610 })
  })
})

describe('Pflege', () => {
  test('Belegung in Prozent der möglichen Tage', () => {
    const o = occupancy([{ month: '2026-02', places: 10, days: [0, 28, 112, 84, 28] }], () => 28)
    expect(o).toMatchObject({ occupied: 252, possible: 280, rate: 90, averageGrade: 3.44 })
  })
  test('Befreiung nach § 9 PBV', () => {
    const home = { free: 20, request: 30, turnover: 50_000_000 }
    expect([pbvDuty(20, 50_000_000, home), pbvDuty(20, 50_000_001, home), pbvDuty(21, 90_000_000, home), pbvDuty(31, 0, home)]).toEqual(['free', 'full', 'request', 'full'])
  })
})

describe('Befreiung und Kosten in der Pflege', () => {
  const limits = (care: Parameters<typeof pbvLimits>[0]) => pbvLimits(care, (key) => rate(key, '2026-12-31'))
  test('§ 1 Abs. 2 Nr. 2, § 9 Abs. 1 PBV: Tages- und Kurzzeitpflege sind Pflegeheime, es gelten 500.000 Euro', () => {
    expect([limits('teil').turnover, limits('kurz').turnover, limits('voll').turnover, limits('ambulant').turnover]).toEqual([500_000_00, 500_000_00, 500_000_00, 250_000_00])
    expect([pbvDuty(8, 260_000_00, limits('teil')), pbvDuty(8, 500_000_01, limits('teil')), pbvDuty(6, 260_000_00, limits('ambulant'))]).toEqual(['free', 'full', 'full'])
    expect([pbvDuty(8, null, limits('teil')), pbvDuty(12, null, limits('teil')), pbvDuty(16, null, limits('teil'))]).toEqual([null, 'request', 'full'])
  })

  test('§ 7 PBV: gemeinsame Kosten nach Aufteilung, dann nach Tagen; alles zusammen sind die Kosten der Buchführung', () => {
    const none = { support: 0, board: 0, extra: 0, investment: 0 }
    const k = careCosts({
      costs: [{ nr: '952', amount: 60_000_00 }, { nr: '953', amount: 40_000_00 }, { nr: '911', amount: 10_000_00 }, { nr: '902', amount: 20_000_00 }, { nr: '900', amount: 9_000_00 }, { nr: '922', amount: 25_000_00 }, { nr: null, amount: 1_000_00 }],
      income: [{ type: 'voll', grades: [0, 0, 80_000_00, 60_000_00, 0], ...none, board: 20_000_00, investment: 10_000_00 }, { type: 'ambulant', grades: [0, 0, 40_000_00, 0, 0], ...none }],
      other: 0, splits: {}, days: [0, 0, 600, 400, 0], weights: [1, 1, 1, 1, 1],
    })
    // 39,000 of common cost by own cost 100,000 : 25,000, so 31,200 for the home and 7,800 for outpatient care.
    expect(k.branches).toEqual([
      { key: 'ambulant', label: 'Ambulante Pflege', income: 40_000_00, own: 25_000_00, shared: 7_800_00, result: 7_200_00 },
      { key: 'voll', label: 'Vollstationäre Pflege', income: 170_000_00, own: 100_000_00, shared: 31_200_00, result: 38_800_00 },
    ])
    // Of the 31,200: care 10,000/39,000, board 20,000/39,000, buildings 9,000/39,000. Then 600 : 400 days.
    expect(k.objects.map((o) => [o.key, o.income, o.cost])).toEqual([
      ['c3', 80_000_00, 64_800_00], ['b3', 12_000_00, 9_600_00], ['c4', 60_000_00, 43_200_00], ['b4', 8_000_00, 6_400_00], ['investment', 10_000_00, 7_200_00],
    ])
    expect([k.objects[0]!.incomePerDay, k.objects[0]!.costPerDay]).toEqual([133_33, 108_00])
    expect(k.branches.reduce((n, b) => n + b.own + b.shared, 0) + k.open).toBe(k.total)
  })

  test('§ 43b: die Betreuung kostet dort, wo ihre Zuschläge ankommen; Entlastung bleibt für sich', () => {
    const none = { grades: [0, 0, 0, 0, 0], support: 0, board: 0, extra: 0, investment: 0 }
    const k = careCosts({
      costs: [{ nr: '952', amount: 90_000_00 }, { nr: '970', amount: 10_000_00 }, { nr: '971', amount: 2_000_00 }],
      income: [{ type: 'voll', ...none, grades: [0, 0, 100_000_00, 0, 0], support: 9_000_00 }, { type: 'ambulant', ...none, grades: [0, 5_000_00, 0, 0, 0] }], other: 3_000_00, splits: {}, days: [0, 0, 500, 0, 0], weights: [1, 1, 1, 1, 1],
    })
    expect(k.branches.map((b) => [b.key, b.income, b.own, b.result])).toEqual([['ambulant', 5_000_00, 0, 5_000_00], ['voll', 109_000_00, 100_000_00, 9_000_00], ['more', 3_000_00, 2_000_00, 1_000_00]])
    expect(k.objects.find((o) => o.key === 'support')).toMatchObject({ income: 9_000_00, cost: 10_000_00 })
  })

  test('Anlage 3b: der geförderte Teil wird im Takt der Anlage abgeschrieben und geht mit ihr ab', () => {
    const at = { row: 'a.a2.5', name: 'Betriebsausstattung' }
    const table = annex3(grantMovement({ amount: 4_000_00, opened: true, gone: true, before: 400_00, through: 600_00, from: at, to: at }))
    expect(table.find((l) => l.no === '5.1.')).toMatchObject({ costOpening: 4_000_00, costDisposals: 4_000_00, costClosing: 0, depreciationOpening: 400_00, depreciationYear: 200_00, depreciationDisposals: 600_00, depreciationClosing: 0, bookValue: 0 })
    const moved = annex3(grantMovement({ amount: 4_000_00, opened: true, gone: false, before: 0, through: 100_00, from: { row: 'a.a2.7', name: 'Bauten im Bau' }, to: { row: 'a.a2.1', name: 'Geschäftsbauten' } }))
    expect(moved.filter((l) => l.costTransfers).map((l) => [l.no, l.costTransfers, l.bookValue])).toEqual([['1.1.', 4_000_00, 3_900_00], ['1.2.', 4_000_00, 3_900_00], ['7.1.', -4_000_00, 0], ['7.2.', -4_000_00, 0]])
  })
})

describe('Anlagen der PBV', () => {
  const ids = new Set([...pbvRows.assets, ...pbvRows.debts, ...pbvRows.profit].map((r) => r.id))
  for (const chart of ['skr03', 'skr04'] as const) {
    const accounts = standardChart(chart)
    test(`jedes Konto mit einer Bilanz- oder GuV-Position hat auch hier einen Platz (${chart})`, () => {
      const lost = accounts.flatMap((a) => [a.hgb, a.hgbAlt].flatMap((home) => (home && !ids.has(pbvRow(a, home) ?? '') ? [`${a.nr} ${home}`] : [])))
      expect(lost).toEqual([])
    })
    test(`eigene Konten: freie Nummern, vorhandene Vorbilder, bekannte Zeilen (${chart})`, () => {
      const taken = new Set(accounts.map((a) => a.nr))
      const mine = healthAccounts(chart)
      expect(new Set(mine.map((a) => a.nr)).size).toBe(own.length)
      expect(mine.filter((a) => taken.has(a.nr) || !taken.has(a.like))).toEqual([])
      const [from, to] = chart === 'skr03' ? ['5500', '5899'] : ['8250', '8449']
      expect(mine.every((a) => a.nr >= from && a.nr <= to)).toBe(true)
      expect([...pbvByAccount(chart).values()].filter((id) => !ids.has(id))).toEqual([])
    })
    test(`die Berichte zählen jedes Konto höchstens einmal (${chart})`, () => {
      for (const make of [practiceReport, pbvProfit, pharmacyReport]) {
        const ranges = make(chart).rows.flatMap((r) => (r.ranges ? (parseRanges(r.ranges) ?? [['?', '?']]) : []))
        expect(ranges.every(([a]) => a !== '?')).toBe(true)
        const twice = [...accounts, ...healthAccounts(chart)].filter((a) => ranges.filter(([from, to]) => a.nr >= from! && a.nr <= to!).length > 1)
        expect(twice.map((a) => a.nr)).toEqual([])
      }
    })
  }
  const all = new Map(standardChart('skr03').map((a) => [a.nr, a as ReportAccount]))
  const mine = healthAccounts('skr03')
  const at = (nr: string, amount: number) => {
    const extra = mine.find((a) => a.nr === nr)
    return { amount, account: extra ? { ...all.get(extra.like)!, nr, name: extra.name } : all.get(nr)! }
  }
  test('Bilanz geht auf, die Zwischenergebnisse stimmen', () => {
    const list = [
      at('0090', 500_000), at('0320', 20_000), at('1200', 90_000), at('0800', -100_000), at('0650', -300_000), at('5598', -50_000), at('5603', -10_000),
      at('5557', -400_000), at('5564', -100_000), at('5571', -60_000), at('4120', 250_000), at('4130', 50_000), at('5585', 40_000), at('4240', 20_000), at('4210', 10_000), at('4830', 30_000), at('2100', 10_000),
    ]
    const r = buildPbv(list, [], pbvByAccount('skr03'), 'kapges')
    const p = (id: string) => [...r.assets, ...r.debts, ...r.profit].find((x) => x.id === id)?.amount
    expect([p('a.a2.1'), p('a.a2.6'), p('a.b4'), p('p.b1'), p('p.d10'), p('g1'), p('g2'), p('g4'), p('g10a'), p('g10c'), p('g14')]).toEqual([500_000, 20_000, 90_000, 50_000, 10_000, 400_000, 100_000, 60_000, 40_000, 20_000, 10_000])
    expect([p('z1'), p('z2'), p('z3'), p('p.a5')]).toEqual([190_000, -30_000, 150_000, 150_000])
    expect(r.total).toMatchObject({ assets: 610_000, debts: 610_000 })
    expect(r.unassigned).toEqual([])
  })
  test('§ 5 Abs. 3 PBV: gewährtes Kapital, sonstige Einlagen sind Kapitalrücklagen; Fahrtkosten gehören zu 9b', () => {
    const list = [at('1200', 95_000), at('0880', -70_000), at('1890', -30_000), at('4120', 4_000), at('4175', 1_000)]
    const find = (legal: 'einzel' | 'persges' | 'kapges') => {
      const r = buildPbv(list, [], pbvByAccount('skr03'), legal)
      return (id: string) => [...r.debts, ...r.profit].find((x) => x.id === id)
    }
    expect([find('einzel')('p.a1'), find('einzel')('p.a2')]).toMatchObject([{ label: 'Gewährtes Kapital', amount: 70_000 }, { label: 'Kapitalrücklagen', amount: 30_000 }])
    expect(find('persges')('p.a2')!.amount).toBe(30_000)
    expect(find('kapges')('p.a1')!.label).toBe('Gezeichnetes Kapital')
    expect([find('einzel')('g9a')!.amount, find('einzel')('g9b')!.amount]).toEqual([4_000, 1_000])
  })
  test('Ausgleichsposten auf beiden Seiten, Nr. 17 und 19 der GuV und die Zeilen „davon“', () => {
    const list = [
      at('5604', 5_000), at('5605', 3_000), at('5606', -2_000), at('5581', -6_000), at('5591', 4_000), at('1200', 92_000),
      at('1400', 10_000), at('1455', 2_000), at('1600', -7_000), at('0640', -50_000), at('1742', -1_000), at('0880', -50_000),
    ]
    const r = buildPbv(list, [], pbvByAccount('skr03'), 'einzel', { now: new Map([['0640', 12_000]]), before: new Map() })
    const p = (id: string) => [...r.assets, ...r.debts, ...r.profit].find((x) => x.id === id)?.amount
    expect([p('a.c'), p('a.c1'), p('a.c2'), p('p.e'), p('g17'), p('g19'), p('p.a5')]).toEqual([8_000, 5_000, 3_000, 2_000, 6_000, 4_000, 2_000])
    expect([p('a.b2.1'), p('a.b2.1+'), p('p.d1-'), p('p.d2'), p('p.d2-'), p('p.d9'), p('p.d9-'), p('p.d9s')]).toEqual([12_000, 2_000, 7_000, 50_000, 12_000, 1_000, 1_000, 1_000])
    expect(r.total).toMatchObject({ assets: 112_000, debts: 112_000 })
  })
})

const w = await world()
const { call, db } = w
async function house(overrides: Parameters<typeof testClient>[1], entries: EntryInput[]) {
  const c = testClient(db, { legalForm: 'freiberufler', profitMethod: 'euer', vatMethod: 'ist', vatPeriod: 'none', ...overrides })
  await call('clients.addYear', { clientId: c.id })
  await call('industry.activatePack', { clientId: c.id, pack: 'health' })
  if (entries.length) post(db, c.id, entries)
  const fy = fiscalYears(db, c.id).find((y) => y.start === '2026-01-01')!
  return { c, fy, year: { clientId: c.id, fiscalYearId: fy.id, from: fy.start, to: fy.end } }
}
const taking = (date: string, amount: number, contra: string, text: string, more: Partial<EntryInput> = {}): EntryInput => ({ date, amount, side: 'S', account: '1200', contra, text, ...more })

describe('Praxis am Server', async () => {
  const { c, fy, year } = await house({ name: 'Zahnarztpraxis Muster' }, [
    taking('2026-01-10', 30_000_00, '8100', 'Kassenzahnärztliche Vereinigung', { cost1: '10' }),
    taking('2026-01-12', 10_000_00, '8100', 'Privatliquidation', { cost1: '20' }),
    taking('2026-02-12', 2_000_00, '5525', 'Bleaching', { cost1: '20' }),
    taking('2026-02-13', 500_00, '8100', 'Sonstiges'),
    { date: '2026-01-31', amount: 8_000_00, side: 'H', account: '1200', contra: '3200', text: 'Material' },
  ])
  const clientId = c.id

  test('Einnahmen nach Art aus Text und Konto, der Rest bleibt offen', async () => {
    const o = await call('industry.healthIncome', year)
    expect(o.house).toBe('zahnarzt')
    expect(o.rows.map((r: any) => [r.kind, r.amount])).toEqual([['kv', 30_000_00], ['privat', 10_000_00], ['kosmetik', 2_000_00], [null, 500_00]])
    expect([o.total, o.material, o.open.count]).toEqual([42_500_00, 8_000_00, 1])
    expect(o.eur.profit).toBe(34_500_00)
  })

  test('eine neue Regel ordnet die offene Einnahme zu', async () => {
    const { id } = await call('industry.healthSaveRule', { clientId, account: '8100', text: null, kind: 'igel' })
    const o = await call('industry.healthIncome', year)
    expect(o.open.count).toBe(0)
    expect(o.rows.find((r: any) => r.kind === 'igel').amount).toBe(500_00)
    expect(await call('industry.healthIncomeLines', { clientId, from: year.from, to: year.to, kind: 'igel' })).toHaveLength(1)
    await call('industry.healthRemoveRule', { clientId, id })
    expect((await call('industry.healthIncome', year)).open.count).toBe(1)
    await expect(call('industry.healthSaveRule', { clientId, account: '3200', text: null, kind: 'igel' })).rejects.toThrow('Erlöskonto')
  })

  test('nur steuerpflichtige Leistungen zählen für § 19 UStG', async () => {
    const v = await call('industry.healthVat', { clientId, fiscalYearId: fy.id })
    expect([v.small, v.current, v.previous, v.previousKnown, v.exempt]).toEqual([true, 2_000_00, null, false, null])
    await call('industry.healthSaveSettings', { clientId, house: 'zahnarzt', small: true, turnoverBefore: 25_000_01, shareBy: 'income', care: 'voll', places: null, staff: null })
    const over = await call('industry.healthVat', { clientId, fiscalYearId: fy.id })
    expect(over.exempt).toBe(false)
    expect(over.withoutTax).toHaveLength(1)
    const found = await call('industry.checks', { clientId, fiscalYearId: fy.id })
    expect(found.map((x: any) => x.id)).toEqual(['income', 'small', 'vat'])
  })

  test('über der oberen Grenze sind nur der überschreitende Umsatz und die späteren steuerpflichtig', async () => {
    const big = await house({ name: 'Praxis Ästhetik', legalForm: 'freiberufler' }, [taking('2026-03-01', 90_000_00, '5525', 'Vorher'), taking('2026-05-01', 20_000_00, '5525', 'Darüber'), taking('2026-06-01', 1_000_00, '5525', 'Danach')])
    await call('industry.healthSaveSettings', { clientId: big.c.id, house: 'arzt', small: true, turnoverBefore: 10_000_00, shareBy: 'income', care: 'voll', places: null, staff: null })
    const v = await call('industry.healthVat', { clientId: big.c.id, fiscalYearId: big.fy.id })
    expect([v.exempt, v.crossedOn, v.withoutTax.map((l: any) => l.text)]).toEqual([false, '2026-05-01', ['Danach', 'Darüber']])
  })

  test('je Behandler: Einnahmen, gemeinsame Kosten nach Einnahmen, je Stunde und je Fall', async () => {
    const { id } = await call('industry.healthSaveDoctor', { clientId, name: 'Dr. Eins', cost1: '10', percent: 0 })
    await call('industry.healthSaveDoctor', { clientId, name: 'Dr. Zwei', cost1: '20', percent: 0 })
    await call('industry.healthSaveWork', { clientId, rows: [{ doctorId: id, month: '2026-01', hours: 100, cases: 200 }] })
    const t = await call('industry.healthFigures', year)
    expect(t.rows.map((r: any) => [r.name, r.income, r.common, r.perHour, r.perCase])).toEqual([['Dr. Eins', 30_000_00, 5_714_29, 300_00, 150_00], ['Dr. Zwei', 12_000_00, 2_285_71, null, null]])
    expect(t.openIncome).toBe(500_00)
    await expect(call('industry.healthSaveDoctor', { clientId, name: 'Dr. Drei', cost1: '20', percent: 0 })).rejects.toThrow('anderen Behandler')
  })

  test('nur die passenden Berichte liegen bereit', () => {
    expect(db.all<{ name: string }>('SELECT name FROM reportTemplates WHERE clientId = ?', [clientId]).map((r) => r.name)).toEqual(['Praxisauswertung'])
  })

  test('Auswertungen als PDF und Excel, nur mit Rechten und nur mit eingeschaltetem Paket', async () => {
    for (const name of ['einnahmen', 'behandler', 'pbv', 'pflege', 'rezepte']) {
      const pdf = await w.fetch(`industry/health/${clientId}/${name}?fy=${fy.id}`)
      expect([name, pdf.status, pdf.headers.get('content-type')]).toEqual([name, 200, 'application/pdf'])
      expect((await w.fetch(`industry/health/${clientId}/${name}?fy=${fy.id}&format=xlsx`)).status).toBe(200)
    }
    const stranger = await person(w, { email: 'fremd@health.example' })
    expect((await stranger.fetch(`industry/health/${clientId}/einnahmen?fy=${fy.id}`)).ok).toBe(false)
    await expect(stranger.call('industry.healthIncome', year)).rejects.toThrow()
    const other = testClient(db)
    await expect(call('industry.healthIncome', { ...year, clientId: other.id })).rejects.toThrow('nicht eingeschaltet')
    await call('industry.activatePack', { clientId: other.id, pack: 'health' })
    const doctor = (await call('industry.healthDoctors', { clientId }))[0].id
    await expect(call('industry.healthRemoveDoctor', { clientId: other.id, id: doctor })).rejects.toThrow('gibt es nicht')
  })
})

describe('Pflege und Apotheke am Server', async () => {
  test('Pflegeerträge nach Pflegegrad, Belegung und PBV-Bilanz', async () => {
    const { c, year } = await house({ name: 'Seniorenheim Muster gGmbH', legalForm: 'gmbh', chart: 'skr04', profitMethod: 'bilanz', vatMethod: 'none' }, [
      { date: '2026-01-31', amount: 90_000_00, side: 'S', account: '1800', contra: '8302', text: 'Pflegegrad 3' },
      { date: '2026-01-31', amount: 30_000_00, side: 'S', account: '1800', contra: '8314', text: 'Unterkunft und Verpflegung' },
      { date: '2026-01-31', amount: 70_000_00, side: 'H', account: '1800', contra: '6020', text: 'Gehälter' },
    ])
    await call('industry.healthSaveSettings', { clientId: c.id, house: 'pflege', small: false, turnoverBefore: null, shareBy: 'income', care: 'voll', places: 40, staff: null })
    await call('industry.healthSaveDays', { clientId: c.id, month: '2026-01', places: 40, days: [0, 200, 600, 300, 100] })
    await expect(call('industry.healthSaveDays', { clientId: c.id, month: '2026-02', places: 40, days: [0, 0, 2000, 0, 0] })).rejects.toThrow('Mehr belegte Tage')
    const v = await call('industry.healthCare', year)
    const full = v.rows.find((r: any) => r.type === 'voll')
    expect([full.grades[2], full.board, v.total, v.occupancy.occupied, v.occupancy.rate, v.occupancy.perDay]).toEqual([90_000_00, 30_000_00, 120_000_00, 1200, 96.8, 100_00])
    expect(v.duty.duty).toBe('full')
    const p = await call('industry.healthPbv', year)
    expect([p.total.assets, p.total.debts, p.unassigned.length]).toEqual([50_000_00, 50_000_00, 0])
    expect(p.profit.find((l: any) => l.id === 'z3').amount).toBe(50_000_00)
  })

  const home = async (more: Parameters<typeof testClient>[1], settings: object, entries: EntryInput[]) => {
    const h = await house({ name: 'Pflegehaus Muster', legalForm: 'einzelunternehmen', profitMethod: 'bilanz', vatMethod: 'none', fiscalYearStart: '2025-01-01', ...more }, entries)
    await call('industry.healthSaveSettings', { clientId: h.c.id, house: 'pflege', small: false, turnoverBefore: null, shareBy: 'income', care: 'voll', places: 20, staff: null, ...settings })
    return { ...h, clientId: h.c.id }
  }
  test('§ 9 Abs. 1 PBV: es zählt der Umsatz des abgelaufenen Jahres, ohne Investitionskosten und Übriges', async () => {
    const { clientId, year } = await home({}, {}, [taking('2025-06-30', 490_000_00, '5552', 'Pflegegrad 3'), taking('2025-06-30', 20_000_00, '5571', 'Investitionskosten'), taking('2025-06-30', 30_000_00, '5579', 'Übriges'), taking('2026-03-31', 900_000_00, '5552', 'Pflegegrad 3')])
    expect((await call('industry.healthCare', year)).duty).toMatchObject({ duty: 'free', turnover: 490_000_00, year: '2025', size: 20 })
    // One place more on average in the past year.
    for (const month of ['2025-01', '2025-02']) await call('industry.healthSaveDays', { clientId, month, places: 21, days: [0, 0, 0, 0, 0] })
    expect((await call('industry.healthCare', year)).duty).toMatchObject({ duty: 'request', size: 21 })
  })
  test('ist das Vorjahr nicht gebucht, fragt die Seite nach dem Umsatz', async () => {
    const { clientId, year, fy } = await home({ fiscalYearStart: '2026-01-01' }, { care: 'teil', places: 8 }, [taking('2026-03-31', 900_000_00, '5547', 'Tagespflege')])
    expect((await call('industry.healthCare', year)).duty.duty).toBeNull()
    expect((await call('industry.checks', { clientId, fiscalYearId: fy.id })).map((x: any) => x.id)).toContain('pbvTurnover')
    await call('industry.healthSaveSettings', { clientId, house: 'pflege', small: false, turnoverBefore: null, shareBy: 'income', care: 'teil', places: 8, staff: null, careTurnoverBefore: 260_000_00 })
    expect((await call('industry.healthCare', year)).duty.duty).toBe('free')
  })
  test('Erträge je Belegungstag ohne ambulante Pflege: 60.000 Euro auf 600 Tage sind 100 Euro', async () => {
    const { clientId, year } = await home({}, {}, [taking('2026-01-31', 60_000_00, '5552', 'Heim'), taking('2026-01-31', 30_000_00, '5542', 'Ambulant')])
    await call('industry.healthSaveDays', { clientId, month: '2026-01', places: 20, days: [0, 0, 600, 0, 0] })
    expect((await call('industry.healthCare', year)).occupancy.perDay).toBe(100_00)
  })
  test('§ 2 PBV: ein abweichendes Geschäftsjahr steht in den Hinweisen', async () => {
    const h = await house({ name: 'Pflegehaus Juli', legalForm: 'gmbh', profitMethod: 'bilanz', vatMethod: 'none', fiscalYearStart: '2026-01-01' }, [])
    const other = testClient(db, { name: 'Pflegehaus Juli 2', legalForm: 'gmbh', vatMethod: 'none', fiscalYearStart: '2025-07-01' })
    await call('industry.activatePack', { clientId: other.id, pack: 'health' })
    const set = (clientId: number) => call('industry.healthSaveSettings', { clientId, house: 'pflege', small: false, turnoverBefore: null, shareBy: 'income', care: 'voll', places: 60, staff: null })
    await set(h.c.id)
    await set(other.id)
    const ids = async (clientId: number, fiscalYearId: number) => (await call('industry.checks', { clientId, fiscalYearId })).map((x: any) => x.id)
    expect(await ids(h.c.id, h.fy.id)).not.toContain('pbvYear')
    expect(await ids(other.id, fiscalYears(db, other.id)[0]!.id)).toContain('pbvYear')
  })
  test('Anlagen 3a und 3b aus Anlagen und Zuschüssen; der Sonderposten teilt sich nach dem Fördergeber', async () => {
    const { c, clientId, year } = await home({}, {}, [])
    const linear = (months: number) => ({ hgb: { method: { kind: 'linear' as const, months } } })
    const beds = saveAsset(db, clientId, { number: '1', name: 'Pflegebetten', account: '0400', type: 'movable', acquired: '2025-01-01', cost: 10_000_00, plans: linear(120) } as never)
    const bus = saveAsset(db, clientId, { number: '2', name: 'Bus', account: '0320', type: 'movable', acquired: '2026-07-01', cost: 20_000_00, plans: linear(60) } as never)
    saveGrant(db, c, { assetId: beds, date: '2025-01-01', amount: 4_000_00, method: 'special', giver: 'Land', note: null, contra: '1200' }, null)
    saveGrant(db, c, { assetId: bus, date: '2026-07-01', amount: 5_000_00, method: 'special', giver: 'Stiftung', note: null, contra: '1200' }, null)
    await call('industry.healthSaveGivers', { clientId, others: ['Stiftung'] })
    const a = await call('industry.healthAnnex', year)
    const line = (list: any[], no: string) => (({ costOpening, costAdditions, costClosing, depreciationOpening, depreciationYear, depreciationClosing, bookValue }) => [costOpening, costAdditions, costClosing, depreciationOpening, depreciationYear, depreciationClosing, bookValue])(list.find((l) => l.no === no))
    expect(line(a.assets, '5.1.')).toEqual([10_000_00, 0, 10_000_00, 1_000_00, 1_000_00, 2_000_00, 8_000_00])
    expect(line(a.assets, '6.')).toEqual([0, 20_000_00, 20_000_00, 0, 2_000_00, 2_000_00, 18_000_00])
    expect(line(a.state, '5.1.')).toEqual([4_000_00, 0, 4_000_00, 400_00, 400_00, 800_00, 3_200_00])
    expect(line(a.other, '6.')).toEqual([0, 5_000_00, 5_000_00, 0, 500_00, 500_00, 4_500_00])
    // Nothing dissolved in the books yet: 9,000 there, 7,700 left of the grants.
    expect([a.booked, a.rest, a.reduced]).toEqual([9_000_00, 7_700_00, []])
    const p = await call('industry.healthPbv', year)
    const [state, other] = ['p.b1', 'p.b2'].map((id) => p.debts.find((l: any) => l.id === id).amount)
    expect([state + other, Math.round(state / 100)]).toEqual([9_000_00, Math.round((9_000 * 3_200) / 7_700)])
  })
  test('Kostenrechnung nach § 7 PBV: Stellen anlegen, eigene Stellen unterordnen, Aufteilung ändern', async () => {
    const { clientId, year } = await home({}, {}, [taking('2026-01-31', 50_000_00, '5552', 'Heim'), taking('2026-01-31', 10_000_00, '5564', 'Unterkunft'), taking('2026-01-31', 300_00, '2650', 'Zinsen vom Tagesgeld')])
    expect((await call('industry.healthCreateCenters', { clientId, types: ['voll'] })).added).toBe(21)
    expect((await call('industry.healthCreateCenters', { clientId, types: ['voll'] })).added).toBe(0)
    await call('costing.saveCenter', { clientId, dimension: 1, nr: 'K1', name: 'Zentralküche', parent: '911', area: 'none', type: null, groupName: null, responsible: null, space: null, staff: null, start: null, end: null, partnerId: null, planRevenue: null, planCost: null, status: null, note: null })
    const cost = (amount: number, account: string, cost1: string | null): EntryInput => ({ date: '2026-01-31', amount, side: 'H', account: '1200', contra: account, text: 'Kosten', ...(cost1 ? { cost1 } : {}) })
    post(db, clientId, [cost(30_000_00, '4120', '952'), cost(4_000_00, '4980', 'K1'), cost(6_000_00, '4120', '902'), cost(500_00, '4930', null)])
    await call('industry.healthSaveDays', { clientId, month: '2026-01', places: 20, days: [0, 0, 500, 0, 0] })
    const look = async () => (await call('industry.healthCosting', year)).objects.map((o: any) => [o.key, o.income, o.cost])
    expect(await look()).toEqual([['c3', 50_000_00, 33_000_00], ['b3', 10_000_00, 7_000_00]])
    const k = await call('industry.healthCosting', year)
    expect([k.open, k.total, k.loose]).toEqual([500_00, 40_500_00, [{ nr: '', name: null, amount: 500_00 }]])
    // The branches and the cost without a place lead to the profit of the books.
    expect(k.branches.map((b: any) => [b.key, b.income])).toEqual([['voll', 60_000_00], ['more', 300_00]])
    const pbv = await call('industry.healthPbv', year)
    expect(k.branches.reduce((n: number, b: any) => n + b.result, 0) - k.open).toBe(pbv.debts.find((l: any) => l.id === 'p.a5').amount)
    await expect(call('industry.healthSaveCosting', { clientId, splits: { 902: [50, 40, 0, 0] }, weights: [1, 1, 1, 1, 1] })).rejects.toThrow('nicht 100 %')
    await call('industry.healthSaveCosting', { clientId, splits: { 902: [100, 0, 0, 0] }, weights: [1, 1, 1, 1, 1] })
    expect(await look()).toEqual([['c3', 50_000_00, 36_000_00], ['b3', 10_000_00, 4_000_00]])
    for (const name of ['nachweis', 'kosten', 'pbv']) expect((await w.fetch(`industry/health/${clientId}/${name}?fy=${year.fiscalYearId}`)).status).toBe(200)
  })

  test('Apotheke: Rohertrag nach Sortiment, Kassenabschlag buchen und zurücknehmen', async () => {
    const { c, year } = await house({ name: 'Apotheke Muster', legalForm: 'einzelunternehmen', vatPeriod: 'month' }, [
      { date: '2026-03-31', amount: 119_000_00, side: 'S', account: '5630', contra: '5610', text: 'Kassenrezepte' },
      { date: '2026-03-31', amount: 11_900_00, side: 'S', account: '1000', contra: '5614', text: 'Freiwahl' },
      { date: '2026-03-31', amount: 95_200_00, side: 'H', account: '1200', contra: '5620', text: 'Großhandel' },
    ])
    const row = { clientId: c.id, month: '2026-03', packs: 1000, rx: 119_000_00, other: 0, copay: 5_000_00, fee: 238_00, received: 111_992_00 }
    const { id } = await call('industry.healthSavePrescriptions', row)
    await expect(call('industry.healthSavePrescriptions', row)).rejects.toThrow('schon eine Abrechnung')
    const { entryIds } = await call('industry.healthBookPrescriptions', { clientId: c.id, id })
    expect(entryIds).toHaveLength(2)
    await expect(call('industry.healthSavePrescriptions', { ...row, id, packs: 900 })).rejects.toThrow('gebucht')
    const v = await call('industry.healthPharmacy', year)
    // 1,000 packs at 1.77 with VAT are 1,487.39 net.
    expect(v.discount).toBe(1_487_39)
    expect(v.rows.map((r: any) => [r.id, r.sales, r.goods])).toEqual([['rx', 98_512_61, 80_000_00], ['free', 10_000_00, 0]])
    expect([v.prescriptions[0].payout, v.prescriptions[0].difference]).toEqual([111_992_00, 0])
    await call('industry.healthUnbookPrescriptions', { clientId: c.id, id })
    expect((await call('industry.healthPharmacy', year)).discount).toBe(0)
    await call('industry.healthRemovePrescriptions', { clientId: c.id, id })
    expect((await call('industry.healthPharmacy', year)).prescriptions).toEqual([])
  })
})
