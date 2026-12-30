import { beforeAll, describe, expect, test } from 'bun:test'
import { addDays, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { items } from '../../src/server/modules/opos/service.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
const year = today().slice(0, 4)
const address = { street: 'Weg 2', zip: '74523', city: 'Schwäbisch Hall' }
beforeAll(async () => {
  w = await world()
  setSetting(w.db, 'firm', { name: 'Testkanzlei', owner: 'Test Admin', street: 'Hauptstr. 1', zip: '74523', city: 'Schwäbisch Hall', taxNumber: '84/123/45678', iban: 'DE89370400440532013000', email: 'kanzlei@test.example', state: 'BW' })
})
const engagement = async (client: Client, more: Record<string, unknown>) =>
  (await w.call('practice.saveEngagement', { clientId: client.id, year: Number(year), kind: 'advice', title: 'Beratung', status: 'done', userId: null, budgetMinutes: 0, billing: 'hours', fee: null, hourlyRate: 16_500, ...more })).id as number
const invoice = (id: number) => w.call('practice.invoice', { id })
const line = (more: Record<string, unknown>) => ({ kind: 'flat', text: 'Leistung', quantity: 1, rate: 10_000, ...more })
/** A draft with these lines; the rest as the server proposes it. */
async function draft(client: Client, lines: Record<string, unknown>[], more: Record<string, unknown> = {}): Promise<number> {
  const { id } = await w.call('practice.createInvoice', { clientId: client.id, empty: true })
  const { row } = await invoice(id)
  await w.call('practice.saveInvoice', { id, title: row.title, date: row.date, due: row.due, serviceFrom: row.date, serviceTo: row.date, intro: '', closing: '', postage: true, timesheet: false, payment: row.payment, lines, advanceIds: [], ...more })
  return id
}
const issue = (id: number) => w.call('practice.issueInvoices', { ids: [id] })

describe('from work to invoice', () => {
  test('time becomes a line, the invoice becomes fixed, a cancellation gives the time back', async () => {
    const client = testClient(w.db, address)
    const engagementId = await engagement(client, {})
    await w.call('practice.saveTime', { date: today(), minutes: 90, clientId: client.id, engagementId, activity: 'BER', billable: true })
    const until = today().slice(0, 7)
    const { id } = await w.call('practice.createInvoice', { clientId: client.id, until })
    // 1.5 h x 165.00 = 247.50; § 16 StBVV + 20.00; § 12 UStG 19 % of 267.50 = 50.83.
    expect((await invoice(id)).row).toMatchObject({ net: 26_750, vat: 5_083, gross: 31_833, status: 'draft', number: null })
    expect((await w.call('practice.unbilled', { until })).some((r: { clientId: number }) => r.clientId === client.id)).toBe(false)
    await issue(id)
    const { row } = await invoice(id)
    expect(row.number).toBe(`${year}-0001`)
    await expect(w.call('practice.removeInvoices', { ids: [id] })).rejects.toThrow()
    expect(() => w.db.run('UPDATE feeInvoices SET gross = 1 WHERE id = ?', [id])).toThrow('festgeschrieben')
    expect(() => w.db.run('DELETE FROM feeInvoices WHERE id = ?', [id])).toThrow('festgeschrieben')

    const xml = await (await w.fetch(`practice/invoices/${id}/file?xml=1`)).text()
    expect(xml).toContain('<ram:GrandTotalAmount>318.33</ram:GrandTotalAmount>')
    const { id: credit } = await w.call('practice.correctInvoice', { id, net: null, text: 'Stunden waren falsch erfasst' })
    expect((await invoice(credit)).row).toMatchObject({ kind: 'credit', gross: -31_833, cancels: id })
    expect((await invoice(id)).row).toMatchObject({ open: 0, cancelledBy: credit })
    expect((await w.call('practice.unbilled', { until })).find((r: { clientId: number }) => r.clientId === client.id).net).toBe(26_750)
    await expect(w.call('practice.correctInvoice', { id, net: null, text: 'Noch einmal' })).rejects.toThrow('schon vollständig')
  })
  test('§ 14 StBVV: a monthly flat fee is billed once for each month', async () => {
    const client = testClient(w.db, address)
    await engagement(client, { year: 2025, kind: 'bookkeeping', title: 'Buchführung 2025', status: 'working', billing: 'monthly', fee: 24_500, start: '2025-01-01', due: '2025-12-31' })
    const run = { clientIds: [client.id], date: today() }
    expect(await w.call('practice.runInvoices', { ...run, until: '2025-02' })).toMatchObject({ created: 1 })
    const [first] = await w.call('practice.invoices', { clientId: client.id })
    expect(first).toMatchObject({ net: 49_000, serviceFrom: '2025-01-01', serviceTo: '2025-02-28' })
    expect(await w.call('practice.runInvoices', { ...run, until: '2025-02' })).toMatchObject({ created: 0 })
    await w.call('practice.runInvoices', { ...run, until: '2025-03' })
    expect((await w.call('practice.invoices', { clientId: client.id })).map((r: { net: number }) => r.net).sort()).toEqual([24_500, 49_000])
  })
  test('§ 14 Abs. 4 UStG: without the address of the client nothing goes out, and no number is used up', async () => {
    const id = await draft(testClient(w.db), [line({})])
    const last = () => w.db.value<string>("SELECT MAX(number) FROM feeInvoices WHERE kind = 'invoice'")
    const before = last()
    await expect(issue(id)).rejects.toThrow('§ 14 Abs. 4 Nr. 1')
    expect(last()).toBe(before)
  })
  test('an expense taken off a draft waits for the next invoice', async () => {
    const client = testClient(w.db, address)
    for (const amount of [2_000, 3_500]) await w.call('practice.saveExpense', { clientId: client.id, date: today(), text: `Auszug ${amount}`, amount })
    const { id } = await w.call('practice.createInvoice', { clientId: client.id, until: today().slice(0, 7) })
    const { row, lines } = await invoice(id)
    expect(row.net).toBe(5_500)
    await w.call('practice.saveInvoice', { id, title: row.title, date: row.date, due: row.due, serviceFrom: row.date, serviceTo: row.date, intro: '', closing: '', postage: true, timesheet: false, payment: row.payment, lines: [line({ kind: 'expense', text: lines[1].text, rate: 3_600 })] })
    expect((await w.call('practice.expenses', { clientId: client.id })).map((x: { amount: number }) => x.amount)).toEqual([2_000])
  })
  test('the server computes, whatever the browser sends', async () => {
    const id = await draft(testClient(w.db, address), [line({ kind: 'stbvv', service: '33.1', value: 50_000_000, rate: 5, amount: 1 })])
    // 256.00 + 20.00, 19 % = 52.44.
    expect((await invoice(id)).row).toMatchObject({ net: 27_600, vat: 5_244, gross: 32_844 })
  })
})

test('§ 8 StBVV: a paid advance comes off the final invoice, once', async () => {
  const client = testClient(w.db, address)
  const { id: advance } = await w.call('practice.createInvoice', { clientId: client.id, kind: 'advance', advance: { text: 'Vorschuss auf den Abschluss', amount: 100_000 } })
  await issue(advance)
  const lines = [line({ rate: 250_000 })]
  await expect(draft(client, lines, { advanceIds: [advance] })).rejects.toThrow('nicht bezahlt')
  await w.call('practice.payInvoice', { id: advance, date: today(), amount: 119_000 })
  const id = await draft(client, lines, { advanceIds: [advance] })
  await issue(id)
  expect((await invoice(id)).row).toMatchObject({ gross: 297_500, deducted: 119_000, open: 178_500 })
  await expect(draft(client, lines, { advanceIds: [advance] })).rejects.toThrow('schon verrechnet')
})

describe('money', () => {
  test('payments, a returned debit, and dunning in steps ten days apart (§§ 286, 288 BGB)', async () => {
    const client = testClient(w.db, address)
    const id = await draft(client, [line({})], { postage: false })
    await issue(id)
    expect(await w.call('practice.payInvoice', { id, date: today(), amount: 5_000 })).toMatchObject({ open: 6_900 })
    const { paymentId } = await w.call('practice.payInvoice', { id, date: today(), amount: 6_900, method: 'debit' })
    await w.call('practice.undoPayment', { paymentId, note: 'Lastschrift zurückgegeben' })
    expect((await invoice(id)).row.open).toBe(6_900)

    w.db.update('feeInvoices', id, { due: addDays(today(), -40) })
    const mine = async () => (await w.call('practice.dunning')).find((d: { clientId: number }) => d.clientId === client.id)
    expect(await mine()).toMatchObject({ level: 1, open: 6_900, interest: 0 })
    const { postIds } = await w.call('practice.dunClients', { clientIds: [client.id], until: addDays(today(), 10) })
    expect((await w.call('practice.postItem', { id: postIds[0] })).body).toContain('69,00')
    expect(await mine()).toBeUndefined()
    w.db.update('feeInvoices', id, { dunnedAt: addDays(today(), -11) })
    expect((await mine()).level).toBe(2)
    await w.call('practice.blockDunning', { id, blocked: true })
    expect((await mine()).blocked).toBe(true)
  })
  test('SEPA: only with creditor id and mandate; the file carries both', async () => {
    const client = testClient(w.db, { ...address, iban: 'DE02120300000000202051' })
    await expect(w.call('practice.saveClientFees', { clientId: client.id, payment: 'debit', mandateRef: '', mandateDate: null, termDays: null, email: '', format: 'pdf', reference: '', dunningBlocked: false, consumer: false })).rejects.toThrow('Mandat')
    await w.call('practice.saveClientFees', { clientId: client.id, payment: 'debit', mandateRef: 'M-77', mandateDate: '2025-01-15', termDays: 7, email: '', format: 'pdf', reference: '', dunningBlocked: false, consumer: false })
    const id = await draft(client, [line({})], { postage: false, payment: 'debit' })
    await expect(issue(id)).rejects.toThrow('Gläubiger-ID')
    const settings = await w.call('practice.feeSettings')
    await expect(w.call('practice.saveFeeSettings', { ...settings, creditorId: 'DE00ZZZ09999999999' })).rejects.toThrow('Gläubiger-ID')
    await w.call('practice.saveFeeSettings', { ...settings, creditorId: 'DE98ZZZ09999999999' })
    await issue(id)
    const { file } = await w.call('practice.collect', { ids: [id], date: addDays(today(), 10) })
    const xml = await (await w.fetch(file.slice(1))).text()
    for (const part of ['pain.008', 'DE98ZZZ09999999999', 'M-77', '119.00', 'DE02120300000000202051']) expect(xml).toContain(part)
    await expect(w.call('practice.collect', { ids: [id], date: addDays(today(), 10) })).rejects.toThrow('schon eingezogen')
  })
  test('the firm as its own client: invoices land in its books and payments come back', async () => {
    const own = testClient(w.db, { name: 'Testkanzlei', fiscalYearStart: `${year}-01-01` })
    await w.call('practice.saveFeeSettings', { ...(await w.call('practice.feeSettings')), ownClientId: own.id })
    const client = testClient(w.db, { ...address, name: 'Kunde GmbH' })
    const id = await draft(client, [line({})], { postage: false })
    await issue(id)
    const [item] = items(w.db, own.id, { kind: 'customer' })
    const { number } = (await invoice(id)).row
    expect(item).toMatchObject({ doc1: number, open: 11_900 })
    await w.call('ledger.post', { clientId: own.id, entries: [{ date: today(), amount: 11_900, side: 'S', account: '1200', contra: item!.account, doc1: number }] })
    expect(await w.call('practice.syncPayments')).toEqual({ found: 1 })
    expect((await invoice(id)).row.open).toBe(0)
    expect(await w.call('practice.syncPayments')).toEqual({ found: 0 })
  })
})

test('the figures of the firm agree with its invoices', async () => {
  const stats = await w.call('practice.firmStats', { year: Number(year) })
  const net = w.db.value<number>("SELECT SUM(net) FROM feeInvoices WHERE status = 'issued' AND kind <> 'advance'")!
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)
  expect(stats.net).toBe(net)
  expect(sum(stats.months)).toBe(net)
  expect(sum(stats.kinds.map((k: { value: number }) => k.value))).toBe(net)
  expect(sum(stats.clients.map((c: { net: number }) => c.net))).toBe(net)
  expect(sum(stats.people.map((p: { fees: number }) => p.fees))).toBe(net)
})
