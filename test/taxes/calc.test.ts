import { beforeAll, describe, expect, test } from 'bun:test'
import { withholding } from '../../src/core/tax/distribution.ts'
import { tariffTax } from '../../src/core/tax/est.ts'
import type { Client } from '../../src/server/module.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { bookFigures, fiscalYearsOf } from '../../src/server/modules/taxes/books.ts'
import { differences, linesFor } from '../../src/server/modules/taxes/compare.ts'
import { contributionAccount } from '../../src/server/modules/taxes/contribution.ts'
import { estOutcome, estSuggestions } from '../../src/server/modules/taxes/est.ts'
import { estForm } from '../../src/server/modules/taxes/forms/est.ts'
import { festForm } from '../../src/server/modules/taxes/forms/fest.ts'
import { annual } from '../../src/server/modules/taxes/forms/index.ts'
import { allGroups, type Data, groupKey, Reader, type Values } from '../../src/server/modules/taxes/forms/types.ts'
import { officialTargets } from '../../src/server/modules/taxes/lines.ts'
import { allocatePartners } from '../../src/server/modules/taxes/partners.ts'
import { matchAmounts, readAssessmentText } from '../../src/server/modules/taxes/readAssessment.ts'
import { buildingDepreciation, rentalResult } from '../../src/server/modules/taxes/rental.ts'
import { gewstForYear, kstForYear } from '../../src/server/modules/taxes/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let household: Client
beforeAll(async () => {
  w = await world()
  household = testClient(w.db, { name: 'Muster, Eva', legalForm: 'privat' })
})
const one = (values: Values) => [{ id: '1', values }]
const est = (data: Data, assessment?: 'joint' | 'single') => estOutcome(new Reader(estForm, data), household, 2025, { assessment })

describe('Gebäude, § 7 Abs. 4 und 5a EStG', () => {
  test('2 % linear, im ersten Jahr nach Monaten', () => {
    const flat = { cost: 154_000_00, bought: '2019-07-01', built: '1998-01-01' }
    expect(buildingDepreciation(flat, 2019)!.amount).toBe(1_540_00)
    expect(buildingDepreciation(flat, 2025)!.amount).toBe(3_080_00)
    expect(buildingDepreciation(flat, 2018)).toBeNull()
  })
  test('Satz nach Baujahr', () => {
    expect(buildingDepreciation({ cost: 100_000_00, bought: '2020-01-01', built: '1910-01-01' }, 2025)!.amount).toBe(2_500_00)
    expect(buildingDepreciation({ cost: 100_000_00, bought: '2023-01-01', built: '2023-01-01' }, 2025)!.amount).toBe(3_000_00)
  })
  test('5 % vom Restwert, § 7 Abs. 5a EStG', () => {
    const house = { cost: 400_000_00, bought: '2024-07-01', built: '2024-07-01', method: 'degressive' }
    expect([2024, 2025, 2026].map((y) => buildingDepreciation(house, y)!.amount)).toEqual([10_000_00, 19_500_00, 18_525_00])
  })
  test('nie mehr als die Kosten', () => {
    const shed = { cost: 10_000_00, bought: '2023-01-01', method: 'own', rate: 40 }
    expect([2023, 2024, 2025, 2026].map((y) => buildingDepreciation(shed, y)!.amount)).toEqual([4_000_00, 4_000_00, 2_000_00, 0])
  })
  test('unter der Hälfte der ortsüblichen Miete zählen die Kosten nur anteilig, § 21 Abs. 2 EStG', () => {
    const rental = (rent: number) => rentalResult(new Reader(estForm, { rental: one({ rent, localRent: 10_000_00, interest: 4_000_00 }) }).one('rental'))
    expect(rental(4_000_00)).toMatchObject({ income: 4_000_00, expenses: 1_600_00 })
    expect(rental(5_000_00)).toMatchObject({ income: 5_000_00, expenses: 4_000_00 })
  })
})

describe('Einkommensteuer aus den Angaben', () => {
  const single = { 'person:A': one({ firstName: 'Eva', birthDate: '1985-03-04' }), 'job:A': one({ gross: 60_000_00, wageTax: 10_000_00 }) }

  test('Arbeitnehmer-Pauschbetrag, Grundtarif und Lohnsteuer', () => {
    // 60.000 less 1.230 (§ 9a) less 36 (§ 10c)
    const o = est(single)
    expect(o.results[0]!.taxableIncome).toBe(58_734_00)
    expect(o.results[0]!.incomeTax).toBe(tariffTax(58_734_00, 2025))
    expect(o.payable).toBe(o.total - 10_000_00)
  })
  test('Riester: Abzug und Rückrechnung der Zulage, wenn das günstiger ist, § 10a EStG', () => {
    const o = est({ ...single, 'riester:A': one({ contribution: 1_925_00, allowance: 175_00 }) })
    expect(o.results[0]!.taxableIncome).toBe(56_634_00)
    expect(o.results[0]!.incomeTax).toBe(tariffTax(56_634_00, 2025) + 175_00)
    expect(o.riester.advantage).toBe(tariffTax(58_734_00, 2025) - tariffTax(56_634_00, 2025) - 175_00)
    expect(o.steps.at(-1)!.amount).toBe(o.payable)
  })
  test('Riester: ohne Vorteil bleibt es bei der Zulage', () => {
    const o = est({ 'person:A': one({ firstName: 'Eva' }), 'job:A': one({ gross: 14_000_00 }), 'riester:A': one({ contribution: 60_00, allowance: 475_00 }) })
    expect(o.riester).toEqual({ deducted: 0, allowance: 0, advantage: 0 })
    expect(o.results[0]!.taxableIncome).toBe(12_734_00)
  })
  test('Einzelveranlagung teilt gemeinsame Kosten je zur Hälfte, § 26a Abs. 2 EStG', () => {
    const couple: Data = { ...single, 'person:B': one({ firstName: 'Max' }), 'job:B': one({ gross: 60_000_00 }), household: one({ kind: 'craftsmen', labour: 3_000_01 }) }
    const joint = est(couple)
    const apart = est(couple, 'single')
    // 20 % of the labour, in whole euros (§ 35a Abs. 3 EStG)
    const credit = (o: typeof joint) => o.steps.filter((s) => s.law.startsWith('§ 35a')).map((s) => s.amount)
    expect(joint.results).toHaveLength(1)
    expect(apart.results).toHaveLength(2)
    expect(credit(joint).reduce((a, b) => a + b, 0)).toBeCloseTo(-600_00, -3)
    expect(credit(apart)).toHaveLength(2)
    expect(apart.results[0]!.taxableIncome).toBe(58_734_00)
    expect(joint.results[0]!.taxableIncome).toBe(2 * 58_734_00)
    expect(Math.abs(joint.total - apart.total)).toBeLessThanOrEqual(4_00)
  })
  test('Rente: Besteuerungsanteil nach dem Jahr des Beginns, § 22 Nr. 1 EStG', () => {
    // Started 2025: 83,5 % taxable; 102 € lump sum (§ 9a) and 36 € (§ 10c)
    const o = est({ 'person:A': one({ firstName: 'Eva', birthDate: '1958-01-01' }), 'pension:A': one({ amount: 24_000_00, start: '2025-01-01' }) })
    expect(o.results[0]!.taxableIncome).toBe(24_000_00 * 0.835 - 102_00 - 36_00)
  })

  test('jeder Betrag der Erklärung wirkt auf die Berechnung', () => {
    // Each amount sits right at its limit where the law has one, so that going up or down has to show.
    const birth = { A: '1961-02-03', B: '1975-05-06' }
    const base: Data = {
      couple: one({ assessment: 'joint' }), child: one({ firstName: 'Kind', birthDate: '2018-01-01' }),
      loss: one({ forward: 1_000_00 }), prepaid: one({ incomeTax: 100_00 }), special: one({ exSpouse: 14_000_00, exSpouseInsurance: 195_00, churchPaid: 2_000_00 }),
      rental: one({ owner: 'A', rent: 9_000_00, localRent: 25_000_00, bought: '2015-01-01', cost: 100_000_00, interest: 5_000_00 }), burden: one({ kind: 'medical', amount: 40_000_00 }), support: one({ paid: 7_720_00, ownIncome: 5_000_00 }), energy: one({ completed: 2025, cost: 10_000_00 }), household: one({ kind: 'craftsmen', labour: 1_000_00 }),
    }
    for (const p of ['A', 'B'] as const) {
      Object.assign(base, {
        [`person:${p}`]: one({ firstName: p, birthDate: birth[p], religion: 'ev' }), [`job:${p}`]: one({ gross: 50_000_00, wageTax: 9_000_00, benefits: 100_00, pensionOwn: 1_000_00, pensionEmployer: 28_344_00, extraordinary: 5_000_00 }), [`costs:${p}`]: one({ room: 2_000_00 }), [`commute:${p}`]: one({ days: 100, km: 10, tickets: 300_00 }),
        [`business:${p}`]: one({ kind: 'trade', profit: 60_000_00, base: 1_500_00, paid: 6_000_00, saleGain: 1_000_00, saleTariff: 'none' }), [`partnership:${p}`]: one({ kind: 'trade', profit: 9_000_00, base: 300_00, paid: 1_200_00 }), [`shares17:${p}`]: one({ gain: 90_000_00, share: 100 }),
        [`bank:${p}`]: one({ income: 9_000_00, stocks: 4_000_00, tax: 500_00 }), [`capital:${p}`]: one({ foreign: 100_00, forwardStocks: 4_000_00 }), [`sale:${p}`]: one({ kind: 'other', bought: '2025-01-01', sold: '2025-05-01', price: 9_000_00 }), [`other:${p}`]: one({ services: 900_00 }), [`pension:${p}`]: one({ kind: 'statutory', amount: 9_000_00, start: '2015-01-01' }),
        [`civil:${p}`]: one({ amount: 9_000_00, startYear: 2020 }), [`pensionCosts:${p}`]: one({ costs: 500_00 }), [`foreign:${p}`]: one({ exempt: 100_00 }), [`riester:${p}`]: one({ contribution: 1_000_00, allowance: 175_00 }), [`education:${p}`]: one({ amount: 100_00 }), [`replacement:${p}`]: one({ parental: 100_00 }),
      })
    }
    const outcome = (data: Data, year: 2025 | 2027 = 2025) => {
      const o = estOutcome(new Reader(estForm, data, estSuggestions(w.db, household, year, data)), household, year)
      return JSON.stringify([o.payable, o.total, o.results])
    }
    // The law of the Jahressteuergesetz 2026 counts from 2027.
    const sale = { saleGain: 90_000_00, saleTariff: 'fifth' }
    const from2027: Data = { ...base, ...Object.fromEntries((['A', 'B'] as const).flatMap((p) => [[`business:${p}`, one({ kind: 'trade', ...sale })], [`farm:${p}`, one(sale)], [`laterPrice:${p}`, one({ sale: 'business/1', met: '2028-03-01' })], [`usufruct:${p}`, one({ paid: '2027-05-03', kind: 'capital', amount: 5_000_00 })]])) }
    const since = new Set(['gainShares', 'gainFunds'])
    // Two groups count only after a request, or without a home in Germany; a family benefit only from outside the EU.
    const farms = one({ claimed: true, farming2023: 50_000_00, positive2023: 80_000_00, taxable2023: 70_000_00, farming2024: 5_000_00, positive2024: 30_000_00, taxable2024: 28_000_00 })
    const single = { ...base, couple: one({ assessment: 'single' }) }
    const own: Record<string, Data> = { farmAverage: { ...single, 'farmAverage:A': farms, 'farmAverage:B': farms }, withheld: { ...single, residence: one({ status: 'request' }) }, child: { ...base, child: one({ firstName: 'Kind', birthDate: '2018-01-01', state: 'CH', familyBenefit: 1_000_00 }) } }
    const dead: string[] = []
    const plain = outcome(base)
    for (const g of allGroups(estForm)) {
      for (const person of g.perPerson ? (['A', 'B'] as const) : [null]) {
        for (const f of g.fields.filter((x) => x.type === 'money' && !x.info)) {
          const key = groupKey(g, person)
          const year = g.since || since.has(f.id) ? 2027 : 2025
          const start = year === 2027 ? from2027 : (own[g.id] ?? base)
          const before = start === base ? plain : outcome(start, year)
          const works = [100_00, -100_00].some((step) => {
            const data = structuredClone(start)
            const values = (data[key] ??= one({}))[0]!.values
            values[f.id] = Number(values[f.id] ?? 0) + step
            return outcome(data, year) !== before
          })
          if (!works) dead.push(`${key}/${f.id}`)
        }
      }
    }
    expect(dead).toEqual([])
  })
})

describe('Formulare', () => {
  test('jede Zeilenangabe zeigt auf ein Feld des amtlichen Vordrucks', () => {
    const { targets, forms } = officialTargets()
    const own = Object.values(annual).flatMap((form) => allGroups(form).flatMap((g) => g.fields.map((f) => `${g.id}.${f.id}`)))
    const known = (form: string) => [...forms].filter(([key]) => key.startsWith(`${form}:`)).flatMap(([, fields]) => [...fields.keys()])
    const missing: string[] = []
    const options = Object.values(annual).flatMap((form) => allGroups(form)).flatMap((g) => g.fields.flatMap((f) => Object.keys(f.options ?? {}).map((o) => [g.id, { [f.id]: o }] as [string, Values])))
    for (const [name, [form, target]] of Object.entries(targets)) {
      expect(own).toContain(name)
      const kinds: Values[] = [{}, ...options.filter(([group]) => group === name.split('.')[0]).map(([, v]) => v)]
      const ids = typeof target === 'string' ? [target] : kinds.flatMap((values) => (['A', 'B'] as const).flatMap((person) => [0, 1, 2].map((index) => target({ person, values, index }))))
      for (const id of new Set(ids)) if (id !== null && !known(form).includes(id)) missing.push(`${name}: ${id}`)
    }
    expect(missing).toEqual([])
  })
})

describe('Feststellung, §§ 179, 180 AO', () => {
  const partners = (extra: Values = {}): Data => ({
    result: one({ kind: 'trade', profit: 100_000_00 }), trade: one({ base: 3_500_00, paid: 14_000_00 }), credits: one({ donations: 100_01 }),
    partner: [{ id: 'a', values: { name: 'Ina', numerator: 3, denominator: 5, advance: 20_000_00 } }, { id: 'b', values: { name: 'Udo', numerator: 2, denominator: 5, ...extra } }],
    special: [{ id: 'x', values: { partner: 'b', kind: 'pay', amount: 5_000_00 } }, { id: 'y', values: { partner: 'b', kind: 'costs', what: 'Fahrten', amount: 1_000_00 } }], supplement: [{ id: 'z', values: { partner: 'b', what: 'Mehr-AfA', amount: -500_00 } }],
  })
  test('Vorabgewinn, Anteile, Sonderbereich; Messbetrag nach dem allgemeinen Schlüssel (§ 35 Abs. 2 EStG)', () => {
    const a = allocatePartners(new Reader(festForm, partners()))
    expect(a.partners.map((p) => [p.share, p.total, p.tradeTaxBase, p.tradeTaxPaid])).toEqual([[48_000_00, 68_000_00, 2_100_00, 8_400_00], [32_000_00, 35_500_00, 1_400_00, 5_600_00]])
    expect(a.partners.reduce((n, p) => n + p.donations, 0)).toBe(100_01)
    expect(a.total).toBe(103_500_00)
    expect(a.steps.filter((s) => s.label.startsWith('Udo: ')).map((s) => [s.label, s.amount])).toEqual([['Udo: Anteil 2/5', 32_000_00], ['Udo: Ergänzungsbilanz, Mehr-AfA', -500_00], ['Udo: Tätigkeitsvergütung', 5_000_00], ['Udo: Sonderbetriebsausgabe, Fahrten', -1_000_00], ['Udo: Einkünfte', 35_500_00]])
    expect(a.warnings).toEqual([])
  })
  test('falsche Anteile fallen auf', () => {
    expect(allocatePartners(new Reader(festForm, partners({ numerator: 1 }))).warnings).toHaveLength(1)
  })
})

describe('Kapitalgesellschaft', () => {
  test('Einlagekonto, § 27 Abs. 1 KStG: erst der Gewinn, dann die Einlagen', () => {
    const base = { opening: 30_000_00, paidIn: 0, equity: 100_000_00, nominal: 25_000_00 }
    expect(contributionAccount({ ...base, paidOut: 40_000_00 })).toEqual({ distributable: 45_000_00, used: 0, closing: 30_000_00 })
    expect(contributionAccount({ ...base, paidOut: 50_000_00 })).toEqual({ distributable: 45_000_00, used: 5_000_00, closing: 25_000_00 })
  })
  test('Kapitalertragsteuer mit Kirchensteuer, § 43a Abs. 1 und § 32d Abs. 1 EStG', () => {
    const holder = (church: boolean) => ({ name: 'Ina', street: '', city: '', numerator: 1, denominator: 1, church })
    const tax = (church: boolean, state: 'BW' | 'BE', free = 0) => withholding(10_000_00, free, [holder(church)], state).map((h) => [h.capitalTax, h.soli, h.churchTax, h.paidOut])[0]
    expect(tax(false, 'BW')).toEqual([2_500_00, 137_50, 0, 7_362_50])
    expect(tax(true, 'BW')).toEqual([2_450_98, 134_80, 196_07, 7_218_15])
    expect(tax(true, 'BE')![0]).toBe(2_444_98)
    expect(tax(false, 'BW', 10_000_00)).toEqual([0, 0, 0, 10_000_00])
  })

  test('Steuern aus der Buchführung: nicht abziehbare Aufwendungen kommen zurück, eine gebuchte Rückstellung ändert nichts', () => {
    const c = testClient(w.db, { tradeTaxRate: 400 })
    const book = (account: string, amount: number, side: 'S' | 'H' = 'S') => post(w.db, c.id, [{ date: '2026-06-01', amount, side, account, contra: '1200', taxKey: '40' }])
    book('8400', 100_000_00, 'H')
    book('2200', 10_000_00)
    book('2208', 550_00)
    book('4320', 8_000_00)
    const kst = kstForYear(w.db, c.id, 2026)!
    // 81.450 after taxes, all of them added back; 15 % (§ 23 KStG), 5.5 % of it (§ 4 SolZG)
    expect([kst.taxableIncome, kst.corporateTax, kst.soli]).toEqual([100_000_00, 15_000_00, 825_00])
    // 3.5 % of 100.000, times 400 %; a corporation has no allowance (§ 11 GewStG)
    expect(gewstForYear(w.db, c.id, 2026)).toMatchObject({ tradeIncome: 100_000_00, base: 3_500_00, tax: 14_000_00 })
    book('4320', 6_000_00)
    book('2200', 5_000_00)
    expect(kstForYear(w.db, c.id, 2026)!.corporateTax).toBe(15_000_00)
    expect(gewstForYear(w.db, c.id, 2026)!.tax).toBe(14_000_00)
  })
  test('Bewirtung 30 %, Geschenke und Spenden', () => {
    const c = testClient(w.db, { tradeTaxRate: 400 })
    const book = (account: string, amount: number, side: 'S' | 'H' = 'S') => post(w.db, c.id, [{ date: '2026-06-01', amount, side, account, contra: '1200', taxKey: '40' }])
    book('8400', 100_000_00, 'H')
    book('4650', 700_00)
    book('4654', 300_00)
    book('4635', 200_00)
    const f = bookFigures(w.db, c, fiscalYearsOf(w.db, c.id, 2026))
    expect(f.result).toBe(98_800_00)
    expect([f.addBacks.entertainment.amount, f.addBacks.gifts.amount]).toEqual([1_000_00, 200_00])
    expect(kstForYear(w.db, c.id, 2026)!.taxableIncome).toBe(98_800_00 + 300_00 + 200_00)
  })
  test('keine Körperschaftsteuer für Personen, keine Gewerbesteuer für freie Berufe', () => {
    expect(kstForYear(w.db, household.id, 2026)).toBeNull()
    expect(gewstForYear(w.db, testClient(w.db, { legalForm: 'freiberufler' }).id, 2026)).toBeNull()
  })
})

describe('Bescheid', () => {
  const text = `Finanzamt Musterstadt
Steuernummer 57/123/45678
Bescheid für 2025 über Einkommensteuer, Solidaritätszuschlag und Kirchensteuer
Datum 12.11.2026
Festgesetzt werden 9.120,00 0,00 729,60
Abrechnung
Erstattungsbetrag 412,40
Die Festsetzung ist nach § 165 Abs. 1 Satz 2 AO teilweise vorläufig.
Bruttoarbeitslohn 60.000,00
Werbungskosten 1.890,00
Zu versteuerndes Einkommen 52.310,00
Vorauszahlungen: zum 10.03.2027 250,00`

  test('liest Art, Jahr, Datum, Beträge und Vermerke', () => {
    const r = readAssessmentText(text)
    expect(r).toMatchObject({ kind: 'est', year: 2025, date: '2026-11-12', taxNumber: '57/123/45678', main: 9_120_00, soli: 0, church: 729_60, payable: -412_40, taxable: 52_310_00, provisional: true, reserved: false })
    expect(r.account.map((l) => [l.period, l.due, l.amount])).toEqual([['2027-Q1', '2027-03-10', 250_00]])
    const { lines, found } = matchAmounts([{ label: 'Werbungskosten', theirs: -2_300_00 }, { label: 'Bruttoarbeitslohn', theirs: 60_000_00 }, { label: 'Spenden', theirs: -50_00 }], r.amounts)
    expect(found).toBe(2)
    expect(lines.map((l) => l.theirs)).toEqual([-1_890_00, 60_000_00, -50_00])
  })
  test('Bescheid für Ehegatten: Spalten nach ihren Namen, zwei Kirchen, zweite Seite, Zinsen', () => {
    const r = readAssessmentText(`Finanzamt Musterstadt  Datum:  12.11.2026
B e s c h e i d für 2 0 2 5 über
Einkommensteuer, Solidaritätszuschlag und Kirchensteuer
Festsetzung
evangelische  röm-katholische
Einkommensteuer  Kirchensteuer  Kirchensteuer
€  Ehefrau  Ehemann
Festgesetzt werden  52.100,00  2.140,30  2.140,30
Abzug vom Lohn
- des Ehemannes  -30.000,00  0,00  -200,00
bereits gezahlt  10.000,00  1.500,00  1.500,00
Solidaritäts-  Zinsen  Insgesamt
zuschlag  zur Einkommensteuer
€  €  €
Festgesetzt werden  2.623,20  45,00
bereits gezahlt  2.000,00  0,00  15.000,00
Bitte zahlen Sie 13.848,80 € bis zum 15.12.2026 durch Überweisung.
Ehemann  Ehefrau  Insgesamt
Einkünfte aus nichtselbständiger Arbeit
Bruttoarbeitslohn  30.650  102.106
Arbeitnehmerpauschbetrag  -1.230
Einkünfte  29.420  99.813
Summe der Einkünfte  29.420  99.813  129.233
- Ermäßigung für haushaltsnahe Dienstleistungen  -300
- Ermäßigung für Handwerkerleistungen  -600
zu versteuerndes Einkommen  110.155`)
    expect(r).toMatchObject({ kind: 'est', year: 2025, date: '2026-11-12', main: 52_100_00, soli: 2_623_20, church: 4_280_60, interest: 45_00, payable: 13_848_80, taxable: 110_155_00 })
    // Wage tax and payments together: what is fixed less what is still asked for.
    expect(r.credited).toBe(45_200_00)
    const own = ['Thomas: Bruttoarbeitslohn', 'Lena: Bruttoarbeitslohn', 'Thomas: Arbeitnehmer-Pauschbetrag', 'Lena: Arbeitnehmer-Pauschbetrag', 'Thomas: Einkünfte aus nichtselbständiger Arbeit', 'Lena: Einkünfte aus nichtselbständiger Arbeit', 'Summe der Einkünfte', 'Haushaltsnahe Leistungen und Handwerker', 'Zu versteuerndes Einkommen']
    const { lines, found } = matchAmounts(own.map((label) => ({ label, theirs: /Pausch/.test(label) ? -1_230_00 : /Haus/.test(label) ? -950_00 : 7 })), r.amounts)
    expect(lines.map((l) => l.theirs)).toEqual([30_650_00, 102_106_00, -1_230_00, -1_230_00, 29_420_00, 99_813_00, 129_233_00, -900_00, 110_155_00])
    // One allowance for two people stays with nobody.
    expect(found).toBe(7)
  })
  test('Reihenfolge Einkommensteuer, Kirchensteuer, Solidaritätszuschlag', () => {
    expect(readAssessmentText('Bescheid\nfür  2025  über\nEinkommensteuer,  Solidaritätszuschlag\nund Kirchensteuer\nFestsetzung\nEinkommen-  Kirchensteuer  Solidaritäts-  Insgesamt\nsteuer  Ehemann  zuschlag\nFestgesetzt werden  17.900,00  1.611,00  984,50\ndemnach zu viel gezahlt  400,00  30,00  20,00  450,00')).toMatchObject({ main: 17_900_00, church: 1_611_00, soli: 984_50, payable: -450_00, credited: 20_945_50 })
  })
  test('Gewerbesteuerbescheid einer Stadt: Betrag, Zinsen, Vorauszahlungen und weitere Jahre', () => {
    const r = readAssessmentText('Gewerbesteuerbescheid\nDatum: 12.02.2027\nJahr  neuer Messbetrag  alter Messbetrag  Hebesatz %  neue Jahressteuer  alte Jahressteuer  Änderung\n2024  2.000,00  1.500,00  400  8.000,00  6.000,00  2.000,00\n2025  3.000,00  2.000,00  400  12.000,00  8.000,00  4.000,00\nVorauszahlungen 2027\n15.05.2027  3.000,00')
    expect(r).toMatchObject({ kind: 'gewst', year: 2024, years: [2024, 2025], main: 8_000_00, credited: 6_000_00, payable: 2_000_00 })
    expect(r.account.map((l) => [l.period, l.amount])).toEqual([['2027-Q2', 3_000_00]])
    expect(r.amounts).toContainEqual({ label: 'Steuermessbetrag', amount: 2_000_00 })
    expect(readAssessmentText('Bescheid für 2024 über die\nGewerbesteuer\nFestsetzung\nFestgesetzt werden 9.400,00\nBerechnungsgrundlagen zur Gewerbesteuer\nGewerbesteuermessbetrag 2.000,00').kind).toBe('gewst')
  })
  test('erkennt andere Bescheide', () => {
    expect(readAssessmentText('Bescheid für 2025 über den Gewerbesteuermessbetrag\nDatum 01.10.2026').kind).toBe('gewstm')
    expect(readAssessmentText('Bescheid für 2025 über Körperschaftsteuer und Solidaritätszuschlag').kind).toBe('kst')
    expect(readAssessmentText('Bescheid über die gesonderte Feststellung des verbleibenden Verlustvortrags zur Einkommensteuer zum 31.12.2025')).toMatchObject({ kind: 'vest' })
    expect(readAssessmentText('Guten Tag')).toMatchObject({ kind: null, year: null, main: null })
  })
  test('Unterschiede: nur Ursachen, mit Wirkung nach dem Grenzsteuersatz', () => {
    const { steps } = est({ 'person:A': one({ firstName: 'Eva' }), 'job:A': one({ gross: 60_000_00 }), 'costs:A': one({ tools: 3_000_00 }), household: one({ kind: 'craftsmen', labour: 1_000_00 }) })
    const lines = linesFor('est', steps).map((l) => (/Werbungskosten/.test(l.label) ? { ...l, theirs: l.ours! + 1_000_00 } : l.law.startsWith('§ 35a') ? { ...l, theirs: 0 } : /Zu versteuerndes/.test(l.label) ? { ...l, theirs: l.ours! + 1_000_00 } : l))
    const found = differences(lines, 0.35)
    expect(found.map((d) => [d.amount, d.effect])).toEqual([[1_000_00, 350_00], [200_00, 200_00]])
    expect(found[0]!.text).toBe('1.000,00 € weniger anerkannt als erklärt.')
    expect(found[1]!.text).toBe('Gar nicht anerkannt.')
  })
  test('Unterschiede: was dem Mandanten hilft, ist kein Grund für den Einspruch', () => {
    const line = (label: string, law: string, ours: number, theirs: number) => ({ key: label, label, law, ours, theirs })
    const favour = (...l: Parameters<typeof line>) => differences([line(...l)], 0.35).map((d) => [d.favour, d.effect])
    // A higher limit or loss carried forward helps, a higher income or a smaller deduction hurts.
    expect(favour('Höchstbetrag der Anrechnung, Italien', '§ 34c Abs. 1 Satz 2 EStG', 120_00, 120_81)).toEqual([[true, 0]])
    expect(favour('Höchstbetrag der Anrechnung, Italien', '§ 34c Abs. 1 Satz 2 EStG', 120_00, 100_00)).toEqual([[false, 0]])
    expect(favour('Verbleibender Verlustvortrag', '§ 10d Abs. 4 EStG', 5_000_00, 4_000_00)).toEqual([[false, 0]])
    expect(favour('Verbleibender Verlustvortrag', '§ 10d Abs. 4 EStG', 5_000_00, 6_000_00)).toEqual([[true, 0]])
    expect(favour('Betrieb: höchstens begünstigter nicht entnommener Gewinn', '§ 34a Abs. 2 EStG', 9_000_00, 9_500_00)).toEqual([[true, 0]])
    expect(favour('Werbungskosten', '§ 9 EStG', -2_000_00, -3_000_00)).toEqual([[true, -350_00]])
    expect(favour('Werbungskosten', '§ 9 EStG', -2_000_00, -1_000_00)).toEqual([[false, 350_00]])
    expect(favour('Nachversteuerung nicht entnommener Gewinne', '§ 34a Abs. 4 EStG', 0, 500_00)).toEqual([[false, 500_00]])
    // Steps on the way to a result of their own line.
    expect(favour('Dieselbe Steuer mit dem Durchschnitt', '§ 32c Abs. 2, 3 EStG', 900_00, 800_00)).toEqual([])
  })
})
