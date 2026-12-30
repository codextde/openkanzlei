import { describe, expect, test } from 'bun:test'
import { enforcementRules as rules, planState, readRequests, route, seizureFee, startFee, travelFee, visitFee, planFee, atNight } from '../../src/core/public/enforcement.ts'

const nw = rules.NW!
const bb = rules.BB!

describe('Kosten der Vollstreckung nach Landesrecht', () => {
  test('§ 11 Abs. 1, § 17 Abs. 3 VO VwVG NRW: 25 Euro bis 50 Euro, darüber 1 Prozent, beides auf volle Euro abgerundet', () => {
    // 1.234,56 -> 1.234; 25 + 11,84 = 36,84 -> 36.
    expect([0, 50_00, 99_99, 150_00, 1_234_56].map((n) => seizureFee(nw, n))).toEqual([0, 25_00, 25_00, 26_00, 36_00])
  })
  test('§ 6 Abs. 2 BbgKostO: 22, 30, dann 10 Euro je angefangene 1.000 Euro, höchstens 160 Euro', () => {
    expect([500_00, 500_01, 1_000_00, 1_000_01, 2_000_00, 2_000_01, 90_000_00].map((n) => seizureFee(bb, n))).toEqual([22_00, 30_00, 30_00, 40_00, 40_00, 50_00, 160_00])
  })
  test('§ 5 Abs. 2 BbgKostO: Grundgebühr 50, 75, dann 10 Euro je angefangene 1.000 Euro, höchstens 140 Euro', () => {
    expect([500_00, 1_000_00, 1_000_01, 50_000_00].map((n) => startFee(bb, n))).toEqual([50_00, 75_00, 85_00, 140_00])
    expect(startFee(nw, 500_00)).toBe(0)
  })
  test('§ 3 VwVKostVO Niedersachsen: Stufen', () => expect([50_00, 100_00, 500_00, 1_000_00, 1_000_01].map((n) => seizureFee(rules.NI!, n))).toEqual([14_00, 28_00, 47_50, 75_00, 110_00]))
  test('Anlage 1 LVwVGKO Baden-Württemberg: über 5.000 Euro 5 Euro je volle aufgerundete 1.000 Euro', () => expect([500_00, 4_200_00, 5_000_00, 5_000_01, 7_000_00].map((n) => seizureFee(rules.BW!, n))).toEqual([15_00, 55_00, 60_00, 65_00, 70_00]))
  test('Zehntes Sächsisches Kostenverzeichnis Nr. 8.3.1: 50 Euro', () => expect(seizureFee(rules.SN!, 9_999_00)).toBe(50_00))
  test('ohne Regel des Landes gilt der Betrag der Gemeinde', () => expect([seizureFee(rules.BY!, 100_00, 40_00), seizureFee(null, 100_00, 30_00), seizureFee(null, 100_00), travelFee(null, 5, 4_00), travelFee(rules.SN!, 5)]).toEqual([40_00, 30_00, 0, 4_00, 0]))
  test('§ 11 Abs. 3 bis 5 VO VwVG NRW: volle Gebühr vor Ort, halbe bei Zahlung vorher, keine nach Rücknahme', () => {
    expect((['seized', 'nothing', 'paid', 'proof', 'before', 'absent', 'withdrawn'] as const).map((r) => visitFee(nw, r, 150_00))).toEqual([26_00, 26_00, 26_00, 13_00, 13_00, 0, 0])
    // § 2 Abs. 4 LVwVGKO: half for an attempt that found nothing.
    expect(visitFee(rules.BW!, 'nothing', 500_00)).toBe(7_50)
  })
  test('§ 21 Abs. 1 VO VwVG NRW und § 15 Abs. 1 BbgKostO: Wegegeld nach einfacher Entfernung', () => {
    expect([1, 10, 10.1, 30, 31].map((km) => travelFee(nw, km))).toEqual([3_25, 3_25, 6_50, 9_75, 13_00])
    expect([10, 40, 41].map((km) => travelFee(bb, km))).toEqual([6_00, 24_00, 30_00])
  })
  test('§ 2a VwVKostVO Niedersachsen: Zahlungsplan 10 Prozent, 10 bis 100 Euro', () => expect([[rules.NI!, 50_00], [rules.NI!, 420_00], [rules.NI!, 5_000_00], [nw, 420_00]].map(([r, n]) => planFee(r as typeof nw, n as number))).toEqual([10_00, 42_00, 100_00, 0]))
})

describe('Ratenzahlung', () => {
  const rates = [{ date: '2026-03-01', amount: 100_00 }, { date: '2026-04-01', amount: 100_00 }, { date: '2026-05-01', amount: 50_00 }]
  test('§ 24 Abs. 2 NVwVG: hinfällig, wenn eine Rate länger als zwei Wochen offen ist', () => {
    expect(planState(rates, 100_00, '2026-04-15', 14)).toEqual({ state: 'late', behind: 100_00, next: '2026-04-01' })
    expect(planState(rates, 100_00, '2026-04-16', 14)).toEqual({ state: 'broken', behind: 100_00, next: '2026-04-01' })
  })
  test('ohne Frist im Landesrecht bleibt der Plan im Rückstand, bis jemand entscheidet', () => expect(planState(rates, 0, '2026-04-30', null)).toEqual({ state: 'late', behind: 200_00, next: '2026-03-01' }))
  test('pünktlich und erledigt', () => {
    expect(planState(rates, 100_00, '2026-03-20', 14)).toEqual({ state: 'running', behind: 0, next: '2026-04-01' })
    expect(planState(rates, 250_00, '2026-06-20', 14)).toEqual({ state: 'done', behind: 0, next: null })
  })
})

describe('Außendienst', () => {
  test('die Tour geht nach Postleitzahl, Ort und Straße, Hausnummern der Größe nach', () => {
    const at = (zip: string, street: string) => ({ zip, city: 'Musterau', street })
    expect(route([at('59999', 'Bachweg 12'), at('59998', 'Weg 1'), at('59999', 'Bachweg 2'), at('59999', 'Am Bach 3')]).map((x) => x.street)).toEqual(['Weg 1', 'Am Bach 3', 'Bachweg 2', 'Bachweg 12'])
  })
  test('§ 16 VwVG NRW: von 21 bis 6 Uhr, an Sonntagen und Feiertagen nur mit Erlaubnis', () => {
    expect([['2026-05-04', '20:59'], ['2026-05-04', '21:00'], ['2026-05-04', '05:59'], ['2026-05-04', '06:00'], ['2026-05-03', '10:00'], ['2026-05-01', '10:00']].map(([d, t]) => atNight(d!, t!, 'NW'))).toEqual([false, true, true, false, true, true])
  })
})

describe('Vollstreckungsersuchen aus einer Datei', () => {
  const head = 'Aktenzeichen;Schuldner;Straße;PLZ;Ort;Forderung;Bescheid vom;Fällig am;Gemahnt am;Betrag;Nebenforderungen'
  test('liest Zeilen mit deutschen Beträgen und Daten', () => {
    const { rows, problems } = readRequests(`${head}\n4711;Otto Muster;Weg 1;59999;Musterau;Kammerbeitrag 2025;02.03.2026;01.04.2026;20.04.2026;1.250,00;12,50\n`)
    expect(problems).toEqual([])
    expect(rows).toEqual([{ theirNr: '4711', name: 'Otto Muster', street: 'Weg 1', zip: '59999', city: 'Musterau', text: 'Kammerbeitrag 2025', noticeDate: '2026-03-02', due: '2026-04-01', remindedOn: '2026-04-20', amount: 1_250_00, extra: 12_50 }])
  })
  test('nennt Zeile und Fehler: § 4 Abs. 2 VwVGBbg verlangt Bescheid, Grund, Höhe und Mahnung', () => {
    const { rows, problems } = readRequests(`${head}\n1;Otto Muster;;;;Beitrag;02.03.2026;01.04.2026;;100,00;\n2;Eva Muster;;;;Beitrag;31.02.2026;01.04.2026;20.04.2026;x;`)
    expect(rows).toEqual([])
    expect(problems).toEqual(['Zeile 2: Das Datum der Mahnung fehlt.', 'Zeile 3: Das Datum des Bescheids fehlt oder stimmt nicht.', 'Zeile 3: Der Betrag „x“ stimmt nicht.'])
    expect(readRequests('a;b\n1;2').problems).toEqual([`Die Datei braucht diese Spalten: ${head.replaceAll(';', ', ')}.`])
  })
})
