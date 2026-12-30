import { describe, expect, test } from 'bun:test'
import { runAllocations } from '../../src/core/costing/allocation.ts'
import { withSums } from '../../src/core/costing/bwa.ts'
import { type Move, move } from '../../src/core/costing/stake.ts'
import { capitalEntries, spanValues } from '../../src/core/costing/stakeYear.ts'
import { eliminateInterim, eliminateMutual, type Positions, statementFigures, translate } from '../../src/core/costing/consolidation.ts'
import { imputedInMonth, imputedPerYear } from '../../src/core/costing/imputed.ts'
import { loanSchedule } from '../../src/core/costing/loan.ts'
import { calculatePrice, overheadRates } from '../../src/core/costing/overhead.ts'
import { assetRows, computePlan, liabilityRows, type PlanData } from '../../src/core/costing/plan.ts'
import { sum } from '../../src/core/money.ts'

const euro = (n: number) => Math.round(n * 100)
const total = (p: Positions) => sum(Object.values(p))

describe('Umlage', () => {
  test('Stufenleiterverfahren: die geschlossene Stelle empfängt nichts mehr, die Summe bleibt', () => {
    // Fuhrpark 6.000 on 1:2:3, then Verwaltung with what it has by then. Worked out by hand.
    const run = runAllocations({ F: euro(6000), V: euro(9000), M: euro(20_000), N: euro(15_000) }, [
      { name: 'Fuhrpark', sender: 'F', method: 'step', weights: { V: 1, M: 2, N: 3 } },
      { name: 'Verwaltung', sender: 'V', method: 'step', weights: { F: 5, M: 1, N: 1 } },
    ])
    expect(run.totals).toEqual({ F: 0, V: 0, M: euro(27_000), N: euro(23_000) })
    expect(run.problems).toEqual([])
  })
  test('Umlage in Prozent und Verrechnungspreis lassen den Rest beim Sender', () => {
    const run = runAllocations({ A: 10_000, B: 0, C: 0 }, [
      { name: 'Anteil', sender: 'A', method: 'percent', percent: 30, weights: { B: 1, C: 2 } },
      { name: 'Stunden', sender: 'B', method: 'price', price: 25, weights: { C: 10 } },
    ])
    expect(run.totals).toEqual({ A: 7000, B: 750, C: 2250 })
  })
  test('ohne Empfänger wird nichts verteilt und es gibt einen Hinweis', () => {
    const run = runAllocations({ A: 500 }, [{ name: 'Leer', sender: 'A', method: 'step', weights: {} }])
    expect(run.totals).toEqual({ A: 500 })
    expect(run.problems).toHaveLength(1)
  })
})

describe('Zuschlagskalkulation', () => {
  test('Zuschlagssätze aus dem BAB', () => {
    const { productionCost, rates } = overheadRates({ material: euro(100_000), wages: euro(50_000), otherDirect: 0, materialOverhead: euro(8000), productionOverhead: euro(60_000), adminOverhead: euro(21_800), salesOverhead: euro(10_900) })
    expect(productionCost).toBe(euro(218_000))
    expect(rates).toEqual({ material: 8, production: 120, admin: 10, sales: 5 })
  })
  test('vom Material bis zum Listenpreis, Skonto und Rabatt im Hundert', () => {
    const lines = calculatePrice({ material: [{ text: 'Eiche', quantity: 2, price: euro(100) }], wages: [{ text: 'Bankraum', hours: 5, rate: euro(20) }], materialRate: 10, productionRate: 100, specialProduction: 0, adminRate: 10, salesRate: 5, specialSales: euro(17), profit: 10, cashDiscount: 2, commission: 0, discount: 10, vat: 19 })
    const amount = (key: string) => lines.find((l) => l.key === key)!.amount
    expect(amount('materialCost')).toBe(euro(220))
    expect(amount('productionCost')).toBe(euro(420))
    expect(amount('fullCost')).toBe(euro(500))
    expect(amount('cashPrice')).toBe(euro(550))
    expect(amount('targetPrice')).toBe(euro(561.22))
    expect(amount('listPrice')).toBe(euro(623.58))
    expect(amount('grossPrice')).toBe(euro(742.06))
  })
})

describe('Kalkulatorische Kosten', () => {
  test('Abschreibung vom Wiederbeschaffungswert, Zinsen vom gebundenen Kapital', () => {
    expect(imputedPerYear({ kind: 'depreciation', base: euro(120_000), years: 8, rate: null })).toBe(euro(15_000))
    expect(imputedPerYear({ kind: 'interest', base: euro(200_000), rate: 5, years: null })).toBe(euro(10_000))
    const months = Array.from({ length: 12 }, (_, i) => imputedInMonth({ kind: 'salary', base: 100_000_01, rate: null, years: null }, i + 1))
    expect(sum(months)).toBe(100_000_01)
  })
})

describe('Kredite', () => {
  test('Annuität: 100.000 Euro, 6 %, 12 Monate ergibt 8.606,64 im Monat', () => {
    const plan = loanSchedule({ name: '', amount: euro(100_000), rate: 6, kind: 'annuity', months: 12, grace: 0 })
    expect(plan[0]).toEqual({ interest: euro(500), repayment: euro(8106.64), rest: euro(91_893.36) })
    expect(plan.at(-1)!.rest).toBe(0)
    expect(sum(plan.map((p) => p.repayment))).toBe(euro(100_000))
  })
  test('tilgungsfreie Monate und Endfälligkeit', () => {
    const linear = loanSchedule({ name: '', amount: 12_000, rate: 0, kind: 'linear', months: 8, grace: 2 })
    expect(linear.map((p) => p.repayment)).toEqual([0, 0, 2000, 2000, 2000, 2000, 2000, 2000])
    expect(loanSchedule({ name: '', amount: 5000, rate: 12, kind: 'bullet', months: 3, grace: 0 }).map((p) => [p.interest, p.repayment])).toEqual([[50, 0], [50, 0], [50, 5000]])
  })
})

const plan = (change: Partial<PlanData> = {}): PlanData => ({
  base: { umsatz: Array(12).fill(euro(10_000)), material: Array(12).fill(euro(4000)), personal: Array(12).fill(euro(2000)), raum: Array(12).fill(euro(1000)) },
  opening: { fixed: euro(24_000), stock: 0, receivables: euro(11_900), otherAssets: 0, cash: euro(5000), equity: euro(20_000), provisions: 0, loans: euro(12_000), payables: euro(4760), vat: euro(4140), otherLiabilities: 0 },
  years: 1,
  rows: { abschreibung: { method: 'year', year: euro(2400), spread: 'even' } },
  drivers: [], staff: [], investments: [], loans: [],
  params: { customerDays: 30, supplierDays: 30, vat: { umsatz: 19, material: 19, raum: 19 }, vatPeriod: 'month', vatMethod: 'soll', vatExtension: false, investmentVat: 19, socialRate: 20, taxRate: 0, taxPrepayment: 0, withdrawals: 0, contribution: 0, contributionMonth: null, creditLine: 0, overdraftRate: 0, growthRevenue: 0, growthCosts: 0 },
  scenarios: { better: { revenue: 10, material: 0, costs: 0, customerDays: 0 }, worse: { revenue: -10, material: 5, costs: 0, customerDays: 30 } },
  ...change,
})
const balanced = (r: ReturnType<typeof computePlan>) => r.balance.fixed.every((_, i) => sum(assetRows.map(([k]) => r.balance[k][i]!)) === sum(liabilityRows.map(([k]) => r.balance[k][i]!)))

describe('Unternehmensplanung', () => {
  test('Ergebnis, Zahlungsziel und Umsatzsteuer (§ 18 Abs. 1 UStG: fällig am 10. des Folgemonats)', () => {
    const r = computePlan(plan(), '2026-01-01')
    expect(r.rows.vorl_ergebnis![0]).toBe(euro(2800))
    // January: opening receivables in, opening payables out, opening VAT paid. Wages 2.000, rent 1.190 gross.
    expect(r.liquidity[0]).toBe(euro(5000 + 11_900 - 4760 - 2000 - 1190 - 4140))
    // February: January's invoice and purchase, and January's VAT 1.900 - 760 - 190.
    expect(r.cash.customers[1]).toBe(euro(11_900))
    expect(r.cash.vat[1]).toBe(-euro(950))
    expect(balanced(r)).toBe(true)
  })
  test('Dauerfristverlängerung verschiebt die Zahlung um einen Monat (§ 46 UStDV)', () => {
    const base = plan()
    const r = computePlan({ ...base, params: { ...base.params, vatExtension: true } }, '2026-01-01')
    expect(r.cash.vat.slice(0, 3)).toEqual([0, -euro(4140), -euro(950)])
  })
  test('Ist-Versteuerung: die Steuer folgt dem Zahlungseingang (§ 20 UStG)', () => {
    const base = plan()
    const r = computePlan({ ...base, params: { ...base.params, vatMethod: 'ist' } }, '2026-01-01')
    expect(r.cash.vat[1]).toBe(euro(950))
    expect(r.cash.vat[2]).toBe(-euro(950))
    expect(balanced(r)).toBe(true)
  })
  test('Investition mit Kredit: Abschreibung zeitanteilig (§ 7 Abs. 1 EStG), Zinsen und Tilgung ab dem Folgemonat', () => {
    const r = computePlan(plan({ investments: [{ name: 'Säge', amount: euro(36_000), month: '2026-04', years: 6 }], loans: [{ name: 'Bank', amount: euro(36_000), rate: 6, kind: 'linear', months: 36, grace: 0, start: '2026-04', existing: false }] }), '2026-01-01')
    expect(r.rows.abschreibung!.slice(2, 5)).toEqual([euro(200), euro(700), euro(700)])
    expect(r.cash.investments[3]).toBe(-euro(42_840))
    expect(r.cash.loanIn[3]).toBe(euro(36_000))
    expect([r.rows.zinsaufwand![3], r.rows.zinsaufwand![4], r.cash.repayment[4]]).toEqual([0, euro(180), -euro(1000)])
    expect(balanced(r)).toBe(true)
  })
  test('Personal, Steuern, Entnahmen, Kontokorrent und Folgejahre gehen in der Bilanz auf', () => {
    const base = plan({ years: 3, staff: [{ name: 'Geselle', count: 2, pay: euro(3000), from: '2026-03', to: null, extra: 1, raise: 3, raiseFrom: '2027-01' }] })
    const data: PlanData = { ...base, rows: { ...base.rows, steuern_ee: { method: 'lists' }, material: { method: 'share', share: 35 } }, params: { ...base.params, taxRate: 30, taxPrepayment: euro(500), withdrawals: euro(1500), contribution: euro(3000), contributionMonth: '2026-05', overdraftRate: 12, growthRevenue: 4, growthCosts: 3 } }
    for (const scenario of ['base', 'better', 'worse'] as const) {
      const r = computePlan(data, '2026-01-01', 12, scenario)
      expect(balanced(r)).toBe(true)
      expect(r.months).toHaveLength(36)
    }
    const r = computePlan(data, '2026-01-01')
    expect(r.staff[0]!.cost.slice(1, 3)).toEqual([0, euro(7200)])
    expect(r.staff[0]!.cost[10]).toBe(euro(14_400))
    expect(r.rows.umsatz![12]).toBe(euro(10_400))
    expect(r.balance.overdraft.some((v) => v > 0)).toBe(true)
  })
  test('Szenario schlechter: weniger Umsatz, Material folgt und wird teurer', () => {
    const r = computePlan(plan(), '2026-01-01', 12, 'worse')
    expect(r.rows.umsatz![0]).toBe(euro(9000))
    expect(r.rows.material![0]).toBe(euro(3780))
    expect(r.cash.customers[1]).toBe(0)
  })
  test('Summenzeilen folgen dem BWA-Schema', () => {
    const all = withSums({ umsatz: [1000], material: [400], personal: [200], zinsaufwand: [50], zinsertrag: [10], steuern_ee: [60] }, 1)
    expect([all.rohertrag![0], all.betriebsergebnis![0], all.vorl_ergebnis![0]]).toEqual([600, 400, 300])
  })
})

describe('Konsolidierung', () => {
  const bought: Move = { day: '2026-01-01', share: 80, method: 'full', price: euro(1000), reserves: euro(200), reserveYears: 10, goodwillYears: 10 }
  const daughter: Positions = { 'aktiva.A.II.2': euro(900), 'aktiva.B.IV': euro(100), 'passiva.A.I': -euro(500), 'passiva.A.IV': -euro(300), 'passiva.C.4': -euro(100), 'guv.1': -euro(400), 'guv.5a': euro(300) }
  /** The year 2026 of a company with an equity of 800 at its start and a result of 100. */
  const year = (more: Partial<Move> = {}) => {
    const { stake } = move(null, { ...bought, ...more }, { equity: euro(800), currency: 0 }, 30, 'purchase')
    const span = { stake: stake!, from: '2026-01-01', to: '2026-12-31', start: { equity: euro(800), currency: 0 }, end: { equity: euro(900), currency: 0 }, result: euro(100), paid: 0 }
    const values = spanValues(span, 30)
    return { ...values, stake: stake!, entries: capitalEntries(daughter, stake, values.closing, [values], [], 'aktiva.A.III.1') }
  }

  test('§ 301 HGB Neubewertung, § 306 latente Steuern, § 309 Firmenwert über zehn Jahre, § 307 fremde Anteile', () => {
    const r = year()
    // 800 + 200 - 60 deferred tax = 940; 80 % are 752, price 1.000, goodwill 248.
    expect([r.opening.goodwill, r.goodwill, r.closing.goodwill]).toEqual([euro(248), euro(24.8), euro(223.2)])
    // 20 % of 940, and 20 % of the result 100 less 20 write-off plus 6 tax.
    expect([r.closing.minority, r.minorityResult]).toEqual([euro(188 + 17.2), euro(17.2)])
    expect(r.entries).toMatchObject({ 'aktiva.A.III.1': -euro(1000), 'aktiva.A.II.2': euro(180), 'passiva.E': -euro(54), 'guv.7a': euro(44.8), 'guv.14': -euro(6), 'passiva.A.NB': -euro(205.2) })
    expect(total(r.entries)).toBe(0)
  })
  test('im dritten Jahr stehen zwei Jahresraten im Vortrag', () => {
    const r = year({ day: '2024-01-01' })
    expect([r.opening.goodwill, r.goodwill]).toEqual([euro(198.4), euro(24.8)])
    expect(total(r.entries)).toBe(0)
  })
  test('§ 301 Abs. 3 HGB: negativer Unterschiedsbetrag steht auf der Passivseite', () => {
    const r = year({ price: euro(700) })
    expect([r.closing.negative, r.goodwill, r.entries['passiva.UB']]).toEqual([-euro(52), 0, -euro(52)])
    expect(total(r.entries)).toBe(0)
  })
  test('§§ 303, 305 HGB: nur was beide Seiten zeigen fällt weg, der Rest wird genannt', () => {
    const r = eliminateMutual([
      { owner: 1, other: 2, group: 'debts', positions: { 'aktiva.B.II.1': euro(119) } }, { owner: 2, other: 1, group: 'debts', positions: { 'passiva.C.4': -euro(100) } },
      { owner: 1, other: 2, group: 'operating', positions: { 'guv.1': -euro(500) } }, { owner: 2, other: 1, group: 'operating', positions: { 'guv.5a': euro(500) } },
    ])
    expect(r.debts).toEqual({ 'aktiva.B.II.1': -euro(100), 'passiva.C.4': euro(100) })
    expect(r.income).toEqual({ 'guv.1': euro(500), 'guv.5a': -euro(500) })
    expect(r.checks.map((c) => [c.group, c.creditor, c.difference])).toEqual([['debts', 1, euro(19)], ['operating', 1, 0]])
  })
  test('§ 304 HGB: Zwischengewinn im Bestand, der des Vorjahres ist jetzt verdient', () => {
    const e = eliminateInterim([{ position: 'aktiva.B.I.3', amount: euro(1000), margin: 20 }], [{ position: 'aktiva.B.I.3', amount: euro(500), margin: 20 }], 30)
    expect(e).toEqual({ 'aktiva.B.I.3': -euro(200), 'passiva.A.IV': euro(70), 'guv.5a': euro(100), 'guv.14': -euro(30), 'aktiva.D': euro(60) })
    expect(total(e)).toBe(0)
  })
  test('§ 308a HGB: Stichtagskurs, historischer Kurs, Durchschnittskurs, Differenz ins Eigenkapital', () => {
    const p = translate({ 'aktiva.B.IV': 1100, 'passiva.A.I': -1000, 'guv.1': -100 }, { closing: 1.1, average: 1, equity: 0.8 })
    expect(p).toEqual({ 'aktiva.B.IV': 1000, 'passiva.A.I': -1250, 'guv.1': -100, 'passiva.A.WU': 350 })
  })
  test('die Summen der Zeilen und das Ergebnis im Eigenkapital', () => {
    const f = statementFigures({ ...daughter, 'guv.nb': euro(20) })
    expect([f['aktiva.A'], f['guv.17'], f['guv.konzern'], f['passiva.A.V']]).toEqual([euro(900), euro(100), euro(80), euro(80)])
  })
})
