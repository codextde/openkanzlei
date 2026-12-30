import type { Invoice, InvoiceLine, Party, Tax, TaxKind } from '../../src/core/einvoice/types.ts'
import { spread } from '../../src/core/einvoice/compute.ts'

const full: Tax = { kind: 'S', rate: 19 }
const reduced: Tax = { kind: 'S', rate: 7 }
const untaxed = (kind: TaxKind): Tax => ({ kind, rate: 0 })

export const seller: Party = { name: 'Tischlerei Holzmann GmbH', street: 'Werkstraße 12', zip: '50667', city: 'Köln', vatId: 'DE123456788', taxNumber: '214/5803/1234', registerId: 'HRB 12345', contact: 'Jana Holzmann', phone: '+49 221 5550123', email: 'rechnung@holzmann.example' }
export const buyer: Party = { name: 'Baugesellschaft Nord AG', street: 'Hafenallee 5', zip: '20457', city: 'Hamburg', email: 'eingang@bau-nord.example' }
const vienna: Party = { ...buyer, name: 'Alpenbau GmbH', street: 'Ringstraße 1', zip: '1010', city: 'Wien', country: 'AT', vatId: 'ATU13585627' }
const zurich: Party = { ...buyer, name: 'Bergbau AG', street: 'Seestrasse 9', zip: '8002', city: 'Zürich', country: 'CH' }

const line = (name: string, quantity: number, unitPrice: number, more: Partial<InvoiceLine> = {}): InvoiceLine => ({ name, quantity, unitPrice, unit: 'H87', tax: full, ...more })
export const invoice = (more: Partial<Invoice> = {}): Invoice => ({
  type: 'invoice', number: 'RE-2026-0815', issueDate: '2026-12-01', deliveryDate: '2026-11-28', dueDate: '2026-12-15', buyerReference: 'Projekt 4711', seller, buyer, lines: [line('Schreibtisch aus Eiche', 1, 10_000)],
  payment: { means: 'transfer', iban: 'DE02120300000000202051', bic: 'BYLADEM1001', holder: 'Tischlerei Holzmann GmbH' }, ...more,
})
const mixed = [line('Regal', 2, 14_950), line('Kochbuch', 4, 1995, { tax: reduced }), line('Montage', 1.5, 5800, { unit: 'HUR', details: 'Zwei Leute\nmit Anfahrt' })]

/** Every tax case and document type; validate.ts sends them through the official validators. */
export const samples: Record<string, Invoice> = {
  standard: invoice(),
  gemischt: invoice({ lines: mixed, orderNumber: 'B-2026-99', contractNumber: 'V-12', customerNumber: '10023', note: 'Vielen Dank für Ihren Auftrag.' }),
  bruttopreise: invoice({ grossPrices: true, lines: [line('Kissen', 3, 1999), line('Kochbuch', 1, 2499, { tax: reduced }), line('Decke', 7, 1333, { discountPercent: 12.5 })], adjustments: [{ label: 'Versand', charge: true, amount: 690, tax: full }] }),
  rabatte: invoice({ lines: [line('Türblatt', 7, 8995, { discountPercent: 12.5 }), line('Bildband', 1, 3000, { tax: reduced })], adjustments: [...spread('Treuerabatt 5 %', 3000, false, mixed), { label: 'Versand', charge: true, amount: 690, tax: full }] }),
  kleinunternehmer: invoice({ seller: { ...seller, vatId: null, registerId: null }, lines: [line('Porträtfoto', 1, 25_000, { tax: untaxed('KU') })] }),
  photovoltaik: invoice({ lines: [line('Solarmodul', 12, 13_900, { tax: untaxed('Z') })] }),
  steuerfrei: invoice({ lines: [line('Physiotherapie', 6, 3820, { tax: untaxed('E') })], exemptionReason: 'Heilbehandlung, steuerfrei nach § 4 Nr. 14 UStG' }),
  bauleistung: invoice({ buyer: { ...buyer, vatId: 'DE136695976' }, lines: [line('Rohbauarbeiten', 1, 1_250_000, { tax: untaxed('AE'), unit: 'LS' })] }),
  euLieferung: invoice({ buyer: vienna, lines: [line('Fensterrahmen', 10, 32_000, { tax: untaxed('K') })] }),
  ausfuhr: invoice({ buyer: zurich, lines: [line('Holztisch', 2, 89_000, { tax: untaxed('G') })] }),
  nichtSteuerbar: invoice({ buyer: zurich, lines: [line('Beratung', 3, 9500, { tax: untaxed('O'), unit: 'HUR' })] }),
  oss: invoice({ buyer: { ...vienna, vatId: null }, lines: [line('Stuhl', 2, 12_000, { tax: { kind: 'S', rate: 20 } })] }),
  gutschrift: invoice({ type: 'credit', number: 'GS-7', dueDate: null, preceding: [{ number: 'RE-2026-0700', date: '2026-10-02' }], lines: [line('Rückgabe Stuhl', 2, 8000)] }),
  storno: invoice({ type: 'correction', number: 'RE-2026-0900', dueDate: null, preceding: [{ number: 'RE-2026-0815', date: '2026-12-01' }], lines: [line('Schrank', -1, 90_000, { discountPercent: 10 })] }),
  abschlag: invoice({ type: 'advance', deliveryDate: null, lines: [line('1. Abschlag Treppe Eiche', 1, 300_000, { unit: 'LS' })] }),
  schlussrechnung: invoice({ lines: [line('Treppe Eiche', 1, 800_000, { unit: 'LS' })], prepaid: 357_000, preceding: [{ number: 'RE-2026-0801', date: '2026-10-01' }, { number: 'RE-2026-0808', date: '2026-11-01' }], note: 'Abschlag RE-2026-0801 vom 01.10.2026: 3.000,00 € netto, 570,00 € USt' }),
  skonto: invoice({ terms: 'Zahlbar innerhalb von 30 Tagen', skonto: [{ days: 7, percent: 3 }, { days: 14, percent: 1.5 }] }),
  leitwegId: invoice({ buyerReference: '04011000-1234512345-06', buyer: { ...buyer, name: 'Stadt Beispielhausen', email: null } }),
  lastschrift: invoice({ payment: { means: 'debit', iban: 'DE89 3704 0044 0532 0130 00', bic: 'COBADEFFXXX', mandate: 'M-2026-1', creditorId: 'DE98 ZZZ 09999999999' } }),
  bar: invoice({ payment: { means: 'cash' }, terms: 'Bar bezahlt', prepaid: 11_900, dueDate: null }),
  karte: invoice({ payment: { means: 'card' }, terms: 'Betrag dankend erhalten' }),
  dollar: invoice({ currency: 'USD', lines: [line('Consulting', 8, 11_000, { unit: 'HUR' })], taxInEuro: 14_286, payment: { means: 'transfer', iban: 'DE02120300000000202051' } }),
  zeitraum: invoice({ deliveryDate: null, periodStart: '2026-11-01', periodEnd: '2026-11-30', lines: [line('Wartung November', 1, 24_000, { unit: 'MON' })] }),
  stundennachweis: invoice({ lines: [line('Beratung', 2.25, 13_000, { unit: 'HUR' })], attachments: [{ id: 'Stundennachweis', name: 'Stundennachweis RE-2026-0815', file: 'Stundennachweis.pdf', mime: 'application/pdf', data: 'JVBERi0xLjQK' }] }),
  teilpreise: invoice({ lines: [line('Schraube', 2500, 3.75), line('Strom', 1234.567, 28.91, { unit: 'KWH' })] }),
  sonderzeichen: invoice({ lines: [line('Kabel <3 m> & „Stecker“', 1, 1200, { details: 'Zeile 1\nZeile 2 "mit"\u0007' })], buyer: { ...buyer, name: 'Müller & Söhne <GmbH>', extra: 'z. Hd. Frau Łukasiewicz' } }),
}
