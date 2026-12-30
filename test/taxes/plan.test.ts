import { beforeAll, describe, expect, test } from 'bun:test'
import { tariffTax } from '../../src/core/tax/est.ts'
import type { Client } from '../../src/server/module.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { renderPdf } from '../../src/server/pdf.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const book = (c: Client, date: string, account: string, amount: number, side: 'S' | 'H' = 'S') => post(w.db, c.id, [{ date, amount, side, account, contra: '1200', taxKey: '40' }])

describe('Vorauszahlungen planen', () => {
  test('GmbH: das volle Vorjahr trägt die Schätzung, wenn das Jahr noch leer ist', async () => {
    const c = testClient(w.db, { tradeTaxRate: 400, fiscalYearStart: '2025-01-01' })
    for (let m = 1; m <= 12; m++) book(c, `2025-${String(m).padStart(2, '0')}-10`, '8400', 10_000_00, 'H')
    book(c, '2025-06-10', '4900', 20_000_00)
    const { plans } = await w.call('taxes.plan', { clientId: c.id, year: 2026 })
    const plan = (tax: string) => plans.find((p: { tax: string }) => p.tax === tax)
    // 100.000: 15 % and 5.5 % of it; 3.5 % x 400 %
    expect(plan('kst').expected).toEqual({ main: 15_000_00, soli: 825_00, church: 0 })
    expect(plan('gewst').expected.main).toBe(14_000_00)
    expect(plan('kst').quarters.map((q: { due: string }) => q.due)).toEqual(['2026-03-10', '2026-06-10', '2026-09-10', '2026-12-10'])

    // Dates to come share what is missing, in full euros (§ 37 Abs. 5 EStG).
    const later = testClient(w.db, { tradeTaxRate: 400, fiscalYearStart: '2025-01-01' })
    book(later, '2025-12-10', '8400', 100_000_00, 'H')
    expect((await w.call('taxes.plan', { clientId: later.id, year: 2026 })).forecast).toMatchObject({ year: 2025, total: 100_000_00, method: 'year' })
  })
  test('Privatperson: Angaben des Vorjahres, gekürzt um die Lohnsteuer', async () => {
    const c = testClient(w.db, { name: 'Muster, Eva', legalForm: 'privat' })
    const { id } = await w.call('taxes.open', { clientId: c.id, year: 2025, kind: 'est' })
    const { item } = await w.call('taxes.addEntry', { clientId: c.id, id, key: 'job:A' })
    await w.call('taxes.save', { clientId: c.id, id, changes: [{ path: `job:A/${item}/gross`, value: 60_000_00 }, { path: `job:A/${item}/wageTax`, value: 9_000_00 }] })
    const [plan] = (await w.call('taxes.plan', { clientId: c.id, year: 2026 })).plans
    expect(plan.expected.main).toBe(tariffTax(58_734_00, 2026) - 9_000_00)
    const letter = await w.call('taxes.planLetter', { clientId: c.id, year: 2026, tax: 'est' })
    expect(letter.body).toContain('Vorauszahlung')
  })
})

describe('Steuerbelastung vergleichen', () => {
  test('mehr Gewinn im eigenen Betrieb kostet Gewerbesteuer und bringt die Ermäßigung nach § 35 EStG', async () => {
    const shop = testClient(w.db, { name: 'Laden', legalForm: 'einzelunternehmen', tradeTaxRate: 400, fiscalYearStart: '2025-01-01' })
    book(shop, '2025-06-01', '8400', 60_000_00, 'H')
    const owner = testClient(w.db, { name: 'Laden, Eva', legalForm: 'privat' })
    const { id } = await w.call('taxes.open', { clientId: owner.id, year: 2025, kind: 'est' })
    const { item } = await w.call('taxes.addEntry', { clientId: owner.id, id, key: 'business:A' })
    await w.call('taxes.save', { clientId: owner.id, id, changes: [{ path: `business:A/${item}/client`, value: shop.id }] })
    const { suggestions } = await w.call('taxes.return', { clientId: owner.id, id })
    // (60.000 - 24.500) x 3.5 % = 1.242 in full euros (§ 11 GewStG, R 14.1 GewStR); x 400 %
    expect(['profit', 'base', 'paid'].map((f) => suggestions[`business:A/${item}/${f}`].value)).toEqual([60_000_00, 1_242_00, 4_968_00])

    const { now, then } = await w.call('taxes.compare', { clientId: owner.id, id, changes: [{ path: `business:A/${item}/profit`, value: 70_000_00 }] })
    const amount = (b: typeof now, label: string) => b.headline.find((h: { label: string }) => h.label === label).amount
    expect([amount(now, 'Gewerbesteuer'), amount(then, 'Gewerbesteuer')]).toEqual([4_968_00, 6_368_00])
    // The credit is four times the base and covers the whole trade tax at 400 %.
    expect(amount(then, 'Einkommensteuer')).toBe(tariffTax(69_964_00, 2025) - 6_368_00)
    expect((await w.call('taxes.return', { clientId: owner.id, id })).data['business:A'][0].values.profit).toBeUndefined()

    const saved = await w.call('taxes.saveVariant', { clientId: owner.id, id, name: 'Mehr Umsatz', changes: [{ path: `business:A/${item}/profit`, value: 70_000_00 }] })
    expect((await w.call('taxes.variants', { clientId: owner.id, id })).saved).toMatchObject([{ id: saved.id, difference: then.total - now.total }])
  })
})

describe('Bescheid als PDF', () => {
  test('wird gelesen und Zeile für Zeile neben die Erklärung gestellt', async () => {
    const c = testClient(w.db, { name: 'Muster, Udo', legalForm: 'privat' })
    const { id } = await w.call('taxes.open', { clientId: c.id, year: 2025, kind: 'est' })
    const { item } = await w.call('taxes.addEntry', { clientId: c.id, id, key: 'job:A' })
    await w.call('taxes.save', { clientId: c.id, id, changes: [{ path: 'person:A/1/firstName', value: 'Udo' }, { path: `job:A/${item}/gross`, value: 60_000_00 }, { path: 'costs:A/1/training', value: 3_000_00 }] })
    const line = (k: string, v: string) => ({ columns: [{ text: k, width: 300 }, { text: v, alignment: 'right' as const, width: 90 }] })
    const bytes = await renderPdf({ content: ['Finanzamt Ulm', 'Steuernummer 57/123/45678', 'Bescheid für 2025 über Einkommensteuer, Solidaritätszuschlag und Kirchensteuer', 'Datum 02.12.2026', 'Festgesetzt werden 13.500,00 0,00 0,00', line('Bruttoarbeitslohn', '60.000,00'), line('Werbungskosten', '1.230,00')] })
    const form = new FormData()
    form.append('file', new File([bytes as BlobPart], 'bescheid.pdf', { type: 'application/pdf' }))
    const { id: documentId } = (await (await w.fetch(`taxes/${c.id}/assessment-file`, { method: 'POST', body: form })).json()) as { id: number }
    const { read, lines } = await w.call('taxes.readAssessment', { clientId: c.id, documentId })
    expect(read).toMatchObject({ kind: 'est', year: 2025, date: '2026-12-02', main: 13_500_00 })
    expect(lines.filter((l: { ours: number; theirs: number }) => l.ours !== l.theirs)).toMatchObject([{ ours: -3_000_00, theirs: -1_230_00 }])
  })
})
