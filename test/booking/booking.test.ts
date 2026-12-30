import { beforeAll, expect, test } from 'bun:test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { fxRate } from '../../src/server/modules/booking/fx.ts'
import { addFiscalYear, fiscalYearAt, saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { balances, post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const yearOf = (clientId: number, date = '2026-06-01') => fiscalYearAt(w.db, clientId, date)!
const balance = (clientId: number, nr: string, to?: string) => balances(w.db, clientId, yearOf(clientId), { to }).get(nr)?.balance ?? 0
const line = { date: '2026-03-15', amount: 11900, side: 'S', account: '10001', contra: '8400', doc1: '2026-001', text: 'Regal' } as const

/** A second person who may only do what `perms` says. */
async function person(clientId: number, perms: Record<string, string>, kind: 'client' | 'staff' = 'client') {
  const { invite } = await w.call('system.saveUser', { email: `p${Math.random()}@test.example`, name: 'Mandant', kind, role: kind, ...(kind === 'staff' && { perms }), clients: [{ clientId, perms }] })
  const accepted = await w.fetch('system.acceptInvite', { method: 'POST', headers: { cookie: '', 'content-type': 'application/json' }, body: JSON.stringify({ token: invite, password: 'noch-geheimer-2' }) })
  const cookie = accepted.headers.get('set-cookie')!.split(';')[0]!
  return (name: string, input: unknown) => w.fetch(name, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(input) })
}

test('preview: postings, both balances, the changed entry does not count twice', async () => {
  const c = testClient(w.db)
  const first = await w.call('booking.preview', { clientId: c.id, entry: line })
  expect(first.postings.map((p: any) => [p.account, p.debit, p.credit])).toEqual([['10001', 11900, 0], ['8400', 0, 10000], ['1776', 0, 1900]])
  expect(first.balances).toEqual([{ account: '10001', name: 'Neuer Debitor', before: 0, after: 11900 }, { account: '8400', name: expect.any(String), before: 0, after: -10000 }])
  expect(first.notes[0]).toContain('neuer Debitor')
  expect(w.db.value('SELECT COUNT(*) FROM partners WHERE clientId = ?', [c.id])).toBe(0)
  const [id] = post(w.db, c.id, [line])
  const again = await w.call('booking.preview', { clientId: c.id, entry: { ...line, amount: 5950 }, id })
  expect(again.balances[0]).toMatchObject({ before: 0, after: 5950 })
  const twice = await w.call('booking.preview', { clientId: c.id, entry: line })
  expect(twice.balances[0]).toMatchObject({ before: 11900, after: 23800 })
  expect(twice.notes).toEqual(['Beleg 2026-001 ist mit diesem Betrag schon gebucht (15.03.2026).'])
})

test('preview says why a line cannot be booked, and warns about the cash box', async () => {
  const c = testClient(w.db)
  expect((await w.call('booking.preview', { clientId: c.id, entry: { ...line, contra: '9999' } })).problem).toMatchObject({ field: 'contra' })
  expect((await w.call('booking.preview', { clientId: c.id, entry: { ...line, taxKey: '9' } })).problem).toMatchObject({ field: 'taxKey' })
  expect((await w.call('booking.preview', { clientId: c.id, entry: { ...line, date: '2031-01-01' } })).problem).toMatchObject({ field: 'date' })
  const cash = await w.call('booking.preview', { clientId: c.id, entry: { date: '2026-03-15', amount: 500, side: 'H', account: '1000', contra: '4910' } })
  expect(cash.problem).toBeNull()
  expect(cash.notes[0]).toContain('Minus')
})

test('§ 18a UStG: supplies to EU firms ask for the VAT number and find it in the address', async () => {
  const c = testClient(w.db)
  const entry = { ...line, contra: '8125' }
  expect((await w.call('booking.preview', { clientId: c.id, entry })).notes.join()).toContain('USt-IdNr.')
  savePartner(w.db, c, { kind: 'customer', account: '10001', name: 'Wien GmbH', vatId: 'ATU13585627' })
  const found = await w.call('booking.preview', { clientId: c.id, entry })
  expect(found.vatId).toBe('ATU13585627')
  expect(found.notes).toEqual([])
})

test('suggestions: same amount first, then habit, seen from both sides of an entry', async () => {
  const c = testClient(w.db)
  const bank = { side: 'H', account: '1200' } as const
  post(w.db, c.id, [
    ...['01', '02', '03'].map((m) => ({ ...bank, date: `2026-${m}-10`, amount: 11888, contra: '4920', taxKey: '9', text: 'Telefon' })),
    { ...bank, date: '2026-01-01', amount: 333200, contra: '4210', taxKey: '9', text: 'Miete Werkstatt', cost1: '100' },
  ])
  const list = await w.call('booking.suggest', { clientId: c.id, account: '1200', amount: 333200, side: 'H' })
  expect(list[0]).toMatchObject({ contra: '4210', taxKey: '9', text: 'Miete Werkstatt', cost1: '100', reason: 'amount' })
  expect(list[1]).toMatchObject({ contra: '4920', reason: 'often' })
  const other = await w.call('booking.suggest', { clientId: c.id, account: '4210' })
  expect(other[0]).toMatchObject({ contra: '1200', side: 'S' })
  expect(await w.call('booking.suggest', { clientId: c.id, account: '1200', contra: '4920' })).toHaveLength(1)
  savePartner(w.db, c, { kind: 'supplier', account: '70005', name: 'Neu GmbH', defaultAccount: '3400' })
  expect((await w.call('booking.suggest', { clientId: c.id, account: '70005' }))[0]).toMatchObject({ contra: '3400', side: 'H', note: 'aus der Adresse' })
})

test('suggestions stay fast with 20,000 entries', async () => {
  const c = testClient(w.db)
  const batchId = post(w.db, c.id, [line]).length && w.db.value<number>('SELECT MAX(id) FROM batches')!
  w.db.tx(() => {
    for (let n = 0; n < 20_000; n++) w.db.insert('entries', { clientId: c.id, fiscalYearId: yearOf(c.id).id, batchId, date: '2026-03-01', amount: 100 + (n % 900), side: 'H', account: '1200', contra: String(4200 + (n % 700)), createdAt: '' })
  })
  const start = performance.now()
  await w.call('booking.suggest', { clientId: c.id, account: '1200', amount: 500, side: 'H' })
  expect(performance.now() - start).toBeLessThan(400)
})

test('batch: entries newest first, sums per side, reversal counts negative, control total', async () => {
  const c = testClient(w.db)
  const { ids } = await w.call('ledger.post', { clientId: c.id, entries: [line, { ...line, side: 'H', account: '1200', contra: '4910', amount: 700, doc1: null }] })
  const batchId = w.db.value<number>('SELECT batchId FROM entries WHERE id = ?', [ids[0]])!
  await w.call('booking.setControlTotal', { clientId: c.id, batchId, total: 12600 })
  let batch = await w.call('booking.batch', { clientId: c.id, id: batchId })
  expect(batch).toMatchObject({ count: 2, debit: 11900, credit: 700, batch: { controlTotal: 12600 } })
  expect(batch.rows.map((r: any) => r.id)).toEqual([...ids].reverse())
  await w.call('ledger.reverse', { clientId: c.id, id: ids[0] })
  batch = await w.call('booking.batch', { clientId: c.id, id: batchId })
  expect(batch).toMatchObject({ count: 3, debit: 0, credit: 700 })
  expect(batch.rows.find((r: any) => r.id === ids[0]).reversedBy).toBeGreaterThan(0)
})

test('journal: search by text, amount, document and account name; state filter', async () => {
  const c = testClient(w.db)
  savePartner(w.db, c, { kind: 'customer', account: '10001', name: 'Hotel Adler' })
  await w.call('ledger.post', { clientId: c.id, entries: [line, { ...line, date: '2026-04-02', account: '1200', side: 'H', contra: '4910', amount: 123456, doc1: 'P1', text: 'Briefmarken' }] })
  const base = { clientId: c.id, fiscalYearId: yearOf(c.id).id }
  const found = async (extra: object) => (await w.call('booking.journal', { ...base, ...extra })).rows.map((r: any) => r.text)
  expect(await found({})).toEqual(['Briefmarken', 'Regal'])
  expect(await found({ search: 'adler' })).toEqual(['Regal'])
  expect(await found({ search: '1.234,56' })).toEqual(['Briefmarken'])
  expect(await found({ search: '2026-001' })).toEqual(['Regal'])
  expect(await found({ account: '4910' })).toEqual(['Briefmarken'])
  expect(await found({ to: '2026-03-31' })).toEqual(['Regal'])
  expect(await found({ search: '%' })).toHaveLength(2)
  await w.call('ledger.commitBatch', { clientId: c.id, id: w.db.value('SELECT batchId FROM entries WHERE clientId = ? AND text = ?', [c.id, 'Regal']) })
  expect(await found({ state: 'locked' })).toEqual(['Regal'])
  expect(await found({ state: 'open' })).toEqual(['Briefmarken'])
})

test('GoBD: the history names person, change and lock', async () => {
  const c = testClient(w.db)
  const { ids: [id] } = await w.call('ledger.post', { clientId: c.id, entries: [line] })
  await w.call('ledger.update', { clientId: c.id, id, entry: { ...line, amount: 23800, text: 'Regalwand' } })
  await w.call('ledger.commitBatch', { clientId: c.id, id: w.db.value('SELECT batchId FROM entries WHERE id = ?', [id]) })
  await w.call('ledger.reverse', { clientId: c.id, id })
  const steps = await w.call('booking.history', { clientId: c.id, id })
  expect(steps.map((s: any) => s.action)).toEqual(['create', 'update', 'commit', 'reverse'])
  expect(steps.every((s: any) => s.user === 'Test Admin')).toBe(true)
  expect(steps[1].changes).toEqual([{ field: 'amount', label: 'Umsatz', before: 11900, after: 23800 }, { field: 'text', label: 'Buchungstext', before: 'Regal', after: 'Regalwand' }])
})

test('account sheet: opening, running balance, contra account, neighbours', async () => {
  const c = testClient(w.db)
  post(w.db, c.id, [{ date: '2026-01-01', amount: 100000, side: 'S', account: '1200', contra: '9000', phase: 'open' }], { origin: 'opening' })
  post(w.db, c.id, [line, { date: '2026-02-10', amount: 5000, side: 'H', account: '1200', contra: '4910' }, { date: '2026-03-20', amount: 11900, side: 'S', account: '1200', contra: '10001' }])
  const ask = { clientId: c.id, fiscalYearId: yearOf(c.id).id, months: ['2026-02', '2026-03'] }
  const march = await w.call('booking.sheet', { ...ask, nr: '1200', from: '2026-03-01', to: '2026-03-31' })
  expect(march).toMatchObject({ before: 95000, debit: 11900, credit: 0, closing: 106900, opening: 100000, months: [{ month: '2026-02', amount: -5000 }, { month: '2026-03', amount: 11900 }] })
  expect(march.rows).toMatchObject([{ contra: '10001', balance: 106900 }])
  expect([march.previous, march.next]).toEqual([null, '1776'])
  const tax = await w.call('booking.sheet', { ...ask, nr: '1776', from: '2026-01-01', to: '2026-12-31' })
  expect(tax.rows).toMatchObject([{ contra: '10001', credit: 1900, balance: -1900 }])
  const accounts = await w.call('booking.accounts', { ...ask, from: '2026-03-01', to: '2026-03-31' })
  expect(accounts.find((a: any) => a.nr === '1200')).toMatchObject({ before: 95000, debit: 11900, credit: 0, balance: 106900, used: true })
  post(w.db, c.id, [{ date: '2026-03-25', amount: 11900, side: 'S', account: '4210', contra: '1200', taxKey: '9' }])
  const input = await w.call('booking.sheet', { ...ask, nr: '1576', from: '2026-01-01', to: '2026-12-31' })
  expect(input.rows).toMatchObject([{ contra: '1200', debit: 1900 }])
})

test('recurring: due list, one click, once only, skipped months, missing year', async () => {
  const c = testClient(w.db)
  const entry = { amount: 119000, side: 'H', account: '1200', contra: '4210', taxKey: '9', text: 'Miete {Monat}' }
  const { id } = await w.call('booking.saveRecurring', { clientId: c.id, name: 'Miete', every: 'month', day: 31, start: '2026-11', end: null, entry })
  const due = await w.call('booking.due', { clientId: c.id, until: '2027-01-31' })
  expect(due.map((d: any) => [d.entry.date, d.entry.text, Boolean(d.problem)])).toEqual([['2026-11-30', 'Miete November', false], ['2026-12-31', 'Miete Dezember', false], ['2027-01-31', 'Miete Januar', true]])
  await w.call('booking.skipRecurring', { clientId: c.id, id, month: '2026-12' })
  expect(await w.call('booking.bookDue', { clientId: c.id, until: '2027-01-31' })).toEqual({ booked: 1 })
  expect(await w.call('booking.bookDue', { clientId: c.id, until: '2027-01-31' })).toEqual({ booked: 0 })
  expect(balance(c.id, '4210')).toBe(100000)
  expect((await w.call('booking.recurring', { clientId: c.id }))[0]).toMatchObject({ booked: ['2026-11'], skipped: ['2026-12'] })
  const entryId = w.db.value('SELECT id FROM entries WHERE clientId = ?', [c.id])
  await w.call('ledger.remove', { clientId: c.id, id: entryId })
  expect((await w.call('booking.due', { clientId: c.id, until: '2026-11-30' }))).toHaveLength(1)
})

test('§ 250 HGB: yearly insurance from October, 900 € deferred on 31 December', async () => {
  const c = testClient(w.db)
  const [entryId] = post(w.db, c.id, [{ date: '2026-10-01', amount: 120000, side: 'H', account: '1200', contra: '4360', text: 'Versicherung', doc1: 'V1' }])
  const draft = await w.call('booking.accrualDraft', { clientId: c.id, entryId })
  expect(draft).toMatchObject({ amount: 120000, account: '4360', accrualAccount: '0980', date: '2026-10-01', doc1: 'V1' })
  await w.call('booking.saveAccrual', { clientId: c.id, name: draft.name, amount: draft.amount, account: draft.account, accrualAccount: draft.accrualAccount, from: '2026-10-01', to: '2027-09-30', by: 'months', transferOn: '2026-10-01' })
  expect(balance(c.id, '0980')).toBe(120000)
  expect(await w.call('booking.bookDue', { clientId: c.id, until: '2026-12-31' })).toEqual({ booked: 3 })
  expect(balance(c.id, '0980')).toBe(90000)
  expect(balance(c.id, '4360')).toBe(30000)
  addFiscalYear(w.db, c.id, '2027-01-01')
  expect(await w.call('booking.bookDue', { clientId: c.id, until: '2027-12-31' })).toEqual({ booked: 9 })
})

test('deferred revenue leaves the VAT of an automatic account alone', async () => {
  const c = testClient(w.db)
  const [entryId] = post(w.db, c.id, [{ ...line, amount: 142800, date: '2026-07-01', text: 'Wartung zwölf Monate' }])
  const draft = await w.call('booking.accrualDraft', { clientId: c.id, entryId })
  expect(draft).toMatchObject({ amount: 120000, account: '8400', accrualAccount: '0990' })
  await w.call('booking.saveAccrual', { clientId: c.id, name: 'Wartung', amount: 120000, account: '8400', accrualAccount: '0990', from: '2026-07-01', to: '2027-06-30', by: 'months', transferOn: '2026-07-01' })
  await w.call('booking.bookDue', { clientId: c.id, until: '2026-12-31' })
  expect([balance(c.id, '8400'), balance(c.id, '0990'), balance(c.id, '1776')]).toEqual([-60000, -60000, -22800])
})

test('templates: firm-wide ones follow the chart and belong to the staff', async () => {
  const a = testClient(w.db)
  const b = testClient(w.db)
  const other = testClient(w.db, { chart: 'skr04' })
  await w.call('booking.saveTemplate', { clientId: a.id, name: 'Porto', firmWide: true, entry: { side: 'H', contra: '4910' } })
  await w.call('booking.saveTemplate', { clientId: a.id, name: 'Diesel', firmWide: false, entry: { side: 'H', contra: '4530', taxKey: '9' } })
  const names = async (id: number) => (await w.call('booking.templates', { clientId: id })).map((t: any) => t.name)
  expect(await names(a.id)).toEqual(['Diesel', 'Porto'])
  expect(await names(b.id)).toEqual(['Porto'])
  expect(await names(other.id)).toEqual([])
  expect(w.call('booking.saveTemplate', { clientId: a.id, name: 'Porto', firmWide: true, entry: {} })).rejects.toThrow('gibt es schon')
  const mandant = await person(a.id, { rewe: 'write' })
  expect((await mandant('booking.saveTemplate', { clientId: a.id, name: 'Eigene', firmWide: false, entry: {} })).status).toBe(200)
  expect((await mandant('booking.saveTemplate', { clientId: a.id, name: 'Alle', firmWide: true, entry: {} })).status).toBe(403)
})

test('another client is refused, by right and by id', async () => {
  const mine = testClient(w.db)
  const theirs = testClient(w.db)
  const [entryId] = post(w.db, theirs.id, [line])
  const batchId = w.db.value('SELECT batchId FROM entries WHERE id = ?', [entryId!])
  const partnerId = w.db.value('SELECT id FROM partners WHERE clientId = ?', [theirs.id])
  const { id: recurringId } = await w.call('booking.saveRecurring', { clientId: theirs.id, name: 'Miete', every: 'month', day: 1, start: '2026-01', end: null, entry: { amount: 100, side: 'H', account: '1200', contra: '4210' } })
  const { id: templateId } = await w.call('booking.saveTemplate', { clientId: theirs.id, name: 'X', firmWide: false, entry: {} })
  const yearId = yearOf(theirs.id).id
  const foreign: [string, object][] = [
    ['history', { id: entryId }], ['batch', { id: batchId }], ['setControlTotal', { batchId, total: 1 }], ['accrualDraft', { entryId }], ['removePartner', { id: partnerId }], ['removeRecurring', { id: recurringId }],
    ['skipRecurring', { id: recurringId, month: '2026-01' }], ['removeTemplate', { id: templateId }], ['overview', { fiscalYearId: yearId, month: null }], ['accounts', { fiscalYearId: yearId, from: '2026-01-01', to: '2026-12-31' }],
  ]
  for (const [name, input] of foreign) expect(w.call(`booking.${name}`, { clientId: mine.id, ...input }), name).rejects.toThrow()
  expect((await w.call('booking.journal', { clientId: mine.id, fiscalYearId: yearId })).count).toBe(0)

  const reader = await person(mine.id, { rewe: 'read' })
  expect((await reader('booking.templates', { clientId: mine.id })).status).toBe(200)
  expect((await reader('booking.templates', { clientId: theirs.id })).status).toBe(403)
  expect((await reader('booking.bookDue', { clientId: mine.id, until: '2026-12-31' })).status).toBe(403)
  expect(await (await reader('booking.waitingDocuments', { clientId: mine.id })).json()).toEqual([])
})

test('an address without bookings can go, one with bookings stays', async () => {
  const c = testClient(w.db)
  post(w.db, c.id, [line])
  const used = w.db.value('SELECT id FROM partners WHERE clientId = ?', [c.id])
  expect(w.call('booking.removePartner', { clientId: c.id, id: used })).rejects.toThrow('gebucht')
  const spare = savePartner(w.db, c, { kind: 'supplier', name: 'Tippfehler' })
  expect(await w.call('booking.removePartner', { clientId: c.id, id: spare })).toBe(true)
})

test('exports: Excel carries the amounts, PDF opens, rights are checked', async () => {
  const c = testClient(w.db)
  post(w.db, c.id, [line, { date: '2026-03-20', amount: 11900, side: 'S', account: '1200', contra: '10001' }])
  const query = `year=${yearOf(c.id).id}&from=2026-01-01&to=2026-12-31`
  const book = await w.fetch(`booking/${c.id}/journal.xlsx?${query}`)
  const files = unzipSync(new Uint8Array(await book.arrayBuffer()))
  const sheet = strFromU8(files['xl/worksheets/sheet1.xml']!)
  expect(sheet).toContain('<v>119</v>')
  expect(sheet.match(/<row /g)).toHaveLength(5)
  for (const path of [`journal.pdf?${query}`, `accounts.pdf?${query}`, `accounts.pdf?${query}&nr=1200`]) {
    const bytes = new Uint8Array(await (await w.fetch(`booking/${c.id}/${path}`)).arrayBuffer())
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-')
  }
  expect((await w.fetch(`booking/${c.id}/journal.xlsx?${query}`, { headers: { cookie: '' } })).status).toBe(401)
  expect((await w.fetch(`booking/${testClient(w.db).id}/journal.xlsx?${query}`)).status).toBe(400)
})

test('ECB rate: last banking day before a weekend, kept for the next time, offline the last one used', async () => {
  const c = testClient(w.db)
  let calls = 0
  const load = (async () => (calls++, new Response(zipSync({ 'eurofxref-hist.csv': strToU8('Date,USD,CHF,\n2026-03-09,1.1555,N/A,\n2026-03-06,1.1561,N/A,\n2026-03-05,1.1618,N/A,\n') }) as BodyInit))) as unknown as typeof fetch
  expect(await fxRate(w.db, c.id, 'USD', '2026-03-08', load)).toEqual({ rate: 1.1561, date: '2026-03-06', source: 'ecb' })
  expect(await fxRate(w.db, c.id, 'USD', '2026-03-05', load)).toMatchObject({ rate: 1.1618 })
  expect(calls).toBe(1)
  const offline = (async () => { throw new Error('offline') }) as unknown as typeof fetch
  expect(await fxRate(w.db, c.id, 'CHF', '2026-03-08', offline)).toBeNull()
  post(w.db, c.id, [{ date: '2026-02-01', amount: 10000, side: 'H', account: '1200', contra: '4910', currency: 'CHF', fxAmount: 9500, fxRate: 0.95 }])
  expect(await fxRate(w.db, c.id, 'CHF', '2026-03-08', offline)).toEqual({ rate: 0.95, date: '2026-02-01', source: 'entry' })
})

test('overview: open batches, last locked month, entries of the month', async () => {
  const c = testClient(w.db)
  post(w.db, c.id, [{ ...line, date: '2026-01-10' }, line])
  const ask = { clientId: c.id, fiscalYearId: yearOf(c.id).id, month: '2026-03' }
  expect(await w.call('booking.overview', ask)).toMatchObject({ entries: 1, openBatches: 2, openEntries: 2, lockedUntil: null })
  await w.call('ledger.commitUntil', { clientId: c.id, fiscalYearId: ask.fiscalYearId, month: '2026-01' })
  expect(await w.call('booking.overview', ask)).toMatchObject({ openBatches: 1, lockedUntil: '2026-01' })
})

test('documents: the partner is made from the picture, a document without release does not wait here', async () => {
  const c = testClient(w.db)
  const other = testClient(w.db)
  const field = (value: string) => ({ value, sure: 1, from: 'text' })
  const add = (number: string, amount: number) => saveDocument(w.db, {
    clientId: c.id, name: `${number}.pdf`, mime: 'application/pdf', bytes: strToU8(number), kind: 'invoice_in', number, date: '2026-03-10', partnerName: 'Papierhaus Winter GmbH', amount,
    data: { reading: { source: 'text', kind: 'invoice_in', credit: false, partnerId: null, fields: { city: field('Hall'), vatId: field('DE136695976') }, taxes: [], lines: [], messages: [] } },
  })
  const small = add('PW-1', 11900)
  const big = add('PW-2', 500000)
  saveClientSetting(w.db, c.id, 'documents', { active: true, required: true, auto: false, steps: [{ name: 'Leitung', from: 100000, needed: 1, people: [1] }] })
  expect((await w.call('booking.waitingDocuments', { clientId: c.id })).map((d: any) => d.id)).toEqual([small])

  const account = await w.call('booking.partnerFromDocument', { clientId: c.id, id: small })
  expect(w.db.one('SELECT name, city, vatId, kind FROM partners WHERE clientId = ? AND account = ?', [c.id, account])).toEqual({ name: 'Papierhaus Winter GmbH', city: 'Hall', vatId: 'DE136695976', kind: 'supplier' })
  await expect(w.call('booking.partnerFromDocument', { clientId: other.id, id: big })).rejects.toThrow('gibt es nicht')
  await w.call('ledger.post', { clientId: c.id, entries: [{ date: '2026-03-10', amount: 11900, side: 'H', account, contra: '4930', taxKey: '9', documentId: small }] })
  expect(await w.call('booking.waitingDocuments', { clientId: c.id })).toEqual([])
})

test('templates: nobody changes one of another client, and a firm-wide one stays with those who may', async () => {
  const mine = testClient(w.db)
  const theirs = testClient(w.db)
  const { id } = await w.call('booking.saveTemplate', { clientId: theirs.id, name: 'Tilgung', firmWide: false, entry: { contra: '0650' } })
  const { id: shared } = await w.call('booking.saveTemplate', { clientId: theirs.id, name: 'Porto für alle', firmWide: true, entry: { contra: '4910' } })
  const rowOf = (template: number) => w.db.one('SELECT clientId, name, entry FROM bookingTemplates WHERE id = ?', [template])
  const [before, sharedBefore] = [rowOf(id), rowOf(shared)]
  const colleague = await person(mine.id, { rewe: 'write' }, 'staff')
  for (const firmWide of [true, false]) {
    expect((await colleague('booking.saveTemplate', { clientId: mine.id, id, name: 'Meins', firmWide, entry: { contra: '1800' } })).status).toBe(404)
    await expect(w.call('booking.saveTemplate', { clientId: mine.id, id, name: 'Meins', firmWide, entry: { contra: '1800' } })).rejects.toThrow('gibt es nicht')
  }
  expect(rowOf(id)).toEqual(before)

  // Neither taking it for one client nor changing it for all is for a client's own login.
  const mandant = await person(mine.id, { rewe: 'write' })
  for (const firmWide of [true, false]) expect((await mandant('booking.saveTemplate', { clientId: mine.id, id: shared, name: 'Porto', firmWide, entry: {} })).status).toBe(403)
  expect((await mandant('booking.removeTemplate', { clientId: mine.id, id: shared })).status).toBe(403)
  expect(rowOf(shared)).toEqual(sharedBefore)
})

test('foreign currency: euro go to the books, currency and rate stay with the entry; amounts that do not fit are named', async () => {
  const c = testClient(w.db)
  const usd = { date: '2026-03-09', amount: 100_000, side: 'S', account: '10001', contra: '8120', currency: 'USD', fxAmount: 115_550, fxRate: 1.1555 } as const
  expect((await w.call('booking.preview', { clientId: c.id, entry: usd })).notes.filter((n: string) => n.includes('Kurs'))).toEqual([])
  expect((await w.call('booking.preview', { clientId: c.id, entry: { ...usd, amount: 115_550 } })).notes).toContain('1.155,50 USD sind zum Kurs 1,1555 1.000,00 €, gebucht werden 1.155,50 €.')
  const { ids } = await w.call('ledger.post', { clientId: c.id, entries: [usd] })
  expect((await w.call('ledger.entry', { clientId: c.id, id: ids[0] })).entry).toMatchObject({ amount: 100_000, currency: 'USD', fxAmount: 115_550, fxRate: 1.1555 })
  expect(balance(c.id, '10001')).toBe(100_000)
})
