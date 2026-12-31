import { beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { XMLParser } from 'fast-xml-parser'
import { type AbroadFile, abroadTransfers } from '../../src/core/bank/abroad.ts'
import { bankDay } from '../../src/core/bank/target.ts'
import { addDays, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { camtStatement, type DemoLine } from '../../src/server/modules/bank/demoStatement.ts'
import { type DocumentRow, readDocument } from '../../src/server/modules/files/service.ts'
import { ledgerBalance } from '../../src/server/modules/bank/accounts.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { currentClient, type World, world } from '../helpers.ts'

const own = 'DE02120300000000202051'
const parser = new XMLParser({ parseTagValue: false, ignoreAttributes: false, isArray: (n) => ['PmtInf', 'CdtTrfTxInf'].includes(n) })

/** Anlage 3 DFÜ-Abkommen (26.11), chapter 3.1: what a payment abroad must name. */
const file: AbroadFile = {
  messageId: 'OK-7-1', createdAt: '2026-11-24T09:30:47+01:00', owner: { name: 'Möbel Süd GmbH', iban: own, bic: 'BYLADEM1001', currency: 'EUR' },
  groups: [{ id: 'OK-7-1-1', date: '2026-11-27', collective: false, payments: [
    { endToEndId: 'P1-INV 5512', amount: 240_000, currency: 'USD', name: 'Cascadia Veneer & Söhne Inc.', account: '3756478365', bic: 'CHASUS33XXX', bank: null, address: { street: '18 Mill Road', zip: '97103', city: 'Astoria, OR', country: 'US' }, charges: 'OUR', text: 'Invoice CV-5512 – 2 % off' },
    { endToEndId: 'P2', amount: 50_000, currency: 'USD', name: 'Casa Azul', account: '002010077777777771', bic: null, bank: { name: 'Banco Ejemplo', city: 'Puebla', country: 'MX' }, address: { street: '', zip: '', city: 'Puebla', country: 'MX' }, charges: 'SHA', text: 'Rg 1' },
  ] }, { id: 'OK-7-1-2', date: '2026-11-30', collective: false, payments: [
    { endToEndId: 'P3', amount: 1_200_000, currency: 'JPY', name: 'Kiri KK', account: 'CH9300762011623852957', bic: 'ABCDCHZZXXX', bank: null, address: { street: 'Weg 1', zip: '8000', city: 'Zürich', country: 'CH' }, charges: 'BEN', text: '' },
  ] }],
}

describe('Datei AXZ: pain.001 für Auslandszahlungen', () => {
  const xml = abroadTransfers(file)
  const doc = parser.parse(xml).Document.CstmrCdtTrfInitn
  const [[first, second], [third]] = doc.PmtInf.map((p: any) => p.CdtTrfTxInf)
  test('Kopf und Sammler: Anzahl, Summe, Konto mit Währung, kein SEPA und keine Entgeltregel für alle', () => {
    expect([doc.GrpHdr.NbOfTxs, doc.GrpHdr.CtrlSum, doc.GrpHdr.InitgPty.Nm]).toEqual(['3', '14900.00', 'Moebel Sued GmbH'])
    expect(doc.PmtInf[0]).toMatchObject({ PmtMtd: 'TRF', NbOfTxs: '2', CtrlSum: '2900.00', ReqdExctnDt: { Dt: '2026-11-27' }, DbtrAcct: { Id: { IBAN: own }, Ccy: 'EUR' }, DbtrAgt: { FinInstnId: { BICFI: 'BYLADEM1001' } } })
    expect([doc.PmtInf[0].PmtTpInf, doc.PmtInf[0].ChrgBr]).toEqual([undefined, undefined])
  })
  test('Betrag mit Währung, Entgelte SHAR, DEBT und CRED, Yen ohne Nachkommastellen', () => {
    expect([first, second, third].map((t: any) => [t.Amt.InstdAmt['#text'], t.Amt.InstdAmt['@_Ccy'], t.ChrgBr, t.PmtTpInf.SvcLvl.Cd])).toEqual([['2400.00', 'USD', 'DEBT', 'NURG'], ['500.00', 'USD', 'SHAR', 'NURG'], ['12000', 'JPY', 'CRED', 'NURG']])
  })
  test('Bank mit BIC, sonst mit Name, Ort und Land; Konto als IBAN oder als Nummer', () => {
    expect(first.CdtrAgt.FinInstnId).toEqual({ BICFI: 'CHASUS33XXX' })
    expect(second.CdtrAgt.FinInstnId).toEqual({ Nm: 'Banco Ejemplo', PstlAdr: { TwnNm: 'Puebla', Ctry: 'MX' } })
    expect([first.CdtrAcct.Id, third.CdtrAcct.Id]).toEqual([{ Othr: { Id: '3756478365' } }, { IBAN: 'CH9300762011623852957' }])
  })
  test('Empfänger mit Adresse, Umlaute umschrieben, Verwendungszweck', () => {
    expect(first.Cdtr).toEqual({ Nm: 'Cascadia Veneer & Soehne Inc.', PstlAdr: { StrtNm: '18 Mill Road', PstCd: '97103', TwnNm: 'Astoria, OR', Ctry: 'US' } })
    expect(third.Cdtr.PstlAdr.TwnNm).toBe('Zuerich')
    expect([first.RmtInf.Ustrd, third.RmtInf]).toEqual(['Invoice CV-5512 - 2 . off', undefined])
    expect(xml).not.toMatch(/[ÄÖÜäöüß$%*]/)
  })
  /** AXZ_XSD names a folder with the schema of the DK, which may not be passed on. */
  const schemas = process.env.AXZ_XSD
  test.skipIf(!schemas || !existsSync(schemas) || !Bun.which('xmllint'))('Gegen das Schema der DK', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'axz-')), 'file.xml')
    writeFileSync(path, xml)
    expect(Bun.spawnSync(['xmllint', '--noout', '--schema', join(schemas!, 'pain.001.001.09_AXZ_GBIC_5.xsd'), path]).stderr.toString()).toContain('validates')
  })
})

describe('Zahlungen ins Ausland', () => {
  let w: World
  let client: Client
  let accountId: number
  let partnerId: number
  const day = bankDay(today())
  const call = <T = any>(name: string, input: Record<string, unknown> = {}) => w.call<T>(`bank.${name}`, { clientId: client.id, ...input })
  const upload = async (body: string) => {
    const form = new FormData()
    form.append('file', new File([body], 'a.xml'))
    return (await (await w.fetch(`bank/${client.id}/import`, { method: 'POST', body: form })).json()) as any
  }
  const statement = (lines: DemoLine[], currency = 'EUR', number = 1, opening = 0) => camtStatement({ iban: own, currency, owner: 'Test GmbH', number, from: day, to: day, opening, lines })
  const list = async () => (await call('payments')).rows
  const balance = (nr: string) => ledgerBalance(w.db, client.id, nr, addDays(day, 9))
  const abroad = { charges: 'SHA', street: '18 Mill Road', zip: '97103', city: 'Astoria', country: 'US', bank: null }
  const bill = (doc1: string, fxAmount = 110_000, currency = 'USD', amount = 100_000) =>
    post(w.db, client.id, [{ date: addDays(today(), -20), amount, side: 'H', account: '70001', contra: '3559', doc1, currency, fxAmount, fxRate: 1.1, text: 'Acme', dueDate: addDays(today(), -1) }])[0]!
  const xmlOf = (documentId: number) => new TextDecoder().decode(readDocument(w.db, w.db.one<DocumentRow>('SELECT * FROM documents WHERE id = ?', [documentId])!))

  beforeEach(async () => {
    w = await world()
    client = currentClient(w.db, { name: 'Test GmbH' })
    w.db.run("INSERT INTO fxRates VALUES ('USD', ?, 1.12)", [addDays(today(), -1)])
    w.db.run("INSERT INTO fxRates VALUES ('USD', ?, 1.12)", [day])
    accountId = (await call('saveAccount', { kind: 'giro', name: 'Girokonto', account: '1200', iban: own })).id
    partnerId = savePartner(w.db, client, { kind: 'supplier', name: 'Acme Inc', account: '70001', street: '18 Mill Road', zip: '97103', city: 'Astoria', country: 'US' })
  })

  test('Rechnung in Dollar: Zahlbetrag in Dollar, Datei, Kontoauszug, Kursdifferenz wie sonst', async () => {
    const entryId = bill('CV-1')
    const { ids: [id] } = await call('payItems', { kind: 'supplier', date: day, perPartner: true, items: [{ entryId, amount: 110_000, discount: 0 }] })
    let [p] = await list()
    expect(p).toMatchObject({ id, name: 'Acme Inc', amount: 110_000, currency: 'USD', iban: '', text: 'CV-1', partnerId, abroad: { ...abroad }, items: [{ entryId, amount: 100_000, fx: 110_000, discount: 0 }] })
    expect(p.checks.map((c: any) => [c.level, c.text])).toEqual([['block', 'Die Kontonummer oder IBAN fehlt.'], ['block', 'Der BIC fehlt. Ohne BIC braucht die Bank Name, Ort und Land der Bank des Empfängers.']])
    await expect(call('approve', { ids: [id] })).rejects.toThrow('Kontonummer')
    await call('savePayment', { id, kind: 'transfer', purpose: 'supplier', name: p.name, iban: '37564-78365', bic: 'CHASUS33', amount: p.amount, currency: 'USD', text: p.text, date: p.date, partnerId, abroad: { ...abroad, charges: 'OUR' } })
    ;[p] = await list()
    expect(p).toMatchObject({ iban: '3756478365', checks: [], items: [{ entryId, fx: 110_000 }] })

    await call('approve', { ids: [id] })
    const { runs: [run] } = await call('exportPayments', { ids: [id], bankAccountId: accountId })
    expect(run).toMatchObject({ kind: 'transfer', scheme: 'AXZ', currency: 'USD', amount: 110_000, count: 1 })
    const xml = xmlOf(run.documentId)
    expect(xml).toContain('<InstdAmt Ccy="USD">1100.00</InstdAmt>')
    expect(xml).toContain('<ChrgBr>DEBT</ChrgBr>')

    // 1.100 USD cost 982,14 EUR at 1,12; the bill stands in the books with 1.000 EUR.
    await upload(statement([{ date: day, amount: -98_214, name: 'Acme Inc', text: 'CV-1', endToEndId: xml.match(/<EndToEndId>([^<]+)/)![1]!, fx: { currency: 'USD', amount: 110_000 } }]))
    const [row] = (await call('transactions', { accountId, from: day, to: day })).rows
    expect(row.proposal).toMatchObject({ kind: 'payment', paymentIds: [id], lines: [{ amount: -98_214, settles: -100_000, itemId: entryId, contra: '70001' }] })
    await call('book', { items: [{ id: row.id, lines: row.proposal.lines, paymentIds: row.proposal.paymentIds }] })
    expect([balance('70001'), balance('1200'), balance('2661')]).toEqual([0, -98_214, -1_786])
    expect((await call('run', { id: run.id })).payments[0].status).toBe('paid')

    // The next bill knows the account of the last payment.
    const again = bill('CV-2', 55_000, 'USD', 50_000)
    await call('payItems', { kind: 'supplier', date: day, perPartner: true, items: [{ entryId: again, amount: 55_000, discount: 0 }] })
    expect((await list())[0]).toMatchObject({ iban: '3756478365', bic: 'CHASUS33', abroad: { charges: 'OUR' }, checks: [] })
  })

  test('Nennt der Auszug weder Kennung noch Dollar, passt die Zahlung zum Tageskurs', async () => {
    const entryId = bill('CV-1')
    const { ids } = await call('payItems', { kind: 'supplier', date: day, perPartner: true, items: [{ entryId, amount: 110_000, discount: 0 }] })
    const [p] = await list()
    await call('savePayment', { ...p, iban: '3756478365', bic: 'CHASUS33' })
    await call('approve', { ids })
    await call('exportPayments', { ids, bankAccountId: accountId })
    await upload(statement([{ date: day, amount: -99_000, name: 'ACME INC', text: 'AUSLANDSUEBERWEISUNG CV-1' }]))
    const [row] = (await call('transactions', { accountId, from: day, to: day })).rows
    expect(row.proposal).toMatchObject({ kind: 'payment', paymentIds: ids, lines: [{ amount: -99_000, settles: -100_000 }] })
  })

  test('Teilzahlung in Dollar; mehr als offen geht nicht; eine Zahlung je Währung', async () => {
    const [dollars, francs] = [bill('CV-1'), bill('CV-2', 93_000, 'CHF')]
    await expect(call('payItems', { kind: 'supplier', date: day, perPartner: true, items: [{ entryId: dollars, amount: 110_001, discount: 0 }] })).rejects.toThrow('Mehr als offen')
    await call('payItems', { kind: 'supplier', date: day, perPartner: true, items: [{ entryId: dollars, amount: 55_000, discount: 0 }, { entryId: francs, amount: 93_000, discount: 0 }] })
    expect((await list()).map((p: any) => [p.currency, p.amount, p.items[0].amount])).toEqual([['USD', 55_000, 50_000], ['CHF', 93_000, 100_000]])
  })

  test('Skonto von 2 % in Dollar: 1.078 USD schließen die Rechnung über 1.000 €', async () => {
    savePartner(w.db, client, { kind: 'supplier', name: 'Acme Inc', iban: 'CH9300762011623852957', bic: 'UBSWCHZH80A', city: 'Zug', country: 'CH' }, partnerId)
    const entryId = bill('CV-1')
    const { ids } = await call('payItems', { kind: 'supplier', date: day, perPartner: false, items: [{ entryId, amount: 107_800, discount: 2_200 }] })
    expect((await list())[0]).toMatchObject({ amount: 107_800, iban: 'CH9300762011623852957', text: 'CV-1, abzgl. 22,00 Skonto', checks: [], items: [{ amount: 98_000, discount: 2_000, fx: 107_800 }] })
    await call('approve', { ids })
    await call('exportPayments', { ids, bankAccountId: accountId })
    await upload(statement([{ date: day, amount: -96_250, name: 'Acme Inc', text: 'CV-1', fx: { currency: 'USD', amount: 107_800 } }]))
    const [row] = (await call('transactions', { accountId, from: day, to: day })).rows
    expect(row.proposal.lines).toMatchObject([{ amount: -96_250, settles: -98_000, discount: 2_000 }])
    await call('book', { items: [{ id: row.id, lines: row.proposal.lines, paymentIds: ids }] })
    expect([balance('70001'), balance('2661')]).toEqual([0, -1_750])
  })

  test('Vom Dollarkonto: Umsatz in Dollar gehört zur Zahlung; SEPA geht von dort nicht', async () => {
    const usd = (await call('saveAccount', { kind: 'giro', name: 'Dollarkonto', account: '1210', iban: own, currency: 'USD' })).id
    const entryId = bill('CV-1')
    const { ids } = await call('payItems', { kind: 'supplier', date: day, perPartner: true, items: [{ entryId, amount: 110_000, discount: 0 }] })
    const [p] = await list()
    await call('savePayment', { ...p, iban: '3756478365', bic: 'CHASUS33' })
    await call('approve', { ids })
    const { runs: [run] } = await call('exportPayments', { ids, bankAccountId: usd })
    expect(xmlOf(run.documentId)).toContain('<Ccy>USD</Ccy>')
    await upload(statement([{ date: day, amount: -110_000, name: 'Acme Inc', text: 'CV-1' }], 'USD'))
    const [row] = (await call('transactions', { accountId: usd, from: day, to: day })).rows
    expect(row.proposal).toMatchObject({ kind: 'payment', paymentIds: ids, lines: [{ amount: -98_214, settles: -100_000 }] })
    await call('book', { items: [{ id: row.id, lines: row.proposal.lines, paymentIds: row.proposal.paymentIds }] })
    expect([balance('70001'), balance('2661')]).toEqual([0, -1_786])
  })

  test('Euro an ein Konto außerhalb von SEPA; was fehlt, steht da; über 50.000 € der Hinweis auf § 67 AWV', async () => {
    const base = { kind: 'transfer', purpose: 'other', name: 'Örnek AŞ', text: 'Rg 5', date: day, currency: 'EUR', iban: 'TR330006100519786457841326', bic: 'TCZBTR2A' }
    const turkey = { ...abroad, street: '', zip: '', city: 'Izmir', country: 'TR' }
    const { id } = await call('savePayment', { ...base, amount: 5_000_000, abroad: turkey })
    const { id: over } = await call('savePayment', { ...base, amount: 5_000_001, abroad: turkey })
    const { id: homeless } = await call('savePayment', { ...base, amount: 100, abroad: { ...turkey, city: '' } })
    const { id: wrong } = await call('savePayment', { ...base, amount: 200, iban: 'TR330006100519786457841327', bic: 'TCZB', abroad: turkey })
    const { id: plain } = await call('savePayment', { ...base, amount: 300 })
    const { id: local } = await call('savePayment', { ...base, amount: 400, iban: 'FR1420041010050500013M02606', bic: 'PSSTFRPPXXX', abroad: { ...turkey, country: 'FR' } })
    const { id: sepa } = await call('savePayment', { ...base, amount: 5_000_001, iban: 'FR1420041010050500013M02606', bic: 'PSSTFRPPXXX' })
    const checks = Object.fromEntries((await list()).map((p: any) => [p.id, p.checks]))
    expect(checks[id]).toEqual([])
    expect(checks[over]).toMatchObject([{ level: 'warn', text: expect.stringContaining('§ 67 AWV') }])
    expect(checks[homeless]).toMatchObject([{ level: 'block', text: expect.stringContaining('Ort und Land') }])
    expect(checks[wrong].map((c: any) => c.level)).toEqual(['block', 'block'])
    expect(checks[plain]).toMatchObject([{ level: 'block', text: expect.stringContaining('keine SEPA-Zahlung') }])
    expect(checks[local]).toMatchObject([{ level: 'warn', text: expect.stringContaining('SEPA') }])
    expect(checks[sepa]).toMatchObject([{ level: 'warn', text: expect.stringContaining('§ 67 AWV') }])
  })

  test('SEPA und Ausland zusammen gewählt: je Währung eine Datei; Freigabe gilt für Währung und Entgelte', async () => {
    const make = (over: Record<string, unknown>) => call('savePayment', { kind: 'transfer', purpose: 'other', name: 'Wer', text: 'x', date: day, amount: 10_000, iban: '123456', bic: 'CHASUS33', currency: 'USD', abroad, ...over }).then((r) => r.id as number)
    const ids = [await make({}), await make({ currency: 'CAD' }), await make({ iban: 'DE02100100100006820101', currency: 'EUR', bic: null, abroad: null })]
    await call('approve', { ids })
    w.db.run("UPDATE bankPayments SET currency = 'GBP' WHERE id = ?", [ids[0]!])
    await expect(call('exportPayments', { ids, bankAccountId: accountId })).rejects.toThrow('nach der Freigabe geändert')
    w.db.run("UPDATE bankPayments SET currency = 'USD' WHERE id = ?", [ids[0]!])
    const { runs } = await call('exportPayments', { ids, bankAccountId: accountId })
    expect(runs.map((r: any) => [r.scheme, r.currency, r.amount])).toEqual([['AXZ', 'USD', 10_000], ['AXZ', 'CAD', 10_000], [null, 'EUR', 10_000]])
    await expect(make({ purpose: 'salary' })).rejects.toThrow('SEPA')
    await expect(make({ currency: 'XXQ' })).rejects.toThrow()
    await expect(make({ currency: 'USD', abroad: null })).rejects.toThrow('Ausland')
  })

  /** From the list of open items to the file: one payment for one bill. */
  const send = async (entryId: number, amount: number) => {
    const { ids: [id] } = await call('payItems', { kind: 'supplier', date: day, perPartner: false, items: [{ entryId, amount, discount: 0 }] })
    await call('savePayment', { ...(await list()).find((p: any) => p.id === id), iban: '3756478365', bic: 'CHASUS33' })
    await call('approve', { ids: [id] })
    const { runs: [run] } = await call('exportPayments', { ids: [id], bankAccountId: accountId })
    return { id: id as number, runId: run.id as number }
  }
  const openRows = async () => (await call('transactions', { accountId, from: day, to: day, state: 'open' })).rows
  const take = (rows: any[]) => call('book', { items: rows.map((r) => ({ id: r.id, lines: r.proposal.lines, paymentIds: r.proposal.paymentIds })) })
  const offered = async () => (await call('suggestions', { kind: 'supplier', date: day, next: day })).map((s: any) => [s.doc1, s.open, s.fx?.open, s.pending])

  test('Nach einer gebuchten Teilzahlung ist sie überall bezahlt, der Rest lässt sich zahlen und findet seinen Umsatz', async () => {
    const entryId = bill('CV-1')
    const first = await send(entryId, 55_000)
    expect(await offered()).toEqual([['CV-1', 100_000, 110_000, true]])
    await upload(statement([{ date: day, amount: -48_000, name: 'Acme Inc', text: 'CV-1', fx: { currency: 'USD', amount: 55_000 } }]))
    await take(await openRows())
    expect(balance('70001')).toBe(-50_000)
    expect((await call('runs')).map((r: any) => [r.count, r.paid])).toEqual([[1, 1]])
    expect((await call('payments', { state: 'done' })).rows).toMatchObject([{ id: first.id, status: 'paid' }])
    // The rest of the invoice is due; the paid half is no longer planned. On a day without banks the booking lies ahead and counts from its day on.
    expect((await call('liquidity')).outgoing).toBe(day === today() ? 50_000 : 100_000)
    expect(await offered()).toEqual([['CV-1', 50_000, 55_000, false]])

    const second = await send(entryId, 55_000)
    await upload(statement([{ date: day, amount: -47_900, name: 'Acme Inc', text: 'CV-1 Rest', fx: { currency: 'USD', amount: 55_000 } }], 'EUR', 2, -48_000))
    const [row] = await openRows()
    expect(row.proposal.paymentIds).toEqual([second.id])
    await take([row])
    expect([balance('70001'), (await call('run', { id: second.runId })).payments[0].status]).toEqual([0, 'paid'])
  })

  test('Zwei gleiche Zahlungen: jede Rechnung bekommt ihren Umsatz, keine zwei', async () => {
    const [one, two] = [await send(bill('CV-1'), 110_000), await send(bill('CV-2'), 110_000)]
    const usd = { currency: 'USD', amount: 110_000 }
    // The second line names the first bill: the number counts more than the order.
    await upload(statement([{ date: day, amount: -98_214, name: 'Acme Inc', text: 'CV-2', fx: usd }, { date: day, amount: -98_214, name: 'Acme Inc', text: 'CV-1', fx: usd }]))
    const rows = await openRows()
    const byText = Object.fromEntries(rows.map((r: any) => [r.text, [r.proposal.paymentIds, r.proposal.lines[0].doc1, r.proposal.confidence >= 0.9]]))
    expect(byText).toEqual({ 'CV-1': [[one.id], 'CV-1', true], 'CV-2': [[two.id], 'CV-2', true] })
    // A list that was drawn before somebody else booked must not settle a payment twice.
    const [first, second] = rows
    await take([first])
    await expect(call('book', { items: [{ id: second.id, lines: first.proposal.lines, paymentIds: first.proposal.paymentIds }] })).rejects.toThrow('schon mit einem anderen Umsatz')
    await take([second])
    expect([balance('70001'), await offered()]).toEqual([0, []])
  })
  test('Ohne Nummer auf dem Auszug ist bei zwei gleichen Zahlungen keine sicher, und es ist nicht zweimal dieselbe', async () => {
    const sent = [await send(bill('CV-1'), 110_000), await send(bill('CV-2'), 110_000)].map((s) => s.id)
    const usd = { currency: 'USD', amount: 110_000 }
    await upload(statement([1, 2].map((n) => ({ date: day, amount: -98_214 - n, name: 'Acme Inc', text: 'AUSLANDSZAHLUNG', fx: usd }))))
    const rows = await openRows()
    expect(rows.flatMap((r: any) => r.proposal.paymentIds).sort()).toEqual(sent)
    expect(rows.every((r: any) => r.proposal.confidence < 0.9)).toBe(true)
  })
  test('Nennt der Umsatz eine andere Rechnung, ist es nicht diese Zahlung', async () => {
    await send(bill('CV-1'), 110_000)
    bill('CV-5512')
    await upload(statement([{ date: day, amount: -98_214, name: 'Acme Inc', text: 'CV-5512', fx: { currency: 'USD', amount: 110_000 } }]))
    expect((await openRows())[0].proposal).toMatchObject({ kind: 'item', lines: [{ doc1: 'CV-5512' }] })
  })

  // 10.000 JPY at 163 are 61,35 EUR: a cent is more than a yen, so the rest cannot be computed back from the euro.
  test.each([['JPY', 163, 1_000_000, 6_135, 300_000], ['HUF', 392.5, 10_000_000, 25_478, 3_333_300], ['USD', 1.12, 110_003, 98_217, 33_333]] as const)('Rest nach einer Teilzahlung in %s auf den Cent', async (currency, rate, fxAmount, amount, part) => {
    for (const d of [addDays(today(), -1), day]) w.db.run('INSERT OR REPLACE INTO fxRates VALUES (?, ?, ?)', [currency, d, rate])
    const entryId = bill('P-1', fxAmount, currency, amount)
    await send(entryId, part)
    await upload(statement([{ date: day, amount: -Math.round(part / rate), name: 'Acme Inc', text: 'P-1', fx: { currency, amount: part } }]))
    await take(await openRows())
    const [[, euro, rest]] = await offered()
    expect(rest).toBe(fxAmount - part)
    await call('payItems', { kind: 'supplier', date: day, perPartner: false, items: [{ entryId, amount: rest, discount: 0 }] })
    expect((await list())[0]).toMatchObject({ amount: rest, items: [{ amount: euro, fx: rest }] })
  })
})
