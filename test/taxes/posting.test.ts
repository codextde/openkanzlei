import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { fiscalYears } from '../../src/server/modules/clients/index.ts'
import { balances, commitBatch, openBatch, post } from '../../src/server/modules/ledger/service.ts'
import { distributionTax, ledgerComparison } from '../../src/server/modules/taxes/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const entry = (c: Client, date: string, debit: string, credit: string, amount: number, phase: 'open' | 'run' = 'run') => post(w.db, c.id, [{ date, amount, side: 'S', account: debit, contra: credit, taxKey: '40', phase }])[0]!
const year = (c: Client) => fiscalYears(w.db, c.id)[0]!
/** Balances that are not zero, debit positive. */
const books = (c: Client) => Object.fromEntries([...balances(w.db, c.id, year(c))].filter(([, b]) => b.balance).map(([nr, b]) => [nr, b.balance]))
const count = (c: Client) => w.db.value<number>('SELECT COUNT(*) FROM entries WHERE clientId = ?', [c.id])
const dues = async (c: Client) => (await w.call('taxes.account', { clientId: c.id })).dues as { id: number; quarter: number; tax: string; payments: { id: number }[] }[]
async function quarters(c: Client, tax: 'est' | 'kst' | 'gewst', main: number, soli = 0) {
  await w.call('taxes.savePrepayments', { clientId: c.id, tax, year: 2026, quarters: [['2026-03-10'], ['2026-06-10']].map(([due], i) => ({ quarter: i + 1, due, main, soli, church: 0 })) })
  return (await dues(c)).filter((d) => d.tax === tax).sort((a, b) => a.quarter - b.quarter).map((d) => d.id)
}
const pay = (c: Client, id: number, date: string, amount: number) => w.call('taxes.pay', { clientId: c.id, id, date, amount, note: null, book: true })
const proposal = (c: Client, id: number, date: string, amount: number) => w.call('taxes.paymentProposal', { clientId: c.id, id, date, amount })

describe('Zahlung aus dem Steuerkonto buchen', () => {
  test('eine Buchung über den ganzen Betrag auf der Bank, der Soli wird umgebucht', async () => {
    const c = testClient(w.db, { tradeTaxRate: 380 })
    const [first] = await quarters(c, 'kst', 2_300_00, 126_50)
    expect(await proposal(c, first!, '2026-03-10', 2_426_50)).toMatchObject({
      problem: null, known: null, usual: true,
      entries: [{ date: '2026-03-10', debit: '2200', credit: '1200', amount: 2_426_50 }, { date: '2026-03-10', debit: '2208', credit: '2200', amount: 126_50 }],
    })
    expect(await pay(c, first!, '2026-03-10', 2_426_50)).toEqual({ booked: 'posted' })
    expect(books(c)).toEqual({ 1200: -2_426_50, 2200: 2_300_00, 2208: 126_50 })
    expect(ledgerComparison(w.db, c.id, year(c)).map((r) => r.difference)).toEqual([0])
    expect((await w.call('taxes.ledger', { clientId: c.id })).open).toEqual([])
  })
  test('hat der Bankimport schon gebucht, wird nur verknüpft, und jede Buchung nur einmal', async () => {
    const c = testClient(w.db, { chart: 'skr04', tradeTaxRate: 470 })
    const [first, second] = await quarters(c, 'gewst', 1_650_00)
    entry(c, '2026-03-12', '7610', '1800', 1_650_00)
    expect((await proposal(c, first!, '2026-03-10', 1_650_00)).known).toMatchObject({ date: '2026-03-12' })
    expect(await pay(c, first!, '2026-03-10', 1_650_00)).toEqual({ booked: 'linked' })
    expect(count(c)).toBe(1)
    expect(await pay(c, second!, '2026-03-14', 1_650_00)).toEqual({ booked: 'posted' })
    expect(count(c)).toBe(2)
  })
  test('auch in zwei Buchungen an einem Tag, Steuer und Soli getrennt', async () => {
    const c = testClient(w.db)
    const [first] = await quarters(c, 'kst', 1_900_00, 104_50)
    entry(c, '2026-03-09', '2200', '1200', 1_900_00)
    entry(c, '2026-03-09', '2208', '1200', 104_50)
    expect(await pay(c, first!, '2026-03-10', 2_004_50)).toEqual({ booked: 'linked' })
    expect(count(c)).toBe(2)
  })
  test('wartet der Umsatz noch auf dem Kontoauszug, wird er gebucht', async () => {
    const c = testClient(w.db)
    const [first] = await quarters(c, 'kst', 1_900_00, 104_50)
    const at = new Date().toISOString()
    const account = w.db.insert('bankAccounts', { clientId: c.id, name: 'Giro', account: '1210', createdAt: at })
    const line = w.db.insert('bankTransactions', { clientId: c.id, bankAccountId: account, date: '2026-03-11', valueDate: '2026-03-11', amount: -2_004_50, name: 'Finanzamt', text: 'KSt 1. Quartal', hash: 'x' })
    expect((await proposal(c, first!, '2026-03-10', 2_004_50)).entries[0].statement).toMatchObject({ date: '2026-03-11', name: 'Finanzamt' })
    expect(await pay(c, first!, '2026-03-10', 2_004_50)).toEqual({ booked: 'posted' })
    expect(books(c)).toEqual({ 1210: -2_004_50, 2200: 1_900_00, 2208: 104_50 })
    expect(w.db.value('SELECT COUNT(*) FROM bankLinks WHERE transactionId = ?', [line])).toBe(1)
  })
  test('Zahlung entfernen nimmt die eigene Buchung zurück, eine fremde bleibt', async () => {
    const c = testClient(w.db)
    const [first, second] = await quarters(c, 'kst', 1_000_00)
    await pay(c, first!, '2026-03-10', 1_000_00)
    entry(c, '2026-06-10', '2200', '1200', 1_000_00)
    await pay(c, second!, '2026-06-10', 1_000_00)
    const payment = async (id: number) => (await dues(c)).find((d) => d.id === id)!.payments[0]!.id
    await w.call('taxes.removePayment', { clientId: c.id, id: await payment(first!) })
    await w.call('taxes.removePayment', { clientId: c.id, id: await payment(second!) })
    expect(books(c)).toEqual({ 1200: -1_000_00, 2200: 1_000_00 })
  })
  test('festgeschrieben wird storniert', async () => {
    const c = testClient(w.db)
    const [first] = await quarters(c, 'kst', 1_000_00)
    await pay(c, first!, '2026-03-10', 1_000_00)
    commitBatch(w.db, c.id, openBatch(w.db, c.id, '2026-03-10', 'manual'))
    await w.call('taxes.removePayment', { clientId: c.id, id: (await dues(c)).find((d) => d.id === first)!.payments[0]!.id })
    expect([books(c), count(c)]).toEqual([{}, 2])
  })
  test('Nachzahlung für das Vorjahr: erst die Rückstellung, dann das Konto für Vorjahre', async () => {
    const c = testClient(w.db, { tradeTaxRate: 380 })
    entry(c, '2026-01-01', '9000', '0957', 700_00, 'open')
    const { id } = await w.call('taxes.saveDue', { clientId: c.id, tax: 'gewst', year: 2025, kind: 'assessment', due: '2026-09-10', main: 900_00, note: null })
    await pay(c, id, '2026-09-10', 900_00)
    expect(books(c)).toEqual({ 1200: -900_00, 2281: 200_00, 9000: 700_00 })
  })
  test('Erstattung für das Vorjahr gegen die Forderung', async () => {
    const c = testClient(w.db)
    entry(c, '2026-01-01', '1549', '9000', 500_00, 'open')
    const { id } = await w.call('taxes.saveDue', { clientId: c.id, tax: 'kst', year: 2025, kind: 'assessment', due: '2026-09-10', main: -500_00, note: null })
    await pay(c, id, '2026-09-10', -500_00)
    expect(books(c)).toEqual({ 1200: 500_00, 9000: -500_00 })
  })
  test('Zinsen und Zuschläge auf eigenen Konten, nicht abzugsfähig', async () => {
    const c = testClient(w.db, { tradeTaxRate: 380 })
    for (const [kind, account] of [['interest', '2105'], ['fee', '2104']] as const) {
      const { id } = await w.call('taxes.saveDue', { clientId: c.id, tax: 'kst', year: 2025, kind, due: '2026-09-10', main: 40_00, note: null })
      await pay(c, id, '2026-09-10', 40_00)
      expect(books(c)[account]).toBe(40_00)
    }
  })
  test('Einkommensteuer ist Privatsache: vorgeschlagen wird das Privatkonto, üblich ist es nicht', async () => {
    const c = testClient(w.db, { legalForm: 'einzelunternehmen' })
    const [first] = await quarters(c, 'est', 1_400_00)
    expect(await proposal(c, first!, '2026-03-10', 1_400_00)).toMatchObject({ usual: false, entries: [{ debit: '1810', credit: '1200', amount: 1_400_00 }] })
    const person = testClient(w.db, { name: 'Eva', legalForm: 'privat' })
    const [own] = await quarters(person, 'est', 300_00)
    expect(await proposal(person, own!, '2026-03-10', 300_00)).toBeNull()
  })
  test('abgeschlossenes Jahr: eintragen ja, buchen nein', async () => {
    const c = testClient(w.db)
    const [first] = await quarters(c, 'kst', 1_000_00)
    w.db.update('fiscalYears', year(c).id, { status: 'closed' })
    expect((await proposal(c, first!, '2026-03-10', 1_000_00)).problem).toContain('abgeschlossen')
    await expect(pay(c, first!, '2026-03-10', 1_000_00)).rejects.toThrow('abgeschlossen')
    await w.call('taxes.pay', { clientId: c.id, id: first, date: '2026-03-10', amount: 1_000_00, note: null })
    expect((await dues(c)).find((d) => d.id === first)!.payments).toHaveLength(1)
  })
  test('nachträglich buchen, was noch fehlt', async () => {
    const c = testClient(w.db)
    const [first] = await quarters(c, 'kst', 1_000_00)
    await w.call('taxes.pay', { clientId: c.id, id: first, date: '2026-03-10', amount: 1_000_00, note: null })
    const { rows, open } = await w.call('taxes.ledger', { clientId: c.id })
    expect(rows).toMatchObject([{ tax: 'kst', year: 2026, inTaxAccount: 1_000_00, inLedger: 0, difference: 1_000_00 }])
    expect(open).toMatchObject([{ kind: 'payment', amount: 1_000_00, proposals: [{ entries: [{ debit: '2200', credit: '1200' }] }] }])
    await w.call('taxes.bookOpen', { clientId: c.id, items: open.map(({ kind, id }: { kind: string; id: number }) => ({ kind, id })) })
    expect(await w.call('taxes.ledger', { clientId: c.id })).toMatchObject({ rows: [{ difference: 0 }], open: [] })
  })
})

describe('Ausschüttung buchen', () => {
  const holders = [{ name: 'Jonas', street: '', city: '', numerator: 3, denominator: 5, church: true }, { name: 'Miriam', street: '', city: '', numerator: 2, denominator: 5, church: false }]
  const save = (c: Client, more: Record<string, unknown> = {}) => w.call('taxes.saveDistribution', { clientId: c.id, profitYear: 2025, resolvedOn: '2026-06-12', paidOn: '2026-06-18', amount: 15_000_00, holders, note: null, book: true, ...more })
  test('Beschluss, Auszahlung und Steuer mit Kirchensteuer: 4.086,17 €', async () => {
    const c = testClient(w.db)
    entry(c, '2026-01-01', '9000', '0860', 40_000_00, 'open')
    const { id } = await save(c)
    expect(books(c)).toEqual({ '0860': -25_000_00, 1200: -10_913_83, 1746: -4_086_17, 9000: 40_000_00 })
    const due = (await dues(c)).find((d) => d.tax === 'kapest')!
    await pay(c, due.id, '2026-06-18', 4_086_17)
    expect(books(c)).toEqual({ '0860': -25_000_00, 1200: -15_000_00, 9000: 40_000_00 })
    expect(ledgerComparison(w.db, c.id, year(c))).toEqual([{ tax: 'kapest', year: 2026, inTaxAccount: 4_086_17, inLedger: 4_086_17, difference: 0 }])
    expect(distributionTax(w.db, c.id, { date: '2026-06-12', amount: 15_000_00 })).toEqual({ tax: 4_086_17, net: 10_913_83, saved: true, booked: true })
    expect(id).toBeGreaterThan(0)
  })
  test('für das laufende Jahr ist es eine Vorabausschüttung', async () => {
    const c = testClient(w.db, { chart: 'skr04' })
    await save(c, { profitYear: 2026 })
    expect(books(c)).toEqual({ 1800: -10_913_83, 3760: -4_086_17, 7790: 15_000_00 })
  })
  test('schon gebucht, etwa im Jahresabschluss: nur verknüpft', async () => {
    const c = testClient(w.db)
    entry(c, '2026-06-12', '0860', '0755', 10_913_83)
    entry(c, '2026-06-12', '0860', '1746', 4_086_17)
    entry(c, '2026-06-18', '0755', '1200', 10_913_83)
    await save(c)
    expect(count(c)).toBe(3)
  })
  test('ändern bucht neu, löschen nimmt zurück', async () => {
    const c = testClient(w.db)
    const { id } = await save(c)
    await save(c, { id, amount: 10_000_00, holders: [{ ...holders[1], numerator: 1, denominator: 1 }] })
    // 25 % and 5.5 % of it
    expect(books(c)).toEqual({ '0860': 10_000_00, 1200: -7_362_50, 1746: -2_637_50 })
    await w.call('taxes.removeDistribution', { clientId: c.id, id })
    expect(books(c)).toEqual({})
  })
  test('ohne gespeicherte Ausschüttung gilt die Kirchensteuer vom letzten Mal', async () => {
    const c = testClient(w.db)
    expect(distributionTax(w.db, c.id, { date: '2026-09-01', amount: 10_000_00 })).toEqual({ tax: 2_637_50, net: 7_362_50, saved: false, booked: false })
    for (const h of holders) w.db.insert('shareholders', { clientId: c.id, name: h.name, role: 'shareholder', numerator: h.numerator, denominator: h.denominator })
    await save(c)
    expect(distributionTax(w.db, c.id, { date: '2026-09-01', amount: 15_000_00 })).toEqual({ tax: 4_086_17, net: 10_913_83, saved: false, booked: false })
  })
})
