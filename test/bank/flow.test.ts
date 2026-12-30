import { beforeEach, describe, expect, test } from 'bun:test'
import { zipSync } from 'fflate'
import type { Client } from '../../src/server/module.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { type DemoLine, camtStatement } from '../../src/server/modules/bank/demoStatement.ts'
import { ledgerBalance } from '../../src/server/modules/bank/accounts.ts'
import { addPayments } from '../../src/server/modules/bank/service.ts'
import { type DocumentRow, readDocument } from '../../src/server/modules/files/service.ts'
import { addDays, today } from '../../src/core/dates.ts'
import { addBankDays, bankDay } from '../../src/core/bank/target.ts'
import { currentClient, type World, world } from '../helpers.ts'

// Test IBANs of the Deutsche Bundesbank and from Wikipedia.
const own = 'DE89370400440532013000'
const theirs = 'DE02120300000000202051'
const saver = 'DE02500105170137075030'

let w: World
let client: Client
let accountId: number
const call = <T = any>(name: string, input: Record<string, unknown> = {}) => w.call<T>(`bank.${name}`, { clientId: client.id, ...input })
const range = { from: '2026-01-01', to: '2026-12-31' }
const transactions = (state = 'open', id = accountId) => call('transactions', { accountId: id, state, ...range })

const upload = async (files: { name: string; body: string | Uint8Array }[], fields: Record<string, string> = {}, clientId = client.id) => {
  const form = new FormData()
  for (const f of files) form.append('file', new File([f.body as BlobPart], f.name))
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  const response = await w.fetch(`bank/${clientId}/import`, { method: 'POST', body: form })
  return { status: response.status, body: (await response.json()) as any }
}
const statement = (number: number, opening: number, lines: DemoLine[], day = lines.at(-1)!.date) => ({ name: `auszug-${number}.xml`, body: camtStatement({ iban: own, owner: 'Test GmbH', number, from: day, to: day, opening, lines }) })

beforeEach(async () => {
  w = await world()
  client = currentClient(w.db, { name: 'Test GmbH' })
  accountId = (await call('saveAccount', { kind: 'giro', name: 'Girokonto', account: '1200', iban: own })).id
})

describe('Einlesen', () => {
  test('Auszug, dann derselbe Umsatz in einer anderen Datei', async () => {
    const lines = [{ date: '2026-03-02', amount: 11_900, name: 'Muster AG', iban: theirs, text: 'RE-2026-001' }, { date: '2026-03-02', amount: -500, text: 'Kontoführung' }]
    const first = await upload([statement(1, 100_000, lines)])
    expect(first.body[0].statements[0]).toMatchObject({ added: 2, duplicates: 0, number: '1', problems: [] })
    expect((await upload([statement(1, 100_000, lines)])).body[0]).toMatchObject({ state: 'error', error: expect.stringContaining('schon eingelesen') })
    const again = await upload([statement(7, 100_000, [...lines, { date: '2026-03-02', amount: -500, text: 'Kontoführung' }])])
    expect(again.body[0].statements[0]).toMatchObject({ added: 1, duplicates: 2 })
    expect((await transactions()).counts).toEqual({ open: 3, booked: 0, ignored: 0, archived: 0 })
  })

  test('Eine lange Liste lässt sich Seite für Seite ganz lesen', async () => {
    await upload([statement(1, 0, [100, 200, 300, 400, 500].map((amount, i) => ({ date: `2026-03-0${i + 2}`, amount })))])
    const page = async (offset: number) => (await call('transactions', { accountId, state: 'all', ...range, limit: 2, offset })).rows.map((t: any) => t.amount)
    expect([await page(0), await page(2), await page(4)]).toEqual([[500, 400], [300, 200], [100]])
  })

  test('ZIP mit zwei Tagen; ein fehlender Auszug fällt auf', async () => {
    const files = Object.fromEntries([statement(1, 0, [{ date: '2026-03-02', amount: 1_000 }]), statement(2, 1_000, [{ date: '2026-03-03', amount: 2_000 }]), statement(4, 3_700, [{ date: '2026-03-05', amount: 1 }])].map((f) => [f.name, new TextEncoder().encode(f.body)]))
    const { body } = await upload([{ name: 'woche.zip', body: zipSync(files) }])
    expect(body.map((r: any) => r.state)).toEqual(['done', 'done', 'done'])
    const list = await call('statements', { accountId })
    expect(list.map((s: any) => s.gap)).toEqual(['Auszug 3 fehlt. Der Bestand springt um 7,00.', null, null])
  })

  test('Unbekanntes Konto: Vorschlag mit Bank, danach geht es', async () => {
    const file = { name: 'neu.xml', body: camtStatement({ iban: theirs, owner: 'Test GmbH', number: 1, from: '2026-03-02', to: '2026-03-02', opening: 0, lines: [{ date: '2026-03-02', amount: 5 }] }) }
    const { body } = await upload([file])
    expect(body[0]).toMatchObject({ state: 'account', iban: theirs, bankName: 'Deutsche Kreditbank Berlin' })
    await call('saveAccount', { kind: 'giro', name: 'Zweitkonto', account: body[0].suggestion, iban: theirs })
    expect((await upload([file])).body[0].state).toBe('done')
  })

  test('CSV: Zuordnung einmal angeben, beim nächsten Mal bekannt', async () => {
    const csv = (day: string) => `Tag;Wer;Wofür;Euro\n${day};Bäcker;Brötchen;-12,50\n${day};Kunde;Rechnung 77;100,00\n`
    const { body } = await upload([{ name: 'a.csv', body: csv('02.03.2026') }], { accountId: String(accountId) })
    expect(body[0].state).toBe('mapping')
    expect(body[0].header).toEqual(['Tag', 'Wer', 'Wofür', 'Euro'])
    const mapping = { date: 'Tag', amount: 'Euro', name: 'Wer', text: ['Wofür'], decimal: ',' }
    const done = await upload([{ name: 'a.csv', body: csv('02.03.2026') }], { accountId: String(accountId), mapping: JSON.stringify(mapping) })
    expect(done.body[0].statements[0].added).toBe(2)
    const next = await upload([{ name: 'b.csv', body: csv('03.03.2026') }], { accountId: String(accountId) })
    expect(next.body[0].statements[0].added).toBe(2)
    expect((await transactions()).rows.map((r: any) => r.amount)).toEqual([-1_250, 10_000, -1_250, 10_000])
    expect((await upload([{ name: 'c.csv', body: csv('04.03.2026') }], { accountId: String(accountId), mapping: '{"date":5}' })).status).toBe(400)
  })
})

test('CSV mit eigener IBAN in jeder Zeile geht auf dieses Konto, auch wenn ein anderes offen ist', async () => {
  const { id: other } = await call('saveAccount', { kind: 'savings', name: 'Tagesgeld', account: '1210', iban: saver })
  const csv = `Auftragskonto;Buchungstag;Beguenstigter/Zahlungspflichtiger;Verwendungszweck;Kontonummer/IBAN;Betrag;Waehrung\n${own};02.03.26;Test GmbH;Umbuchung;${saver};-100,00;EUR\n${own};03.03.26;Test GmbH;Umbuchung;${saver};-50,00;EUR\n`
  const { body } = await upload([{ name: 'umsaetze.csv', body: csv }], { accountId: String(other) })
  expect(body[0]).toMatchObject({ state: 'mapping', accountId, preset: 'Sparkasse (CSV-CAMT)' })
  const done = await upload([{ name: 'umsaetze.csv', body: csv }], { accountId: String(other), mapping: JSON.stringify(body[0].mapping) })
  expect(done.body[0].statements[0]).toMatchObject({ accountId, added: 2 })
  const { rows } = await transactions()
  expect(rows[0].proposal).toMatchObject({ kind: 'transfer', lines: [{ contra: '1360', amount: -10_000 }] })
})

test('Liquidität: Kontostand, Fälliges und Geplantes, nichts doppelt', async () => {
  await upload([statement(1, 100_000, [{ date: addDays(today(), -1), amount: 1_000 }])])
  savePartner(w.db, client, { kind: 'customer', name: 'Kunde', account: '10001' })
  savePartner(w.db, client, { kind: 'supplier', name: 'Lieferant', account: '70001', iban: theirs })
  const day = addDays(today(), -3)
  const [, bill] = post(w.db, client.id, [
    { date: day, amount: 50_000, side: 'S', account: '10001', contra: '8400', doc1: 'A1', dueDate: addDays(today(), 10) },
    { date: day, amount: 30_000, side: 'H', account: '70001', contra: '3400', doc1: 'B1', dueDate: addDays(today(), 5) },
    { date: day, amount: 99_000, side: 'H', account: '70001', contra: '3400', doc1: 'B2', dueDate: addDays(today(), 60) },
  ])
  expect(await call('liquidity')).toMatchObject({ balance: 101_000, incoming: 50_000, outgoing: 30_000 })
  addPayments(w.db, client.id, [{ kind: 'transfer', purpose: 'supplier', name: 'Lieferant', iban: theirs, amount: 30_000, text: 'B1', date: today(), entryId: bill }, { kind: 'transfer', purpose: 'tax', name: 'Finanzamt', iban: theirs, amount: 7_000, text: 'USt', date: today() }])
  expect((await call('liquidity')).outgoing).toBe(37_000)
})

describe('Buchen', () => {
  let customer: string
  beforeEach(() => {
    const id = savePartner(w.db, client, { kind: 'customer', name: 'Muster AG', account: '10001', iban: theirs, termDays: 30, discountDays: 10, discountPercent: 2 })
    customer = '10001'
    expect(id).toBeDefined()
    post(w.db, client.id, [
      { date: '2026-03-02', amount: 119_000, side: 'S', account: customer, contra: '8400', doc1: 'RE-2026-001', text: 'Lieferung' },
      { date: '2026-03-03', amount: 23_800, side: 'S', account: customer, contra: '8400', doc1: 'RE-2026-002', text: 'Lieferung' },
    ])
  })

  test('Skonto: Vorschlag, buchen, Steuer berichtigt, zurücknehmen', async () => {
    // 119.000 less 2 % = 116.620; the discount of 2.380 splits into 2.000 net and 380 VAT (§ 17 UStG).
    await upload([statement(1, 0, [{ date: '2026-03-09', amount: 116_620, name: 'Muster AG', iban: theirs, text: 'RE 2026-001 abzgl. Skonto' }])])
    const [row] = (await transactions()).rows
    expect(row.proposal).toMatchObject({ kind: 'item', confidence: 0.95, lines: [{ amount: 116_620, contra: customer, discount: 2_380, taxKey: '3', doc1: 'RE-2026-001' }] })
    expect(await call('book', { items: [{ id: row.id, lines: row.proposal.lines }] })).toEqual({ booked: 1, failed: [] })
    expect(ledgerBalance(w.db, client.id, '1200', '2026-12-31')).toBe(116_620)
    expect(ledgerBalance(w.db, client.id, customer, '2026-12-31')).toBe(23_800)
    expect(ledgerBalance(w.db, client.id, '1776', '2026-12-31')).toBe(-(19_000 + 3_800 - 380))
    const state = await call('reconcile', { accountId, until: '2026-12-31' })
    expect(state).toMatchObject({ bank: 116_620, ledger: 116_620, difference: 0 })
    await expect(call('book', { items: [{ id: row.id, lines: row.proposal.lines }] })).rejects.toThrow('schon gebucht')
    await call('undo', { ids: [row.id] })
    expect(ledgerBalance(w.db, client.id, '1200', '2026-12-31')).toBe(0)
    expect((await transactions()).counts.open).toBe(1)
  })

  test('Aufteilung muss den Umsatz ergeben', async () => {
    await upload([statement(1, 0, [{ date: '2026-03-09', amount: -10_000, name: 'Baumarkt' }])])
    const [row] = (await transactions()).rows
    await expect(call('book', { items: [{ id: row.id, lines: [{ amount: -6_000, contra: '4980' }, { amount: -3_000, contra: '1800' }] }] })).rejects.toThrow('Die Aufteilung ergibt -90,00, der Umsatz ist -100,00.')
    await call('book', { items: [{ id: row.id, lines: [{ amount: -6_000, contra: '4980', taxKey: '9' }, { amount: -4_000, contra: '1800' }] }] })
    expect(ledgerBalance(w.db, client.id, '1800', '2026-12-31')).toBe(4_000)
    const booked = (await transactions('booked')).rows[0].bookings
    expect(booked).toHaveLength(2)
  })

  test('Festgeschriebene Buchung wird storniert, nicht gelöscht', async () => {
    await upload([statement(1, 0, [{ date: '2026-03-09', amount: -10_000, name: 'Baumarkt' }])])
    const [row] = (await transactions()).rows
    await call('book', { items: [{ id: row.id, lines: [{ amount: -10_000, contra: '4980' }] }] })
    for (const b of w.db.all<{ id: number }>('SELECT id FROM batches WHERE clientId = ?', [client.id])) await w.call('ledger.commit', { clientId: client.id, id: b.id }).catch(() => w.call('ledger.commitBatch', { clientId: client.id, id: b.id }))
    await call('undo', { ids: [row.id] })
    expect(ledgerBalance(w.db, client.id, '1200', '2026-12-31')).toBe(0)
    expect(w.db.value<number>("SELECT COUNT(*) FROM entries WHERE clientId = ? AND origin LIKE 'reversal:%'", [client.id])).toBe(1)
    expect((await transactions()).counts.open).toBe(1)
    expect((await call('reconcile', { accountId, until: '2026-12-31' })).lone).toEqual({ count: 0, amount: 0 })
  })

  test('Lernt aus Buchungen und macht den zweiten Vorschlag selbst', async () => {
    const line = (date: string) => ({ date, amount: -4_760, name: 'Putzteam Nord', iban: saver, text: 'Reinigung' })
    await upload([statement(1, 0, [line('2026-03-09')])])
    const [first] = (await transactions()).rows
    expect(first.proposal).toBeNull()
    await call('book', { items: [{ id: first.id, lines: [{ amount: -4_760, contra: '4250', taxKey: '9' }] }] })
    await upload([statement(2, -4_760, [line('2026-04-09')])])
    const [second] = (await transactions()).rows
    expect(second.proposal).toMatchObject({ kind: 'rule', reason: 'Einmal so gebucht', lines: [{ contra: '4250', taxKey: '9' }] })
    expect(await call('rules')).toMatchObject([{ iban: saver, name: 'Putzteam Nord', account: '4250', source: 'learned', hits: 1 }])
  })

  test('Vorhandene Buchung verknüpfen statt doppelt buchen', async () => {
    const [entryId] = post(w.db, client.id, [{ date: '2026-03-08', amount: 23_800, side: 'S', account: '1200', contra: customer, doc1: 'RE-2026-002' }])
    await upload([statement(1, 0, [{ date: '2026-03-09', amount: 23_800, name: 'Muster AG', text: 'RE-2026-002' }])])
    const [row] = (await transactions()).rows
    expect(row.proposal).toMatchObject({ kind: 'entry', entryId })
    await call('book', { items: [{ id: row.id, entryIds: [entryId] }] })
    expect(ledgerBalance(w.db, client.id, '1200', '2026-12-31')).toBe(23_800)
    await call('undo', { ids: [row.id] })
    expect(ledgerBalance(w.db, client.id, '1200', '2026-12-31')).toBe(23_800)
  })

  test('Unterschied zwischen Bank und Buchhaltung ist vollständig erklärt', async () => {
    await call('saveAccount', { id: accountId, kind: 'giro', name: 'Girokonto', account: '1200', iban: own, startDate: '2026-03-09', startBalance: 50_000 })
    post(w.db, client.id, [
      { date: '2026-01-05', amount: 48_000, side: 'S', account: '1200', contra: '0800' },
      { date: '2026-03-09', amount: 700, side: 'H', account: '1200', contra: '4930' },
    ])
    await upload([statement(1, 50_000, [{ date: '2026-03-09', amount: 12_345, name: 'Wer?' }, { date: '2026-03-09', amount: -45, name: 'Bank' }])])
    const s = await call('reconcile', { accountId, until: '2026-12-31' })
    expect(s).toMatchObject({ bank: 62_300, ledger: 47_300, difference: 15_000, start: 2_000, open: { count: 2, amount: 12_300 }, lone: { count: 1, amount: -700 }, shifted: 0 })
    expect(s.start + s.open.amount - s.lone.amount + s.shifted).toBe(s.difference)
  })
})

describe('Zahlungen', () => {
  const day = bankDay(today())
  let bill: number
  beforeEach(() => {
    savePartner(w.db, client, { kind: 'supplier', name: 'Holz Müller GmbH', account: '70001', iban: theirs, termDays: 30, discountDays: 14, discountPercent: 2 })
    ;[bill] = post(w.db, client.id, [{ date: addDays(today(), -3), amount: 119_000, side: 'H', account: '70001', contra: '3400', doc1: 'R4711', text: 'Eiche', dueDate: addDays(today(), 27) }]) as [number]
  })
  const list = async () => (await call('payments')).rows

  test('Vorschlag mit Skonto, Freigabe durch zweite Person, Datei, Kontoauszug, bezahlt', async () => {
    const [offer] = await call('suggestions', { kind: 'supplier', date: day, next: addDays(day, 14) })
    expect(offer).toMatchObject({ entryId: bill, open: 119_000, discount: 2_380, why: 'discount', pending: false })
    await call('payItems', { kind: 'supplier', date: day, perPartner: true, items: [{ entryId: bill, amount: 116_620, discount: 2_380 }] })
    await expect(call('payItems', { kind: 'supplier', date: day, perPartner: true, items: [{ entryId: bill, amount: 1, discount: 0 }] })).rejects.toThrow('steht schon auf der Zahlungsliste')
    const [p] = await list()
    expect(p).toMatchObject({ name: 'Holz Müller GmbH', amount: 116_620, text: 'R4711, abzgl. 23,80 Skonto', status: 'open', checks: [] })

    await call('saveSettings', { fourEyes: true, booking: 'statement', collective: true })
    await expect(call('approve', { ids: [p.id] })).rejects.toThrow('zweite Person')
    await expect(call('exportPayments', { ids: [p.id], bankAccountId: accountId })).rejects.toThrow('noch nicht freigegeben')
    await call('saveSettings', { fourEyes: false, booking: 'statement', collective: true })
    await call('approve', { ids: [p.id] })
    const { runs: [run] } = await call('exportPayments', { ids: [p.id], bankAccountId: accountId })
    expect(run).toMatchObject({ kind: 'transfer', amount: 116_620, count: 1 })
    const xml = new TextDecoder().decode(readDocument(w.db, w.db.one<DocumentRow>('SELECT * FROM documents WHERE id = ?', [run.documentId])!))
    expect(xml).toContain('pain.001.001.09')
    expect(xml).toContain('<CtrlSum>1166.20</CtrlSum>')
    expect(await list()).toHaveLength(0)

    const e2e = xml.match(/<EndToEndId>([^<]+)/)![1]!
    await upload([statement(1, 0, [{ date: day, amount: -116_620, name: 'Holz Müller GmbH', iban: theirs, text: p.text, endToEndId: e2e }])])
    const [row] = (await call('transactions', { accountId, from: day, to: day })).rows
    expect(row.proposal).toMatchObject({ kind: 'payment', paymentIds: [p.id], confidence: 0.99 })
    await call('book', { items: [{ id: row.id, lines: row.proposal.lines, paymentIds: row.proposal.paymentIds }] })
    expect(ledgerBalance(w.db, client.id, '70001', addDays(day, 5))).toBe(0)
    expect((await call('run', { id: run.id })).payments[0].status).toBe('paid')
    await expect(call('cancelRun', { id: run.id })).rejects.toThrow('schon auf dem Kontoauszug')
    await call('undo', { ids: [row.id] })
    expect((await call('run', { id: run.id })).payments[0].status).toBe('exported')
    await call('cancelRun', { id: run.id })
    expect(await list()).toMatchObject([{ status: 'open', note: 'Datei zurückgenommen' }])
  })

  test('Einstellung Geldtransit: gleich beim Export gebucht, Rücknahme bucht zurück', async () => {
    await call('saveSettings', { fourEyes: false, booking: 'transit', collective: true })
    await call('payItems', { kind: 'supplier', date: day, perPartner: true, items: [{ entryId: bill, amount: 119_000, discount: 0 }] })
    const [p] = await list()
    await call('approve', { ids: [p.id] })
    const { runs: [run] } = await call('exportPayments', { ids: [p.id], bankAccountId: accountId })
    expect(ledgerBalance(w.db, client.id, '70001', addDays(day, 5))).toBe(0)
    expect(ledgerBalance(w.db, client.id, '1360', addDays(day, 5))).toBe(-119_000)
    await call('cancelRun', { id: run.id })
    expect(ledgerBalance(w.db, client.id, '1360', addDays(day, 5))).toBe(0)
  })

  test('Falsche IBAN blockt, abweichende IBAN warnt', async () => {
    const base = { kind: 'transfer', purpose: 'other', name: 'Holz Müller GmbH', amount: 100, text: 'Test', date: day }
    const { id: wrong } = await call('savePayment', { ...base, iban: 'DE02120300000000202052' })
    const { id: other } = await call('savePayment', { ...base, iban: saver, partnerId: w.db.value('SELECT id FROM partners WHERE account = ?', ['70001']) })
    const checks = Object.fromEntries((await list()).map((p: any) => [p.id, p.checks]))
    expect(checks[wrong][0].level).toBe('block')
    expect(checks[other][0]).toEqual({ level: 'warn', text: 'Die IBAN weicht von den Stammdaten ab. Bitte beim Empfänger nachfragen, nicht per E-Mail.' })
    await expect(call('approve', { ids: [wrong] })).rejects.toThrow('Holz Müller GmbH')
  })

  test('Lastschrift nur mit Mandat und Gläubiger-ID, einen Banktag voraus', async () => {
    const partnerId = savePartner(w.db, client, { kind: 'customer', name: 'Kunde Ost', account: '10005', iban: theirs })
    const { id } = await call('savePayment', { kind: 'debit', purpose: 'customer', name: 'Kunde Ost', iban: theirs, amount: 5_000, text: 'Beitrag', date: today(), partnerId })
    await expect(call('approve', { ids: [id] })).rejects.toThrow('Es gibt kein SEPA-Mandat.')
    await call('saveMandate', { partnerId, iban: theirs, ref: 'M-0001', date: addDays(today(), -30), scheme: 'CORE', once: false })
    await call('approve', { ids: [id] })
    await expect(call('exportPayments', { ids: [id], bankAccountId: accountId })).rejects.toThrow('Gläubiger-Identifikationsnummer')
    w.db.run("UPDATE clients SET creditorId = 'DE98ZZZ09999999999' WHERE id = ?", [client.id])
    const { runs: [run] } = await call('exportPayments', { ids: [id], bankAccountId: accountId })
    expect(run).toMatchObject({ kind: 'debit', scheme: 'CORE', date: addBankDays(today(), 1) })
  })

  test('addPayments: dieselbe Referenz legt nichts doppelt an', async () => {
    const wage = { kind: 'transfer', purpose: 'salary', name: 'A. Muster', iban: theirs, amount: 210_000, text: 'Lohn', date: day, ref: 'payroll:1:net:1' } as const
    const ids = addPayments(w.db, client.id, [wage])
    expect(addPayments(w.db, client.id, [wage])).toEqual(ids)
    expect(await list()).toHaveLength(1)
  })

  test('Bank lehnt eine Zahlung ab (pain.002): steht wieder in der Liste', async () => {
    const { id } = await call('savePayment', { kind: 'transfer', purpose: 'other', name: 'X', iban: theirs, amount: 100, text: 'Test', date: day })
    await call('approve', { ids: [id] })
    const { runs: [run] } = await call('exportPayments', { ids: [id], bankAccountId: accountId })
    const xml = `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.002.001.10"><CstmrPmtStsRpt><OrgnlGrpInfAndSts><OrgnlMsgId>${run.messageId}</OrgnlMsgId><OrgnlMsgNmId>pain.001</OrgnlMsgNmId></OrgnlGrpInfAndSts><OrgnlPmtInfAndSts><OrgnlPmtInfId>${run.messageId}-1</OrgnlPmtInfId><TxInfAndSts><OrgnlEndToEndId>P${id}</OrgnlEndToEndId><TxSts>RJCT</TxSts><StsRsnInf><Rsn><Cd>AC04</Cd></Rsn></StsRsnInf></TxInfAndSts></OrgnlPmtInfAndSts></CstmrPmtStsRpt></Document>`
    expect((await upload([{ name: 'status.xml', body: xml }])).body[0].message).toStartWith('Eine Zahlung hat die Bank abgelehnt.')
    expect(await list()).toMatchObject([{ id, status: 'open', note: 'Von der Bank abgelehnt: Konto aufgelöst' }])
  })
})

test('Rechte: Kennungen eines anderen Mandanten werden abgelehnt', async () => {
  await upload([statement(1, 0, [{ date: '2026-03-09', amount: 100, name: 'A' }])])
  const [row] = (await transactions()).rows
  const { id: ruleId } = await call('saveRule', { name: 'A', account: '4980' })
  const { id: paymentId } = await call('savePayment', { kind: 'transfer', purpose: 'other', name: 'X', iban: theirs, amount: 100, text: 'Test', date: today() })
  const [st] = await call('statements', { accountId })
  const first = client
  client = currentClient(w.db, { name: 'Andere GmbH' })
  const mine = (await call('saveAccount', { kind: 'giro', name: 'Konto', account: '1200', iban: saver })).id
  for (const [name, input] of [
    ['transactions', { accountId, ...range }], ['statements', { accountId }], ['reconcile', { accountId, until: '2026-12-31' }], ['removeAccount', { id: accountId }], ['saveAccount', { id: accountId, kind: 'giro', name: 'Fremd', account: '1210' }],
    ['book', { items: [{ id: row.id, lines: [{ amount: 100, contra: '8400' }] }] }], ['undo', { ids: [row.id] }], ['ignore', { id: row.id, ignored: true }], ['candidates', { id: row.id }], ['attach', { id: row.id, documentId: null }], ['removeStatement', { id: st.id }],
    ['saveRule', { id: ruleId, name: 'B', account: '4980' }], ['approve', { ids: [paymentId] }], ['removePayments', { ids: [paymentId] }], ['savePayment', { id: paymentId, kind: 'transfer', purpose: 'other', name: 'X', iban: saver, amount: 100, text: 'Test', date: today() }],
    ['exportPayments', { ids: [paymentId], bankAccountId: mine }],
  ] as const) await expect(call(name, input), name).rejects.toThrow(/gibt es nicht/)
  expect(await call('removeRule', { id: ruleId })).toBe(false)
  client = first
  expect((await transactions()).counts.open).toBe(1)
  expect((await call('payments')).rows).toHaveLength(1)
})
