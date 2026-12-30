import { describe, expect, test } from 'bun:test'
import { commitBatch, post, reverseEntry } from '../../src/server/modules/ledger/service.ts'
import { world } from '../helpers.ts'
import { order, town } from './town.ts'

const w = await world()
const opening = { '0451': 100_000_00, '1891': 50_000_00, '2011': -90_000_00, '2041': -20_000_00, '3271': -40_000_00 }

/** The three parts of the municipal accounts, read back over the API. */
async function parts(clientId: number, year = 2026) {
  const [result, finance, sheet] = await Promise.all([w.call('public.report', { clientId, year, kind: 'result' }), w.call('public.report', { clientId, year, kind: 'finance' }), w.call('public.balanceSheet', { clientId, year })])
  const row = (r: { rows: { nr: string; values: number[] }[]; notes: { nr: string; values: number[] }[] }, nr: string, column = 3) => [...r.rows, ...r.notes].find((x) => x.nr === nr)!.values[column]!
  const position = (id: string, side: 'assets' | 'liabilities') => sheet[side].find((p: { id: string }) => p.id === id).value as number
  return { result, finance, sheet, row, position }
}

describe('Drei Komponenten', () => {
  test('Ergebnis-, Finanz- und Vermögensrechnung hängen zusammen, von Hand gerechnet', async () => {
    const t = await town(w, { opening })
    const { clientId } = t
    // Income of 1,000 paid; expense of 300 paid; expense of 200 still open; new road of 5,000 paid; loan of 4,000 taken up.
    await order(t, { direction: 'in', date: '2026-02-01', amount: 1_000_00, product: '111', account: '4311' })
    await order(t, { direction: 'out', date: '2026-02-01', amount: 300_00, product: '111', account: '5431' })
    await order(t, { direction: 'out', date: '2026-02-01', due: '2026-12-01', amount: 200_00, product: '211', account: '5241' })
    await order(t, { direction: 'out', date: '2026-03-01', amount: 5_000_00, product: '541', account: '0451' })
    await order(t, { direction: 'in', date: '2026-03-01', amount: 4_000_00, product: '611', account: '3271' })
    const incoming = await t.cashA.call('public.items', { clientId, direction: 'in' })
    for (const i of incoming) await t.cashA.call('public.receive', { clientId, date: '2026-03-10', account: '1891', amount: i.open, reference: i.reference })
    const due = (await t.cashA.call('public.dueItems', { clientId, direction: 'out', until: '2026-03-31' })) as { id: number }[]
    expect(due).toHaveLength(2)
    const { id } = await t.cashA.call('public.prepareRun', { clientId, direction: 'out', date: '2026-03-31', account: '1891', itemIds: due.map((d) => d.id) })
    await expect(t.cashA.call('public.releaseRun', { clientId, id })).rejects.toThrow('zweite Person')
    await t.cashB.call('public.releaseRun', { clientId, id })

    const { result, finance, sheet, row, position } = await parts(clientId)
    expect(row(result, '26')).toBe(500_00)
    expect(row(finance, '17')).toBe(700_00)
    expect(row(finance, '25')).toBe(5_000_00)
    expect(row(finance, '33')).toBe(4_000_00)
    expect(row(finance, '38')).toBe(-300_00)
    expect(row(finance, '41')).toBe(49_700_00)
    expect(position('2.4', 'assets')).toBe(49_700_00)
    expect(position('1.5', 'liabilities')).toBe(500_00)
    expect(position('4.5', 'liabilities')).toBe(200_00)
    expect(sheet.gap).toBe(0)
    expect(sheet.total).toEqual([154_700_00, 154_700_00])
    // Every product on its own adds up to the whole.
    const products = (await w.call('public.parts', { clientId, year: 2026 })) as { result: number }[]
    expect(products.reduce((n, p) => n + p.result, 0)).toBe(500_00)
  })

  test('freie Buchungen bekommen ihre Finanzrechnung, Storno nimmt sie zurück', async () => {
    const t = await town(w, { opening })
    const { clientId } = t
    const line = { date: '2026-04-01', amount: 80_00, side: 'S' as const, account: '5517', contra: '1891', cost1: '611', text: 'Zinsen' }
    const [id] = post(w.db, clientId, [line])
    let p = await parts(clientId)
    expect(p.row(p.finance, '13')).toBe(80_00)
    expect(p.row(p.result, '20')).toBe(80_00)
    reverseEntry(w.db, clientId, id!, { date: '2026-04-02' })
    p = await parts(clientId)
    expect(p.row(p.finance, '13')).toBe(0)
    expect(p.row(p.finance, '41')).toBe(50_000_00)
  })

  test('was niemand zuordnen kann, wartet sichtbar und lässt sich zuordnen', async () => {
    const t = await town(w, { opening })
    const { clientId } = t
    post(w.db, clientId, [{ date: '2026-04-01', amount: 120_00, side: 'S', account: '1891', contra: '1791' }])
    const [flow] = await w.call('public.unclearFlows', { clientId, year: 2026 })
    expect(flow).toMatchObject({ amount: 120_00, direction: 'in' })
    let p = await parts(clientId)
    expect(p.row(p.finance, '40a')).toBe(120_00)
    expect(p.row(p.finance, '41')).toBe(50_120_00)
    await expect(w.call('public.closeYear', { clientId, year: 2026 })).rejects.toThrow()
    await w.call('public.assignFlow', { clientId, entryId: flow.id, account: '6591', product: '111' })
    p = await parts(clientId)
    expect(p.row(p.finance, '7')).toBe(120_00)
    expect(await w.call('public.unclearFlows', { clientId, year: 2026 })).toEqual([])
  })

  test('Aufwand ohne Produkt wird abgelehnt', async () => {
    const t = await town(w)
    expect(() => post(w.db, t.clientId, [{ date: '2026-04-01', amount: 100, side: 'S', account: '5431', contra: '1891' }])).toThrow('Produkt')
  })

  test('Verlustverrechnung: Buchverlust geht an der Ergebnisrechnung vorbei in die allgemeine Rücklage (§ 44 Abs. 3 KomHVO NRW)', async () => {
    const t = await town(w, { opening: { '0712': 10_000_00, '1891': 5_000_00, '2011': -15_000_00 }, start: '2025-01-01' })
    const { clientId } = t
    await w.call('public.saveAsset', { clientId, name: 'Fahrzeug', account: '0712', product: '111', acquired: '2025-01-01', start: '2025-01-01', cost: 10_000_00, months: 100 })
    const [asset] = (await w.call('public.assets', { clientId, date: '2025-06-30' })).assets
    // Six months of 100 euros worn; sold for 9,000: loss of 400.
    await w.call('public.dispose', { clientId, id: asset.id, date: '2025-06-30', note: 'Verkauf', proceeds: 9_000_00, person: { name: 'Kfz Beispiel' } })
    const p = await parts(clientId, 2025)
    expect(p.row(p.result, '26')).toBe(-600_00)
    expect(p.row(p.result, '31')).toBe(400_00)
    expect(p.position('1.1', 'liabilities')).toBe(14_600_00)
    expect(p.position('1.2.6', 'assets')).toBe(0)
    expect(p.sheet.gap).toBe(0)
  })
})

describe('Jahreswechsel', () => {
  test('Salden vortragen, Ergebnis verwenden, abschließen', async () => {
    const t = await town(w, { opening, start: '2025-01-01' })
    const { clientId } = t
    w.db.run("INSERT INTO fiscalYears (clientId, name, start, end) VALUES (?, '2026', '2026-01-01', '2026-12-31')", [clientId])
    await order(t, { direction: 'out', date: '2025-05-01', amount: 700_00, product: '111', account: '5431' })
    expect(await w.call('public.carryForward', { clientId, year: 2025 })).toMatchObject({ date: '2026-01-01' })
    let p = await parts(clientId, 2026)
    expect(p.sheet.gap).toBe(0)
    expect(p.position('1.5', 'liabilities')).toBe(-700_00)
    // A late entry in the old year: running it again corrects the opening.
    await order(t, { direction: 'out', date: '2025-06-01', amount: 100_00, product: '111', account: '5431' })
    await w.call('public.carryForward', { clientId, year: 2025 })
    p = await parts(clientId, 2026)
    expect(p.position('1.5', 'liabilities')).toBe(-800_00)
    await t.chief.call('public.useResult', { clientId, date: '2026-06-30', equalisation: -800_00, general: 0, lossCarried: 0 })
    p = await parts(clientId, 2026)
    expect([p.position('1.5', 'liabilities'), p.position('1.3', 'liabilities')]).toEqual([0, 19_200_00])
    const equity = (await w.call('public.annexes', { clientId, year: 2026 })).equity
    expect(equity.at(-1).values).toEqual([109_200_00, 0, 0, 0, 109_200_00])

    const state = await w.call('public.closing', { clientId, year: 2025 })
    expect(state.checks.filter((c: { state: string }) => c.state === 'error').map((c: { key: string }) => c.key)).toEqual(['assets'])
    await w.call('public.saveAsset', { clientId, name: 'Straßennetz', account: '0451', product: '541', acquired: '2020-01-01', start: '2020-01-01', cost: 100_000_00, months: null })
    await expect(w.call('public.closeYear', { clientId, year: 2025 })).rejects.toThrow('Stapel')
    for (const b of w.db.all<{ id: number }>("SELECT b.id FROM batches b JOIN fiscalYears y ON y.id = b.fiscalYearId WHERE b.clientId = ? AND y.start = '2025-01-01'", [clientId])) commitBatch(w.db, clientId, b.id)
    await w.call('public.closeYear', { clientId, year: 2025 })
    expect((await w.call('public.closing', { clientId, year: 2025 })).status).toBe('closed')
  })
})
