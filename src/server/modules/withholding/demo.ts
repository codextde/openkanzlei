import { addDays, addMonths, startOfMonth, today, year as yearOf } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { demoClient } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { blank, type CertificateInput, type PartyInput, saveCertificate, saveParty } from './parties.ts'
import { type PaymentInput, plainPayment, savePayment } from './payments.ts'
import { fileReturn, periodsOf, settle } from './periods.ts'

/** Invented payees: licences and a singer for the software company, contractors for the joinery. */
export function withholdingDemo(db: Db): void {
  const software = demoClient(db, 'nordlicht')
  const joinery = demoClient(db, 'brandt')
  if (db.value('SELECT id FROM withholdingParties WHERE clientId IN (?, ?) LIMIT 1', [software.id, joinery.id])) return
  db.tx(() => {
    seedForeign(db, software)
    seedBuilding(db, joinery)
  })
}

const helper = (db: Db, owner: Client) => {
  const c = { db, clientId: owner.id, user: null }
  return {
    party: (p: Partial<PartyInput> & Pick<PartyInput, 'kind'>) => saveParty(c, { ...blank, ...p }),
    certificate: (p: Partial<CertificateInput> & Pick<CertificateInput, 'partyId' | 'number' | 'validFrom' | 'validTo'>) => saveCertificate(c, { receivedOn: addDays(p.validFrom, 5), onlyFor: null, rate: 0, share: null, earlier: false, checkedOn: null, revokedOn: null, orchestra: false, ...p }),
    pay: (p: Partial<PaymentInput> & Pick<PaymentInput, 'partyId' | 'kind' | 'paidOn' | 'amount'>) => p.paidOn <= today() && savePayment(db, owner.id, { ...plainPayment, ...p }, null),
  }
}

/** Hands in everything that was due before today. */
function handIn(db: Db, owner: Client): void {
  settle(db, owner, null)
  for (const p of periodsOf(db, owner).toReversed()) if (p.due < today()) fileReturn(db, owner, { key: p.key, date: addDays(p.due, -4), ticket: null, paidOn: addDays(p.due, -1) }, null)
}

function seedForeign(db: Db, owner: Client): void {
  const { party, certificate, pay } = helper(db, owner)
  const quarter = (back: number) => addMonths(startOfMonth(today()), -back)
  db.run("INSERT INTO withholdingOptions (clientId, bzstNumber) VALUES (?, '99/999/90001')", [owner.id])
  const fonts = party({ kind: 'foreign', organisation: 'Nordic Pixel AB', street: 'Storgatan 5', zip: '111 22', city: 'Stockholm', country: 'SE', eea: true, foreignTin: '556000-1111' })
  certificate({ partyId: fonts, number: 'FB-2025-104233', validFrom: `${yearOf(quarter(12))}-01-01`, validTo: `${yearOf(quarter(12)) + 3}-12-31`, share: 10_000 })
  const icons = party({ kind: 'foreign', organisation: 'Alpine Icons GmbH', street: 'Bahnhofstrasse 12', zip: '8001', city: 'Zürich', country: 'CH', treatyRate: 0 })
  const singer = party({ kind: 'foreign', form: 'person', salutation: 'Frau', first: 'Annika', last: 'Vermeulen', birthDate: '1984-06-12', street: 'Keizersgracht 210', zip: '1016 DX', city: 'Amsterdam', country: 'NL', eea: true })
  const stock = party({ kind: 'foreign', organisation: 'Bluebird Stock Images Inc.', street: '48 Harbor Avenue', zip: '02110', city: 'Boston', country: 'US' })
  for (const back of [9, 6, 3, 0]) pay({ partyId: fonts, kind: 'rights', right: 'copyright', paidOn: addDays(quarter(back), 9), amount: 240_000, invoiceNo: `NP-${1040 - back}`, description: 'Schriftlizenz mit Vertriebsrecht' })
  for (const back of [7, 4, 1]) pay({ partyId: icons, kind: 'rights', right: 'copyright', paidOn: addDays(quarter(back), 14), amount: 360_000, invoiceNo: `AI-${220 - back}`, description: 'Symbolbibliothek mit Vertriebsrecht' })
  pay({ partyId: stock, kind: 'rights', right: 'copyright', paidOn: addDays(quarter(2), 6), amount: 400_000, invoiceNo: 'BSI-77120', description: 'Bildrechte für die Produktseite' })
  pay({ partyId: singer, kind: 'performance', paidOn: addDays(quarter(5), 20), amount: 180_000, expenses: 60_000, shows: [{ date: addDays(quarter(5), 12), count: 1 }], invoiceNo: '2026-08', description: 'Musikprogramm beim Kundentag' })
  pay({ partyId: singer, kind: 'performance', paidOn: addDays(quarter(1), 18), amount: 150_000, net: true, shows: [{ date: addDays(quarter(1), 10), count: 1 }], invoiceNo: '2026-15', description: 'Musikprogramm bei der Jahresfeier' })
  const orchestra = party({ kind: 'foreign', organisation: 'Skagen Kammerorkester', street: 'Havnevej 12', zip: '9990', city: 'Skagen', country: 'DK', eea: true })
  certificate({ partyId: orchestra, number: 'S 2411 K 7', validFrom: quarter(3), validTo: addDays(addMonths(quarter(3), 12), -1), orchestra: true })
  pay({ partyId: orchestra, kind: 'performance', paidOn: addDays(quarter(1), 12), amount: 620_000, shows: [{ date: addDays(quarter(1), 5), count: 1 }], invoiceNo: '26-31', description: 'Konzert zum Firmenjubiläum' })
  // The office wants the tax on the rent of a landlord abroad secured (§ 50a Abs. 7 EStG).
  const landlord = party({ kind: 'foreign', organisation: 'Seefeld Immobilien AG', street: 'Seestrasse 41', zip: '6300', city: 'Zug', country: 'CH' })
  const orderId = db.insert('withholdingOrders', { clientId: owner.id, partyId: landlord, number: 'S 2411 B 118', orderedOn: addDays(quarter(8), 4), income: 'Miete Serverraum', rate: 1_500, rhythm: 'quarter', state: owner.state, taxNumber: '48/765/43211', taxOffice: '2241', createdAt: new Date().toISOString() })
  for (const back of [7, 4, 1]) pay({ partyId: landlord, kind: 'ordered', orderId, paidOn: addDays(quarter(back), 2), amount: 270_000, description: 'Miete für drei Monate' })
  handIn(db, owner)
}

function seedBuilding(db: Db, owner: Client): void {
  const { party, certificate, pay } = helper(db, owner)
  const month = (back: number) => addMonths(startOfMonth(today()), -back)
  const electrician = party({ kind: 'builder', organisation: 'Elektro Haller GmbH', street: 'Gewerbestraße 9', zip: '74523', city: 'Schwäbisch Hall', country: 'DE', state: 'BW', taxOffice: '2884', taxNumber: '84/200/12345' })
  certificate({ partyId: electrician, number: 'BW-2884-0193', validFrom: addMonths(month(34), 0), validTo: addDays(addMonths(month(34), 36), -1), checkedOn: addDays(month(6), 3) })
  const roofer = party({ kind: 'builder', organisation: 'Dachbau Riegler', street: 'Am Steinbruch 4', zip: '74564', city: 'Crailsheim', country: 'DE', state: 'BW', taxOffice: '2884', taxNumber: '84/310/54321' })
  const painter = party({ kind: 'builder', form: 'person', salutation: 'Herr', first: 'Paul', last: 'Demirci', organisation: 'Malerbetrieb Demirci', street: 'Kirchgasse 17', zip: '74547', city: 'Untermünkheim', country: 'DE', state: 'BW', taxOffice: '2884' })
  pay({ partyId: electrician, kind: 'building', paidOn: addDays(month(5), 11), amount: 1_190_000, invoiceNo: 'EH-4471', invoiceDate: addDays(month(5), 1), description: 'Elektroinstallation in der neuen Werkhalle' })
  pay({ partyId: roofer, kind: 'building', paidOn: addDays(month(3), 8), amount: 1_600_000, reverse: true, invoiceNo: '26-118', invoiceDate: addDays(month(3), 2), description: 'Dachstuhl für ein Kundenprojekt, Nachunternehmer' })
  pay({ partyId: roofer, kind: 'building', paidOn: addDays(month(0), 6), amount: 952_000, invoiceNo: '26-164', invoiceDate: addDays(month(1), 24), description: 'Dachsanierung der Werkstatt' })
  pay({ partyId: painter, kind: 'building', paidOn: addDays(month(2), 15), amount: 238_000, invoiceNo: '311', invoiceDate: addDays(month(2), 4), description: 'Anstrich der Büroräume' })
  handIn(db, owner)
}
