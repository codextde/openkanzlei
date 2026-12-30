import { beforeEach, describe, expect, test } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import type { Client } from '../../src/server/module.ts'
import { parseCamt } from '../../src/core/bank/camt.ts'
import { type CsvMapping, parseCsv, readCsv } from '../../src/core/bank/csv.ts'
import { type MatchContext, type MatchItem, type MatchLine, proposeAll, sure } from '../../src/core/bank/match.ts'
import { parseMt940 } from '../../src/core/bank/mt940.ts'
import { ledgerBalance } from '../../src/server/modules/bank/accounts.ts'
import { camtStatement, type DemoLine } from '../../src/server/modules/bank/demoStatement.ts'
import { refreshRates } from '../../src/server/modules/bank/rates.ts'
import { foreignPositions, rateOn } from '../../src/server/modules/bank/service.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { openItems } from '../../src/server/modules/opos/service.ts'
import { currentClient, type World, world } from '../helpers.ts'

const own = 'DE89370400440532013000'
const theirs = 'DE02120300000000202051'

describe('Was die Bank zur fremden Währung schreibt', () => {
  test('CAMT: ursprünglicher Betrag neben dem gebuchten', () => {
    const entry = `<Ntry><Amt Ccy="EUR">982.14</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>2026-06-15</Dt></BookgDt><NtryDtls><TxDtls><AmtDtls><InstdAmt><Amt Ccy="USD">1100.00</Amt></InstdAmt><TxAmt><Amt Ccy="EUR">982.14</Amt></TxAmt></AmtDtls><RmtInf><Ustrd>INV-7</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>`
    const [s] = parseCamt(`<Document><BkToCstmrStmt><Stmt><Acct><Id><IBAN>${own}</IBAN></Id><Ccy>EUR</Ccy></Acct>${entry}</Stmt></BkToCstmrStmt></Document>`)
    expect(s!.lines[0]).toMatchObject({ amount: 98_214, fxCurrency: 'USD', fxAmount: 110_000, fee: 0 })
  })
  test('MT940: OCMT in Feld 86 und Konto in Dollar', () => {
    const [s] = parseMt940(':20:X\n:25:37040044/532013000\n:28C:1\n:60F:C260615EUR0,00\n:61:2606150615C982,14NTRFNONREF\n:86:166?00AUSLANDSUEBERWEISUNG?20INV-7?21OCMT/USD1100,00/EXCH/1,1200/?32ACME INC\n:62F:C260615EUR982,14\n-')
    expect(s!.lines[0]).toMatchObject({ amount: 98_214, fxCurrency: 'USD', fxAmount: 110_000 })
    const [usd] = parseMt940(':20:X\n:25:37040044/532013000USD\n:28C:1\n:60F:C260615USD0,00\n:61:2606150615C1100,00NTRFNONREF\n:62F:C260615USD1100,00\n-')
    expect(usd).toMatchObject({ currency: 'USD', closing: 110_000, lines: [{ fxCurrency: null }] })
  })
  test('CSV: nur die Zeilen in der Währung des Kontos', () => {
    const table = readCsv('Datum;Name;Betrag;Währung\n01.06.2026;A;10,00;EUR\n02.06.2026;B;20,00;USD\n03.06.2026;C;-5,00;EUR\n')
    const mapping: CsvMapping = { date: 'Datum', name: 'Name', amount: 'Betrag', currency: 'Währung', text: [], dateFormat: 'dmy', decimal: ',' }
    expect(parseCsv(table, mapping, { iban: null, currency: 'EUR' })).toMatchObject({ currency: 'EUR', lines: [{ amount: 1_000 }, { amount: -500 }], other: { USD: 1 } })
    expect(parseCsv(table, mapping, { iban: null, currency: 'USD' })).toMatchObject({ currency: 'USD', lines: [{ amount: 2_000 }], other: { EUR: 2 } })
    expect(() => parseCsv(table, mapping, { iban: null, currency: 'CHF' })).toThrow('EUR und USD')
  })
})

describe('Vorschläge für Posten in fremder Währung', () => {
  // 1.100,00 USD, booked at 1,10 = 1.000,00 EUR. On the day of payment one euro is 1,12 dollars: 1.100 / 1,12 = 982,14 EUR.
  const usd = (entryId: number, over: Partial<MatchItem> = {}): MatchItem => ({ entryId, account: '10001', partnerId: 1, name: 'Acme Inc', kind: 'customer', date: '2026-05-04', doc1: `INV-10${entryId}`, open: 100_000, taxKey: null, documentId: null, fx: { currency: 'USD', open: 110_000 }, ...over })
  const context = (items: MatchItem[], discountPercent: number | null = null): MatchContext => ({
    items, partners: [{ id: 1, account: '10001', name: 'Acme Inc', iban: null, kind: 'customer', discountDays: 10, discountPercent }],
    rules: [], own: [], payments: [], entries: [], past: [], accounts: { transit: '1360', fees: '4970' }, chart: 'skr03', deductsVat: true, rate: () => 1.12,
  })
  const line = (over: Partial<MatchLine>): MatchLine => ({ id: 1, date: '2026-06-15', amount: 98_214, name: 'Acme Inc', iban: null, text: '', type: null, code: null, endToEndId: null, batchId: null, fee: 0, returned: false, parts: [], ...over })
  const one = (tx: Partial<MatchLine>, items = [usd(1)], discount: number | null = null) => proposeAll([line(tx)], context(items, discount)).get(1)
  const fx = (amount: number) => ({ currency: 'USD', amount })

  test('Nummer und Betrag in Dollar stimmen: der Posten schließt ganz, der Rest ist Kursdifferenz', () => {
    const p = one({ text: 'INV-101', fx: fx(110_000) })!
    expect(p).toMatchObject({ kind: 'item', lines: [{ amount: 98_214, settles: 100_000, contra: '10001', doc1: 'INV-101', itemId: 1 }] })
    expect(p.confidence).toBeGreaterThanOrEqual(sure)
    expect(p.reason).toContain('1.100,00 USD')
  })
  test('Ohne Dollarbetrag vom Auszug: der Tageskurs muss ungefähr passen', () => {
    expect(one({ text: 'INV-101' })).toMatchObject({ confidence: 0.9, lines: [{ settles: 100_000 }] })
    expect(one({ text: 'INV-101', amount: 94_500 })).toMatchObject({ confidence: 0.75, lines: [{ settles: 100_000 }] })
    expect(one({ text: 'INV-101', amount: 60_000 })?.lines[0]?.settles).toBeUndefined()
    expect(one({ text: 'Danke' })!.confidence).toBeLessThan(sure)
  })
  test('Teilzahlung von 550 USD schließt die Hälfte: 500,00 EUR', () => {
    expect(one({ text: 'INV-101', amount: 49_107, fx: fx(55_000) })).toMatchObject({ kind: 'partial', lines: [{ amount: 49_107, settles: 50_000 }] })
  })
  test('Zwei Rechnungen in einer Zahlung', () => {
    const p = one({ text: 'INV-101 INV-102', amount: 196_428, fx: fx(220_000) }, [usd(1), usd(2)])!
    expect(p.lines.map((l) => [l.amount, l.settles])).toEqual([[98_214, 100_000], [98_214, 100_000]])
  })
  test('Skonto 2 % auf Dollar: 1.078 USD bezahlt, 20,00 EUR Skonto, 980,00 EUR gelten als bezahlt', () => {
    expect(one({ text: 'INV-101', date: '2026-05-10', amount: 96_250, fx: fx(107_800) }, [usd(1)], 2)).toMatchObject({ lines: [{ amount: 96_250, settles: 98_000, discount: 2_000 }] })
  })
  test('Lieferant: Geld geht hinaus', () => {
    const bill = usd(1, { account: '70001', kind: 'supplier', name: 'Acme Inc' })
    expect(one({ text: 'INV-101', amount: -98_214, fx: fx(110_000) }, [bill])).toMatchObject({ lines: [{ amount: -98_214, settles: -100_000 }] })
  })
  test('Ein Eurobetrag wird nicht als Skonto einer Dollarrechnung gelesen', () => {
    expect(one({ text: 'INV-101', amount: 98_000, fx: fx(109_760) }, [usd(1)], 2)!.lines[0]!.discount).toBeUndefined()
  })
})

let w: World
let client: Client
const call = <T = any>(name: string, input: Record<string, unknown> = {}) => w.call<T>(`bank.${name}`, { clientId: client.id, ...input })
const upload = async (body: string | Uint8Array, name = 'a.xml', fields: Record<string, string> = {}) => {
  const form = new FormData()
  form.append('file', new File([body as BlobPart], name))
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  return (await (await w.fetch(`bank/${client.id}/import`, { method: 'POST', body: form })).json()) as any
}
const statement = (number: number, opening: number, lines: DemoLine[], currency = 'EUR', iban = own) => camtStatement({ iban, currency, owner: 'Test GmbH', number, from: lines[0]!.date, to: lines.at(-1)!.date, opening, lines })
const range = { from: '2026-01-01', to: '2026-12-31' }
const open = async (accountId: number) => (await call('transactions', { accountId, state: 'open', ...range })).rows
const balance = (nr: string) => ledgerBalance(w.db, client.id, nr, '2026-12-31')
const rates = (list: [string, number][]) => { for (const [date, rate] of list) w.db.run("INSERT INTO fxRates VALUES ('USD', ?, ?)", [date, rate]) }
const days: [string, number][] = [['2026-05-04', 1.1], ['2026-06-15', 1.12], ['2026-06-16', 1.05], ['2026-12-31', 1.25]]

beforeEach(async () => {
  w = await world()
  client = currentClient(w.db, { name: 'Test GmbH' })
  rates(days)
})
const invoice = (doc1: string, side: 'S' | 'H' = 'S') => {
  const [account, contra] = side === 'S' ? ['10001', '8120'] : ['70001', '3400']
  if (!w.db.value('SELECT 1 FROM partners WHERE clientId = ? AND account = ?', [client.id, account])) savePartner(w.db, client, { kind: side === 'S' ? 'customer' : 'supplier', name: 'Acme Inc', account })
  return post(w.db, client.id, [{ date: '2026-05-04', amount: 100_000, side, account, contra, doc1, currency: 'USD', fxAmount: 110_000, fxRate: 1.1, text: 'Acme' }])[0]!
}

describe('Eurokonto', () => {
  let accountId: number
  beforeEach(async () => {
    accountId = (await call('saveAccount', { kind: 'giro', name: 'Girokonto', account: '1200', iban: own })).id
  })

  test('Kunde zahlt nach Kursverlust: 17,86 EUR Aufwand, Posten ausgeglichen, Rücknahme öffnet ihn', async () => {
    invoice('INV-1')
    await upload(statement(1, 0, [{ date: '2026-06-15', amount: 98_214, name: 'Acme Inc', text: 'INV-1 thanks', fx: { currency: 'USD', amount: 110_000 } }]))
    const [row] = await open(accountId)
    expect(row.proposal.lines).toMatchObject([{ amount: 98_214, settles: 100_000 }])
    expect(await call('book', { items: [{ id: row.id, lines: row.proposal.lines }] })).toEqual({ booked: 1, failed: [] })
    expect([balance('1200'), balance('10001'), balance('2151'), balance('2661')]).toEqual([98_214, 0, 1_786, 0])
    expect(openItems(w.db, client.id, { asOf: '2026-12-31' })).toEqual([])
    expect(await call('reconcile', { accountId, until: '2026-12-31' })).toMatchObject({ bank: 98_214, ledger: 98_214, difference: 0 })
    await call('undo', { ids: [row.id] })
    expect([balance('1200'), balance('10001'), balance('2151')]).toEqual([0, 100_000, 0])
    expect(openItems(w.db, client.id, { asOf: '2026-12-31' })).toHaveLength(1)
  })

  test('Kunde zahlt nach Kursgewinn, Lieferant wird teurer und billiger', async () => {
    // 1.100 / 1,05 = 1.047,62: gain of 47,62 for the claim, loss for the bill.
    invoice('INV-1')
    invoice('B-10', 'H')
    invoice('B-11', 'H')
    const fx = { currency: 'USD', amount: 110_000 }
    await upload(statement(1, 1_000_000, [{ date: '2026-06-16', amount: 104_762, name: 'Acme Inc', text: 'INV-1', fx }, { date: '2026-06-16', amount: -104_762, name: 'Acme Inc', text: 'B-10', fx }, { date: '2026-06-16', amount: -98_214, name: 'Acme Inc', text: 'B-11', fx }]))
    const rows = await open(accountId)
    expect(await call('book', { items: rows.map((r: any) => ({ id: r.id, lines: r.proposal.lines })) })).toEqual({ booked: 3, failed: [] })
    expect([balance('10001'), balance('70001')]).toEqual([0, 0])
    expect([balance('2661'), balance('2151')]).toEqual([-(4_762 + 1_786), 4_762])
    expect(openItems(w.db, client.id, { asOf: '2026-12-31' })).toEqual([])
    expect(balance('1200')).toBe(104_762 - 104_762 - 98_214)
  })

  test('Datei in Dollar geht nicht auf das Eurokonto', async () => {
    const [result] = await upload(statement(1, 0, [{ date: '2026-06-15', amount: 100 }], 'USD'))
    expect(result).toMatchObject({ state: 'account', iban: own, currency: 'USD' })
  })

  test('SEPA geht nur in Euro: Rechnungen in Dollar stehen da, lassen sich aber nicht auswählen', async () => {
    const bill = invoice('B-10', 'H')
    const [offer] = await call('suggestions', { kind: 'supplier', date: '2026-12-29', next: '2026-12-31' })
    expect(offer).toMatchObject({ entryId: bill, fx: { currency: 'USD', open: 110_000 } })
    await expect(call('payItems', { kind: 'supplier', date: '2026-12-29', perPartner: false, items: [{ entryId: bill, amount: 100_000, discount: 0 }] })).rejects.toThrow('USD')
  })
})

describe('Konto in Dollar', () => {
  let accountId: number
  beforeEach(async () => {
    accountId = (await call('saveAccount', { kind: 'giro', name: 'Dollarkonto', account: '1210', iban: own, currency: 'USD' })).id
  })
  const receive = async () => {
    invoice('INV-1')
    await upload(statement(1, 0, [{ date: '2026-06-15', amount: 110_000, name: 'Acme Inc', text: 'INV-1' }], 'USD'))
    return (await open(accountId))[0]
  }

  test('Zahlung kommt zum Kurs des Tages in die Bücher, der Abgleich läuft in Dollar', async () => {
    const row = await receive()
    expect(row).toMatchObject({ amount: 110_000, euro: 98_214, rate: { rate: 1.12, date: '2026-06-15' }, proposal: { lines: [{ amount: 98_214, settles: 100_000 }] } })
    await call('book', { items: [{ id: row.id, lines: row.proposal.lines }] })
    expect([balance('1210'), balance('10001'), balance('2151')]).toEqual([98_214, 0, 1_786])
    expect(w.db.one("SELECT currency, fxAmount, fxRate FROM entries WHERE origin = ? AND contra <> '2151' AND account <> '2151'", [`bank:${row.id}`])).toEqual({ currency: 'USD', fxAmount: 110_000, fxRate: 1.12 })
    expect(await call('reconcile', { accountId, until: '2026-12-31' })).toMatchObject({ bank: 110_000, ledger: 110_000, difference: 0, open: { count: 0 }, lone: { count: 0 } })
    expect((await call('transactions', { accountId, state: 'booked', ...range })).rows).toHaveLength(1)
  })

  test('Eigener Kurs der Bank; Aufteilung verteilt die Dollar ohne Rest; Tippfehler fallen auf', async () => {
    const row = await receive()
    // 1.100 USD at 1,13 = 973,45 EUR, split into three parts.
    const lines = [{ amount: 50_000, contra: '1590' }, { amount: 30_000, contra: '1590' }, { amount: 17_345, contra: '1590' }]
    await expect(call('book', { items: [{ id: row.id, lines: [{ amount: 9_735, contra: '1590' }] }] })).rejects.toThrow('Kurs')
    await call('book', { items: [{ id: row.id, lines }] })
    const parts = w.db.all<{ fxAmount: number; fxRate: number }>('SELECT fxAmount, fxRate FROM entries WHERE origin = ?', [`bank:${row.id}`])
    expect(parts.reduce((n, p) => n + p.fxAmount, 0)).toBe(110_000)
    expect(parts[0]!.fxRate).toBeCloseTo(1.13, 4)
  })

  test('Ohne Kurs gibt es keinen Vorschlag, mit eigenem Eurobetrag geht es', async () => {
    w.db.run('DELETE FROM fxRates')
    // The currency counts as freshly loaded, so nothing is fetched here.
    await refreshRates(w.db, ['USD'], async () => new Response(zipSync({ 'a.csv': strToU8('Date,USD\n2020-01-02,1.1\n') })))
    const row = await receive()
    expect(row).toMatchObject({ euro: null, rate: null, proposal: null })
    await call('book', { items: [{ id: row.id, lines: [{ amount: 98_000, contra: '1590' }] }] })
    expect(balance('1210')).toBe(98_000)
  })

  test('Umtausch zwischen Dollar- und Eurokonto: beide Seiten mit demselben Eurobetrag, Geldtransit geht auf', async () => {
    const euro = (await call('saveAccount', { kind: 'giro', name: 'Girokonto', account: '1200', iban: theirs })).id
    await upload(statement(1, 200_000, [{ date: '2026-06-15', amount: -110_000, name: 'Test GmbH', iban: theirs, text: 'Umtausch' }], 'USD'))
    await upload(statement(1, 0, [{ date: '2026-06-16', amount: 97_800, name: 'Test GmbH', iban: own, text: 'Umtausch', fx: { currency: 'USD', amount: 110_000 } }], 'EUR', theirs))
    const [out] = await open(accountId)
    const [inn] = await open(euro)
    expect(out.proposal).toMatchObject({ kind: 'transfer', lines: [{ amount: -97_800, contra: '1360' }] })
    expect(inn.proposal).toMatchObject({ kind: 'transfer', lines: [{ amount: 97_800, contra: '1360' }] })
    for (const row of [out, inn]) await call('book', { items: [{ id: row.id, lines: row.proposal.lines }] })
    expect(balance('1360')).toBe(0)
  })

  test('Keine Zahlungsdatei von einem Dollarkonto', async () => {
    const { id } = await call('savePayment', { kind: 'transfer', purpose: 'other', name: 'X', iban: theirs, amount: 100, text: 'Test', date: '2026-12-30' })
    await call('approve', { ids: [id] })
    await expect(call('exportPayments', { ids: [id], bankAccountId: accountId })).rejects.toThrow('USD')
  })

  test('Bestände für den Abschluss: Bank und offene Posten zum Kurs am Stichtag', async () => {
    const row = await receive()
    await call('book', { items: [{ id: row.id, lines: row.proposal.lines }] })
    invoice('INV-2')
    invoice('B-10', 'H')
    // 1.100 USD at 1,25 = 880,00 EUR.
    expect(foreignPositions(w.db, client.id, '2026-12-31')).toEqual([
      { kind: 'bank', account: '1210', name: 'Dollarkonto', entryId: null, doc1: null, dueDate: null, currency: 'USD', fxAmount: 110_000, euro: 98_214, rate: { rate: 1.25, date: '2026-12-31' }, value: 88_000 },
      { kind: 'customer', account: '10001', name: 'Acme Inc', entryId: expect.any(Number), doc1: 'INV-2', dueDate: expect.any(String), currency: 'USD', fxAmount: 110_000, euro: 100_000, rate: { rate: 1.25, date: '2026-12-31' }, value: 88_000 },
      { kind: 'supplier', account: '70001', name: 'Acme Inc', entryId: expect.any(Number), doc1: 'B-10', dueDate: expect.any(String), currency: 'USD', fxAmount: -110_000, euro: -100_000, rate: { rate: 1.25, date: '2026-12-31' }, value: -88_000 },
    ])
    expect(await call('foreign', { asOf: '2026-12-31' })).toMatchObject({ rates: [{ currency: 'USD', rate: { rate: 1.25 } }], positions: [{ value: 88_000 }, {}, {}] })
    client = currentClient(w.db, { name: 'Andere GmbH' })
    expect(await call('foreign', { asOf: '2026-12-31' })).toEqual({ rates: [], positions: [] })
  })
})

describe('Kurse der EZB', () => {
  const file = (rows: string) => zipSync({ 'eurofxref-hist.csv': strToU8(`Date,USD,CHF,TRY\n${rows}`) })
  test('Eine Datei für alle Währungen; Feiertage nehmen den Tag davor; bis zu einer Woche', async () => {
    let calls = 0
    const loaded = await refreshRates(w.db, ['CHF', 'USD', 'XAU'], async () => (calls++, new Response(file('2026-12-28,1.0801,0.9366,45.1\n2026-12-23,1.0777,0.9301,N/A\n'))))
    expect([calls, loaded]).toEqual([1, ['CHF', 'USD']])
    expect(rateOn(w.db, 'CHF', '2026-12-26')).toEqual({ rate: 0.9301, date: '2026-12-23' })
    expect(rateOn(w.db, 'CHF', '2027-01-20')).toBeNull()
    expect(rateOn(w.db, 'EUR', '2026-12-26')).toEqual({ rate: 1, date: '2026-12-26' })
  })
  test('Nicht erreichbar: kein Absturz, nichts geladen', async () => {
    expect(await refreshRates(w.db, ['CHF'], async () => Promise.reject(new Error('offline')))).toEqual([])
    expect(await refreshRates(w.db, ['CHF'], async () => new Response('', { status: 503 }))).toEqual([])
  })
})
