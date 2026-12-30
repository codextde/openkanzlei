import { beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { validate } from '../../src/core/einvoice/validate.ts'
import { testClient, type World, world } from '../helpers.ts'
import { signIn, staffMember } from '../hr/helpers.ts'
import { pdfPages } from './pdf.ts'

let w: World
let c: Client
let customer: number
let consulting: number
let travel: number
let lena: number
let jan: number
let project: number
const master = { street: 'Industriestraße 8', zip: '74523', city: 'Schwäbisch Hall', taxNumber: '84/081/50815', vatId: 'DE811128135', contact: 'Jonas Brandt', phone: '0791 5550210', email: 'buero@brandt.example', iban: 'DE02120300000000202051' }
const call = <T = any>(name: string, input = {}, clientId = c.id) => w.call<T>(`invoicing.${name}`, { clientId, ...input })
const article = async (name: string, price: number, more = {}) => (await call('saveArticle', { article: { name, kind: 'service', unit: 'HUR', price, ...more } })).id as number
const time = async (date: string, workerId: number, articleId: number | null, minutes: number, more = {}) => (await call('saveWorkTime', { projectId: project, date, workerId, articleId, minutes, ...more })).id as number
const expense = async (date: string, text: string, amount: number, more = {}) => (await call('saveProjectExpense', { projectId: project, date, text, amount, ...more })).id as number
const bill = async (more = {}) => (await call('billProjects', { projectIds: [project], until: '2026-12-05', date: '2026-12-06', ...more })).ids[0] as number
const linesOf = async (id: number) => (await call('get', { id })).doc.lines as any[]
const open = async (until = '2026-12-31') => (await call('unbilled', { until })) as any[]
const booked = (nr: string) => w.db.value<number>('SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = ? AND account = ?', [c.id, nr])

beforeEach(async () => {
  w = await world()
  c = testClient(w.db, master)
  customer = (await call('saveCustomer', { customer: { name: 'Hotel Adler KG', street: 'Marktplatz 11', zip: '74523', city: 'Schwäbisch Hall', email: 'einkauf@adler.example', termDays: 14 } })).id
  consulting = await article('Beratung', 12_000)
  travel = await article('Fahrzeit', 6000)
  lena = (await call('saveWorker', { name: 'Lena Hoff' })).id
  jan = (await call('saveWorker', { name: 'Jan Roth', rate: 9000 })).id
  project = (await call('saveProject', { project: { name: 'Umbau Empfang', partnerId: customer }, rates: [{ workerId: lena, articleId: null, price: 13_000 }, { workerId: null, articleId: travel, price: 5000 }] })).id
})
/** 2:15 h at 130, 1:00 h at 90, 0:30 h at 50, one hour not billed, 48.20 for a ticket, and an hour after the cut-off. */
const work = async () => {
  await time('2026-12-01', lena, consulting, 90, { text: 'Aufmaß vor Ort' })
  await time('2026-12-02', lena, consulting, 45, { text: 'Entwurf' })
  await time('2026-12-02', jan, consulting, 60)
  await time('2026-12-03', jan, travel, 30)
  await time('2026-12-03', lena, consulting, 60, { billable: false, text: 'Nacharbeit' })
  await expense('2026-12-04', 'Bahnfahrt Stuttgart', 4820)
  await time('2026-12-10', lena, consulting, 60)
}

describe('rates', () => {
  test('the closest one counts: person and activity, person, activity, project, then the general ones', async () => {
    const rate = (workerId: number, articleId: number | null) => time('2026-12-01', workerId, articleId, 60).then((id) => w.db.value<number>('SELECT rate FROM salesTimes WHERE id = ?', [id]))
    expect([await rate(lena, consulting), await rate(lena, travel), await rate(jan, travel), await rate(jan, consulting)]).toEqual([13_000, 13_000, 5000, 9000])
    const all = [{ workerId: lena, articleId: null, price: 13_000 }, { workerId: lena, articleId: travel, price: 4000 }]
    await call('saveProject', { id: project, project: { name: 'Umbau Empfang', partnerId: customer, rate: 11_000 }, rates: all })
    expect([await rate(lena, travel), await rate(lena, consulting), await rate(jan, consulting), await rate(jan, null)]).toEqual([4000, 13_000, 11_000, 11_000])
    await call('saveProject', { id: project, project: { name: 'Umbau Empfang', partnerId: customer }, rates: [] })
    expect([await rate(jan, travel), await rate(lena, travel), await rate(lena, null)]).toEqual([9000, 6000, null])
  })
  test('the price list of the customer counts for the price of the activity', async () => {
    const list = (await call('savePriceList', { name: 'Stammkunden', discountPercent: 10 })).id
    await call('saveCustomer', { id: customer, customer: { name: 'Hotel Adler KG', priceListId: list } })
    await call('saveProject', { id: project, project: { name: 'Umbau Empfang', partnerId: customer }, rates: [] })
    await time('2026-12-01', lena, consulting, 60)
    expect((await open())[0].value).toBe(10_800)
  })
  test('new rates count for new times, on request for the open ones too, never for billed ones', async () => {
    await time('2026-12-01', lena, consulting, 60)
    await bill()
    await time('2026-12-02', lena, consulting, 60)
    const change = { id: project, project: { name: 'Umbau Empfang', partnerId: customer, rate: 20_000 }, rates: [] }
    await call('saveProject', change)
    expect((await open())[0].value).toBe(13_000)
    await call('saveProject', { ...change, reprice: true })
    expect((await open())[0].value).toBe(20_000)
    expect(w.db.all('SELECT rate FROM salesTimes ORDER BY date')).toEqual([{ rate: 13_000 }, { rate: 20_000 }])
  })
})

describe('from times to an invoice', () => {
  test('open list: hours, value and expenses per project, up to the day', async () => {
    await work()
    expect(await open()).toMatchObject([{ id: project, name: 'Umbau Empfang', customer: 'Hotel Adler KG', minutes: 285, value: 53_750, expenses: 4820, first: '2026-12-01', last: '2026-12-10', unpriced: 0 }])
    // 2.25 x 130.00 + 90.00 + 0.5 x 50.00 = 407.50
    expect((await open('2026-12-05'))[0]).toMatchObject({ minutes: 225, value: 40_750 })
  })
  test('grouped by activity: one line per rate, expenses below, service period, tax of the activity', async () => {
    await work()
    const { doc } = await call('get', { id: await bill() })
    expect(doc.lines.map((l: any) => [l.name, l.quantity, l.unit, l.unitPrice, l.net])).toEqual([
      ['Beratung', 2.25, 'HUR', 13_000, 29_250], ['Beratung', 1, 'HUR', 9000, 9000], ['Fahrzeit', 0.5, 'HUR', 5000, 2500], ['Bahnfahrt Stuttgart', 1, 'LS', 4820, 4820],
    ])
    // 455.70 net, 19 % = 86.583
    expect(doc).toMatchObject({ kind: 'invoice', status: 'draft', partnerId: customer, date: '2026-12-06', dueDate: '2026-12-20', periodStart: '2026-12-01', periodEnd: '2026-12-04', deliveryDate: null, net: 45_570, tax: 8658, gross: 54_228 })
  })
  test('grouped by person, or every time on its own', async () => {
    await work()
    const id = await bill({ group: 'worker' })
    expect((await linesOf(id)).map((l) => l.name)).toEqual(['Beratung, Lena Hoff', 'Beratung, Jan Roth', 'Fahrzeit, Jan Roth', 'Bahnfahrt Stuttgart'])
    await call('remove', { id })
    const single = await linesOf(await bill({ group: 'single' }))
    expect(single.map((l) => [l.name, l.details, l.quantity])).toEqual([
      ['Beratung', '01.12.2026, Lena Hoff: Aufmaß vor Ort', 1.5], ['Beratung', '02.12.2026, Lena Hoff: Entwurf', 0.75], ['Beratung', '02.12.2026, Jan Roth', 1], ['Fahrzeit', '03.12.2026, Jan Roth', 0.5], ['Bahnfahrt Stuttgart', '04.12.2026', 1],
    ])
  })
  test('three times of twenty minutes are one hour', async () => {
    for (const day of ['01', '02', '03']) await time(`2026-12-${day}`, lena, consulting, 20)
    expect((await linesOf(await bill())).map((l) => [l.quantity, l.net])).toEqual([[1, 13_000]])
  })
  test('several projects: one invoice per customer', async () => {
    await work()
    const second = (await call('saveProject', { project: { name: 'Wartung', partnerId: customer, rate: 10_000 } })).id
    await call('saveWorkTime', { projectId: second, date: '2026-12-02', workerId: jan, articleId: null, minutes: 60 })
    expect((await linesOf(await bill({ projectIds: [project, second] }))).map((l) => [l.type, l.name])).toEqual([['text', 'Umbau Empfang'], ['item', 'Beratung'], ['item', 'Beratung'], ['item', 'Fahrzeit'], ['item', 'Bahnfahrt Stuttgart'], ['text', 'Wartung'], ['item', 'Arbeitszeit']])
    const other = (await call('saveCustomer', { customer: { name: 'Moser' } })).id
    const third = (await call('saveProject', { project: { name: 'Anderer', partnerId: other, rate: 10_000 } })).id
    await call('saveWorkTime', { projectId: third, date: '2026-12-02', workerId: jan, articleId: null, minutes: 60 })
    await time('2026-12-04', jan, consulting, 60)
    const { ids } = await call('billProjects', { projectIds: [project, third], until: '2026-12-05' })
    expect(await Promise.all(ids.map(async (id: number) => (await call('get', { id })).doc))).toMatchObject([{ partnerId: customer, net: 9000 }, { partnerId: other, net: 10_000 }])
  })
  test('billed only once; the draft gives them back, so does the cancellation', async () => {
    await work()
    const draft = await bill()
    expect((await open('2026-12-05'))).toEqual([])
    await expect(bill()).rejects.toThrow('nichts offen')
    const [first] = w.db.all<{ id: number }>('SELECT id FROM salesTimes ORDER BY id')
    await expect(call('saveWorkTime', { id: first!.id, projectId: project, date: '2026-12-01', workerId: lena, articleId: consulting, minutes: 60 })).rejects.toThrow('Rechnung')
    await expect(call('removeWorkTime', { id: first!.id })).rejects.toThrow('Rechnung')
    await call('remove', { id: draft })
    expect((await open('2026-12-05'))[0]).toMatchObject({ minutes: 225, expenses: 4820 })
    const id = await bill()
    await call('finalize', { id })
    expect([booked('10000'), booked('8400'), booked('1776')]).toEqual([54_228, -45_570, -8658])
    expect(await open('2026-12-05')).toEqual([])
    await call('cancel', { id, date: '2026-12-08' })
    expect((await open('2026-12-05'))[0]).toMatchObject({ minutes: 225, value: 40_750, expenses: 4820 })
    expect((await call('get', { id: await bill() })).doc.net).toBe(45_570)
  })
  test('a time without a rate stops the invoice with a reason', async () => {
    await call('saveProject', { id: project, project: { name: 'Umbau Empfang', partnerId: customer }, rates: [] })
    await time('2026-12-01', lena, null, 60)
    expect((await open())[0]).toMatchObject({ unpriced: 1 })
    await expect(bill()).rejects.toThrow('Stundensatz für Lena Hoff')
    await call('saveWorker', { id: lena, name: 'Lena Hoff', rate: 8000 })
    expect((await open())[0]).toMatchObject({ unpriced: 0, value: 8000 })
    expect((await linesOf(await bill())).map((l) => l.net)).toEqual([8000])
  })
  test('a customer in Austria with a VAT number: reverse charge', async () => {
    const partnerId = (await call('saveCustomer', { customer: { name: 'Moser', street: 'Ring 1', zip: '1010', city: 'Wien', country: 'AT', vatId: 'ATU12345675', email: 'a@moser.example' } })).id
    await call('saveProject', { id: project, project: { name: 'Umbau Empfang', partnerId }, rates: [] })
    await time('2026-12-01', lena, consulting, 60)
    expect((await call('get', { id: await bill() })).doc).toMatchObject({ taxCase: 'euService', net: 12_000, tax: 0 })
  })
})

describe('time sheet', () => {
  test('is the last page of the invoice: day, person, activity, hours, but no rates; gone from the cancellation', async () => {
    await work()
    const id = await bill({ timeSheet: true })
    await call('finalize', { id })
    const pages = async (doc: number) => pdfPages(new Uint8Array(await (await w.fetch(`invoicing/${c.id}/${doc}/pdf`)).arrayBuffer()))
    const [, sheet, ...more] = await pages(id)
    expect(more).toEqual([])
    for (const text of ['Stundennachweis', 'RE-2026-0001', '01.12.2026', 'Lena Hoff', 'Aufmaß vor Ort', '1:30', '3:45', 'Bahnfahrt Stuttgart']) expect(sheet).toContain(text)
    expect(sheet).not.toContain('130,00')
    expect(sheet).not.toContain('Nacharbeit')
    const { id: storno } = await call('cancel', { id, date: '2026-12-08' })
    expect(await pages(storno)).toHaveLength(1)
    // What went out stays as it was.
    expect(await pages(id)).toHaveLength(2)
  })
  test('XRechnung carries it inside (BG-24)', async () => {
    await work()
    await call('saveCustomer', { id: customer, customer: { name: 'Stadt Musterstadt', street: 'Markt 1', zip: '74523', city: 'Schwäbisch Hall', email: 'amt@stadt.example', format: 'xrechnung', buyerReference: '04011000-12345-34' } })
    const id = await bill({ timeSheet: true })
    await call('finalize', { id })
    const xml = await (await w.fetch(`invoicing/${c.id}/${id}/xml`)).text()
    expect(validate(xml).filter((f) => f.severity !== 'info')).toEqual([])
    const file = xml.match(/<ram:AdditionalReferencedDocument>\s*<ram:IssuerAssignedID>([^<]+)<[\s\S]*?<ram:TypeCode>916<[\s\S]*?mimeCode="application\/pdf" filename="([^"]+)">([^<]+)</)!
    expect(file.slice(1, 3)).toEqual(['Stundennachweis', 'Stundennachweis.pdf'])
    expect((await pdfPages(Buffer.from(file[3]!, 'base64')))[0]).toContain('Aufmaß vor Ort')
  })
  test('hours changed on the draft: the sheet no longer fits, that is said', async () => {
    await work()
    const id = await bill({ timeSheet: true })
    const { doc } = await call('get', { id })
    const warnings = async () => (await call('issues', { id })).filter((i: any) => i.path === 'timeSheet')
    expect(await warnings()).toEqual([])
    await call('save', { id, doc: { ...doc, lines: [{ ...doc.lines[0], quantity: 2 }, ...doc.lines.slice(1)] } })
    expect((await warnings())[0]).toMatchObject({ level: 'warning', message: 'Der Stundennachweis nennt 3,75 Stunden, auf der Rechnung stehen 3,5.' })
  })
})

describe('timer', () => {
  test('stopping writes the time, starting another one saves the first', async () => {
    const at = (iso: string) => setSystemTime(new Date(iso))
    try {
      at('2026-12-01T08:00:00Z')
      await call('startWorkTimer', { projectId: project, workerId: lena, articleId: consulting, text: 'Planung' })
      at('2026-12-01T09:20:00Z')
      await call('startWorkTimer', { projectId: project, workerId: lena, articleId: travel })
      at('2026-12-01T09:20:20Z')
      // Under a minute: nothing to keep.
      expect(await call('stopWorkTimer')).toEqual({ id: null })
    } finally {
      setSystemTime()
    }
    expect(await call('workTimes', { from: '2026-12-01', to: '2026-12-01' })).toMatchObject([{ date: '2026-12-01', minutes: 80, worker: 'Lena Hoff', activity: 'Beratung', text: 'Planung', value: 17_333 }])
    expect(await call('workTimer')).toBeNull()
  })
})

describe('projects', () => {
  test('list with hours, value and budget; closed ones take no more times; used ones cannot be deleted', async () => {
    await call('saveProject', { id: project, project: { name: 'Umbau Empfang', partnerId: customer, budgetMinutes: 240, budget: 50_000, rate: 10_000 }, rates: [] })
    await work()
    await bill()
    expect((await call('projects')).find((p: any) => p.id === project)).toMatchObject({ customer: 'Hotel Adler KG', minutes: 345, value: 47_500 + 4820, openMinutes: 60, billed: 37_500 + 4820, budgetMinutes: 240, budget: 50_000 })
    await expect(call('removeProject', { id: project })).rejects.toThrow('abschließen')
    await call('saveProject', { id: project, project: { name: 'Umbau Empfang', partnerId: customer, closed: true } })
    await expect(time('2026-12-11', lena, null, 60)).rejects.toThrow('abgeschlossen')
    const empty = (await call('saveProject', { project: { name: 'Leer', partnerId: customer } })).id
    await call('removeProject', { id: empty })
    expect(await call('projects')).toHaveLength(1)
  })
  test('fixed price: times are kept, but not billed', async () => {
    await call('saveProject', { id: project, project: { name: 'Umbau Empfang', partnerId: customer, billable: false } })
    await time('2026-12-01', lena, consulting, 60)
    expect(await open()).toEqual([])
  })
  test('an activity in use is kept when it is deleted', async () => {
    await time('2026-12-01', lena, consulting, 60)
    expect(await call('removeArticle', { id: consulting })).toBe('archived')
  })
})

describe('rights', () => {
  test("another client's project, person, activity, receipt, customer and time are refused", async () => {
    const other = testClient(w.db, master)
    const theirs = {
      customer: (await call('saveCustomer', { customer: { name: 'Fremd' } }, other.id)).id, worker: (await call('saveWorker', { name: 'Fremd' }, other.id)).id,
      article: (await call('saveArticle', { article: { name: 'Fremd', kind: 'service', unit: 'HUR' } }, other.id)).id,
    }
    const mine = await time('2026-12-01', lena, consulting, 60)
    const entry = { projectId: project, date: '2026-12-01', workerId: lena, articleId: consulting, minutes: 60 }
    await expect(call('saveWorkTime', entry, other.id)).rejects.toThrow('Projekt gibt es nicht')
    await expect(call('saveWorkTime', { ...entry, workerId: theirs.worker })).rejects.toThrow('Person gibt es nicht')
    await expect(call('saveWorkTime', { ...entry, articleId: theirs.article })).rejects.toThrow('Leistung gibt es nicht')
    await expect(call('saveProject', { project: { name: 'X', partnerId: theirs.customer } })).rejects.toThrow('Adresse gibt es nicht')
    await expect(call('saveProject', { id: project, project: { name: 'X', partnerId: customer } }, other.id)).rejects.toThrow('gibt es nicht')
    await expect(call('saveProject', { project: { name: 'X', partnerId: customer }, rates: [{ workerId: theirs.worker, articleId: null, price: 1 }] })).rejects.toThrow('Person gibt es nicht')
    await expect(call('removeWorkTime', { id: mine }, other.id)).rejects.toThrow('gibt es nicht')
    await expect(call('billProjects', { projectIds: [project], until: '2026-12-31' }, other.id)).rejects.toThrow('Projekt gibt es nicht')
    await expect(call('startWorkTimer', { projectId: project, workerId: lena, articleId: null }, other.id)).rejects.toThrow('Projekt gibt es nicht')
    await expect(call('saveProjectExpense', { projectId: project, date: '2026-12-01', text: 'X', amount: 1, documentId: 999 })).rejects.toThrow('Beleg gibt es nicht')
    expect(await call('workTimes', { from: '2026-01-01', to: '2026-12-31' }, other.id)).toEqual([])
    expect((await w.fetch(`invoicing/${other.id}/sheet/${project}`)).ok).toBe(false)
  })
})

describe('employees enter their own times', () => {
  test('only their own, without rates, and only when they are on the list', async () => {
    const [a, b] = [signIn(w, 'employee', { client: c, employeeId: staffMember(w, c) }), signIn(w, 'employee', { client: c, employeeId: staffMember(w, c) })]
    const span = { from: '2026-12-01', to: '2026-12-31' }
    const entry = { projectId: project, date: '2026-12-01', articleId: consulting, minutes: 60, text: 'Aufmaß' }
    expect((await a.call('system.me')).projects).toBe(false)
    expect(await a.call('invoicing.myProjects', span)).toBeNull()
    await expect(a.call('invoicing.mySaveProjectTime', entry)).rejects.toThrow('keine Projektzeiten')
    const [ea, eb] = w.db.all<{ id: number }>('SELECT id FROM employees ORDER BY id').map((e) => e.id)
    await call('saveWorker', { id: lena, name: 'Lena Hoff', employeeId: ea })
    await call('saveWorker', { id: jan, name: 'Jan Roth', rate: 9000, employeeId: eb })
    await expect(call('saveWorker', { name: 'Doppelt', employeeId: ea })).rejects.toThrow('schon eingetragen')
    expect((await a.call('system.me')).projects).toBe(true)
    const { id } = await a.call('invoicing.mySaveProjectTime', { ...entry, workerId: jan, rate: 1, billable: false })
    expect(w.db.one('SELECT workerId, rate, billable FROM salesTimes WHERE id = ?', [id])).toEqual({ workerId: lena, rate: 13_000, billable: 1 })
    const mine = await a.call('invoicing.myProjects', span)
    expect(mine.times).toMatchObject([{ id, minutes: 60, text: 'Aufmaß', billed: false }])
    expect(JSON.stringify(mine)).not.toMatch(/rate|value|13000/)
    expect((await b.call('invoicing.myProjects', span)).times).toEqual([])
    await expect(b.call('invoicing.mySaveProjectTime', { ...entry, id })).rejects.toThrow('gibt es nicht')
    await expect(b.call('invoicing.myRemoveProjectTime', { id })).rejects.toThrow('gibt es nicht')
    await expect(a.call('invoicing.workTimes', { clientId: c.id, ...span })).rejects.toThrow()
    await bill()
    await expect(a.call('invoicing.myRemoveProjectTime', { id })).rejects.toThrow('Rechnungsentwurf')
  })
  test('linking an employee needs the right to see the staff', async () => {
    const employeeId = staffMember(w, c)
    const p = signIn(w, 'client', { client: c, perms: { auftrag: 'write' } })
    await expect(p.call('invoicing.saveWorker', { clientId: c.id, name: 'Lea', employeeId })).rejects.toThrow('Personaldaten')
    await p.call('invoicing.saveWorker', { clientId: c.id, name: 'Freie Kraft' })
  })
})
