import { describe, expect, test } from 'bun:test'
import { getClient } from '../../src/server/access.ts'
import { booksOf } from '../../src/server/modules/public/base.ts'
import { world } from '../helpers.ts'
import { anna, town, type Town } from './town.ts'

const w = await world()
const rate = (t: Town, key: string, value: number, validFrom = '2026-01-01') => t.clerk.call('public.saveRate', { clientId: t.clientId, key, validFrom, value })
const object = async (t: Town, input: object) => (await t.clerk.call('public.saveObject', { clientId: t.clientId, start: '2020-01-01', person: anna, ...input })).id as number
const basis = (t: Town, objectId: number, kind: string, year: number, amount: number) => t.clerk.call('public.saveBasis', { clientId: t.clientId, objectId, kind, year, amount })
const run = async (t: Town, input: object) => {
  const { id } = await t.clerk.call('public.prepareLevies', { clientId: t.clientId, ...input })
  await t.chief.call('public.releaseLevies', { clientId: t.clientId, id })
  return id as number
}
const open = async (t: Town) => ((await t.cashA.call('public.items', { clientId: t.clientId, direction: 'in', scope: 'all' })) as { due: string; amount: number; kind: string; levy: string }[]).map((i) => [i.due, i.amount, i.levy])

describe('Veranlagung', () => {
  test('Jahresbescheid: Grundsteuer, Abwasser und Abfall auf einem Kassenzeichen', async () => {
    const t = await town(w, { opening: { '1891': 1_000_00, '2011': -1_000_00 } })
    const { clientId } = t
    for (const x of [{ key: 'schmutz', name: 'Schmutzwasser', levy: 'abwasser', unit: 'm³', mode: 'use', product: '538' }, { key: 'tonne120', name: 'Restmüll 120 l', levy: 'abfall', unit: 'Tonne', product: '538', due: '07-01' }]) await t.clerk.call('public.saveTariff', { clientId, ...x })
    await rate(t, 'grundsteuer.b', 633)
    await rate(t, 'tarif:schmutz', 285.5)
    await rate(t, 'tarif:tonne120', 180_00)
    const land = await object(t, { kind: 'land', name: 'Am Bach 3', data: { type: 'b' } })
    await basis(t, land, 'basis', 2025, 124_00)
    const [first] = await t.clerk.call('public.objects', { clientId })
    const fee = await object(t, { kind: 'fee', name: 'Am Bach 3', person: null, partnerId: first.partnerId, reference: first.reference, data: { items: [{ tariff: 'schmutz', quantity: 0 }, { tariff: 'tonne120', quantity: 1 }] } })
    await basis(t, fee, 'use', 2025, 120)

    const { id } = await t.clerk.call('public.prepareLevies', { clientId, kind: 'annual', year: 2026, date: '2026-01-12' })
    // What waits for its release does not go into a second run.
    expect(await t.clerk.call('public.pending', { clientId, year: 2026, date: '2026-01-12' })).toEqual([])
    await expect(t.clerk.call('public.prepareLevies', { clientId, kind: 'annual', year: 2026, date: '2026-01-12' })).rejects.toThrow('nichts neu')
    await expect(t.clerk.call('public.releaseLevies', { clientId, id })).rejects.toThrow('Anordnungsbefugnis')
    await t.chief.call('public.releaseLevies', { clientId, id })
    // 124.00 × 633 % = 784.92; 120 m³ × 2.855 = 342.60; bin 180.00.
    const quarter = (['2026-02-15', '2026-05-15', '2026-08-15', '2026-11-15'] as const).flatMap((d) => [[d, 196_23, 'grundsteuer.b'], [d, 85_65, 'abwasser:schmutz']])
    expect((await open(t)).sort()).toEqual([...quarter, ['2026-07-01', 180_00, 'abfall:tonne120']].sort())
    const result = await t.clerk.call('public.report', { clientId, year: 2026, kind: 'result' })
    expect(result.rows.slice(0, 4).map((r: { values: number[] }) => r.values[3])).toEqual([784_92, 0, 0, 522_60])
    const [notice] = await t.clerk.call('public.notices', { clientId, year: 2026 })
    expect(notice).toMatchObject({ nr: '2026/00001', kind: 'annual', effective: '2026-01-16', total: 1_307_52 })
    const pdf = await t.clerk.fetch(`public/${clientId}/notice/${notice.id}`)
    expect([pdf.status, pdf.headers.get('content-type')]).toEqual([200, 'application/pdf'])
    expect((await t.clerk.fetch(`public/${clientId}/levyrun/${id}`)).status).toBe(200)
    await expect(t.clerk.call('public.prepareLevies', { clientId, kind: 'annual', year: 2026, date: '2026-01-13' })).rejects.toThrow('nichts neu')

    // The reading of the year: 40 m³ more. Notice of 2 September, effect on Monday 7 September.
    await basis(t, fee, 'use', 2026, 160)
    await run(t, { kind: 'change', year: 2026, date: '2026-09-02' })
    // 160 × 2.855 = 456.80, a quarter 114.20: three past quarters add 85.65 due in a month, the last one 28.55.
    expect((await open(t)).filter(([, , levy]) => levy === 'abwasser:schmutz').slice(-3)).toEqual([['2026-10-07', 85_65, 'abwasser:schmutz'], ['2026-11-15', 85_65, 'abwasser:schmutz'], ['2026-11-15', 28_55, 'abwasser:schmutz']])
    const sheet = await t.clerk.call('public.balanceSheet', { clientId, year: 2026 })
    expect(sheet.gap).toBe(0)
  })

  test('Gewerbesteuer: Vorauszahlungen, dann Bescheid mit Nachzahlungszinsen', async () => {
    const t = await town(w, { start: '2023-01-01' })
    const { clientId } = t
    for (const y of [2024, 2025]) w.db.run('INSERT INTO fiscalYears (clientId, name, start, end) VALUES (?, ?, ?, ?)', [clientId, String(y), `${y}-01-01`, `${y}-12-31`])
    await expect(rate(t, 'gewerbesteuer', 279, '2023-01-01')).rejects.toThrow('mindestens 280')
    await rate(t, 'gewerbesteuer', 411, '2023-01-01')
    const id = await object(t, { kind: 'trade', name: 'Bäckerei Beispiel', data: {} })
    await basis(t, id, 'advance', 2023, 3_500_00)
    await run(t, { kind: 'annual', year: 2023, date: '2023-01-10' })
    expect((await open(t)).map((x) => x[1])).toEqual([3_596_00, 3_596_00, 3_596_00, 3_596_00])
    // Final basis 6,000: 24,660 less 14,384 leaves 10,276. Interest from 1 July 2025; notice effective 20 October 2025: 3 months × 0.15 % on 10,250 = 46.12.
    await basis(t, id, 'final', 2023, 6_000_00)
    await run(t, { kind: 'change', year: 2023, date: '2025-10-15' })
    expect((await open(t)).slice(4)).toEqual([['2025-11-20', 10_276_00, 'gewerbesteuer'], ['2025-11-20', 46_00, 'zinsen']])
    expect((await t.clerk.call('public.notices', { clientId, year: 2023 }))[0]).toMatchObject({ kind: 'final', total: 10_322_00 })
    // The final notice again: nothing to do.
    expect(await t.clerk.call('public.pending', { clientId, year: 2023, date: '2025-10-20' })).toEqual([])
  })

  test('Hundesteuer nach Monaten; endet die Haltung, entsteht ein Guthaben, das sich verrechnen lässt', async () => {
    const t = await town(w)
    const { clientId } = t
    await t.clerk.call('public.saveTariff', { clientId, key: 'hund1', name: 'Erster Hund', levy: 'hundesteuer', unit: 'Hund', product: '611', due: '02-15' })
    await rate(t, 'tarif:hund1', 96_00)
    const dog = await object(t, { kind: 'dog', name: 'Bello', data: { items: [{ tariff: 'hund1', quantity: 1 }] } })
    await run(t, { kind: 'annual', year: 2026, date: '2026-01-05' })
    expect(await open(t)).toEqual([['2026-02-15', 96_00, 'hundesteuer:hund1']])
    const [o] = await t.clerk.call('public.objects', { clientId, kind: 'dog' })
    await t.clerk.call('public.saveObject', { clientId, id: dog, kind: 'dog', partnerId: o.partnerId, name: 'Bello', start: '2020-01-01', end: '2026-06-10', data: o.data })
    await run(t, { kind: 'change', year: 2026, date: '2026-06-15' })
    expect((await open(t)).at(-1)).toEqual(['2026-06-19', -48_00, 'hundesteuer:hund1'])
    await t.cashA.call('public.offsetCredits', { clientId, reference: o.reference, date: '2026-06-20' })
    const left = await t.cashA.call('public.items', { clientId, direction: 'in' })
    expect(left.map((i: { open: number }) => i.open)).toEqual([48_00])
    const result = await t.clerk.call('public.report', { clientId, year: 2026, kind: 'result' })
    expect(result.rows[0].values[3]).toBe(48_00)
  })

  test('ändert sich nach der Vorbereitung etwas, muss der Lauf neu gerechnet werden', async () => {
    const t = await town(w)
    const { clientId } = t
    await rate(t, 'grundsteuer.a', 300)
    const land = await object(t, { kind: 'land', name: 'Acker', data: { type: 'a' } })
    await basis(t, land, 'basis', 2026, 50_00)
    const { id } = await t.clerk.call('public.prepareLevies', { clientId, kind: 'annual', year: 2026, date: '2026-01-12' })
    await rate(t, 'grundsteuer.a', 310)
    await expect(t.chief.call('public.releaseLevies', { clientId, id })).rejects.toThrow('neu vor')
  })

  test('eigener Rechtsbehelfstext ersetzt den des Landes', async () => {
    const t = await town(w)
    const { remedyText } = await import('../../src/server/modules/public/noticePdf.ts')
    const text = () => remedyText(booksOf(w.db, getClient(w.db, t.clientId)))
    expect(text()).toContain('Widerspruch')
    expect(text()).toContain('Marktplatz 1, 59999 Musterau')
    await w.call('public.saveSettings', { clientId: t.clientId, fundsCheck: 'warn', remedy: 'Eigener Text an {{gemeinde}}.', office: 'Steueramt Musterau', enforcement: '', mayor: '', treasurer: '' })
    expect(text()).toBe('Eigener Text an Steueramt Musterau.')
  })
})
