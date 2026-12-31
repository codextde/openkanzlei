import { beforeAll, describe, expect, test } from 'bun:test'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

let w: Awaited<ReturnType<typeof world>>
beforeAll(async () => void (w = await world()))
type Plan = Record<string, unknown>

/** 4,000 euros for 40 hours a week: 4,000 / (40 × 4.35) = 22.99 euros an hour. Ten hours at night, 25 percent on them. */
async function slipOf(month: string, plans: Plan[], entry: Record<string, unknown> = {}, record: NonNullable<Parameters<typeof person>[1]>['record'] = {}, more: Record<string, unknown>[] = []) {
  const p = person(w.db, { record: { salary: 4_000_00, ...record }, year: Number(month.slice(0, 4)) })
  for (const row of plans) await w.call('payroll.savePlan', { clientId: p.client.id, row: { employeeId: p.employeeId, provider: 'Alte Leben', start: '2026-01-01', ...row } })
  return p.lock(month, [{ nr: '1200', quantity: 10, ...entry }, ...more] as Parameters<typeof p.lock>[1]).slip
}
const surcharges = (slip: Awaited<ReturnType<typeof slipOf>>) => slip.lines.filter((l) => /^12/.test(l.nr)).map((l) => [l.nr, l.rate, l.amount])
const night = async (...o: Parameters<typeof slipOf>) => surcharges(await slipOf(...o))

describe('Grundlohn der Zuschläge für Nachtarbeit (§ 3b Abs. 2 Satz 1 EStG, ab 2027 in der Fassung des JStG 2026)', () => {
  test('bis 2026 zählt der vereinbarte Lohn, auch was in eine Unterstützungskasse geht (BFH vom 10.08.2023, VI R 11/21)', async () => {
    expect(await night('2026-12', [{ kind: 'support', employee: 200_00 }])).toEqual([['1200', 22_99, 57_48]])
  })
  test('ab 2027 nur steuerpflichtiger Lohn: 200 Euro Umwandlung sind 1,15 Euro je Stunde', async () => {
    // 10 × 21.84 × 25 % = 54.60 free, 10 × 1.15 × 25 % = 2.88 taxed
    expect(await night('2027-01', [{ kind: 'support', employee: 200_00 }])).toEqual([['1200', 21_84, 54_60], ['1240', 1_15, 2_88]])
    expect(await night('2027-01', [{ kind: 'promise', employee: 200_00 }])).toEqual([['1200', 21_84, 54_60], ['1240', 1_15, 2_88]])
  })
  test('ab 2027 zählen Beträge nach § 3 Nr. 63 EStG weiter mit, auch umgewandelte', async () => {
    expect(await night('2027-01', [{ kind: 'insurance', employee: 200_00 }])).toEqual([['1200', 22_99, 57_48]])
  })
  test('anderer laufender steuerpflichtiger Lohn gleicht die Umwandlung aus', async () => {
    // 200 less 40 from the firm for saving: 160 / 174 = 0.92 an hour, 10 × 22.07 × 25 % = 55.18
    expect(await night('2027-01', [{ kind: 'support', employee: 200_00 }, { kind: 'vwl', employer: 40_00 }])).toEqual([['1200', 22_07, 55_18], ['1240', 92, 2_30]])
  })
  test('Umwandlung aus der Einmalzahlung ändert den laufenden Lohn nicht', async () => {
    expect(await night('2027-01', [{ kind: 'support', employee: 200_00, fromOnce: true }])).toEqual([['1200', 22_99, 57_48]])
  })
  test('über 25 Euro bleibt die Grenze der Beiträge, darüber hinaus zählt die Umwandlung', async () => {
    // 30.00 agreed, 28.85 taxable: 25.00 free, 3.85 free of tax only, 1.15 taxed
    expect(await night('2027-01', [{ kind: 'support', employee: 200_00 }], { rate: 30_00 })).toEqual([['1200', 25_00, 62_50], ['1230', 3_85, 9_63], ['1240', 1_15, 2_88]])
  })
  test('ab 2027 zählt die steuerfreie Aktivrente nicht mit (§ 3 Nr. 21 EStG): 2.000 von 4.000 Euro sind 11,49 Euro je Stunde', async () => {
    const record = { birthDate: '1959-01-02', activePension: true }
    expect(await night('2026-12', [], {}, record)).toEqual([['1200', 22_99, 57_48]])
    // 2,000 / 174 = 11.49: 10 × 11.49 × 25 % = 28.73 free, 10 × 11.50 × 25 % = 28.75 taxed
    const slip = await slipOf('2027-01', [], {}, record)
    expect(surcharges(slip)).toEqual([['1200', 11_49, 28_73], ['1240', 11_50, 28_75]])
    // § 1 Abs. 1 Satz 1 Nr. 1 SvEV: a surcharge is out of the contributions only as far as it is free of wage tax.
    expect([slip.taxable, slip.sv.regular]).toEqual([{ regular: 2_028_75, once: 0, free: 2_000_00 }, 4_028_75])
    expect(slip.lines.find((l) => l.nr === '1240')!.how.join()).toContain('Grundlohn nur 11,49 €, denn es zählt nur steuerpflichtiger Lohn, hier ohne Aktivrente (§ 3b Abs. 2 Satz 1 EStG)')
  })
  test('ab 2027 geht das Wertguthaben ab: 500 von 4.000 Euro gespart, 20,11 Euro je Stunde', async () => {
    const record = { timeCredit: { start: '2026-01-01', saving: 500_00, leave: null, end: null, pay: 0, carried: null, protection: '' } }
    expect(await night('2026-12', [], {}, record)).toEqual([['1200', 22_99, 57_48]])
    // 3,500 / 174 = 20.11: 50.28 free, 10 × 2.88 × 25 % = 7.20 taxed
    expect(await night('2027-01', [], {}, record)).toEqual([['1200', 20_11, 50_28], ['1240', 2_88, 7_20]])
  })
  test('ab 2027 geht die Umwandlung für Fahrrad oder Fahrzeug ab, der Vorteil daraus zählt mit', async () => {
    const more = [{ nr: '5110', amount: 400_00 }, { nr: '3032', amount: 300_00 }]
    expect(await night('2026-12', [{ kind: 'support', employee: 200_00 }], {}, {}, more)).toEqual([['1200', 22_99, 57_48]])
    // (4,000 + 300 − 400 − 200) / 174 = 21.26: 53.15 free, 10 × 1.73 × 25 % = 4.33 taxed
    const slip = await slipOf('2027-01', [{ kind: 'support', employee: 200_00 }], {}, {}, more)
    expect(surcharges(slip)).toEqual([['1200', 21_26, 53_15], ['1240', 1_73, 4_33]])
    expect(slip.lines.find((l) => l.nr === '1240')!.how.join()).toContain('hier ohne Beträge an Unterstützungskasse oder Direktzusage und Umwandlung für Fahrrad oder Fahrzeug')
  })
  test('Bonus von 6.000 Euro ganz in eine Direktzusage: der laufende Lohn bleibt 4.000 Euro, auch über 4 % der Bemessungsgrenze', async () => {
    const slip = await slipOf('2027-01', [{ kind: 'promise', employee: 6_000_00, fromOnce: true }], {}, {}, [{ nr: '2030', amount: 6_000_00 }])
    expect(surcharges(slip)).toEqual([['1200', 22_99, 57_48]])
    expect(slip.taxable).toEqual({ regular: 4_000_00, once: 0, free: 0 })
  })
  test('über 50 Euro nennt der Rechenweg die Grenze, nicht die Umwandlung', async () => {
    const how = async (rate: number) => (await slipOf('2027-01', [{ kind: 'support', employee: 200_00 }], { rate })).lines.find((l) => l.nr === '1240')!.how.join()
    // 60.00 less 1.15 is still above 50: only the limit counts.
    expect(await how(60_00)).toContain('Grundlohn über 50,00 €: steuer- und beitragspflichtig')
    // 51.00 less 1.15 = 49.85: the limit and the conversion
    expect(await how(51_00)).toContain('Grundlohn nur 49,85 €, denn es zählt nur steuerpflichtiger Lohn, hier ohne Beträge an Unterstützungskasse oder Direktzusage (§ 3b Abs. 2 Satz 1 EStG), und höchstens 50,00 €')
  })
  test('Stunden vom 28.12.2026 in der Abrechnung für Januar: der Zeitraum endet 2026, es gilt der alte Grundlohn (§ 52 Abs. 1 EStG)', async () => {
    const plans = [{ kind: 'support', employee: 200_00 }]
    expect(await night('2027-01', plans, { day: '2026-12-28' })).toEqual([['1200', 22_99, 57_48]])
    expect(await night('2027-01', plans, { day: '2027-01-03' })).toEqual([['1200', 21_84, 54_60], ['1240', 1_15, 2_88]])
    // Without a day the program cannot know, and says so in the first month.
    const told = async (month: string, list: Plan[], entry = {}) => (await slipOf(month, list, entry)).warnings.some((t) => t.includes('Stunden vom Dezember 2026'))
    expect([await told('2027-01', plans), await told('2027-01', plans, { day: '2027-01-03' }), await told('2027-01', []), await told('2027-02', plans)]).toEqual([true, false, false, false])
  })
  test('Stundenlohn ohne Wochenplan: es zählen die bezahlten Stunden des Monats', async () => {
    // 200 / 100 hours = 2.00: 10 × 21.00 × 25 % = 52.50 free, 5.00 taxed
    const record = { payKind: 'hourly' as const, salary: 23_00, week: [0, 0, 0, 0, 0, 0, 0] }
    const hours = [{ nr: '1010', quantity: 100 }]
    expect(await night('2026-12', [{ kind: 'support', employee: 200_00 }], {}, record, hours)).toEqual([['1200', 23_00, 57_50]])
    expect(await night('2027-01', [{ kind: 'support', employee: 200_00 }], {}, record, hours)).toEqual([['1200', 21_00, 52_50], ['1240', 2_00, 5_00]])
  })
})
