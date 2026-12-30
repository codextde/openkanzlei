import { beforeAll, describe, expect, test } from 'bun:test'
import { tariffTax } from '../../src/core/tax/est.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
type Changes = Record<string, Record<string, unknown>>
/** A return with one entry per key. */
async function person(year: number, entries: Changes) {
  const c = testClient(w.db, { name: 'Muster, Eva', legalForm: 'privat' })
  const { id } = await w.call('taxes.open', { clientId: c.id, year, kind: 'est' })
  for (const [key, values] of Object.entries(entries)) {
    const single = ['person:A', 'other:A', 'capital:A'].includes(key)
    const item = single ? '1' : (await w.call('taxes.addEntry', { clientId: c.id, id, key })).item
    await w.call('taxes.save', { clientId: c.id, id, changes: Object.entries(values).map(([field, value]) => ({ path: `${key}/${item}/${field}`, value })) })
  }
  return c
}
const flat = { wages: 0, profits: 0, other: 0, keep: [] as string[] }
const preview = (c: { id: number }, a: Partial<typeof flat> = {}, year = 2026) => w.call('taxes.preview', { clientId: c.id, year, ...flat, ...a })
const euros = (n: number) => Math.floor(n / 100) * 100

describe('Vorschau auf die nächsten drei Jahre', () => {
  test('Tarif des Jahres, soweit es ihn gibt, danach der letzte bekannte', async () => {
    const c = await person(2026, { 'business:A': { kind: 'free', profit: 60_000_00 } })
    const { years } = await preview(c)
    expect(years.map((y: any) => [y.year, y.tariffYear])).toEqual([[2026, 2026], [2027, 2027], [2028, 2027], [2029, 2027]])
    // Lump sum for special expenses: 36 euro.
    expect(years[1].tax.main).toBe(tariffTax(59_964_00, 2027))
    expect(years[3].tax.main).toBe(tariffTax(59_964_00, 2027))
  })
  test('der Gewinn wächst jedes Jahr um den Satz, der Verlust eines Betriebs nicht', async () => {
    const c = await person(2026, { 'business:A': { kind: 'free', profit: 100_000_00 } })
    const { years } = await preview(c, { profits: 5 })
    expect(years.map((y: any) => y.taxableIncome)).toEqual([99_964_00, 104_964_00, 110_214_00, 115_726_50])
  })
  test('Einmaliges bleibt weg und lässt sich wieder dazunehmen', async () => {
    const c = await person(2026, { 'business:A': { kind: 'free', profit: 60_000_00 }, 'sale:A': { object: 'Goldmünzen', kind: 'other', bought: '2026-01-10', sold: '2026-05-10', price: 20_000_00, cost: 12_000_00 } })
    const first = await preview(c)
    expect(first.oneOffs).toMatchObject([{ amount: 8_000_00 }])
    expect(first.years.map((y: any) => y.taxableIncome)).toEqual([67_964_00, 59_964_00, 59_964_00, 59_964_00])
    const kept = await preview(c, { keep: [first.oneOffs[0].id] })
    expect(kept.years[3].taxableIncome).toBe(67_964_00)
  })
  test('Lohnsteuer wächst mit dem Lohn, übrig bleibt wenig', async () => {
    const c = await person(2026, { 'job:A': { gross: 60_000_00, wageTax: tariffTax(58_734_00, 2026) } })
    const { years } = await preview(c, { wages: 3 })
    expect(years[0].due).toBe(0)
    expect(years[2].withheld).toBeGreaterThan(years[0].withheld)
    expect(Math.abs(years[2].due)).toBeLessThan(500_00)
  })
  test('Vorauszahlungen folgen der Steuer des Vorjahres, die Abschlusszahlung kommt im Jahr danach', async () => {
    const c = await person(2026, { 'business:A': { kind: 'free', profit: 60_000_00 } })
    await w.call('taxes.savePrepayments', { clientId: c.id, tax: 'est', year: 2026, quarters: [1, 2, 3, 4].map((quarter) => ({ quarter, due: `2026-${['03', '06', '09', '12'][quarter - 1]}-10`, main: 2_000_00, soli: 0, church: 0 })) })
    const { years } = await preview(c, { profits: 10 })
    const [now, next, third] = years
    expect(now).toMatchObject({ prepaid: 8_000_00, prepaidSet: true, rest: now.due - 8_000_00, paidInYear: null })
    expect(next).toMatchObject({ prepaid: euros(now.due / 4) * 4, prepaidSet: false, rest: next.due - next.prepaid, paidInYear: next.prepaid + now.rest })
    expect(third.paidInYear).toBe(third.prepaid + next.rest)
  })
  test('unter 400 € im Jahr gibt es keine Vorauszahlung, § 37 Abs. 5 EStG', async () => {
    const c = await person(2026, { 'business:A': { kind: 'free', profit: 14_500_00 } })
    const { years } = await preview(c)
    expect(years[0].due).toBeLessThan(400_00)
    expect(years[1].prepaid).toBe(0)
  })
  test('ein Verlust wird vorgetragen und verbraucht', async () => {
    const c = await person(2026, { 'business:A': { kind: 'free', profit: -30_000_00 }, 'rental': { address: 'Weg 1', rent: 20_000_00 } })
    const { years } = await preview(c, { other: 100 })
    // Loss of 10,000 euro; rent of 40,000 less 30,000 uses it up, then 80,000 less 30,000.
    expect(years.map((y: any) => y.taxableIncome)).toEqual([0, 0, 49_964_00, 129_964_00])
  })
  test('Kinder zählen bis 25', async () => {
    const c = await person(2026, { 'business:A': { kind: 'free', profit: 150_000_00 }, child: { firstName: 'Mia', birthDate: '2002-06-15', share: 'full' } })
    const { years, notes } = await preview(c)
    const less = years.map((y: any) => years[3].taxableIncome - y.taxableIncome)
    expect(less[3]).toBe(0)
    expect(less[0]).toBeGreaterThan(less[1])
    expect(less[1]).toBeGreaterThan(0)
    expect(less[2]).toBe(0)
    expect(notes.join(' ')).toContain('25')
  })
  test('ohne Steuererklärung keine Vorschau', async () => {
    const c = testClient(w.db, { name: 'Leer, Udo', legalForm: 'privat' })
    expect(await preview(c)).toBeNull()
  })
})
