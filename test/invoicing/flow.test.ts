import { beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import { addDays, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { allowed, loadUser } from '../../src/server/access.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { getDoc, saveDraft, zDoc } from '../../src/server/modules/invoicing/docs.ts'
import { finalize, pdfOf } from '../../src/server/modules/invoicing/finish.ts'
import { runDue } from '../../src/server/modules/invoicing/subscriptions.ts'
import { testClient, type World, world } from '../helpers.ts'
import { pdfPages } from './pdf.ts'

let w: World
let c: Client
let customer: number
const date = '2026-12-10'
const master = { street: 'Industriestraße 8', zip: '74523', city: 'Schwäbisch Hall', taxNumber: '84/081/50815', vatId: 'DE811128135', contact: 'Jonas Brandt', phone: '0791 5550210', email: 'buero@brandt.example', iban: 'DE02120300000000202051' }
const line = (name: string, quantity: number, unitPrice: number, more = {}) => ({ name, quantity, unit: 'H87', unitPrice, rate: 19, ...more })
const doc = (more = {}) => ({ date, partnerId: customer, deliveryDate: '2026-12-08', dueDate: '2026-12-24', lines: [line('Regal', 1, 100_000)], ...more })
const call = <T = any>(name: string, input = {}) => w.call<T>(`invoicing.${name}`, { clientId: c.id, ...input })
const make = async (more = {}, kind = 'invoice') => (await call('save', { kind, doc: doc(more) })).id as number
const finish = async (more = {}, kind = 'invoice') => {
  const id = await make(more, kind)
  return call('finalize', { id })
}
/** Finishes a draft made from another document, dated inside the test year. */
const complete = async (id: number, change: (draft: any) => object = () => ({})) => {
  const { doc: draft } = await call('get', { id })
  await call('save', { id, doc: { ...draft, date, dueDate: '2026-12-24', deliveryDate: draft.deliveryDate ?? date, ...change(draft) } })
  return call('finalize', { id })
}
const booked = (nr: string) => w.db.value<number>('SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = ? AND account = ?', [c.id, nr])

beforeEach(async () => {
  w = await world()
  c = testClient(w.db, master)
  customer = (await call('saveCustomer', { customer: { name: 'Hotel Adler KG', street: 'Marktplatz 11', zip: '74523', city: 'Schwäbisch Hall', email: 'einkauf@adler.example', termDays: 14 } })).id
})

describe('finishing an invoice', () => {
  test('numbers without gaps (§ 14 Abs. 4 Nr. 4 UStG), a deleted draft uses none, a new year starts again', async () => {
    expect((await finish()).number).toBe('RE-2026-0001')
    await call('remove', { id: await make() })
    expect((await finish()).number).toBe('RE-2026-0002')
    await w.call('clients.addYear', { clientId: c.id })
    expect((await finish({ date: '2027-01-02', dueDate: '2027-01-10' })).number).toBe('RE-2027-0001')
    expect((await finish()).number).toBe('RE-2026-0003')
    expect(await call('numberReport')).toEqual([{ circle: 'invoice', year: 2027, first: 'RE-2027-0001', last: 'RE-2027-0001', count: 1, missing: 0 }, { circle: 'invoice', year: 2026, first: 'RE-2026-0001', last: 'RE-2026-0003', count: 3, missing: 0 }])
  })
  test('books customer against revenue per rate, files the PDF with the entries', async () => {
    const { id, number } = await finish({ lines: [line('Regal', 1, 100_000), line('Buch', 2, 5000, { rate: 7 }), { type: 'text', name: 'Hinweis', quantity: 0, unit: 'H87', unitPrice: 0, rate: 19 }] })
    expect([booked('10000'), booked('8400'), booked('8300'), booked('1776'), booked('1771')]).toEqual([129_700, -100_000, -10_000, -19_000, -700])
    const { doc: saved, entries } = await call('get', { id })
    expect(entries).toHaveLength(2)
    expect(saved).toMatchObject({ status: 'final', number, net: 110_000, tax: 19_700, gross: 129_700 })
    const pdf = await w.fetch(`invoicing/${c.id}/${id}/pdf`)
    expect(pdf.headers.get('content-type')).toBe('application/pdf')
    expect(Buffer.from(await pdf.arrayBuffer()).toString('latin1')).toContain('factur-x.xml')
    expect(w.db.one('SELECT kind, status, number FROM documents WHERE id = ?', [saved.documentId])).toEqual({ kind: 'invoice_out', status: 'booked', number })
    expect(w.db.value('SELECT documentId FROM entries WHERE id = ?', [entries[0].id])).toBe(saved.documentId)
  })
  test('is final: no change, no second time, no delete', async () => {
    const { id } = await finish()
    await expect(call('save', { id, doc: doc() })).rejects.toThrow('nicht mehr ändern')
    await expect(call('finalize', { id })).rejects.toThrow('schon fertiggestellt')
    await expect(call('remove', { id })).rejects.toThrow('nicht löschen')
    expect(() => w.db.run('UPDATE salesDocs SET gross = 1 WHERE id = ?', [id])).toThrow('festgeschrieben')
    expect(() => w.db.run('DELETE FROM salesDocs WHERE id = ?', [id])).toThrow('festgeschrieben')
    expect(() => w.db.run('UPDATE salesLines SET name = ? WHERE docId = ?', ['anders', id])).toThrow('festgeschrieben')
    expect(() => w.db.run('DELETE FROM salesLines WHERE docId = ?', [id])).toThrow('festgeschrieben')
  })
  test('a draft saved while the PDF is made counts, also within the same millisecond', async () => {
    const id = await make()
    setSystemTime(new Date('2026-12-10T10:00:00.000Z'))
    try {
      saveDraft(w.db, c, zDoc.parse(doc()), { id }, null)
      const running = finalize(w.db, c, id, null)
      saveDraft(w.db, c, zDoc.parse(doc({ lines: [line('Regal', 2, 100_000)] })), { id }, null)
      expect((await running).gross).toBe(238_000)
    } finally {
      setSystemTime()
    }
    // Lines, sum and booking are of one version.
    expect([getDoc(w.db, c.id, id).lines[0]!.quantity, booked('10000')]).toEqual([2, 238_000])
  })
  test('two people, one draft: the older version is refused, also within the same millisecond', async () => {
    const { id, updatedAt } = await call('save', { kind: 'invoice', doc: doc() })
    const versions = [updatedAt]
    setSystemTime(new Date(updatedAt))
    try {
      for (let i = 0; i < 20; i++) versions.push((await call('save', { id, doc: doc(), updatedAt: versions.at(-1) })).updatedAt)
    } finally {
      setSystemTime()
    }
    expect(new Set(versions).size).toBe(21)
    await expect(call('save', { id, doc: doc({ title: 'Alt' }), updatedAt: versions.at(-2) })).rejects.toThrow('an anderer Stelle')
    expect((await call('get', { id })).doc.title).toBeNull()
  })
  test('a customer who moves while the PDF is made: PDF and stored address agree', async () => {
    const id = await make()
    const running = finalize(w.db, c, id, null)
    w.db.run("UPDATE partners SET street = 'Neue Gasse 2' WHERE id = ?", [customer])
    const done = await running
    expect(done.buyer.street).toBe('Neue Gasse 2')
    expect(done.number).toBe('RE-2026-0001')
    const [page] = await pdfPages((await pdfOf(w.db, c, id)).bytes)
    expect(page).toContain('Neue Gasse 2')
    expect(page).not.toContain('Marktplatz 11')
  })
  test('a down payment that comes in while the final invoice is made is taken off', async () => {
    const order = await finish({ lines: [line('Treppe', 1, 1_000_000)] }, 'order')
    const advance = await call('createFrom', { ids: [order.id], kind: 'advance', percent: 30 })
    const { number } = await complete(advance.id, () => ({ deliveryDate: null }))
    post(w.db, c.id, [{ date: '2026-12-10', amount: 119_000, side: 'S', account: '1200', contra: '10000', doc1: number }], { origin: 'bank' })
    const { id } = await call('createFrom', { ids: [order.id], kind: 'final' })
    const { doc: draft } = await call('get', { id })
    await call('save', { id, doc: { ...draft, date, dueDate: '2026-12-24', deliveryDate: date } })
    const running = finalize(w.db, c, id, null)
    post(w.db, c.id, [{ date: '2026-12-10', amount: 238_000, side: 'S', account: '1200', contra: '10000', doc1: number }], { origin: 'bank' })
    // Somebody opens the draft: that stores the new down payment.
    await call('get', { id })
    const done = await running
    expect([done.prepaid, done.advances[0]!.gross]).toEqual([357_000, 357_000])
    expect([booked('10000'), booked('1718'), booked('8400'), booked('1776')]).toEqual([833_000, 0, -1_000_000, -190_000])
  })
  test('is refused with a reason when the date of supply is missing; no number is used', async () => {
    const id = await make({ deliveryDate: null })
    await expect(call('finalize', { id })).rejects.toThrow('§ 14 Abs. 4 UStG')
    expect((await finish()).number).toBe('RE-2026-0001')
  })
  test('keeps the address of that day when the customer moves', async () => {
    const { id } = await finish()
    await call('saveCustomer', { id: customer, customer: { name: 'Hotel Adler GmbH', street: 'Neu 1', zip: '1', city: 'X' } })
    expect((await call('get', { id })).doc.buyer).toMatchObject({ name: 'Hotel Adler KG', street: 'Marktplatz 11' })
  })
  test('gross prices: the customer pays exactly the price', async () => {
    await finish({ grossPrices: true, lines: [line('Kissen', 3, 1999)] })
    expect([booked('10000'), booked('8400'), booked('1776')]).toEqual([5997, -5039, -958])
  })
})

describe('tax cases', () => {
  const abroad = async (country: string, vatId: string | null) => (await call('saveCustomer', { customer: { name: 'Moser', street: 'Ring 1', zip: '1010', city: 'Wien', country, vatId, email: 'a@moser.example' } })).id
  const code = (nr: string) => w.db.one('SELECT vatCode, vatBase FROM postings WHERE clientId = ? AND account = ?', [c.id, nr])
  test('supply within the EU: no tax, VAT number in the entry for the ZM', async () => {
    const partnerId = await abroad('AT', 'ATU12345675')
    const { id } = await finish({ partnerId, taxCase: 'eu' })
    expect(code('8125')).toEqual({ vatCode: 'EUL', vatBase: 100_000 })
    expect(w.db.value<string>('SELECT vatId FROM entries WHERE clientId = ?', [c.id])).toBe('ATU12345675')
    expect((await call('get', { id })).doc.tax).toBe(0)
  })
  test('§ 13b, export, service abroad and exempt hit their accounts and fields', async () => {
    await finish({ partnerId: await abroad('DE', 'DE136695976'), taxCase: 'reverse' })
    await finish({ partnerId: await abroad('CH', null), taxCase: 'export' })
    await finish({ partnerId: await abroad('CH', null), taxCase: 'abroad' })
    await finish({ partnerId: await abroad('AT', 'ATU12345675'), taxCase: 'euService' })
    await finish({ taxCase: 'exempt', exemptionReason: 'Heilbehandlung' })
    expect(['8337', '8120', '8338', '8336', '8100'].map((nr) => (code(nr) as { vatCode: string }).vatCode)).toEqual(['RC13BAUS', 'DRITT', 'NSTB', 'EUS', 'SF'])
  })
  test('One-Stop-Shop: net on the revenue account, foreign tax as a liability, country and rate in the entry', async () => {
    await finish({ partnerId: await abroad('AT', null), taxCase: 'oss', lines: [line('Stuhl', 1, 10_000, { rate: 20 })] })
    expect([booked('8320'), booked('1767')]).toEqual([-10_000, -2000])
    expect(w.db.one('SELECT country, vatRate FROM entries WHERE clientId = ? AND contra = ?', [c.id, '8320'])).toEqual({ country: 'AT', vatRate: 20 })
  })
  test('small business (§ 19): refuses tax', async () => {
    await call('saveSettings', { settings: { smallBusiness: true } })
    await expect(finish()).rejects.toThrow('§ 19')
    await finish({ taxCase: 'small' })
    expect(booked('8195')).toBe(-100_000)
  })
  test('foreign currency is booked in euros', async () => {
    await finish({ currency: 'USD', fxRate: 1.25 })
    expect(booked('10000')).toBe(95_200)
    expect(w.db.one('SELECT currency, fxAmount, fxRate FROM entries WHERE clientId = ?', [c.id])).toEqual({ currency: 'USD', fxAmount: 119_000, fxRate: 1.25 })
  })
})

describe('corrections', () => {
  test('cancellation takes back every booking and frees nothing', async () => {
    const { id } = await finish()
    const storno = await call('cancel', { id, date: '2026-12-12', reason: 'Falscher Kunde' })
    expect(storno.number).toBe('RK-2026-0001')
    expect([booked('10000'), booked('8400'), booked('1776')]).toEqual([0, 0, 0])
    const { doc: saved } = await call('get', { id: storno.id })
    expect(saved).toMatchObject({ kind: 'cancel', gross: -119_000, sourceId: id })
    expect((await call('get', { id })).doc.status).toBe('cancelled')
    await expect(call('cancel', { id, date: '2026-12-12' })).rejects.toThrow('schon storniert')
  })
  test('credit note lowers revenue and tax', async () => {
    const { id } = await finish()
    const credit = (await call('createFrom', { ids: [id], kind: 'credit' })).id
    expect((await complete(credit, () => ({ lines: [line('Kratzer am Regal', 1, 10_000)] }))).number).toBe('RK-2026-0001')
    expect([booked('10000'), booked('8400'), booked('1776')]).toEqual([107_100, -90_000, -17_100])
  })
})

describe('sales chain', () => {
  test('quote, order, two deliveries, one invoice for both', async () => {
    const quote = await finish({ lines: [line('Tisch', 4, 50_000), line('Montage', 2, 6000)] }, 'quote')
    expect(quote.number).toBe('AN-2026-0001')
    const order = await call('createFrom', { ids: [quote.id], kind: 'order' })
    await call('finalize', { id: order.id })
    expect((await call('get', { id: quote.id })).doc.status).toBe('accepted')
    const first = await call('createFrom', { ids: [order.id], kind: 'delivery' })
    await complete(first.id, (d) => ({ lines: [{ ...d.lines[0], quantity: 1 }] }))
    const second = await call('createFrom', { ids: [order.id], kind: 'delivery' })
    expect((await call('get', { id: second.id })).doc.lines.map((l: any) => l.quantity)).toEqual([3, 2])
    await call('finalize', { id: second.id })
    await expect(call('createFrom', { ids: [order.id], kind: 'delivery' })).rejects.toThrow('vollständig geliefert')
    const bill = await call('createFrom', { ids: [first.id, second.id], kind: 'invoice' })
    expect((await call('get', { id: bill.id })).doc.lines.map((l: any) => [l.type, l.quantity])).toEqual([['text', 1], ['item', 1], ['text', 1], ['item', 3], ['item', 2]])
    await complete(bill.id)
    expect(booked('8400')).toBe(-212_000)
    await expect(call('createFrom', { ids: [first.id], kind: 'invoice' })).rejects.toThrow('schon abgerechnet')
    expect((await call('get', { id: order.id })).doc.status).toBe('done')
  })
  test('partial invoice says so in its title', async () => {
    const order = await finish({ lines: [line('Tür', 10, 20_000)] }, 'order')
    const part = await call('createFrom', { ids: [order.id], kind: 'invoice' })
    await complete(part.id, (d) => ({ lines: [{ ...d.lines[0], quantity: 4 }] }))
    expect((await call('get', { id: part.id })).doc.title).toBe('Teilrechnung')
    const rest = await call('createFrom', { ids: [order.id], kind: 'invoice' })
    expect((await call('get', { id: rest.id })).doc.lines[0].quantity).toBe(6)
  })
  test('down payment and final invoice (§ 14 Abs. 5 Satz 2 UStG): tax with the payment (§ 13 Abs. 1 Nr. 1a Satz 4), then taken off', async () => {
    const order = await finish({ lines: [line('Treppe', 1, 1_000_000)] }, 'order')
    const advance = await call('createFrom', { ids: [order.id], kind: 'advance', percent: 30 })
    const { number } = await complete(advance.id, () => ({ deliveryDate: null }))
    expect([booked('10000'), booked('1593'), booked('1718'), booked('1776')]).toEqual([357_000, -357_000, 0, 0])
    post(w.db, c.id, [{ date: '2026-12-15', amount: 357_000, side: 'S', account: '1200', contra: '10000', doc1: number }], { origin: 'bank' })
    expect([booked('10000'), booked('1593'), booked('1718'), booked('1776')]).toEqual([0, 0, -300_000, -57_000])
    const final = await call('createFrom', { ids: [order.id], kind: 'final' })
    const { advances } = await call('get', { id: final.id })
    expect(advances[0]).toMatchObject({ gross: 357_000, open: 0, taxes: [{ rate: 19, basis: 300_000, amount: 57_000 }] })
    await complete(final.id, () => ({ date: '2026-12-20' }))
    expect([booked('10000'), booked('1593'), booked('1718'), booked('8400'), booked('1776')]).toEqual([833_000, 0, 0, -1_000_000, -190_000])
    await expect(call('cancel', { id: advance.id, date: '2026-12-21' })).rejects.toThrow('Schlussrechnung')
  })
})

describe('recurring invoices', () => {
  test('runs on its day, for the month, and moves on', async () => {
    await call('saveSubscription', { subscription: { name: 'Wartung', months: 1, nextDate: '2026-10-31', period: 'previous', mode: 'final', template: doc({ date: '2026-10-31', dueDate: '2026-11-14', lines: [line('Wartung {Zeitraum}', 1, 20_000)] }) } })
    expect(await runDue(w.db, '2026-11-30')).toBe(2)
    const rows = (await call('list')) as any[]
    expect(rows.map((r) => [r.date, r.dueDate, r.subject])).toEqual([['2026-11-30', '2026-12-14', 'Wartung November 2026'], ['2026-10-31', '2026-11-14', 'Wartung Oktober 2026']])
    expect((await call('subscriptions'))[0]).toMatchObject({ nextDate: '2026-12-31', net: 20_000 })
    expect(booked('8400')).toBe(-40_000)
    expect(await runDue(w.db, '2026-11-30')).toBe(0)
  })
  test('a run that cannot be finished stays as a draft with the reason', async () => {
    await call('saveSubscription', { subscription: { name: 'Miete', months: 3, nextDate: '2026-12-01', period: 'current', mode: 'send', template: doc() } })
    await runDue(w.db, '2026-12-01')
    expect((await call('subscriptions'))[0].lastError).toContain('Postausgang')
  })
})

describe('stock', () => {
  const supplier = () => w.call('ledger.savePartner', { clientId: c.id, partner: { kind: 'supplier', name: 'Holz Kocher' } }).then((r) => r.id)
  test('order below the minimum, goods receipt, delivery, moving average (§ 240 Abs. 4 HGB)', async () => {
    const supplierId = await supplier()
    const { id: articleId } = await call('saveArticle', { article: { name: 'Eichenplatte', price: 9000, cost: 4000, stock: true, minStock: 10, supplierId } })
    await call('addMove', { articleId, date: '2026-01-02', kind: 'opening', quantity: 4, cost: 4000 })
    const { ids } = await call('orderMissing')
    const order = (await call('get', { id: ids[0] })).doc
    expect(order).toMatchObject({ kind: 'purchase', partnerId: supplierId, lines: [{ quantity: 16, unitPrice: 4000 }] })
    await call('save', { id: ids[0], doc: { ...order, lines: [{ ...order.lines[0], unitPrice: 5000 }] } })
    await call('finalize', { id: ids[0] })
    const { receipts } = await call('get', { id: ids[0] })
    await call('receive', { id: ids[0], date: '2026-12-01', lines: [{ lineId: receipts[0].lineId, quantity: 16 }] })
    expect((await call('get', { id: ids[0] })).doc.status).toBe('done')
    // 4 at 40.00 and 16 at 50.00: 960.00 for 20 pieces
    expect((await call('stock'))[0]).toMatchObject({ quantity: 20, cost: 4800, value: 96_000 })
    await finish({ lines: [line('Eichenplatte', 5, 9000, { articleId })] })
    expect((await call('stock'))[0]).toMatchObject({ quantity: 15, value: 72_000 })
    await call('count', { date: today(), counts: [{ articleId, quantity: 14 }] })
    expect((await call('stock'))[0].quantity).toBe(14)
    expect((await w.fetch(`invoicing/${c.id}/inventory`)).headers.get('content-type')).toBe('application/pdf')
  })
  test('delivery note and its invoice move the goods once, a cancellation brings them back', async () => {
    const { id: articleId } = await call('saveArticle', { article: { name: 'Griff', price: 900, cost: 300, stock: true } })
    await call('addMove', { articleId, date: '2026-01-02', kind: 'opening', quantity: 50, cost: 300 })
    const order = await finish({ lines: [line('Griff', 10, 900, { articleId })] }, 'order')
    const delivery = await call('createFrom', { ids: [order.id], kind: 'delivery' })
    await call('finalize', { id: delivery.id })
    const bill = await call('createFrom', { ids: [order.id], kind: 'invoice' })
    await complete(bill.id)
    expect((await call('stock'))[0].quantity).toBe(40)
    const single = await finish({ lines: [line('Griff', 5, 900, { articleId })] })
    expect((await call('stock'))[0].quantity).toBe(35)
    await call('cancel', { id: single.id, date })
    expect((await call('stock'))[0].quantity).toBe(40)
  })
})

describe('lists, import, rights', () => {
  test('turnover by customer and article, credit notes count minus', async () => {
    const { id: articleId } = await call('saveArticle', { article: { name: 'Regal', price: 100_000, cost: 60_000 } })
    const { id } = await finish({ lines: [line('Regal', 2, 100_000, { articleId })] })
    const credit = (await call('createFrom', { ids: [id], kind: 'credit' })).id
    await complete(credit, () => ({ lines: [line('Regal', 1, 100_000, { articleId })] }))
    const range = { from: '2026-01-01', to: '2026-12-31' }
    expect(await call('turnover', { by: 'customer', ...range })).toMatchObject([{ label: 'Hotel Adler KG', net: 100_000, invoices: 1 }])
    expect(await call('turnover', { by: 'article', ...range })).toMatchObject([{ label: 'Regal', quantity: 1, net: 100_000, margin: 40_000 }])
  })
  test('CSV of customers and articles, Windows encoding, second run updates', async () => {
    const upload = async (kind: string, bytes: Uint8Array) => {
      const form = new FormData()
      form.append('file', new File([bytes as BlobPart], 'x.csv'))
      return (await w.fetch(`invoicing/${c.id}/import/${kind}`, { method: 'POST', body: form })).json() as any
    }
    const latin = Uint8Array.from('Kundennr.;Firma;Straße;PLZ;Ort;Farbe\r\n4711;Müller & Co;"Weg 1; Hof";70173;Stuttgart;rot\r\n4712;;x;1;y;\r\n', (ch) => ch.charCodeAt(0))
    const read = await upload('customers', latin)
    expect(read.ignored).toEqual(['Farbe'])
    expect(await call('runImport', { kind: 'customers', rows: read.rows })).toEqual({ created: 1, updated: 0, problems: [{ row: 3, text: 'Der Name fehlt.' }] })
    expect((await call('customers')).find((x: any) => x.customerNumber === '4711')).toMatchObject({ name: 'Müller & Co', street: 'Weg 1; Hof' })
    const items = await upload('articles', new TextEncoder().encode('Artikelnummer,Bezeichnung,Einheit,Preis,MwSt,Bestand\nA1,Holzöl,Ltr,"12,50",19,8\n'))
    expect(await call('runImport', { kind: 'articles', rows: items.rows })).toMatchObject({ created: 1 })
    expect((await call('articles'))[0]).toMatchObject({ number: 'A1', unit: 'LTR', price: 1250, stock: 1 })
    expect(await call('runImport', { kind: 'articles', rows: items.rows })).toMatchObject({ created: 0, updated: 1 })
    expect((await call('stock'))[0].quantity).toBe(8)
  })
  test('documents, customers and articles of another client are refused', async () => {
    const other = testClient(w.db)
    const { id } = await finish()
    const { id: articleId } = await call('saveArticle', { article: { name: 'Regal' } })
    const foreign = (name: string, input: object) => w.call(`invoicing.${name}`, { clientId: other.id, ...input })
    await expect(foreign('get', { id })).rejects.toThrow('gibt es nicht')
    await expect(foreign('cancel', { id, date })).rejects.toThrow('gibt es nicht')
    await expect(foreign('save', { doc: doc() })).rejects.toThrow('gibt es nicht')
    await expect(foreign('save', { doc: { ...doc(), partnerId: null, lines: [line('x', 1, 1, { articleId })] } })).rejects.toThrow('gibt es nicht')
    await expect(foreign('saveArticle', { id: articleId, article: { name: 'y' } })).rejects.toThrow('gibt es nicht')
    await expect(foreign('saveCustomer', { id: customer, customer: { name: 'y' } })).rejects.toThrow('gibt es nicht')
    expect((await w.fetch(`invoicing/${other.id}/${id}/pdf`)).status).toBe(404)
  })
  test('a client user with the right may write invoices, one without may not', async () => {
    const hash = await Bun.password.hash('x'.repeat(12), { algorithm: 'bcrypt', cost: 4 })
    const user = w.db.insert('users', { email: 'jonas@brandt.example', name: 'Jonas', kind: 'client', role: 'client', passwordHash: hash, createdAt: '2026-01-01' })
    w.db.insert('clientAccess', { userId: user, clientId: c.id, perms: JSON.stringify({ auftrag: 'read' }) })
    expect(allowed(w.db, loadUser(w.db, user)!, 'auftrag:write', c.id)).toBe(false)
    expect(allowed(w.db, loadUser(w.db, user)!, 'auftrag:read', c.id)).toBe(true)
  })
  test('state follows the open items', async () => {
    const { id, number } = await finish({ dueDate: addDays(today(), 5) })
    expect((await call('get', { id })).payment).toMatchObject({ state: 'open', open: 119_000 })
    post(w.db, c.id, [{ date: '2026-12-15', amount: 19_000, side: 'S', account: '1200', contra: '10000', doc1: number }], { origin: 'bank' })
    expect((await call('get', { id })).payment).toMatchObject({ state: 'partial', open: 100_000 })
    post(w.db, c.id, [{ date: '2026-12-16', amount: 100_000, side: 'S', account: '1200', contra: '10000', doc1: number }], { origin: 'bank' })
    expect((await call('get', { id })).payment).toMatchObject({ state: 'paid' })
  })
})
