import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { addFiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { standardChart } from '../../src/server/modules/ledger/chart.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { bookFigures, fiscalYearsOf } from '../../src/server/modules/taxes/books.ts'
import { exemptAccounts, shareAccounts } from '../../src/server/modules/taxes/exempt.ts'
import { gewstForYear, kstForYear, taxesOfFiscalYear } from '../../src/server/modules/taxes/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const book = (c: Client, date: string, account: string, amount: number, side: 'S' | 'H' = 'S', bank = c.chart === 'skr03' ? '1200' : '1800') => post(w.db, c.id, [{ date, amount, side, account, contra: bank, taxKey: '40' }])
const read = async (c: Client, year: number, kind: string) => {
  const { id } = await w.call('taxes.open', { clientId: c.id, year, kind })
  return w.call('taxes.return', { clientId: c.id, id })
}

describe('Mehrere Wirtschaftsjahre in einem Kalenderjahr, § 7 Abs. 4 KStG, § 4a Abs. 2 Nr. 2 EStG, § 10 Abs. 2 GewStG', () => {
  const twoYears = (legalForm: 'gmbh' | 'einzelunternehmen' = 'gmbh') => {
    const c = testClient(w.db, { legalForm, tradeTaxRate: 400, fiscalYearStart: '2025-07-01' })
    addFiscalYear(w.db, c.id, '2026-07-01', '2026-12-31')
    book(c, '2025-10-01', '8400', 100_000_00, 'H')
    book(c, '2026-09-01', '8400', 20_000_00, 'H')
    return c
  }
  test('beide Ergebnisse zählen zusammen', () => {
    const c = twoYears()
    expect(kstForYear(w.db, c.id, 2026)).toMatchObject({ taxableIncome: 120_000_00, corporateTax: 18_000_00 })
    expect(gewstForYear(w.db, c.id, 2026)!.tax).toBe(16_800_00)
  })
  test('je Wirtschaftsjahr: die Steuer auf das eigene Ergebnis, zusammen die des Jahres', () => {
    const c = twoYears()
    const [short, first] = fiscalYears(w.db, c.id)
    const total = (fy: typeof short) => {
      const t = taxesOfFiscalYear(w.db, c.id, fy!)
      return [t.kst!.corporateTax, t.kst!.soli, t.gewst!.tax]
    }
    // 100.000: 15.000 + 825 + 14.000 = 29.825; 20.000: 3.000 + 165 + 2.800 = 5.965
    expect(total(first)).toEqual([15_000_00, 825_00, 14_000_00])
    expect(total(short)).toEqual([3_000_00, 165_00, 2_800_00])
  })
  test('auch der Gewinn eines Einzelunternehmens in der Einkommensteuer', async () => {
    const shop = twoYears('einzelunternehmen')
    const owner = testClient(w.db, { name: 'Eva', legalForm: 'privat' })
    const { id } = await w.call('taxes.open', { clientId: owner.id, year: 2026, kind: 'est' })
    const { item } = await w.call('taxes.addEntry', { clientId: owner.id, id, key: 'business:A' })
    await w.call('taxes.save', { clientId: owner.id, id, changes: [{ path: `business:A/${item}/client`, value: shop.id }] })
    expect((await w.call('taxes.return', { clientId: owner.id, id })).suggestions[`business:A/${item}/profit`].value).toBe(120_000_00)
    // One allowance for the whole year (§ 11 Abs. 1 GewStG)
    expect(gewstForYear(w.db, shop.id, 2026)!.base).toBe(3_342_00)
  })
})

describe('Verlustvortrag ohne abgegebene Erklärung', () => {
  const afterLoss = () => {
    const c = testClient(w.db, { tradeTaxRate: 400, fiscalYearStart: '2025-01-01' })
    addFiscalYear(w.db, c.id, '2026-01-01')
    book(c, '2025-05-01', '4900', 40_000_00)
    book(c, '2026-05-01', '8400', 100_000_00, 'H')
    return c
  }
  test('der errechnete Verlust des Vorjahres mindert das Einkommen', () => {
    const c = afterLoss()
    expect(kstForYear(w.db, c.id, 2026)!.corporateTax).toBe(9_000_00)
    expect(gewstForYear(w.db, c.id, 2026)!.tax).toBe(8_400_00)
  })
  test('und ist als vorläufig gekennzeichnet, bis er festgestellt ist', async () => {
    const c = afterLoss()
    const r = await read(c, 2026, 'kst')
    expect(r.suggestions['loss/1/forward']).toEqual({ value: 40_000_00, source: 'Eigene Berechnung 2025, vorläufig', provisional: true })
    expect(r.outcome.warnings.join()).toContain('vorläufig')
    await w.call('taxes.saveLoss', { clientId: c.id, kind: 'kst', year: 2025, amount: 39_000_00, assessed: true, note: null })
    const after = await w.call('taxes.return', { clientId: c.id, id: r.id })
    expect(after.suggestions['loss/1/forward']).toEqual({ value: 39_000_00, source: 'Verlustfeststellung zum 31.12.2025' })
    expect(after.outcome.warnings.join()).not.toContain('vorläufig')
  })
  test('ein Verlust läuft über mehrere Jahre weiter', () => {
    const c = testClient(w.db, { tradeTaxRate: 400, fiscalYearStart: '2024-01-01' })
    addFiscalYear(w.db, c.id, '2025-01-01')
    addFiscalYear(w.db, c.id, '2026-01-01')
    book(c, '2024-05-01', '4900', 50_000_00)
    book(c, '2025-05-01', '8400', 20_000_00, 'H')
    book(c, '2026-05-01', '8400', 100_000_00, 'H')
    expect(kstForYear(w.db, c.id, 2026)!.taxableIncome).toBe(70_000_00)
  })
  test('auch in der Einkommensteuer', async () => {
    const c = testClient(w.db, { name: 'Udo', legalForm: 'privat' })
    const { id } = await w.call('taxes.open', { clientId: c.id, year: 2025, kind: 'est' })
    const { item } = await w.call('taxes.addEntry', { clientId: c.id, id, key: 'business:A' })
    await w.call('taxes.save', { clientId: c.id, id, changes: [{ path: `business:A/${item}/kind`, value: 'free' }, { path: `business:A/${item}/profit`, value: -12_000_00 }] })
    expect((await read(c, 2026, 'est')).suggestions['loss/1/forward']).toEqual({ value: 12_000_00, source: 'Eigene Berechnung 2025, vorläufig', provisional: true })
  })
})

describe('Steuerfreie Erträge', () => {
  test('die Liste nennt jedes Konto, das der Kontenrahmen als ertragsteuerfrei führt', () => {
    for (const chart of ['skr03', 'skr04'] as const) {
      const all = standardChart(chart)
      // Exempt from VAT is something else.
      const named = all.filter((a) => a.hgb?.startsWith('guv.') && /steuerfrei/i.test(a.name) && !/UStG|umsatzsteuerfrei|Umsätze|EU-Lieferung|Erwerb|Einfuhr|lohnsteuerfrei|gewerbesteuerfrei|DBA|Lieferungen/i.test(a.name)).map((a) => a.nr)
      expect(exemptAccounts[chart].filter((nr) => !all.some((a) => a.nr === nr))).toEqual([])
      expect(named.filter((nr) => !exemptAccounts[chart].includes(nr))).toEqual([])
    }
  })
  test('Investitionszulage: nicht im Einkommen der GmbH, nicht im Gewerbeertrag', async () => {
    for (const [chart, sales, grant] of [['skr03', '8400', '2744'], ['skr04', '4400', '4980']] as const) {
      const c = testClient(w.db, { chart, tradeTaxRate: 400 })
      book(c, '2026-05-01', sales, 100_000_00, 'H')
      book(c, '2026-06-01', grant, 10_000_00, 'H')
      expect(kstForYear(w.db, c.id, 2026)!.taxableIncome).toBe(100_000_00)
      expect(gewstForYear(w.db, c.id, 2026)!.tax).toBe(14_000_00)
      expect((await read(c, 2026, 'kst')).suggestions['exempt/1/income']).toEqual({ value: 10_000_00, source: `Buchführung, Konto ${grant}` })
    }
  })
  test('auch im Gewinn von Einzelunternehmen, mit Bilanz und mit EÜR', () => {
    for (const profitMethod of ['bilanz', 'euer'] as const) {
      const c = testClient(w.db, { legalForm: 'einzelunternehmen', profitMethod, tradeTaxRate: 400 })
      book(c, '2026-05-01', '8400', 60_000_00, 'H')
      book(c, '2026-06-01', '2744', 10_000_00, 'H')
      expect(gewstForYear(w.db, c.id, 2026)!.tradeIncome).toBe(60_000_00)
    }
  })
})

describe('Eigenkapital ohne gebuchte Eröffnung', () => {
  test('kommt aus dem Abschluss des Vorjahres, wie in der Bilanz', async () => {
    const c = testClient(w.db, { tradeTaxRate: 400, fiscalYearStart: '2025-01-01' })
    addFiscalYear(w.db, c.id, '2026-01-01')
    addFiscalYear(w.db, c.id, '2027-01-01')
    post(w.db, c.id, [{ date: '2025-01-01', amount: 50_000_00, side: 'H', account: '0800', contra: '1200', phase: 'open' }])
    book(c, '2025-05-01', '8400', 30_000_00, 'H')
    book(c, '2026-05-01', '8400', 7_000_00, 'H')
    const { suggestions } = await read(c, 2027, 'kst')
    expect(suggestions['contribution/1/nominal'].value).toBe(50_000_00)
    expect(suggestions['contribution/1/equity'].value).toBe(87_000_00)
  })
  test('eine Einstellung in die Rücklage ändert es nicht', () => {
    const c = testClient(w.db, { legalForm: 'ug', tradeTaxRate: 400 })
    book(c, '2026-05-01', '8400', 40_000_00, 'H')
    // § 5a Abs. 3 GmbHG: a quarter of the profit
    post(w.db, c.id, [{ date: '2026-12-31', amount: 10_000_00, side: 'S', account: '2496', contra: '0846' }])
    expect(bookFigures(w.db, c, fiscalYearsOf(w.db, c.id, 2026)).equity).toBe(40_000_00)
  })
})

test('Hochrechnung: Buchungen nur in der Steuerbilanz zählen einmal', async () => {
  const c = testClient(w.db, { tradeTaxRate: 400, fiscalYearStart: '2025-01-01' })
  book(c, '2025-05-01', '8400', 100_000_00, 'H')
  post(w.db, c.id, [{ date: '2025-12-31', amount: 20_000_00, side: 'S', account: '4830', contra: '0410', book: 'tax' }])
  book(c, '2025-12-01', '8400', 1_00, 'H')
  // 80.000 and one euro taxable
  const { plans } = await w.call('taxes.plan', { clientId: c.id, year: 2025 })
  expect(plans.map((p: { expected: { main: number } }) => p.expected.main)).toEqual([12_000_00, 11_200_00])
})

describe('Anteile an Kapitalgesellschaften aus der Buchführung', () => {
  /** Sales 50.000; shares sold for 100.000 that stood at 40.000, 2.000 costs. */
  const sale = (c: Client, [sales, proceeds, value, costs]: string[]) => {
    book(c, '2026-02-01', sales!, 50_000_00, 'H')
    book(c, '2026-05-01', proceeds!, 100_000_00, 'H')
    book(c, '2026-05-01', value!, 40_000_00)
    book(c, '2026-05-01', costs!, 2_000_00)
  }
  test('Verkaufsgewinn der GmbH: 95 % steuerfrei, § 8b Abs. 2 und 3 KStG', async () => {
    for (const [chart, ...accounts] of [['skr03', '8400', '8839', '2318', '4976'], ['skr04', '4400', '4852', '4858', '6857']] as const) {
      const c = testClient(w.db, { chart, tradeTaxRate: 400 })
      sale(c, accounts)
      // 58.000 gain, 5 % of it is 2.900
      expect(kstForYear(w.db, c.id, 2026)!.taxableIncome).toBe(52_900_00)
      expect(gewstForYear(w.db, c.id, 2026)!.tradeIncome).toBe(52_900_00)
      expect((await read(c, 2026, 'kst')).suggestions['shares/1/gain'].value).toBe(58_000_00)
    }
  })
  test('Verluste und Abschreibungen auf Anteile mindern das Einkommen nicht, § 8b Abs. 3 Satz 3 KStG', () => {
    for (const [chart, sales, proceeds, value, writeDown] of [['skr03', '8400', '8819', '2313', '4871'], ['skr04', '4400', '6892', '6898', '7204']] as const) {
      const c = testClient(w.db, { chart })
      book(c, '2026-02-01', sales, 50_000_00, 'H')
      book(c, '2026-05-01', proceeds, 10_000_00, 'H')
      book(c, '2026-05-01', value, 30_000_00)
      book(c, '2026-12-01', writeDown, 5_000_00)
      expect(kstForYear(w.db, c.id, 2026)!.taxableIncome).toBe(50_000_00)
    }
  })
  test('Dividenden: aus Beteiligungen 95 % steuerfrei, sonst voll, bis die Quote eingetragen ist', async () => {
    const c = testClient(w.db)
    book(c, '2026-05-01', '2615', 10_000_00, 'H')
    expect(kstForYear(w.db, c.id, 2026)!.taxableIncome).toBe(500_00)
    book(c, '2026-06-01', '2625', 4_000_00, 'H')
    expect(kstForYear(w.db, c.id, 2026)!.taxableIncome).toBe(4_500_00)
    const r = await read(c, 2026, 'kst')
    expect(r.hints.map((h: { text: string }) => h.text).join()).toContain('Dividenden über 4.000')
    // The same dividend entered by name counts once.
    const { item } = await w.call('taxes.addEntry', { clientId: c.id, id: r.id, key: 'participation' })
    await w.call('taxes.save', { clientId: c.id, id: r.id, changes: [{ path: `participation/${item}/kind`, value: 'dividend' }, { path: `participation/${item}/amount`, value: 4_000_00 }, { path: `participation/${item}/share`, value: 12 }] })
    expect(kstForYear(w.db, c.id, 2026)!.taxableIncome).toBe(700_00)
  })
  test('§ 9 Nr. 7 Satz 3 GewStG: Dividenden einer EU-Tochter ab 10 % rechnet die Gewerbesteuer nicht hinzu, die einer deutschen unter 15 % schon', async () => {
    const c = testClient(w.db, { tradeTaxRate: 400 })
    book(c, '2026-05-01', '2625', 4_000_00, 'H')
    const { id } = await read(c, 2026, 'kst')
    const { item } = await w.call('taxes.addEntry', { clientId: c.id, id, key: 'participation' })
    const save = (values: Record<string, unknown>) => w.call('taxes.save', { clientId: c.id, id, changes: Object.entries(values).map(([field, value]) => ({ path: `participation/${item}/${field}`, value })) })
    await save({ kind: 'dividend', amount: 4_000_00, share: 12 })
    // 5 % of 4,000 count for the corporation tax, the other 3,800 are added for the trade tax (§ 8 Nr. 5 GewStG).
    expect(gewstForYear(w.db, c.id, 2026)!.tradeIncome).toBe(4_000_00)
    await save({ eu: true })
    expect(gewstForYear(w.db, c.id, 2026)!.tradeIncome).toBe(200_00)
    await save({ share: 9 })
    expect(gewstForYear(w.db, c.id, 2026)!.tradeIncome).toBe(4_000_00)
  })
  test('Zuschreibung nach nicht abziehbarer Abschreibung ist ganz steuerfrei, § 8b Abs. 3 Satz 8 KStG', () => {
    const c = testClient(w.db)
    book(c, '2026-05-01', '2713', 3_000_00, 'H')
    expect(kstForYear(w.db, c.id, 2026)!.taxableIncome).toBe(0)
  })
  test('Einzelunternehmen: Teileinkünfteverfahren, 60 % zählen, § 3 Nr. 40, § 3c Abs. 2 EStG', () => {
    for (const profitMethod of ['bilanz', 'euer'] as const) {
      const c = testClient(w.db, { legalForm: 'einzelunternehmen', profitMethod, tradeTaxRate: 400 })
      book(c, '2026-02-01', '8400', 50_000_00, 'H')
      book(c, '2026-05-01', '2723', 20_000_00, 'H')
      book(c, '2026-05-01', '4975', 1_000_00)
      // 50.000 + 60 % of 19.000; gains stay in the trade income (§ 7 Satz 4 GewStG)
      expect(gewstForYear(w.db, c.id, 2026)!.tradeIncome).toBe(61_400_00)
    }
  })
  test('Dividenden im Einzelunternehmen: Kürzung ab 15 %, Hinzurechnung des steuerfreien Teils darunter, § 9 Nr. 2a, § 8 Nr. 5 GewStG', () => {
    const c = testClient(w.db, { legalForm: 'einzelunternehmen', tradeTaxRate: 400 })
    book(c, '2026-05-01', '2615', 10_000_00, 'H')
    expect(gewstForYear(w.db, c.id, 2026)!.tradeIncome).toBe(0)
    const small = testClient(w.db, { legalForm: 'einzelunternehmen', tradeTaxRate: 400 })
    book(small, '2026-05-01', '2625', 10_000_00, 'H')
    expect(gewstForYear(w.db, small.id, 2026)!.tradeIncome).toBe(10_000_00)
  })
  test('jedes Konto mit § 8b KStG oder § 3 Nr. 40 EStG im Namen ist eingeordnet', () => {
    for (const chart of ['skr03', 'skr04'] as const) {
      const all = standardChart(chart)
      const known = Object.values(shareAccounts[chart]).flat()
      expect(known.filter((nr) => !all.some((a) => a.nr === nr))).toEqual([])
      expect(all.filter((a) => /8b.*KStG|§§? 3 Nr. 40/.test(a.name) && a.hgb?.startsWith('guv.') && !known.includes(a.nr)).map((a) => a.nr)).toEqual([])
      expect(new Set(known).size).toBe(known.length)
    }
  })
})

describe('Kürzung für Grundbesitz, § 9 Nr. 1 Satz 1, § 36 Abs. 4b GewStG', () => {
  const firm = (start: string) => {
    const c = testClient(w.db, { tradeTaxRate: 400, fiscalYearStart: start })
    const year = start.slice(0, 4)
    book(c, `${year}-06-01`, '8400', 100_000_00, 'H')
    book(c, `${year}-08-15`, '2375', 4_200_00)
    return c
  }
  test('bis 2024 zählen 1,2 % von 140 % des Einheitswerts, nicht die gezahlte Grundsteuer', async () => {
    const c = firm('2024-01-01')
    const open = await read(c, 2024, 'gewst')
    expect(open.suggestions['reductions/1/property']).toBeUndefined()
    expect(open.hints.some((h: { text: string }) => h.text.includes('Einheitswert'))).toBe(true)
    expect(gewstForYear(w.db, c.id, 2024)!.tradeIncome).toBe(95_800_00)
    await w.call('taxes.save', { clientId: c.id, id: open.id, changes: [{ path: 'reductions/1/assessedValue', value: 100_000_00 }] })
    const filled = await read(c, 2024, 'gewst')
    expect(filled.suggestions['reductions/1/property'].value).toBe(1_680_00)
    expect(filled.hints.some((h: { text: string }) => h.text.includes('Einheitswert'))).toBe(false)
    expect(gewstForYear(w.db, c.id, 2024)).toMatchObject({ tradeIncome: 94_120_00, taxableIncome: 94_100_00, base: 3_293_00 })
    // Values of 1935 in the eastern states have rates of their own (§ 133 BewG).
    await w.call('taxes.save', { clientId: c.id, id: open.id, changes: [{ path: 'reductions/1/assessedRate', value: 400 }] })
    expect((await read(c, 2024, 'gewst')).suggestions['reductions/1/property'].value).toBe(4_800_00)
  })
  test('ab 2025 zählt die Grundsteuer im Aufwand', async () => {
    const c = firm('2025-01-01')
    const open = await read(c, 2025, 'gewst')
    expect(open.suggestions['reductions/1/property'].value).toBe(4_200_00)
    expect(open.hints.some((h: { text: string }) => h.text.includes('Einheitswert'))).toBe(false)
  })
})

test('§§ 8c, 8d KStG: die Angaben der Körperschaftsteuer gelten auch für den Gewerbeverlust und gehen ins nächste Jahr', async () => {
  const c = testClient(w.db, { tradeTaxRate: 400, fiscalYearStart: '2025-01-01' })
  addFiscalYear(w.db, c.id, '2026-01-01')
  book(c, '2025-03-01', '4900', 100_000_00)
  const kst = await read(c, 2025, 'kst')
  const save = (values: Record<string, unknown>) => w.call('taxes.save', { clientId: c.id, id: kst.id, changes: Object.entries(values).map(([field, value]) => ({ path: `loss/1/${field}`, value })) })
  await save({ acquired: true, changedOn: '2025-07-02', percent: 80 })
  // 182 of 365 days of the loss are gone.
  const gone = Math.round((100_000_00 * 182) / 365)
  expect(kstForYear(w.db, c.id, 2025)!.lossForward).toBe(100_000_00 - gone)
  expect(gewstForYear(w.db, c.id, 2025)).toMatchObject({ lossForfeited: gone, lossForward: 100_000_00 - gone })
  await save({ rescue: 'continued', sameBusiness: true, noEvent: true, independent: true })
  expect(gewstForYear(w.db, c.id, 2025)).toMatchObject({ lossForfeited: 0, lossBound: 100_000_00 })
  const next = await read(c, 2026, 'kst')
  expect([next.suggestions['loss/1/forward'].value, next.suggestions['loss/1/bound'].value]).toEqual([100_000_00, 100_000_00])
  expect((await read(c, 2026, 'gewst')).suggestions['loss/1/bound'].value).toBe(100_000_00)
})
