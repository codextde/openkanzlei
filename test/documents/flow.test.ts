import { beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { buildCii } from '../../src/core/einvoice/cii.ts'
import { embedZugferd } from '../../src/core/einvoice/pdfa.ts'
import type { Client } from '../../src/server/module.ts'
import { readWaiting } from '../../src/server/modules/documents/reader.ts'
import { savePartner } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'
import { paper, send } from './paper.ts'
import { rules } from './rules.ts'

let w: World
let c: Client
const call = <T = any>(name: string, input: Record<string, unknown> = {}) => w.call<T>(name, { clientId: c.id, ...input })
const winter = (number: string, date: string, net: string, tax: string, gross: string) =>
  paper({ from: 'Papierhaus Winter GmbH', number, date, items: [['Kopierpapier A4', `${net} €`]], sums: [['Nettobetrag', `${net} €`], ['zzgl. 19 % USt', `${tax} €`], ['Gesamtbetrag', `${gross} €`]] })
async function put(name: string, bytes: Uint8Array, fields: Record<string, string> = {}) {
  const { body } = await send(w, c.id, [{ name, bytes }], fields)
  await readWaiting(w.db)
  return body.taken[0]!.id
}
const suggest = async (id: number) => (await call('documents.propose', { id })).proposal
const asBooking = (p: any) => ({ date: p.date, number: p.number, dueDate: p.dueDate, serviceDate: p.serviceDate, settle: p.settle, lines: p.lines.map(({ account, taxKey, amount, text }: any) => ({ account, taxKey, amount, text })) })
const balance = (account: string) => w.db.value<number>('SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = ? AND account = ?', [c.id, account]) ?? 0

beforeAll(async () => {
  w = await world()
  c = testClient(w.db)
})

describe('from the file to the entry', () => {
  let first: number
  test('an upload is read and proposed, with its doubts', async () => {
    first = await put('winter.pdf', await winter('PW-1001', '12.11.2026', '150,00', '28,50', '178,50'))
    const doc = await call('documents.get', { id: first })
    expect(doc).toMatchObject({ status: 'new', kind: 'invoice_in', number: 'PW-1001', date: '2026-11-12', amount: 17850, partnerName: 'Papierhaus Winter GmbH', readState: 'done', keepUntil: '2034-12-31' })
    const p = await suggest(first)
    expect(p.light).toBe('yellow')
    expect(p.lines).toMatchObject([{ account: '4930', taxKey: '9', code: 'VST19', amount: 17850, known: false }])
    expect(p.hints).toContain('Kreditor wird neu angelegt.')
  })
  test('booking makes the supplier, the entry and the tie to the document', async () => {
    const { entries } = await call('documents.book', { id: first, booking: asBooking(await suggest(first)) })
    expect(entries).toHaveLength(1)
    const doc = await call('documents.get', { id: first })
    expect(doc.status).toBe('booked')
    expect(doc.entries).toMatchObject([{ id: entries[0], amount: 17850, contra: '4930' }])
    const partner = w.db.one<any>('SELECT * FROM partners WHERE clientId = ? AND id = ?', [c.id, doc.partnerId])
    expect(partner).toMatchObject({ name: 'Papierhaus Winter GmbH', vatId: 'DE136695976', iban: 'DE02120300000000202051', kind: 'supplier' })
    expect([balance(partner.account), balance('4930'), balance('1576')]).toEqual([-17850, 15000, 2850])
    expect(w.db.value<string>('SELECT b.origin FROM batches b JOIN entries e ON e.batchId = b.id WHERE e.id = ?', [entries[0]])).toBe('documents')
  })
  test('what is paid already is not offered for payment again', async () => {
    const offer = async () => (await call('documents.propose', { id: first })).payment
    const { account } = w.db.one<any>('SELECT p.account FROM partners p JOIN documents d ON d.partnerId = p.id WHERE d.id = ?', [first])
    expect(await offer()).toMatchObject({ possible: true, amount: 17850 })
    const pay = (amount: number) => call<number[]>('ledger.post', { entries: [{ date: '2026-11-20', amount, side: 'H', account: '1200', contra: account, doc1: 'PW-1001' }] })
    await pay(10000)
    expect(await offer()).toMatchObject({ possible: true, amount: 7850 })
    await pay(7850)
    expect(await offer()).toMatchObject({ possible: false, why: 'Die Rechnung ist bezahlt.' })
    await expect(call('documents.pay', { id: first, iban: 'DE02120300000000202051', amount: 100, date: '2099-01-04' })).rejects.toThrow('Die Rechnung ist bezahlt.')
    for (const { id } of w.db.all<{ id: number }>("SELECT id FROM entries WHERE clientId = ? AND account = '1200'", [c.id])) await call('ledger.remove', { id })
  })
  test('the next one of the same supplier is green, says why, and is booked with one click', async () => {
    const id = await put('winter2.pdf', await winter('PW-1002', '02.12.2026', '50,00', '9,50', '59,50'))
    const p = await suggest(id)
    expect(p).toMatchObject({ light: 'green', problems: [], hints: [], lines: [{ account: '4930', taxKey: '9', amount: 5950, known: true, reason: 'Wie zuletzt am 12.11.2026 (PW-1001)' }] })
    expect(await call('documents.bookGreen', { ids: [id] })).toEqual({ booked: [id], left: [] })
    expect(balance('4930')).toBe(20000)
    expect(await call('documents.unbook', { ids: [id] })).toEqual({ removed: 1, reversed: 0 })
    expect(balance('4930')).toBe(15000)
    expect((await call('documents.get', { id })).status).toBe('checked')
  })
  test('a decision of the person beats the guess the next time', async () => {
    const id = (await call('documents.list', { search: 'PW-1002' })).rows[0].id
    const p = await suggest(id)
    await call('documents.book', { id, booking: { ...asBooking(p), lines: [{ account: '4980', taxKey: '9', amount: 5950, text: 'Kopierpapier' }] } })
    const next = await put('winter3.pdf', await winter('PW-1003', '05.12.2026', '10,00', '1,90', '11,90'))
    expect((await suggest(next)).lines[0]).toMatchObject({ account: '4980', reason: 'Wie zuletzt am 02.12.2026 (PW-1002)' })
  })
  test('a locked entry is reversed instead of removed', async () => {
    const doc = await call('documents.get', { id: first })
    const fy = w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])
    await call('ledger.commitUntil', { fiscalYearId: fy, month: '2026-11' })
    expect(await call('documents.unbook', { ids: [first] })).toEqual({ removed: 0, reversed: 1 })
    expect(balance(w.db.value<string>('SELECT account FROM partners WHERE id = ?', [doc.partnerId])!)).toBe(-5950)
    expect(w.db.value<number>('SELECT COUNT(*) FROM entries WHERE documentId = ?', [first])).toBeGreaterThan(0)
  })
  test('the split has to add up to the document', async () => {
    const p = await suggest(first)
    await expect(call('documents.book', { id: first, booking: { ...asBooking(p), lines: [{ account: '4930', taxKey: '9', amount: 100 }] } })).rejects.toThrow('Die Aufteilung ergibt 1,00 €, der Beleg hat 178,50 €.')
  })
})

describe('doubles', () => {
  test('the same file is not stored twice', async () => {
    const bytes = await winter('PW-2000', '03.12.2026', '20,00', '3,80', '23,80')
    const id = await put('a.pdf', bytes)
    const { body } = await send(w, c.id, [{ name: 'b.pdf', bytes }])
    expect(body.taken).toEqual([{ id, name: 'a.pdf', known: true }])
  })
  test('same number, supplier and amount in another file: red', async () => {
    const id = await put('scan.pdf', await paper({ from: 'Papierhaus Winter GmbH', number: 'PW-2000', date: '03.12.2026', items: [['Papier', '20,00 €']], sums: [['Nettobetrag', '20,00 €'], ['zzgl. 19 % USt', '3,80 €'], ['Gesamtbetrag', '23,80 €']], notes: ['Zweitschrift', 'Zahlbar bis 20.12.2026.'] }))
    const doc = await call('documents.get', { id })
    expect(doc.twin.name).toBe('a.pdf')
    expect(await suggest(id)).toMatchObject({ light: 'red', problems: ['Dieser Beleg liegt schon einmal vor.'] })
  })
})

describe('e-invoices', () => {
  const kosit = async (name: string) => new Uint8Array(await Bun.file(join(import.meta.dir, 'files/kosit', name)).arrayBuffer())
  test('XRechnung: all fields certain, view and XML at hand', async () => {
    const other = testClient(w.db, { fiscalYearStart: '2015-01-01' })
    const { body } = await send(w, other.id, [{ name: 're.xml', bytes: await kosit('01.05a-INVOICE_ubl.xml') }])
    await readWaiting(w.db)
    const id = body.taken[0]!.id
    const doc = await w.call('documents.get', { clientId: other.id, id })
    expect(doc).toMatchObject({ kind: 'invoice_in', number: 'PRG1502112', amount: 1055530, reading: { source: 'xml', profile: 'XRechnung 3.0' } })
    expect(doc.reading.fields.gross).toMatchObject({ sure: 1, from: 'xml' })
    expect((await w.call('documents.einvoice', { clientId: other.id, id })).invoice.totals.gross).toBe(1055530)
    expect(await (await w.fetch(`documents/${other.id}/${id}/xml`)).text()).toContain('PRG1502112')
  })
  test('ZUGFeRD: the XML inside a PDF counts, not the printed text', async () => {
    const xml = buildCii({
      type: 'invoice', number: 'ZF-9', issueDate: '2026-12-01', deliveryDate: '2026-12-01', dueDate: '2026-12-15', payment: { means: 'transfer', iban: 'DE02120300000000202051', holder: 'Papierhaus Winter GmbH' },
      seller: { name: 'Papierhaus Winter GmbH', street: 'Lindenweg 4', zip: '74523', city: 'Schwäbisch Hall', country: 'DE', vatId: 'DE136695976' }, buyer: { name: c.name, street: 'Hauptstraße 1', zip: '70173', city: 'Stuttgart', country: 'DE' },
      lines: [{ name: 'Kopierpapier', quantity: 2, unit: 'H87', unitPrice: 6500, tax: { kind: 'S', rate: 19 } }],
    })
    const id = await put('zugferd.pdf', embedZugferd(await winter('GEDRUCKT-1', '01.12.2026', '130,00', '24,70', '154,70'), xml))
    expect(await call('documents.get', { id })).toMatchObject({ number: 'ZF-9', amount: 15470, reading: { source: 'xml', profile: 'EN 16931' } })
    expect((await call('documents.einvoice', { id })).invoice.lines).toHaveLength(1)
    expect(await (await w.fetch(`documents/${c.id}/${id}/xml`)).text()).toContain('ZF-9')
  })
  test('§ 13b UStG: category AE leads to the key for reverse charge', async () => {
    const other = testClient(w.db)
    const xml = new TextDecoder().decode(await kosit('01.21a-INVOICE_uncefact.xml')).replace(/<ram:CategoryCode>\w+</g, '<ram:CategoryCode>AE<')
    const { body } = await send(w, other.id, [{ name: 're.xml', bytes: new TextEncoder().encode(xml) }])
    await readWaiting(w.db)
    const { proposal } = await w.call('documents.propose', { clientId: other.id, id: body.taken[0]!.id })
    for (const l of proposal.lines.filter((l: any) => l.category === 'AE' && l.account)) expect(rules(other, w.db, l)).toMatch(/^RC13B/)
    expect(proposal.lines.some((l: any) => l.category === 'AE')).toBe(true)
  })
})

describe('archive', () => {
  test('a ZIP is unpacked, full text and amounts are found', async () => {
    const zip = zipSync({ 'post/kastanie.pdf': await paper({ from: 'Gärtnerei Kastanie KG', number: 'K-77', date: '01.12.2026', items: [['Hängegeranien und Blumenerde', '100,00 €']], sums: [['Nettobetrag', '100,00 €'], ['zzgl. 19 % USt', '19,00 €'], ['Gesamtbetrag', '119,00 €']] }), '__MACOSX/._x': new Uint8Array([1]), 'notiz.txt': new TextEncoder().encode('Bitte unter Garten ablegen') })
    const { body } = await send(w, c.id, [{ name: 'post.zip', bytes: zip }], { target: 'archive', folder: 'Garten', tags: 'Aussenanlage' })
    await readWaiting(w.db)
    expect(body.taken.map((t) => t.name).sort()).toEqual(['kastanie.pdf', 'notiz.txt'])
    const names = async (q: Record<string, unknown>) => (await call('documents.list', q)).rows.map((r: any) => r.name)
    expect(await names({ search: 'hangegeranien' })).toEqual(['kastanie.pdf'])
    expect(await names({ search: '119,00' })).toEqual(['kastanie.pdf'])
    expect(await names({ search: 'Blumen Kastanie' })).toEqual(['kastanie.pdf'])
    expect(await names({ search: '"OR kaputt*' })).toEqual([])
    expect((await names({ folder: 'Garten' })).length).toBe(2)
    expect((await names({ tag: 'Aussenanlage', year: 2026, kinds: ['invoice_in'] }))).toEqual(['kastanie.pdf'])
  })
  test('§ 147 AO: early deletion needs a reason, lands in the bin, and cannot be made final', async () => {
    const id = (await call('documents.list', { search: 'K-77' })).rows[0].id
    await expect(call('documents.remove', { ids: [id] })).rejects.toThrow('Die Aufbewahrungsfrist läuft noch.')
    await call('documents.remove', { ids: [id], reason: 'falscher Mandant' })
    expect((await call('documents.list', { search: 'K-77' })).rows).toEqual([])
    expect((await call('documents.list', { tab: 'bin' })).rows).toMatchObject([{ id, deleteReason: 'falscher Mandant' }])
    await expect(call('documents.startDisposal', { ids: [id] })).rejects.toThrow('bis 31.12.2034')
    await call('documents.restore', { ids: [id] })
    expect((await call('documents.history', { id })).map((h: any) => h.action)).toEqual(['restore', 'delete', 'upload'])
  })
  test('a booked document cannot be deleted or replaced', async () => {
    const id = (await call('documents.list', { tab: 'booked' })).rows[0].id
    await expect(call('documents.remove', { ids: [id], reason: 'weg' })).rejects.toThrow('§ 147 AO')
    const form = new FormData()
    form.append('file', new File(['x'], 'neu.txt'))
    expect((await w.fetch(`documents/${c.id}/${id}/version`, { method: 'POST', body: form })).status).toBe(400)
  })
  test('versions stay readable', async () => {
    const id = await put('vertrag.txt', new TextEncoder().encode('Mietvertrag Fassung eins'), { target: 'archive', kind: 'contract' })
    const form = new FormData()
    form.append('file', new File(['Mietvertrag Fassung zwei'], 'vertrag-2.txt'))
    form.append('note', 'Nachtrag')
    expect(await (await w.fetch(`documents/${c.id}/${id}/version`, { method: 'POST', body: form })).json()).toEqual({ version: 2 })
    await readWaiting(w.db)
    expect(await (await w.fetch(`files/${c.id}/${id}`)).text()).toContain('zwei')
    expect(await (await w.fetch(`documents/${c.id}/${id}/version/1`)).text()).toContain('eins')
    expect((await call('documents.list', { search: 'fassung zwei' })).rows).toHaveLength(1)
  })
})

describe('which way an invoice goes is asked when the paper does not say', () => {
  const gutschrift = (from: string) => paper({ from, vatId: 'DE114288704', iban: 'DE89 3704 0044 0532 0130 00', number: 'GS-7', date: '10.12.2026', items: [['Holz', '200,00 €']], sums: [['Nettobetrag', '200,00 €'], ['zzgl. 19 % USt', '38,00 €'], ['Gesamtbetrag', '238,00 €']], notes: ['Gutschrift'] })
  const words = 'ob die Gutschrift eine Rechnung berichtigt oder eine Leistung abrechnet'
  const letters = async (name: string) => put(`${name}.pdf`, new Uint8Array(await gutschrift(name)))

  test('confirmed: the question is gone, the amount stays', async () => {
    const id = await letters('Sägewerk Kocher GmbH')
    expect(await call('documents.get', { id })).toMatchObject({ kind: 'invoice_in', amount: -23800, reading: { unclear: 'credit' } })
    const asked = await suggest(id)
    expect(asked).toMatchObject({ light: 'red' })
    expect(asked.problems.join()).toContain(words)
    expect(await call('documents.bookGreen', { ids: [id] })).toMatchObject({ booked: [] })
    await call('documents.save', { id, kind: 'invoice_in' })
    expect(await call('documents.get', { id })).toMatchObject({ kind: 'invoice_in', amount: -23800 })
    expect((await suggest(id)).problems.join()).not.toContain(words)
  })

  test('the other answer turns amount and side, and finds the customer instead of the supplier (§ 14 Abs. 2 UStG)', async () => {
    const name = 'Möbelhaus Ahorn GmbH'
    savePartner(w.db, c, { kind: 'supplier', name })
    const customer = savePartner(w.db, c, { kind: 'customer', name })
    const id = await letters(name)
    await call('documents.save', { id, kind: 'invoice_out' })
    expect(await call('documents.get', { id })).toMatchObject({ kind: 'invoice_out', amount: 23800, partnerId: customer })
    expect(await suggest(id)).toMatchObject({ direction: 'out', credit: false, gross: 23800, problems: [] })
  })

  test('whoever chose the kind before the reading is not asked', async () => {
    const id = await put('gewaehlt.pdf', new Uint8Array(await gutschrift('Holzhandel Jagst GmbH')), { kind: 'invoice_in' })
    expect((await suggest(id)).problems.join()).not.toContain(words)
  })
})

test('an existing entry can take the document; an outgoing invoice posts revenue', async () => {
  const other = testClient(w.db, { vatId: 'DE811907980' })
  const account = w.db.value<string>('SELECT account FROM partners WHERE id = ?', [savePartner(w.db, other, { kind: 'customer', name: 'Café Morgenrot' })])!
  const bytes = await paper({ from: 'Test GmbH', vatId: 'DE811907980', to: 'Café Morgenrot', number: 'A-9', date: '10.12.2026', items: [['Beratung', '200,00 €']], sums: [['Nettobetrag', '200,00 €'], ['zzgl. 19 % USt', '38,00 €'], ['Gesamtbetrag', '238,00 €']] })
  const { body } = await send(w, other.id, [{ name: 'a9.pdf', bytes }])
  await readWaiting(w.db)
  const id = body.taken[0]!.id
  const { proposal } = await w.call('documents.propose', { clientId: other.id, id })
  expect(proposal).toMatchObject({ direction: 'out', settle: account, light: 'green', lines: [{ account: '8400' }] })
  const posted = await w.call('ledger.post', { clientId: other.id, entries: [{ date: '2026-12-10', amount: 23800, side: 'S', account, contra: '8400', doc1: 'A-9' }] })
  const again = await w.call('documents.propose', { clientId: other.id, id })
  expect(again.proposal).toMatchObject({ light: 'yellow', matches: [{ entryId: posted.ids[0], by: 'number' }] })
  await w.call('documents.link', { clientId: other.id, id, entryId: posted.ids[0] })
  expect((await w.call('documents.get', { clientId: other.id, id })).status).toBe('booked')
  await w.call('documents.unbook', { clientId: other.id, ids: [id] })
  // The entry was made elsewhere and stays.
  expect(w.db.value('SELECT documentId FROM entries WHERE id = ?', [posted.ids[0]])).toBeNull()
})
