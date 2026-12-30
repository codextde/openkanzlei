import { addDays, endOfMonth } from '../../../core/dates.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoEnd, demoYear, demoYears } from '../../demo.ts'
import type { Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { type Batch, commitBatch, post, savePartner } from '../ledger/service.ts'
import { adoptDepreciation, attachEntry, captureEntry } from './capture.ts'
import { bookDepreciation } from './due.ts'
import { saveDeduction } from './deductions.ts'
import { demoProperty } from './demoProperty.ts'
import { disposeAsset } from './events.ts'
import { saveGrant } from './grants.ts'
import { saveLease } from './leases.ts'
import { saveLoan } from './loans.ts'
import { openPostings } from './open.ts'
import { saveAsset } from './register.ts'
import type { AssetInput, Plan } from './types.ts'

const euro = (n: number) => Math.round(n * 100)
const linear = (months: number): Plan => ({ method: { kind: 'linear', months } })

type Known = Omit<AssetInput, 'takeoverDate' | 'plans'> & { months: number; value: number }
/** Assets the client brought along, with the book value of the former books. */
function takeOver(db: Db, c: Client, date: string, list: Known[]): void {
  const main = c.profitMethod === 'bilanz' ? 'hgb' : 'tax'
  for (const { months, value, ...a } of list) saveAsset(db, c.id, { ...a, cost: euro(a.cost), takeoverDate: date, plans: { [main]: { ...linear(months), takeover: { value: euro(value) } } } })
}

/** Creates a supplier and returns its account. */
const supplier = (db: Db, c: Client, partner: { name: string; street: string; zip: string; city: string; termDays: number }): string =>
  db.value<string>('SELECT account FROM partners WHERE id = ?', [savePartner(db, c, { kind: 'supplier', ...partner })])!

/** Entries of the demo that lie in the past of the invented firm. */
function buy(db: Db, c: Client, end: string, chief: number, entries: EntryInput[]): void {
  const past = entries.filter((e) => e.date <= end)
  if (past.length) post(db, c.id, past, { userId: chief })
}

/** Everything older than two months is locked, like the rest of the demo ledger. */
function lock(db: Db, c: Client, end: string, chief: number): void {
  const month = `${end.slice(0, 7)}-01`
  const before = `${addDays(month, -1).slice(0, 8)}01`
  for (const b of db.all<Batch>('SELECT * FROM batches WHERE clientId = ? AND status = ? AND "end" < ? ORDER BY start, id', [c.id, 'open', before])) commitBatch(db, c.id, b.id, chief)
}

export function demo(db: Db): void {
  const chief = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")!
  db.tx(() => {
    carpenter(db, chief)
    software(db, chief)
    cashBasis(db, chief)
    demoProperty(db, chief)
  })
}

function carpenter(db: Db, chief: number): void {
  const c = demoClient(db, 'brandt')
  const y = demoYear()
  const end = demoEnd()
  const [now, last] = demoYears(db, 'brandt') as [FiscalYear, FiscalYear]
  takeOver(db, c, last.start, [
    { number: '1001', name: 'CNC-Bearbeitungszentrum', account: '0210', acquired: `${y - 4}-04-12`, cost: 120_000, months: 96, value: 78_750, cost1: '100', location: 'Halle 1', serial: 'BZ-4408-22', supplier: 'Maschinenbau Tauber GmbH', insured: euro(135_000), notes: 'Nutzungsdauer 8 Jahre, geschätzt wegen Betriebs in zwei Schichten.' },
    { number: '1002', name: 'Plattenaufteilsäge', account: '0210', acquired: `${y - 14}-03-05`, cost: 58_800, months: 168, value: 4_900, cost1: '100', location: 'Halle 1', serial: 'PA-1207', supplier: 'Maschinenbau Tauber GmbH', afaNo: '5.14.1', insured: euro(40_000) },
    { number: '1003', name: 'Absauganlage', account: '0210', acquired: `${y - 14}-04-20`, cost: 30_800, months: 168, value: 2_750, cost1: '100', location: 'Halle 1', supplier: 'Lufttechnik Remstal', afaNo: '3.10.5' },
    { number: '1004', name: 'Montagewagen', account: '0320', acquired: `${y - 3}-05-16`, cost: 37_080, months: 72, value: 26_780, cost1: '200', location: 'Hof', serial: 'W1V9070231P412', supplier: 'Autohaus Kress', afaNo: '4.2.1' },
    { number: '1005', name: 'Kombi Bauleitung', account: '0320', acquired: `${y - 4}-07-01`, cost: 24_720, months: 72, value: 14_420, cost1: '200', location: 'Hof', serial: 'WVWZZZ3CZNE021', supplier: 'Autohaus Kress', afaNo: '4.2.1' },
    { number: '1006', name: 'Ausstellung Küchen und Türen', account: '0410', acquired: `${y - 4}-01-14`, cost: 12_000, months: 96, value: 7_500, cost1: '300', location: 'Ausstellung', afaNo: '6.2' },
    { number: '1007', name: 'Büromöbel', account: '0410', acquired: `${y - 10}-04-02`, cost: 15_600, months: 156, value: 5_100, cost1: '300', location: 'Büro', supplier: 'Büro Weiss', afaNo: '6.15' },
  ])

  // The used edge bander from the ledger, with special depreciation in the tax books only
  const edge = openPostings(db, c, `${y - 1}-12-31`).find((p) => p.kind === 'addition' && p.account === '0410')
  if (edge) captureEntry(db, c, { entryId: edge.entryId, account: edge.account, assets: [{ number: '1008', name: 'Kantenanleimmaschine gebraucht', account: '0410', acquired: edge.date, cost: edge.amount, cost1: '100', location: 'Halle 1', supplier: 'Gebrauchtmaschinen Lang', documentNo: 'GL-2217', plans: { hgb: linear(60), tax: { ...linear(60), special: { kind: 'sme', shares: { [y - 1]: 2000, [y]: 1000 } } } } }] }, chief)
  for (const p of openPostings(db, c, `${y - 1}-12-31`).filter((x) => x.kind === 'depreciation')) adoptDepreciation(db, c, { entryId: p.entryId, account: p.account }, chief)
  bookDepreciation(db, c.id, last.id, { mode: 'year', userId: chief })

  const machines = supplier(db, c, { name: 'Maschinenhandel Hohenlohe GmbH', street: 'Steinbeisweg 4', zip: '74629', city: 'Pfedelbach', termDays: 90 })
  const office = supplier(db, c, { name: 'Büro Weiss', street: 'Haller Straße 58', zip: '74564', city: 'Crailsheim', termDays: 60 })
  const invoice = (date: string, account: string, net: number, text: string, doc1: string, from = machines, cost1 = '100'): EntryInput => ({ date, amount: euro(net * 1.19), side: 'H', account: from, contra: account, taxKey: '9', doc1, text, cost1, dueDate: addDays(date, from === machines ? 90 : 60) })
  buy(db, c, end, chief, [
    invoice(`${y}-10-06`, '0290', 4_200, 'Lackierkabine Fundament', 'MH-1880'),
    invoice(`${y}-10-14`, '0480', 690, 'Kappsäge', 'MH-1893', machines, '200'),
    invoice(`${y}-10-27`, '0290', 7_950, 'Lackierkabine Lüftung', 'MH-1911'),
    invoice(`${y}-11-02`, '0980', 900, 'Sonderzahlung Leasing Kopierer', 'BW-5520', office, '300'),
    invoice(`${y}-11-12`, '0420', 1_240, 'Notebook Büro', 'BW-5561', office, '300'),
    invoice(`${y}-11-18`, '0210', 6_800, 'Hebegerät Vakuum', 'MH-1944'),
    invoice(`${y}-12-03`, '0410', 2_370, 'Werkbank 3 Stück', 'MH-1967'),
  ])
  const open = openPostings(db, c, end)
  const booth = open.filter((p) => p.construction)
  const [first, ...later] = booth
  if (first) {
    const { assetIds } = captureEntry(db, c, { entryId: first.entryId, account: first.account, assets: [{ number: '1009', name: 'Lackierkabine', account: '0290', acquired: first.date, cost: first.amount, cost1: '100', location: 'Halle 2', supplier: 'Maschinenhandel Hohenlohe GmbH', plans: { hgb: { method: { kind: 'none' } } } }] }, chief)
    for (const p of later) attachEntry(db, c, { entryId: p.entryId, account: p.account, assetId: assetIds[0]! }, chief)
  }
  const saw = open.find((p) => p.account === '0480')
  if (saw) captureEntry(db, c, { entryId: saw.entryId, account: saw.account, assets: [{ number: '1010', name: 'Kappsäge', account: '0480', acquired: saw.date, cost: saw.amount, location: 'Montagewagen', supplier: 'Maschinenhandel Hohenlohe GmbH', plans: { hgb: { method: { kind: 'immediate' } } } }] }, chief)
  // The notebook of November stays open as an example
  for (const { document, months, ...a } of [
    { document: 'MH-1944', number: '1011', name: 'Hebegerät Vakuum', months: 132, afaNo: '3.4.4.2', location: 'Halle 1', quantity: 1 },
    { document: 'MH-1967', number: '1012', name: 'Werkbänke', months: 168, afaNo: '6.1', location: 'Halle 2', quantity: 3 },
  ]) {
    const p = open.find((x) => x.document === document)
    if (p) captureEntry(db, c, { entryId: p.entryId, account: p.account, assets: [{ ...a, account: p.account, acquired: p.date, cost: p.amount, supplier: 'Maschinenhandel Hohenlohe GmbH', plans: { hgb: linear(months) } }] }, chief)
  }

  const bander = db.value<number>("SELECT id FROM assets WHERE clientId = ? AND number = '1008'", [c.id])
  if (bander && `${y}-03-16` <= end) saveGrant(db, c, { assetId: bander, date: `${y}-03-16`, amount: euro(990), method: 'special', giver: 'Regionalförderung Handwerk', note: '10 % der Anschaffungskosten', contra: '1500' }, chief)

  saveLease(db, c.id, {
    name: 'Transporter Montage', lessor: 'Mobil Leasing Süd GmbH', contractNo: 'ML-77120', object: 'Kastenwagen, 20.000 km im Jahr', start: `${y - 2}-09-01`, months: 48, payment: euro(514), account: '4570', cost1: '200', rate: 4.5,
    terms: { object: 'movable', coverage: 'partial', partial: 'mileage', usefulLife: 72, objectCost: euro(31_900) },
  }, undefined, chief)
  if (`${y}-11-02` <= end) saveLease(db, c.id, {
    name: 'Kopierer Büro', lessor: 'Büro Weiss', contractNo: 'BW-L-310', object: 'Multifunktionsgerät A3', start: `${y}-11-01`, months: 48, every: 3, payment: euro(264), special: euro(900), account: '4965', cost1: '300', rate: 4.5,
    terms: { object: 'movable', coverage: 'full', usefulLife: 84, objectCost: euro(4_950), buyPrice: euro(2_400) },
  }, undefined, chief)

  // Months that are over; the current one stays open to be booked
  const done = end === endOfMonth(end) ? end : addDays(`${end.slice(0, 7)}-01`, -1)
  if (done.startsWith(String(y))) bookDepreciation(db, c.id, now.id, { mode: 'month', to: done, eachMonth: true, userId: chief })
  const sold = `${y}-12-11`
  const car = db.value<number>("SELECT id FROM assets WHERE clientId = ? AND number = '1005'", [c.id])!
  if (sold <= end) disposeAsset({ db, client: c, userId: chief }, car, { date: sold, kind: 'sale', proceeds: euro(9_520), contra: '10006', document: `${y}-K1`, note: 'Verkauf an Frau Vogt' })
  lock(db, c, end, chief)

  saveDeduction(db, c, { fiscalYearId: last.id, name: 'Lackierkabine', planned: euro(38_000), amount: euro(19_000), profit: euro(96_000) }, chief)
  saveDeduction(db, c, { fiscalYearId: last.id, name: 'Vakuum-Hebegerät', planned: euro(7_000), amount: euro(3_500), profit: euro(96_000) }, chief)

  const loan = saveLoan(db, c.id, {
    name: 'Bearbeitungszentrum', lender: 'VR Bank', contractNo: '622 901 110 04', purpose: 'Finanzierung CNC-Bearbeitungszentrum', account: '0650', interestAccount: '2120', feeAccount: '2120', moneyAccount: '1200', secured: euro(120_000), collateral: 'Sicherungsübereignung der Maschine, Bürgschaftsbank',
    notes: 'Die Bürgschaftsbank berechnet 0,755 % im Jahr auf den ursprünglichen Betrag, das sind 75,50 € im Monat.',
    terms: { amount: euro(120_000), payout: `${y - 4}-04-28`, kind: 'linear', rate: 2.8, first: `${y - 4}-05-28`, end: `${y + 2}-12-28`, instalment: euro(1_500), fee: euro(75.5), fixedUntil: `${y + 2}-12-28` },
  }, undefined, chief)
  db.insert('loanStatements', { loanId: loan, clientId: c.id, fiscalYearId: last.id, rest: euro(54_000), interest: euro(1_785), fees: euro(906), at: new Date().toISOString(), userId: chief })
  stocktakes(db, c, y, end, chief)
}

function stocktakes(db: Db, c: Client, y: number, end: string, chief: number): void {
  const items = db.all<{ id: number; location: string | null }>("SELECT id, location FROM assets WHERE clientId = ? AND state = 'active' AND number < '1009' ORDER BY number", [c.id])
  const old = db.insert('assetCounts', { clientId: c.id, name: `Inventur ${y - 1}`, date: `${y - 1}-12-31`, status: 'closed', createdAt: `${y - 1}-12-30T09:00:00Z`, createdBy: chief, closedAt: `${y - 1}-12-30T15:20:00Z`, closedBy: chief })
  const count = db.insert('assetCounts', { clientId: c.id, name: `Inventur ${y}`, date: end, createdAt: `${end}T08:00:00Z`, createdBy: chief })
  const all = db.all<{ id: number; location: string | null }>("SELECT id, location FROM assets WHERE clientId = ? AND number < '1009' ORDER BY number", [c.id])
  for (const a of all) db.insert('assetCountItems', { countId: old, clientId: c.id, assetId: a.id, result: 'found', location: a.location, condition: 'gut', at: `${y - 1}-12-30T10:00:00Z`, userId: chief })
  items.slice(0, 3).forEach((a, n) => db.insert('assetCountItems', { countId: count, clientId: c.id, assetId: a.id, result: 'found', location: n === 2 ? 'Halle 2' : a.location, condition: n === 1 ? 'gebraucht' : 'gut', at: `${end}T08:${10 + n}:00Z`, userId: chief }))
  db.run("UPDATE assets SET condition = 'gut', lastSeen = ? WHERE clientId = ? AND number < '1009'", [`${y - 1}-12-31`, c.id])
}

function software(db: Db, chief: number): void {
  const c = demoClient(db, 'nordlicht')
  const y = demoYear()
  const end = demoEnd()
  const [now, last] = demoYears(db, 'nordlicht') as [FiscalYear, FiscalYear]
  takeOver(db, c, last.start, [
    { number: '1', name: 'Schreibtische und Stühle', account: '0650', acquired: `${y - 2}-07-08`, cost: 2_496, months: 156, value: 2_400, location: 'Büro Hafenstraße', supplier: 'Kontor Einrichtung', afaNo: '6.15', quantity: 6 },
    { number: '2', name: 'Besprechungstisch', account: '0650', acquired: `${y - 2}-07-08`, cost: 1_976, months: 156, value: 1_900, location: 'Besprechung', supplier: 'Kontor Einrichtung', afaNo: '6.15' },
  ])
  bookDepreciation(db, c.id, last.id, { mode: 'year', userId: chief })
  const shop = supplier(db, c, { name: 'Hanse IT GmbH', street: 'Wendenstraße 130', zip: '20537', city: 'Hamburg', termDays: 60 })
  const date = `${y}-11-06`
  buy(db, c, end, chief, [{ date, amount: euro(4_350 * 1.19), side: 'H', account: shop, contra: '0690', taxKey: '9', doc1: 'HIT-30442', text: 'Notebooks Entwicklung', dueDate: addDays(date, 60) }])
  const bought = openPostings(db, c, end)[0]
  if (bought) captureEntry(db, c, { entryId: bought.entryId, account: bought.account, assets: ['Notebook Svea Harms', 'Notebook Entwicklung 1', 'Notebook Entwicklung 2'].map((name, n) => ({ number: String(3 + n), name, account: '0690', acquired: date, cost: bought.amount / 3, supplier: 'Hanse IT GmbH', location: 'Büro Hafenstraße', serial: `HN-88${40 + n}`, afaNo: '6.14.3.2', plans: { hgb: { method: { kind: 'digital' as const } } } })) }, chief)
  const done = end === endOfMonth(end) ? end : addDays(`${end.slice(0, 7)}-01`, -1)
  if (done.startsWith(String(y))) bookDepreciation(db, c.id, now.id, { mode: 'month', to: done, eachMonth: true, userId: chief })
  lock(db, c, end, chief)
}

/** Café and dentist keep a register for the annex AVEÜR; the current year waits for its run. */
function cashBasis(db: Db, chief: number): void {
  const y = demoYear()
  const start = `${y - 1}-01-01`
  const lists: Partial<Record<'linde' | 'weber', { values: Record<string, number>; assets: Known[] }>> = {
    linde: { values: { '0640': 9_600, '0630': 6_000 }, assets: [
      { number: '1', name: 'Theke und Einbauten', account: '0640', acquired: `${y - 5}-01-10`, cost: 19_200, months: 96, value: 9_600, location: 'Gastraum', afaNo: '3.7' },
      { number: '2', name: 'Siebträgermaschine', account: '0630', acquired: `${y - 3}-01-22`, cost: 8_400, months: 84, value: 6_000, location: 'Theke', afaNo: '7.4.1' },
    ] },
    weber: { values: { '0400': 53_900 }, assets: [
      { number: '1', name: 'Behandlungseinheit', account: '0400', acquired: `${y - 4}-03-15`, cost: 48_000, months: 120, value: 34_400, location: 'Raum 1' },
      { number: '2', name: 'Röntgengerät', account: '0400', acquired: `${y - 3}-07-03`, cost: 24_000, months: 96, value: 19_500, location: 'Röntgen' },
    ] },
  }
  for (const [key, { values, assets }] of Object.entries(lists) as ['linde' | 'weber', { values: Record<string, number>; assets: Known[] }][]) {
    const c = demoClient(db, key)
    const capital: [string, number, 'H'] = [c.chart === 'skr03' ? '0880' : '2010', sum(Object.values(values)), 'H']
    post(db, c.id, [...Object.entries(values).map(([account, amount]) => [account, amount, 'S'] as const), capital].map(([account, amount, side]): EntryInput => ({ date: start, amount: euro(amount), side, account, contra: '9000', text: 'Eröffnungsbilanz', phase: 'open' })), { origin: 'opening', userId: chief })
    takeOver(db, c, start, assets)
    bookDepreciation(db, c.id, demoYears(db, key)[1]!.id, { mode: 'year', userId: chief })
    lock(db, c, demoEnd(), chief)
  }
}
