import { describe, expect, test } from 'bun:test'
import { check } from '../../src/core/einvoice/checks.ts'
import { buildCii } from '../../src/core/einvoice/cii.ts'
import { compute, spread } from '../../src/core/einvoice/compute.ts'
import { embedZugferd } from '../../src/core/einvoice/pdfa.ts'
import { unitFromText } from '../../src/core/einvoice/units.ts'
import { renderPdf } from '../../src/server/pdf.ts'
import { invoice, samples } from './samples.ts'

const line = (unitPrice: number, more = {}) => ({ name: 'x', quantity: 1, unit: 'H87', unitPrice, tax: { kind: 'S' as const, rate: 19 }, ...more })
const today = '2026-12-28'
const errors = (i: Parameters<typeof check>[0], format: 'zugferd' | 'xrechnung' = 'zugferd') => check(i, format, today).filter((x) => x.level === 'error').map((x) => x.path)

describe('sums', () => {
  test('tax is worked out per rate on the sum, not per line (EN 16931 BR-CO-17)', () => {
    // three lines of 0.33: 0.99 net, 19 % of it is 0.1881
    const t = compute({ lines: [line(33), line(33), line(33)] })
    expect(t).toMatchObject({ net: 99, tax: 19, gross: 118, due: 118 })
  })
  test('gross prices keep the gross total and split the tax out of it', () => {
    // 3 x 9.99 = 29.97 gross; 29.97 * 19 / 119 = 4.785
    const t = compute({ grossPrices: true, lines: [line(999, { quantity: 3 })] })
    expect(t).toMatchObject({ gross: 2997, tax: 479, net: 2518 })
    expect(t.lines[0]).toMatchObject({ net: 2518, shown: 2997 })
  })
  test('net parts of gross lines add up to the net total', () => {
    const t = compute({ grossPrices: true, lines: [line(839), line(839), line(839), line(1), line(500, { tax: { kind: 'S', rate: 7 } })] })
    expect(t.lines.reduce((n, l) => n + l.net, 0)).toBe(t.net)
    expect(t.gross).toBe(3018)
  })
  test('a negative price becomes a negative quantity (BR-27)', () => {
    expect(compute({ lines: [line(-5000)] }).lines[0]).toMatchObject({ quantity: -1, unitPrice: 5000, net: -5000 })
  })
  test('line discount and prepaid amount', () => {
    const t = compute({ lines: [line(8995, { quantity: 7, discountPercent: 12.5 })], prepaid: 10_000 })
    // 629.65 less 12.5 % = 550.94
    expect(t).toMatchObject({ net: 55_094, tax: 10_468, due: 55_562 })
    expect(t.lines[0]!.discount).toBe(7871)
  })
  test('a discount on everything is split over the rates without losing a cent', () => {
    const parts = spread('Rabatt', 1000, false, [line(10_000), line(5000, { tax: { kind: 'S', rate: 7 } })])
    expect(parts.map((p) => [p.tax.rate, p.amount])).toEqual([[19, 667], [7, 333]])
  })
})

describe('what § 14 UStG asks for', () => {
  test('every sample passes for ZUGFeRD and XRechnung', () => {
    for (const [name, sample] of Object.entries(samples)) for (const format of ['zugferd', 'xrechnung'] as const) expect([name, errors(sample, format)]).toEqual([name, []])
  })
  test('date of supply (§ 14 Abs. 4 Nr. 6), not needed for a down payment', () => {
    const big = { deliveryDate: null, lines: [line(100_000)] }
    expect(errors(invoice(big))).toEqual(['deliveryDate'])
    expect(errors(invoice({ ...big, type: 'advance' }))).toEqual([])
  })
  test('address may be missing up to 250 euros (§ 33 UStDV)', () => {
    const buyer = { name: 'Sabine Vogt' }
    expect(errors(invoice({ buyer, lines: [line(21_008)] }))).toEqual([])
    expect(errors(invoice({ buyer, lines: [line(21_009)] }))).toEqual(['buyer.street', 'buyer.city', 'buyer.zip'])
  })
  test('EU delivery needs both VAT numbers (§ 14a Abs. 3), § 13b the one of the customer', () => {
    expect(errors({ ...samples.euLieferung!, buyer: { ...samples.euLieferung!.buyer, vatId: null } })).toEqual(['buyer.vatId'])
    expect(errors({ ...samples.euLieferung!, buyer: { ...samples.euLieferung!.buyer, vatId: 'DE136695976' } })).toEqual(['buyer.vatId'])
    expect(errors({ ...samples.euLieferung!, seller: { ...samples.euLieferung!.seller, vatId: '' } })).toEqual(['seller.vatId'])
    expect(errors({ ...samples.bauleistung!, buyer: samples.standard!.buyer })).toEqual(['buyer.vatId'])
  })
  test('XRechnung needs a reference, a contact and the mail address', () => {
    expect(errors(invoice({ buyerReference: null, seller: { ...invoice().seller, contact: null, phone: null } }), 'xrechnung')).toEqual(['seller.contact', 'seller.phone', 'buyerReference'])
  })
})

describe('XML and PDF', () => {
  test('type codes, guideline and money', () => {
    const xml = buildCii(samples.schlussrechnung!, 'xrechnung')
    expect(xml).toContain('xrechnung_3.0')
    expect(xml).toContain('<ram:TotalPrepaidAmount>3570.00</ram:TotalPrepaidAmount>')
    expect(xml).toContain('<ram:DuePayableAmount>5950.00</ram:DuePayableAmount>')
    expect(xml.match(/<ram:InvoiceReferencedDocument>/g)).toHaveLength(1)
    expect(buildCii(samples.storno!)).toContain('<ram:TypeCode>384</ram:TypeCode>')
    expect(buildCii(samples.abschlag!)).toContain('<ram:TypeCode>386</ram:TypeCode>')
    expect(buildCii(samples.abschlag!, 'xrechnung')).toContain('<ram:TypeCode>380</ram:TypeCode>')
  })
  test('cash discount in the form of XRechnung (BR-DE-18)', () => {
    expect(buildCii(samples.skonto!, 'xrechnung')).toContain('Zahlbar innerhalb von 30 Tagen\n#SKONTO#TAGE=7#PROZENT=3.00#\n#SKONTO#TAGE=14#PROZENT=1.50#\n<')
  })
  test('text is escaped and forbidden characters are dropped', () => {
    const xml = buildCii(samples.sonderzeichen!)
    expect(xml).toContain('Kabel &lt;3 m&gt; &amp; „Stecker“')
    expect(xml).not.toContain('\u0007')
  })
  test('the PDF carries the XML and says PDF/A-3b', async () => {
    const xml = buildCii(samples.standard!)
    const pdf = embedZugferd(await renderPdf({ content: 'Rechnung' }), xml)
    const text = Buffer.from(pdf).toString('latin1')
    expect(text).toContain('/F (factur-x.xml)')
    expect(text).toContain('<pdfaid:part>3</pdfaid:part>')
    expect(text).toContain('<fx:ConformanceLevel>EN 16931</fx:ConformanceLevel>')
    const start = text.indexOf('/Type /EmbeddedFile')
    const from = text.indexOf('stream\n', start) + 7
    expect(Buffer.from(Bun.inflateSync(pdf.slice(from + 2, text.indexOf('\nendstream', from)) as Uint8Array<ArrayBuffer>)).toString()).toBe(xml)
  })
  test('unit names', () => expect(['Std.', 'm²', 'psch', '', 'Fass'].map(unitFromText)).toEqual(['HUR', 'MTK', 'LS', 'H87', 'C62']))
})
