import { describe, expect, test } from 'bun:test'
import { bookValue, wornBy } from '../../src/core/public/assets.ts'
import { available, noFigures, unitOf, updatedPlan, type Pool } from '../../src/core/public/budget.ts'
import { reminderFee, settleOrder } from '../../src/core/public/dunning.ts'
import { calculateFee } from '../../src/core/public/feeCalculation.ts'
import { financeAccount } from '../../src/core/public/flows.ts'
import { deferralInterest, fullMonths, penaltySum } from '../../src/core/public/interest.ts'
import { byMultiplier, changes, consumptionCharge, landTaxDues, tradeTaxPrepayments, yearlyCharge } from '../../src/core/public/levies.ts'
import { checkDigit, findReferences, formatReference, isReference, makeReference } from '../../src/core/public/reference.ts'
import { placeOf, states } from '../../src/core/public/state.ts'
import { fillPositions, fillRows } from '../../src/core/public/statements.ts'

const nw = states.NW!

describe('Kassenzeichen', () => {
  test('Prüfziffer nach ISO 7064 MOD 11,10 wie bei der Steuer-Identifikationsnummer', () => {
    // Published test number of the BZSt: 86 095 742 719.
    expect(checkDigit('8609574271')).toBe(9)
    expect(checkDigit('0794')).toBe(5)
  })
  test('wird im Verwendungszweck gefunden, auch mit Punkten und Leerzeichen', () => {
    const nr = makeReference('land', 123)
    expect(nr).toHaveLength(10)
    expect(isReference(nr)).toBe(true)
    expect(findReferences(`Grundsteuer ${formatReference(nr)} Q1/2026`)).toEqual([nr])
    expect(findReferences(`KZ ${nr.slice(0, 4)} ${nr.slice(4)}`)).toEqual([nr])
    expect(findReferences(`KZ ${nr.slice(0, 9)}${(Number(nr[9]) + 1) % 10}`)).toEqual([])
  })
})

describe('Grundsteuer, § 28 GrStG', () => {
  test('ein Viertel am 15. Februar, Mai, August und November', () => {
    expect(byMultiplier(12400, 633)).toBe(78492)
    expect(landTaxDues(78492, 2026)).toEqual([
      { date: '2026-02-15', amount: 19623 }, { date: '2026-05-15', amount: 19623 }, { date: '2026-08-15', amount: 19623 }, { date: '2026-11-15', amount: 19623 },
    ])
  })
  test('bis 15 Euro am 15. August, bis 30 Euro in zwei Hälften, auf Antrag am 1. Juli', () => {
    expect(landTaxDues(1500, 2026)).toEqual([{ date: '2026-08-15', amount: 1500 }])
    expect(landTaxDues(3000, 2026)).toEqual([{ date: '2026-02-15', amount: 1500 }, { date: '2026-08-15', amount: 1500 }])
    expect(landTaxDues(3001, 2026)).toHaveLength(4)
    expect(landTaxDues(78492, 2026, { yearly: true })).toEqual([{ date: '2026-07-01', amount: 78492 }])
  })
  test('geänderte Festsetzung: Vergangenes einen Monat nach Bekanntgabe, Künftiges zum neuen Betrag', () => {
    const before = landTaxDues(40000, 2026)
    const after = landTaxDues(48000, 2026)
    expect(changes(before, after, '2026-06-04', '2026-07-04')).toEqual([{ date: '2026-07-04', amount: 4000 }, { date: '2026-08-15', amount: 2000 }, { date: '2026-11-15', amount: 2000 }])
  })
})

describe('Gewerbesteuer', () => {
  test('Vorauszahlungen auf volle Euro nach unten, nichts unter 50 Euro (§ 19 GewStG)', () => {
    expect(tradeTaxPrepayments(350000, 411, 2026).map((d) => d.amount)).toEqual([359600, 359600, 359600, 359600])
    expect(tradeTaxPrepayments(4000, 411, 2026)).toEqual([])
  })
})

describe('Fristen und Nebenleistungen', () => {
  test('volle Monate', () => {
    expect(fullMonths('2025-07-01', '2025-09-30')).toBe(3)
    expect(fullMonths('2025-07-01', '2025-09-29')).toBe(2)
  })
  test('Säumniszuschlag § 240 AO: 1 % je angefangenem Monat vom abgerundeten Betrag, drei Tage Schonfrist', () => {
    const late = (day: string, payments: { date: string; amount: number }[] = []) => penaltySum(37499, '2026-02-16', payments, day, 'NW')
    expect(late('2026-02-19')).toBe(0)
    expect(late('2026-02-20')).toBe(350)
    expect(late('2026-03-16')).toBe(350)
    expect(late('2026-03-17')).toBe(700)
    expect(late('2026-04-20')).toBe(1050)
    // 15 February 2026 is a Sunday: due on Monday, § 108 Abs. 3 AO.
    expect(penaltySum(37499, '2026-02-15', [], '2026-02-19', 'NW')).toBe(0)
    expect(penaltySum(37499, '2026-02-15', [], '2026-03-16', 'NW')).toBe(350)
    // 200 euros on 1 March: the second month counts on the 174.99 left, rounded down to 150.
    expect(late('2026-04-10', [{ date: '2026-03-01', amount: 20000 }])).toBe(350 + 150)
    expect(late('2026-04-10', [{ date: '2026-02-18', amount: 37499 }])).toBe(0)
  })
  test('Stundungszinsen: 0,5 % je vollem Monat', () => {
    expect(deferralInterest([{ from: '2026-02-15', to: '2026-08-15', amount: 504900 }])).toBe(15000)
    // Three instalments of 1,000 euros after 1, 2 and 3 months: 5 + 10 + 15 euros.
    expect(deferralInterest(['2026-03-15', '2026-04-15', '2026-05-15'].map((to) => ({ from: '2026-02-15', to, amount: 100000 })))).toBe(3000)
  })
  test('Mahngebühr nach § 9 VO VwVG NRW: 6 Euro, 1 % vom Mehrbetrag über 50 Euro, abgerundet, höchstens 52 Euro bei Säumniszuschlägen', () => {
    expect(reminderFee(4990, nw.dunning, true)).toBe(600)
    expect(reminderFee(25040, nw.dunning, true)).toBe(800)
    expect(reminderFee(123456, nw.dunning, true)).toBe(1700)
    expect(reminderFee(2000000, nw.dunning, true)).toBe(5200)
    expect(reminderFee(2000000, nw.dunning, false)).toBe(20500)
  })
  test('Teilzahlung nach § 225 AO: erst die Steuer, dann Kosten, Zinsen, Säumniszuschläge, innerhalb die älteste', () => {
    const claims = [
      { id: 1, kind: 'surcharge' as const, due: '2026-01-01', open: 500 }, { id: 2, kind: 'main' as const, due: '2026-05-15', open: 10000 },
      { id: 3, kind: 'cost' as const, due: '2026-03-01', open: 600 }, { id: 4, kind: 'main' as const, due: '2026-02-15', open: 10000 },
    ]
    expect(settleOrder(claims, 20300)).toEqual({ parts: [{ id: 4, amount: 10000 }, { id: 2, amount: 10000 }, { id: 3, amount: 300 }], rest: 0 })
    expect(settleOrder(claims, 30000).rest).toBe(8900)
  })
})

describe('Gebühren und Hundesteuer', () => {
  const rates = [{ validFrom: '2024-01-01', value: 9600 }, { validFrom: '2026-07-01', value: 12000 }]
  test('ein neuer Satz im Jahr gilt ab seinem Tag', () => {
    expect(yearlyCharge(1, rates, 2026, '2020-01-01', null)).toEqual({ amount: 10800, months: 12, parts: [{ from: 1, to: 6, rate: 9600 }, { from: 7, to: 12, rate: 12000 }] })
  })
  test('ein Hund, der im September kommt, kostet vier Monate', () => {
    expect(yearlyCharge(1, rates, 2026, '2026-09-20', null).amount).toBe(4000)
    expect(yearlyCharge(1, rates, 2026, '2020-01-01', '2026-02-10').amount).toBe(1600)
  })
  test('Verbrauch mal Satz, mit Bruchteilen eines Cents', () => {
    expect(consumptionCharge(120, [{ validFrom: '2026-01-01', value: 285.5 }], 2026, '2020-01-01', null).amount).toBe(34260)
  })
  test('ohne Satz kein Bescheid', () => {
    expect(() => yearlyCharge(1, rates, 2023, '2020-01-01', null)).toThrow('kein Satz')
  })
})

describe('Haushalt', () => {
  test('Verfügbare Mittel: Ansatz, Nachtrag, Übertragung, Sperre, gebucht, vorgemerkt', () => {
    const f = { ...noFigures(), plan: 100000, supplement: 20000, carried: 5000, moved: -10000, locked: 15000, booked: 40000, reserved: 25000, pending: 1000 }
    expect(updatedPlan(f)).toBe(115000)
    expect(available(f)).toBe(34000)
  })
  test('ein Budget fasst Produkte und Konten zusammen, sonst steht jeder Ansatz für sich', () => {
    const pools: Pool[] = [{ id: 7, name: 'Schule', products: ['211'], accounts: ['52', '54'], income: false }]
    expect(unitOf(pools, '211.01', '5241').key).toBe('pool:7')
    expect(unitOf(pools, '211.01', '5011').key).toBe('211.01|5011')
    expect(unitOf(pools, '2110', '5241').key).toBe('2110|5241')
  })
})

describe('Anlagen und Gebührenkalkulation', () => {
  test('linear nach Monaten, der Monat des Zugangs zählt (§ 36 Abs. 1 KomHVO NRW)', () => {
    const w = { cost: 9600000, start: '2026-03-12', months: 960 }
    expect(wornBy(w, '2026-12-31')).toBe(100000)
    expect(wornBy(w, '2027-12-31') - wornBy(w, '2026-12-31')).toBe(120000)
    expect(bookValue(w, '2026-12-31')).toBe(9500000)
    expect(wornBy(w, '2200-12-31')).toBe(9600000)
    expect(wornBy({ cost: 1000, start: '2026-01-01', months: null }, '2090-12-31')).toBe(0)
  })
  test('Gebührensatz deckt die Kosten und geht nie darüber (§ 6 Abs. 1 KAG NRW)', () => {
    const r = calculateFee({
      years: 1, costs: [{ label: 'Betrieb', amount: 6000000 }], income: [{ label: 'Mahngebühren', amount: 100000 }], depreciation: 2000000, capital: 50000000, foreignCapital: 20000000,
      interestRate: 3, publicShare: 0, carried: 300000,
      tariffs: [{ key: 'grund', label: 'Grundgebühr', unit: 'Zähler', quantity: 1000, weight: 0, fixed: 1200 }, { key: 'menge', label: 'Schmutzwasser', unit: 'm³', quantity: 30000, weight: 1, fixed: null }],
    })
    // 60,000 - 1,000 + 20,000 + 3 % of 300,000 = 88,000; less over-cover of 3,000 = 85,000; less base fees of 12,000 = 73,000 over 30,000 m³.
    expect(r).toMatchObject({ interest: 900000, gross: 8800000, needed: 8500000 })
    expect(r.tariffs[1]!.rate).toBe(243)
    expect(r.yield).toBeLessThanOrEqual(r.needed)
  })
})

describe('Kontenrahmen Nordrhein-Westfalen', () => {
  test('jedes Konto hat genau einen Platz in Bilanz, Ergebnis- oder Finanzrechnung', () => {
    for (const a of nw.frame) {
      const c = a.nr[0]!
      if (c === '8') continue
      const rows = c < '4' ? (c < '2' ? nw.balance.assets : nw.balance.liabilities) : c < '6' ? nw.result : nw.finance
      const special = [...nw.foreign.in, ...nw.foreign.out, ...nw.unclear.in, ...nw.unclear.out].some((p) => a.nr.startsWith(p)) || nw.internal.some((r) => r.accounts?.some((p) => a.nr.startsWith(p)))
      const reduces = [nw.accounts.allowancePublic, nw.accounts.allowancePrivate].includes(a.nr) || nw.resultNotes.some((r) => r.accounts?.some((p) => a.nr.startsWith(p)))
      if (!special && !reduces) expect([a.nr, placeOf(rows, a.nr) >= 0]).toEqual([a.nr, true])
    }
  })
  test('zu jedem Ertrag und Aufwand mit Zahlung gibt es ein Finanzkonto', () => {
    const has = new Set(nw.frame.map((a) => a.nr))
    expect(financeAccount(nw, (nr) => has.has(nr), '4012', true)).toBe('6012')
    expect(financeAccount(nw, (nr) => has.has(nr), '5241', false)).toBe('7241')
    expect(financeAccount(nw, (nr) => has.has(nr), '5711', false)).toBeNull()
    const cashless = /Auflösung|Zuschreibung|nicht zahlungswirksam|Zuführung|Wertveränderung|Verrechnete/
    for (const a of nw.frame.filter((x) => nw.twins.includes(x.nr.slice(0, 2)) && !cashless.test(x.name))) expect([a.nr, has.has(financeAccount(nw, (nr) => has.has(nr), a.nr, true) ?? '')]).toEqual([a.nr, true])
  })
  test('Summen der Ergebnisrechnung und Bilanz', () => {
    const r = fillRows(nw.result, new Map([['4012', -100000], ['5011', 60000], ['4621', -500], ['5511', 1500]]))
    expect(r['26']).toBe(39000)
    expect(fillPositions(nw.balance.assets, new Map([['1891', 5000], ['0451', 7000]]), 1)).toMatchObject({ '1': 7000, '2.4': 5000 })
  })
})
