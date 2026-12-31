import { afterAll, describe, expect, setSystemTime, test } from 'bun:test'
import { today } from '../../src/core/dates.ts'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { getClient } from '../../src/server/access.ts'
import { vatFindings } from '../../src/server/modules/closing/vatCheck.ts'
import { fiscalYears } from '../../src/server/modules/clients/index.ts'
import { bookInvoice } from '../../src/server/modules/invoicing/booking.ts'
import { getDoc, saveDraft, zDoc } from '../../src/server/modules/invoicing/docs.ts'
import { commitBatch, post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { currentClient, testClient, world } from '../helpers.ts'

const w = await world()
const { db } = w
afterAll(() => void setSystemTime())
const at = (day: string) => {
  setSystemTime(new Date(`${day}T09:00:00Z`))
  db.run("UPDATE sessions SET expiresAt = '2099-12-31T00:00:00Z'")
}
const german = { vatId: 'DE136695976', street: 'Hauptstr. 1', zip: '74523', city: 'Schwäbisch Hall', taxNumber: '2884081508157', taxOffice: '2884' }
const euro = (n: number) => Math.round(n * 100)
type Book = ReturnType<typeof open>
function open(more: object = {}, make = testClient) {
  const c = make(db, { ...german, ...more })
  const call = <T = any>(name: string, input = {}) => w.call<T>(name, { clientId: c.id, ...input })
  const customer = (country = 'FR') => {
    const id = savePartner(db, c, { kind: 'customer', name: `Kundin ${country}`, street: 'Rue 1', zip: '75001', city: 'Ort', country })
    return { id, account: db.value<string>('SELECT account FROM partners WHERE id = ?', [id])! }
  }
  return {
    c, call, customer,
    invoice: async (partnerId: number, price: number, doc: object, rate = 20) => call('invoicing.finalize', { id: (await call('invoicing.save', { kind: 'invoice', doc: { partnerId, dueDate: null, taxCase: 'oss', lines: [{ name: 'Lampe', quantity: 1, unit: 'H87', unitPrice: euro(price), rate }], ...doc } })).id }) as Promise<{ id: number; number: string }>,
    pay: (account: string, amount: number, date: string, doc1: string, more: Partial<EntryInput> = {}) => post(db, c.id, [{ date, amount: Math.abs(euro(amount)), side: amount > 0 ? 'S' : 'H', account: '1200', contra: account, doc1, ...more }], { userId: null, origin: 'bank' })[0]!,
    /** Assigns what is open on the account of a customer. */
    settle: async (account: string) => call('opos.clear', { account, ids: db.all<{ id: number }>("SELECT id FROM opItems WHERE clientId = ? AND account = ? AND state = 'live' AND rest <> 0", [c.id, account]).map((i) => i.id), date: today(), difference: 'open' }),
    sale: (date: string, amount: number, more: Partial<EntryInput> = {}) => post(db, c.id, [{ date, amount: Math.abs(euro(amount)), side: amount > 0 ? 'S' : 'H', account: '1200', contra: '8320', country: 'FR', vatRate: 20, ...more }])[0]!,
    quarter: (period: string, scheme = 'eu') => call('vat.oss', { period, scheme }),
    file: (period: string, date: string, scheme = 'eu') => call('vat.ossFiled', { period, scheme, date, reference: null }),
    booked: (...nrs: string[]) => nrs.map((nr) => db.value<number>('SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = ? AND account = ?', [c.id, nr])!),
    lock: () => { for (const b of db.all<{ id: number }>("SELECT id FROM batches WHERE clientId = ? AND status = 'open'", [c.id])) commitBatch(db, c.id, b.id) },
    kz45: async (period: string) => (await call('vat.period', { period })).figures.values['45'] ?? 0,
  }
}
const figures = (q: { net: number; tax: number; problems: unknown[] }) => [q.net, q.tax, q.problems.length]
const taxes = async (b: Book, ...periods: string[]) => Promise.all(periods.map(async (p) => (await b.quarter(p)).tax))

describe('the period a sale belongs to', () => {
  test('EU scheme: the delivery, not the invoice (§ 13 Abs. 1 Nr. 1 Buchst. g UStG)', async () => {
    at('2026-10-20')
    const b = open()
    const { id } = await b.invoice(b.customer().id, 100, { date: '2026-10-02', deliveryDate: '2026-09-28' })
    expect(await taxes(b, '2026-Q3', '2026-Q4')).toEqual([euro(20), 0])
    expect((await b.call('vat.ossBook', { period: '2026-Q3', scheme: 'eu' })).entries).toBe(0)
    // Invoice before the delivery, the other way round.
    await b.invoice(b.customer('AT').id, 200, { date: '2026-09-25', deliveryDate: '2026-10-05' })
    expect(await taxes(b, '2026-Q3', '2026-Q4')).toEqual([euro(20), euro(40)])
    await b.file('2026-Q3', '2026-10-15')
    // A credit note corrects the quarter of the delivery as well.
    const credit = await b.call('invoicing.createFrom', { ids: [id], kind: 'credit' })
    const { doc } = await b.call('invoicing.get', { id: credit.id })
    await b.call('invoicing.save', { id: credit.id, doc: { ...doc, date: '2026-10-18', lines: [{ ...doc.lines[0], unitPrice: euro(50) }] } })
    await b.call('invoicing.finalize', { id: credit.id })
    expect((await b.quarter('2026-Q4')).corrections).toMatchObject([{ period: '2026-Q3', country: 'FR', before: euro(20), after: euro(10) }])
    expect(b.booked('8320', '1767')).toEqual([-euro(250), -euro(50)])
  })
  test('Ist-Versteuerung: the money (Buchst. b stays), in its share', async () => {
    at('2026-10-20')
    const b = open({ vatMethod: 'ist' })
    const [marie, eva] = [b.customer(), b.customer('AT')]
    const { number } = await b.invoice(marie.id, 100, { date: '2026-09-28', deliveryDate: '2026-09-28' })
    expect(await taxes(b, '2026-Q3', '2026-Q4')).toEqual([0, 0])
    b.pay(marie.account, 120, '2026-10-05', number)
    expect(await taxes(b, '2026-Q3', '2026-Q4')).toEqual([0, euro(20)])
    const half = await b.invoice(eva.id, 100, { date: '2026-08-10', deliveryDate: '2026-08-10' })
    b.pay(eva.account, 60, '2026-08-20', half.number)
    b.pay(eva.account, 60, '2026-10-06', half.number)
    expect(await taxes(b, '2026-Q3', '2026-Q4')).toEqual([euro(10), euro(30)])
    // The invoices have booked their tax already.
    expect(b.booked('8320', '1767')).toEqual([-euro(200), -euro(40)])
    await b.file('2026-Q3', '2026-10-15')
    expect((await b.call('vat.ossBook', { period: '2026-Q4', scheme: 'eu' })).entries).toBe(0)
    expect(b.booked('8320', '1767')).toEqual([-euro(200), -euro(40)])
    // Cancelled: what was reported for the third quarter goes back there, the rest never comes.
    await b.call('invoicing.cancel', { id: half.id, date: '2026-10-19', reason: 'Zurückgeschickt' })
    const q4 = await b.quarter('2026-Q4')
    expect(q4).toMatchObject({ lines: [{ country: 'FR', tax: euro(20) }], corrections: [{ period: '2026-Q3', country: 'AT', before: euro(10), after: 0 }], tax: euro(10) })
  })
  test('Ist-Versteuerung: a sale from the cash register counts at once, a cash discount with its payment', async () => {
    at('2026-10-20')
    const b = open({ vatMethod: 'ist' })
    b.sale('2026-08-03', 120, { serviceDate: '2026-10-03' })
    expect(await taxes(b, '2026-Q3', '2026-Q4')).toEqual([euro(20), 0])
    const eva = b.customer('AT')
    const { number } = await b.invoice(eva.id, 1000, { date: '2026-09-28', deliveryDate: '2026-09-28', skontoDays: 14, skontoPercent: 2 })
    b.pay(eva.account, 1176, '2026-10-05', number, { discount: euro(24) })
    expect(figures(await b.quarter('2026-Q4'))).toEqual([euro(980), euro(196), 0])
    await b.call('vat.ossBook', { period: '2026-Q4', scheme: 'eu' })
    expect(b.booked('1767')).toEqual([-euro(196)])
  })
  test('import scheme: the day the payment is accepted (Buchst. h, Abschnitt 13.8 UStAE); an invoice to be paid later says so', async () => {
    at('2026-02-10')
    const b = open()
    const issues = async (more: object) => {
      const { id } = await b.call('invoicing.save', { kind: 'invoice', doc: { date: '2026-01-30', partnerId: b.customer().id, deliveryDate: '2026-02-04', dueDate: null, taxCase: 'ioss', lines: [{ name: 'Hülle', quantity: 1, unit: 'H87', unitPrice: euro(50), rate: 20 }], ...more } })
      return { id, found: (await b.call('invoicing.issues', { id })).filter((i: { path: string }) => i.path === 'date') }
    }
    expect((await issues({})).found).toMatchObject([{ level: 'warning', message: expect.stringContaining('Zahlung') }])
    const card = await issues({ paymentMeans: 'card' })
    expect(card.found).toEqual([])
    // A delivery in February does not move a payment accepted in January.
    await b.call('invoicing.finalize', { id: card.id })
    expect([(await b.quarter('2026-01', 'import')).tax, (await b.quarter('2026-02', 'import')).tax]).toEqual([euro(10), 0])
  })
})

describe('from 2027 the money no longer counts (§ 13 Abs. 1 Nr. 1 Buchst. f und g UStG as amended by the JStG 2026)', () => {
  test('Ist-Versteuerung: a sale delivered in 2027 counts with the delivery, one delivered before still with the money', async () => {
    at('2027-07-10')
    const b = open({ vatMethod: 'ist' }, currentClient)
    const [marie, eva] = [b.customer(), b.customer('AT')]
    const old = await b.invoice(marie.id, 100, { date: '2026-12-10', deliveryDate: '2026-12-10' })
    b.pay(marie.account, 120, '2027-04-05', old.number)
    const late = await b.invoice(eva.id, 1000, { date: '2027-01-10', deliveryDate: '2027-01-10' })
    expect(await taxes(b, '2026-Q4', '2027-Q1', '2027-Q2')).toEqual([0, euro(200), euro(20)])
    b.pay(eva.account, 1200, '2027-04-05', late.number)
    expect(await taxes(b, '2026-Q4', '2027-Q1', '2027-Q2')).toEqual([0, euro(200), euro(20)])
    expect(b.booked('8320', '1767')).toEqual([-euro(1100), -euro(220)])
    await b.file('2027-Q1', '2027-04-20')
    expect(b.booked('8320', '1767')).toEqual([-euro(1100), -euro(220)])
  })
  test('money that came in 2026 has made its tax due then; the delivery brings the rest', async () => {
    at('2027-07-10')
    const b = open({ vatMethod: 'ist' }, currentClient)
    const marie = b.customer()
    const { number } = await b.invoice(marie.id, 1000, { date: '2026-12-15', deliveryDate: '2027-01-10' })
    b.pay(marie.account, 360, '2026-12-20', number)
    expect(await taxes(b, '2026-Q4', '2027-Q1', '2027-Q2')).toEqual([euro(60), euro(140), 0])
    b.pay(marie.account, 840, '2027-04-05', number)
    expect(await taxes(b, '2026-Q4', '2027-Q1', '2027-Q2')).toEqual([euro(60), euro(140), 0])
  })
  test('a sale from the cash register counts with the delivery, the import scheme with the payment as before', async () => {
    at('2027-07-10')
    const b = open({ vatMethod: 'ist' }, currentClient)
    b.sale('2027-03-30', 120, { serviceDate: '2027-04-02' })
    b.sale('2027-03-30', 60, { serviceDate: '2027-04-02', taxKey: '51' })
    expect(await taxes(b, '2027-Q1', '2027-Q2')).toEqual([0, euro(20)])
    expect((await b.quarter('2027-03', 'import')).tax).toBe(euro(10))
  })
})

describe('down payment invoices', () => {
  const lines = [{ name: 'Lampe', quantity: 1, unit: 'H87', unitPrice: euro(1000), rate: 20 }]
  const order = async (b: Book, partnerId: number, taxCase = 'oss') => {
    const { id } = await b.call('invoicing.save', { kind: 'order', doc: { partnerId, date: '2026-07-20', dueDate: null, taxCase, lines } })
    await b.call('invoicing.finalize', { id })
    return id as number
  }
  const words = 'keine Abschlagsrechnung, sondern eine Rechnung über den ganzen Preis'
  test('refused, with what to do instead: neither § 13 UStG nor the directive says for sure when the tax on them arises', async () => {
    at('2026-10-20')
    const b = open()
    const marie = b.customer()
    for (const taxCase of ['oss', 'ioss']) {
      await expect(b.call('invoicing.createFrom', { ids: [await order(b, marie.id, taxCase)], kind: 'advance', percent: 30 })).rejects.toThrow(words)
      // A draft of before.
      const id = saveDraft(db, getClient(db, b.c.id), zDoc.parse({ partnerId: marie.id, date: '2026-08-01', dueDate: null, taxCase, lines }), { kind: 'advance' }, null)
      expect((await b.call('invoicing.issues', { id })).filter((i: { path: string; level: string }) => i.path === 'taxCase' && i.level === 'error')).toMatchObject([{ message: expect.stringContaining(words) }])
      await expect(b.call('invoicing.finalize', { id })).rejects.toThrow(words)
    }
  })

  /** 1,000 net, 30 % on an invoice of an older version and paid on 10 August, the goods delivered on 5 October. */
  async function before(more: object) {
    at('2026-10-20')
    const b = open(more)
    const marie = b.customer()
    const orderId = await order(b, marie.id)
    const client = getClient(db, b.c.id)
    const id = saveDraft(db, client, zDoc.parse({ partnerId: marie.id, date: '2026-08-01', dueDate: null, taxCase: 'oss', lines: [{ ...lines[0], unitPrice: euro(300) }] }), { kind: 'advance', orderId, sourceId: orderId }, null)
    const number = `RE-ALT-${b.c.id}`
    db.update('salesDocs', id, { number, status: 'final', buyer: JSON.stringify(getDoc(db, client.id, id).buyer), entryIds: JSON.stringify(bookInvoice(db, client, getDoc(db, client.id, id), number, null, null)) })
    b.pay(marie.account, 360, '2026-08-10', number)
    const final = await b.call('invoicing.createFrom', { ids: [orderId], kind: 'final' })
    const { doc } = await b.call('invoicing.get', { id: final.id })
    await b.call('invoicing.save', { id: final.id, doc: { ...doc, date: '2026-10-05', deliveryDate: '2026-10-05' } })
    const named = async () => (await b.call('vat.ossAdvances')).map((r: Record<string, unknown>) => [r.number, r.day, r.amount, r.belongs, r.counted])
    const early = await named()
    const { number: finalNumber } = await b.call('invoicing.finalize', { id: final.id })
    b.pay(marie.account, 840, '2026-10-10', finalNumber)
    return { b, id, number, finalId: final.id as number, orderId, marie, named, early }
  }
  const euer = { legalForm: 'einzelunternehmen', profitMethod: 'euer' }
  // [client, named while the final invoice is missing, named with it, tax of Q3 and Q4 by the law]
  test.each([
    ['balance sheet, Soll', { vatMethod: 'soll' }, null, null, [0, 200]],
    ['balance sheet, Ist', { vatMethod: 'ist' }, ['2026-Q3', null], ['2026-Q3', '2026-Q4'], [60, 140]],
    ['cash basis, Soll', { ...euer, vatMethod: 'soll' }, null, null, [0, 200]],
    ['cash basis, Ist', { ...euer, vatMethod: 'ist' }, null, null, [60, 140]],
  ] as const)('one of before, %s: named when it stands in the wrong quarter; replaced as the page says, all is right', async (_, more, open, done, right) => {
    const { b, id, number, finalId, orderId, marie, named, early } = await before(more)
    const row = (r: readonly [string | null, string | null] | null) => (r ? [[number, '2026-08-10', euro(360), ...r]] : [])
    expect(early).toEqual(row(open))
    expect(await named()).toEqual(row(done))
    if (!done) expect(await taxes(b, '2026-Q3', '2026-Q4')).toEqual(right.map(euro))
    await b.call('invoicing.cancel', { id: finalId, date: '2026-10-20' })
    await b.call('invoicing.cancel', { id, date: '2026-10-20' })
    const whole = await b.call('invoicing.createFrom', { ids: [orderId], kind: 'invoice' })
    const { doc } = await b.call('invoicing.get', { id: whole.id })
    await b.call('invoicing.save', { id: whole.id, doc: { ...doc, date: '2026-10-20', deliveryDate: '2026-10-05' } })
    await b.call('invoicing.finalize', { id: whole.id })
    await b.settle(marie.account)
    expect(await named()).toEqual([])
    expect(await taxes(b, '2026-Q3', '2026-Q4')).toEqual(right.map(euro))
    expect((await b.quarter('2026-Q3')).problems.concat((await b.quarter('2026-Q4')).problems)).toEqual([])
  })
  test('one of before on a cash basis with Soll: country and rate come from it, the foreign tax leaves the revenue once', async () => {
    const { b } = await before({ ...euer, vatMethod: 'soll' })
    expect(await b.quarter('2026-Q3')).toMatchObject({ lines: [], problems: [] })
    at('2027-01-10')
    await b.file('2026-Q4', '2027-01-10')
    expect(await b.quarter('2026-Q4')).toMatchObject({ lines: [{ country: 'FR', rate: 20, net: euro(1000), tax: euro(200) }], state: 'filed' })
    expect(b.booked('8320', '1767')).toEqual([-euro(1000), -euro(200)])
  })
})

describe('cash discount (§ 17 Abs. 1 UStG)', () => {
  test('country, rate and quarter come from the invoice, also when the payment is locked', async () => {
    at('2026-10-05')
    const b = open()
    const marie = b.customer()
    const { number } = await b.invoice(marie.id, 1000, { date: '2026-08-10', deliveryDate: '2026-08-10', skontoDays: 14, skontoPercent: 2 })
    b.pay(marie.account, 1176, '2026-08-15', number, { discount: euro(24) })
    b.lock()
    expect(figures(await b.quarter('2026-Q3'))).toEqual([euro(980), euro(196), 0])
    expect(await b.kz45('2026-08')).toBe(euro(980))
    await b.file('2026-Q3', '2026-10-05')
    expect(b.booked('8320', '1767', '8730')).toEqual([-euro(1000), -euro(196), euro(20)])
    expect(vatFindings(db, getClient(db, b.c.id), fiscalYears(db, b.c.id).at(-1)!)).toEqual([])
  })
  test('paid in the next quarter: the reported one is corrected', async () => {
    at('2026-10-05')
    const b = open()
    const marie = b.customer()
    const { number } = await b.invoice(marie.id, 1000, { date: '2026-09-28', deliveryDate: '2026-09-28', skontoDays: 14, skontoPercent: 2 })
    await b.file('2026-Q3', '2026-10-05')
    b.pay(marie.account, 1176, '2026-10-05', number, { discount: euro(24) })
    expect(await b.quarter('2026-Q4')).toMatchObject({ lines: [], problems: [], corrections: [{ period: '2026-Q3', before: euro(200), after: euro(196) }] })
  })
  test('one payment for invoices to two countries', async () => {
    at('2026-10-05')
    const b = open()
    const marie = b.customer()
    const one = await b.invoice(marie.id, 1000, { date: '2026-08-10', deliveryDate: '2026-08-10' })
    db.run("UPDATE partners SET country = 'HU' WHERE id = ?", [marie.id])
    const two = await b.invoice(marie.id, 1000, { date: '2026-08-11', deliveryDate: '2026-08-11' }, 27)
    b.pay(marie.account, 2420.6, '2026-08-15', '', { discount: euro(49.4), text: `${one.number} ${two.number}` })
    const q = await b.quarter('2026-Q3')
    expect(q.problems).toEqual([])
    // 24.00 of 1,200 and 25.40 of 1,270.
    expect(q.lines).toMatchObject([{ country: 'FR', net: euro(980), tax: euro(196) }, { country: 'HU', net: euro(980), tax: euro(264.6) }])
  })
})

test('goods sent back without the day of the sale: the page asks for it (§ 18k Abs. 4 UStG)', async () => {
  at('2026-02-10')
  const b = open()
  await b.call('vat.saveOss', { scheme: 'import', registration: { number: 'IM2760000001', from: '2026-01-01', until: null, intermediary: null } })
  const sale = (date: string, amount: number, more = {}) => b.sale(date, amount, { taxKey: '51', ...more })
  sale('2026-01-12', 120)
  await b.file('2026-01', '2026-02-10', 'import')
  at('2026-03-05')
  sale('2026-02-03', 240)
  const back = sale('2026-02-10', -60)
  expect(await b.quarter('2026-02', 'import')).toMatchObject({ lines: [{ net: euro(150), tax: euro(30) }], corrections: [], undated: [{ entryId: back, gross: -euro(60) }] })
  db.update('entries', back, { serviceDate: '2026-01-12' })
  expect(await b.quarter('2026-02', 'import')).toMatchObject({ lines: [{ net: euro(200), tax: euro(40) }], corrections: [{ period: '2026-01', before: euro(20), after: euro(10) }], undated: [] })
})

describe('invoices up to version 0.4.0, which took the net amount for the price with tax', () => {
  /** What 0.4.0 left behind: tax booked beside the revenue, and a sixth too little reported. */
  async function old() {
    at('2026-07-05')
    const b = open({}, currentClient)
    let doc = 900_000 + b.c.id * 10
    const invoice = (country: string, date: string, net: number) => {
      const [origin, doc1] = [`invoice:${++doc}`, `RE-${date}`]
      return post(db, b.c.id, [
        { date, amount: euro(net), side: 'S', account: '10000', contra: '8320', country, vatRate: 20, doc1, origin },
        { date, amount: euro(net * 0.2), side: 'S', account: '10000', contra: '1767', country, vatRate: 20, doc1, origin },
      ])
    }
    const filedMonth = (period: string, kz45: number) => db.insert('vatReturns', { clientId: b.c.id, kind: 'ustva', period, figures: JSON.stringify({ 45: euro(kz45) }), options: '{}', payable: 0, corrected: 0, status: 'filed', filedAt: '2026-07-06', createdAt: '2026-07-06T09:00:00Z' })
    invoice('FR', '2026-04-10', 100)
    const cancelled = invoice('AT', '2026-05-10', 100)
    invoice('FR', '2026-06-10', 200)
    b.sale('2026-05-20', 120)
    const line = (country: string, net: number, tax: number) => ({ country, rate: 20, service: false, net: euro(net), tax: euro(tax) })
    db.insert('vatReturns', { clientId: b.c.id, kind: 'oss', period: '2026-Q2', figures: JSON.stringify({ lines: [line('AT', 83.33, 16.67), line('FR', 350, 70)], corrections: [] }), options: '{}', payable: euro(86.67), corrected: 0, status: 'filed', filedAt: '2026-07-20', createdAt: '2026-07-20T09:00:00Z' })
    post(db, b.c.id, [{ date: '2026-06-30', amount: euro(86.67), side: 'S', account: '8320', contra: '1767', taxKey: '40', origin: 'oss:2026-Q2:8320' }], { userId: null, origin: 'vat' })
    filedMonth('2026-04', 83)
    filedMonth('2026-05', 183)
    filedMonth('2026-06', 166)
    return { b, invoice, cancelled }
  }
  test('the page names every invoice, how much was reported, what is right and where it is made up for', async () => {
    const { b } = await old()
    at('2026-10-06')
    const { rows, next, due, short } = await b.call('vat.ossOld')
    expect(rows).toMatchObject([
      { doc1: 'RE-2026-04-10', country: 'FR', period: '2026-Q2', reported: euro(16.67), right: euro(20) },
      { doc1: 'RE-2026-05-10', country: 'AT', reported: euro(16.67), right: euro(20) },
      { doc1: 'RE-2026-06-10', country: 'FR', reported: euro(33.33), right: euro(40) },
    ])
    expect({ next, due, short }).toEqual({ next: '2026-Q3', due: '2026-10-31', short: euro(13.33) })
    expect(await b.quarter('2026-Q3')).toMatchObject({ corrections: [{ period: '2026-Q2', country: 'AT', before: euro(16.67), after: euro(20) }, { period: '2026-Q2', country: 'FR', before: euro(70), after: euro(80) }] })
    // The list of the whole firm says so on the return that corrects it.
    const inFirm = async (month: string) => (await b.call('vat.firmMonth', { month })).filter((r: { clientId: number; kind: string }) => r.clientId === b.c.id && r.kind === 'oss')
    expect(await inFirm('2026-09')).toMatchObject([{ period: '2026-Q3', state: 'ready', short: euro(13.33) }])
    await b.file('2026-Q3', '2026-10-06')
    expect(await b.call('vat.ossOld')).toMatchObject({ rows: [], short: 0 })
    expect((await b.quarter('2026-Q2')).state).toBe('filed')
    expect(b.booked('8320', '1767')).toEqual([-euro(500), -euro(100)])
  })
  test('one that was cancelled since is no longer owed; what is filed from now on is right and not named', async () => {
    const { b, invoice, cancelled } = await old()
    at('2026-10-06')
    for (const id of cancelled) await b.call('ledger.reverse', { id, date: '2026-07-15' })
    invoice('FR', '2026-07-10', 100)
    expect((await b.call('vat.ossOld')).rows.map((r: { doc1: string }) => r.doc1)).toEqual(['RE-2026-04-10', 'RE-2026-06-10'])
    expect(await b.quarter('2026-Q3')).toMatchObject({ tax: euro(20 + 10 - 16.67), corrections: [{ country: 'AT', before: euro(16.67), after: 0 }, { country: 'FR', before: euro(70), after: euro(80) }] })
    await b.file('2026-Q3', '2026-10-06')
    expect((await b.call('vat.ossOld')).rows).toEqual([])
  })
  test('Kz 45: filed months keep their figure and state, the others and the annual return hold the right one, the comparison shows the difference', async () => {
    const { b, invoice } = await old()
    at('2026-10-06')
    invoice('FR', '2026-08-10', 300)
    const states = (await b.call('vat.year', { year: 2026 })).periods
    expect(['2026-04', '2026-05', '2026-06'].map((p) => states.find((s: { period: string }) => s.period === p).state)).toEqual(['filed', 'filed', 'filed'])
    expect([await b.kz45('2026-04'), await b.kz45('2026-05'), await b.kz45('2026-06'), await b.kz45('2026-08')]).toEqual([euro(83), euro(183), euro(166), euro(300)])
    const behind = async (period: string) => (await b.call('vat.entries', { period, kz: '45' })).reduce((t: number, e: { amount: number }) => t + e.amount, 0)
    expect([await behind('2026-06'), await behind('2026-08')]).toEqual([euro(166.67), euro(300)])
    const annual = await b.call('vat.annual', { year: 2026 })
    expect(annual.rows.find((r: { kz: string }) => r.kz === '214')?.value).toBe(euro(800))
    expect(annual.compare.find((r: { kz: string }) => r.kz === '45')).toMatchObject({ declared: euro(432), books: euro(800), difference: euro(368), old: euro(68) })
    expect(annual.accounts.find((a: { account: string }) => a.account === '8320')).toMatchObject({ base: euro(800) })
  })
  test('a month filed with the right figure keeps that one', async () => {
    const { b, invoice } = await old()
    at('2026-10-06')
    invoice('FR', '2026-08-10', 300)
    db.insert('vatReturns', { clientId: b.c.id, kind: 'ustva', period: '2026-08', figures: JSON.stringify({ 45: euro(300) }), options: '{}', payable: 0, corrected: 0, status: 'filed', filedAt: '2026-09-06', createdAt: '2026-09-06T09:00:00Z' })
    expect([await b.kz45('2026-08'), (await b.call('vat.year', { year: 2026 })).periods.find((s: { period: string }) => s.period === '2026-08').state]).toEqual([euro(300), 'filed'])
  })
})
