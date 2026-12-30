import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { buildCii } from '../../src/core/einvoice/cii.ts'
import { checkInvoice } from '../../src/core/einvoice/legal.ts'
import { EInvoiceError, parseEInvoice } from '../../src/core/einvoice/parse.ts'

const read = (name: string) => Bun.file(join(import.meta.dir, 'files/kosit', name)).text()

describe('XRechnung test suite of KoSIT', () => {
  // Totals as printed in the files: BT-109, BT-110, BT-112.
  const expected = { '01.01a': { number: '123456XX', date: '2016-04-04', net: 31486, tax: 2204, gross: 33690, rate: 7 }, '01.05a': { number: 'PRG1502112', date: '2015-04-24', net: 887000, tax: 168530, gross: 1055530, rate: 19 } }
  for (const [file, want] of Object.entries(expected)) {
    for (const syntax of ['ubl', 'uncefact']) {
      test(`${file} as ${syntax}`, async () => {
        const i = parseEInvoice(await read(`${file}-INVOICE_${syntax}.xml`))
        expect(i.profile).toBe('XRechnung 3.0')
        expect({ number: i.number, date: i.issueDate, net: i.totals.net, tax: i.totals.tax, gross: i.totals.gross, rate: i.taxes[0]!.rate }).toEqual(want)
        expect(i.lines.length).toBeGreaterThan(0)
      })
    }
  }
  test('reverse charge keeps its category', async () => {
    const i = parseEInvoice(await read('01.21a-INVOICE_uncefact.xml'))
    expect(i.taxes.map((t) => t.category)).toContain('AE')
    expect(i.taxes.find((t) => t.category === 'AE')!.tax).toBe(0)
  })
})

test('§ 14 Abs. 4 UStG: what is missing is named', async () => {
  const xml = await read('01.01a-INVOICE_uncefact.xml')
  const texts = (source: string) => checkInvoice(parseEInvoice(source)).filter((f) => f.level === 'error').map((f) => f.text).join(' ')
  expect(texts(xml)).toBe('')
  expect(texts(xml.replace('123456XX', ''))).toMatch(/Rechnungsnummer/)
  expect(texts(xml.replace(/<ram:SpecifiedTaxRegistration>[\s\S]*?<\/ram:SpecifiedTaxRegistration>/g, ''))).toMatch(/Steuernummer/)
  expect(texts(xml.replace(/<ram:BuyerTradeParty>[\s\S]*?<\/ram:BuyerTradeParty>/, '<ram:BuyerTradeParty></ram:BuyerTradeParty>'))).not.toBe('')
})

test('wrong sums are reported', async () => {
  const xml = (await read('01.01a-INVOICE_uncefact.xml')).replace('>336.9<', '>346.9<')
  expect(checkInvoice(parseEInvoice(xml)).map((f) => f.text).join(' ')).toMatch(/ergibt|ergeben|stimmt nicht|Summe/i)
})

test('files that try to load something from outside are refused', () => {
  expect(() => parseEInvoice('<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2">&x;</Invoice>')).toThrow(EInvoiceError)
  expect(() => parseEInvoice('<hallo/>')).toThrow(EInvoiceError)
})

test('the rules of EN 16931 and XRechnung are part of what the document view shows', async () => {
  const { invoiceIn, readFile } = await import('../../src/server/modules/documents/read/extract.ts')
  const xml = await read('01.01a-INVOICE_uncefact.xml')
  const bytes = (text: string) => new TextEncoder().encode(text)
  const good = (await invoiceIn(bytes(xml), 'application/xml'))!
  expect(good.rules.filter((r) => r.severity === 'error')).toEqual([])
  const broken = xml.replace(/<ram:BuyerReference>[^<]*<\/ram:BuyerReference>/, '')
  const bad = (await invoiceIn(bytes(broken), 'application/xml'))!
  expect(bad.rules.filter((r) => r.severity === 'error').map((r) => r.rule)).toContain('BR-DE-15')
  const { reading } = await readFile(bytes(broken), 'application/xml', { self: { name: '', vatId: null, iban: null, taxNumber: null }, partners: [] })
  expect(reading.messages.find((m) => m.text.includes('EN 16931'))?.text).toContain('BR-DE-15')
})

test('an e-invoice tells who wrote it by number, then by name, then by account; otherwise it asks', async () => {
  const { readFile } = await import('../../src/server/modules/documents/read/extract.ts')
  const mine = { name: 'Holzwerk Sonnental GmbH', street: 'Hauptstraße 1', zip: '70173', city: 'Stuttgart' }
  const theirs = { name: 'Weber Bau GmbH', street: 'Lindenweg 4', zip: '74523', city: 'Schwäbisch Hall' }
  const bare = { name: mine.name, vatId: null, iban: null, taxNumber: null }
  const kindOf = async (seller: object, buyer: object, self: object = {}, iban = 'DE02120300000000202051') => {
    const xml = buildCii({ type: 'invoice', number: 'E-1', issueDate: '2026-12-01', deliveryDate: '2026-12-01', dueDate: '2026-12-15', seller, buyer, payment: { means: 'transfer', iban }, lines: [{ name: 'Holz', quantity: 1, unit: 'H87', unitPrice: 10000, tax: { kind: 'S', rate: 19 } }] } as Parameters<typeof buildCii>[0])
    const { reading } = await readFile(new TextEncoder().encode(xml), 'application/xml', { self: { ...bare, ...self }, partners: [] })
    return reading.unclear ?? reading.kind
  }
  expect(await kindOf({ ...mine, vatId: 'DE136695976' }, theirs, { vatId: 'DE136695976' })).toBe('invoice_out')
  expect(await kindOf({ ...mine, taxNumber: '2899081508154' }, theirs, { taxNumber: '99/815/08154' })).toBe('invoice_out')
  expect(await kindOf(mine, theirs)).toBe('invoice_out')
  expect(await kindOf(theirs, mine)).toBe('invoice_in')
  // Money back to the client: its account stands there, but it is the buyer.
  expect(await kindOf(theirs, mine, { iban: 'DE89370400440532013000' }, 'DE89370400440532013000')).toBe('invoice_in')
  expect(await kindOf({ ...theirs, vatId: 'DE114288704' }, { ...mine, name: 'Sonnental' }, { vatId: 'DE136695976' })).toBe('invoice_in')
  expect(await kindOf(theirs, { ...mine, name: 'Sonnental' })).toBe('issuer')
})
