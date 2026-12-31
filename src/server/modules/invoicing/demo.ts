import { crc32, deflateSync } from 'node:zlib'
import { addDays, addMonths, makeDate, today, year } from '../../../core/dates.ts'
import { splitGross } from '../../../core/money.ts'
import type { SalesKind, SalesLine, TaxCase } from '../../../core/einvoice/sales.ts'
import { emptyLine } from '../../../core/einvoice/sales.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoEnd, random } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { saveBytes } from '../files/service.ts'
import type { Partner } from '../ledger/service.ts'
import { type ArticleInput, saveArticle, zArticle } from './articles.ts'
import { brandtProjects, kitchenPlan, nordlichtProjects } from './demoProjects.ts'
import { type DocInput, type DraftLinks, partyOf, saveDraft, zDoc } from './docs.ts'
import { cancelInvoice, finalize } from './finish.ts'
import { saveSettings, setCounter } from './settings.ts'
import { addMove, receiveGoods } from './stock.ts'
import { saveSubscription } from './subscriptions.ts'

type Entry = { id: number; date: string; amount: number; account: string; contra: string; doc1: string; text: string; dueDate: string }

/** Writes the invoices behind the revenue entries of the demo ledger. Nothing is booked again. */
function linkInvoices(db: Db, client: Client, o: { cases: Record<string, TaxCase>; language?: (p: Partner) => 'de' | 'en'; hours: { id: number; number: string; price: number }; counter: (doc1: string) => number; seed: number }): void {
  const r = random(o.seed)
  const partners = new Map(db.all<Partner>("SELECT * FROM partners WHERE clientId = ? AND kind = 'customer'", [client.id]).map((p) => [p.account, p]))
  const entries = db.all<Entry>(`SELECT id, date, amount, account, contra, doc1, text, dueDate FROM entries WHERE clientId = ? AND side = 'S' AND contra IN (${Object.keys(o.cases).map((a) => `'${a}'`).join(', ')}) AND doc1 IS NOT NULL ORDER BY date, id`, [client.id])
  // Only the unbroken run is our circle; the few numbers above it came from elsewhere.
  const run = Map.groupBy(entries.map((e) => ({ year: year(e.date), counter: o.counter(e.doc1) })), (e) => e.year)
  const last = new Map([...run].map(([y, list]) => {
    const used = new Set(list.map((e) => e.counter))
    let n = 1
    while (used.has(n + 1)) n++
    return [y, n]
  }))
  for (const e of entries) {
    const partner = partners.get(e.account)!
    const taxCase = o.cases[e.contra]!
    const net = taxCase === 'domestic' ? splitGross(e.amount, 19).net : e.amount
    const quantity = Math.min(r.int(4, 28), Math.floor((net * 0.4) / o.hours.price))
    const now = `${e.date}T09:00:00.000Z`
    const row = { date: e.date, partnerId: partner.id, number: e.doc1, taxCase, net, gross: e.amount, language: o.language?.(partner) ?? 'de' }
    const counter = o.counter(e.doc1)
    const own = counter <= last.get(year(e.date))!
    const id = db.insert('salesDocs', {
      ...row, clientId: client.id, kind: 'invoice', status: 'final', counter: own ? counter : null, counterYear: own ? year(e.date) : null, buyer: JSON.stringify(partyOf(partner)), deliveryDate: addDays(e.date, -r.int(1, 6)), dueDate: e.dueDate, skontoDays: partner.discountDays, skontoPercent: partner.discountPercent,
      tax: e.amount - net, netEuro: net, entryIds: JSON.stringify([e.id]), finalizedAt: now, sentAt: now, sentTo: partner.email, createdAt: now, updatedAt: now,
    })
    const line = { docId: id, clientId: client.id, type: 'item', rate: 19 }
    db.insert('salesLines', { ...line, position: 0, name: e.text, quantity: 1, unit: 'LS', unitPrice: net - quantity * o.hours.price, net: net - quantity * o.hours.price })
    if (quantity > 0) db.insert('salesLines', { ...line, position: 1, articleId: o.hours.id, articleNumber: o.hours.number, name: row.language === 'en' ? 'Working hours' : 'Arbeitsstunden', quantity, unit: 'HUR', unitPrice: o.hours.price, net: quantity * o.hours.price })
  }
  for (const [y, counter] of last) setCounter(db, client.id, 'invoice', y, counter + 1)
}

/** Three planks in brown: the logo of the joinery. */
function logo(): Uint8Array {
  const [width, height] = [360, 240]
  const rows: number[] = []
  for (let y = 0; y < height; y++) {
    rows.push(0)
    for (let x = 0; x < width; x++) {
      const plank = Math.floor(y / 80)
      const inside = y % 80 < 58 && x >= [0, 60, 24][plank]! && x < [270, 360, 312][plank]!
      rows.push(...(inside ? [[122, 74, 33], [166, 110, 58], [92, 54, 24]][plank]! : [255, 255, 255]), inside ? 255 : 0)
    }
  }
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const frame = Buffer.alloc(body.length + 8)
    frame.writeUInt32BE(data.length, 0)
    body.copy(frame, 4)
    frame.writeUInt32BE(crc32(body), body.length + 4)
    return frame
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(Uint8Array.from(rows))), chunk('IEND', new Uint8Array())])
}

async function brandt(db: Db): Promise<void> {
  let client = demoClient(db, 'brandt')
  const end = demoEnd()
  const y = year(end)
  const partner = Object.fromEntries(db.all<Partner>('SELECT * FROM partners WHERE clientId = ?', [client.id]).map((p) => [p.account, p])) as Record<string, Partner>
  const id = {} as Record<string, number>
  const draft = (kind: SalesKind, date: string, account: string, lines: Partial<SalesLine>[], more: Partial<DocInput> = {}, links: Partial<DraftLinks> = {}) =>
    saveDraft(db, client, zDoc.parse({ date, partnerId: partner[account]!.id, dueDate: ['invoice', 'advance', 'final'].includes(kind) ? addDays(date, partner[account]!.termDays ?? 14) : null, validUntil: kind === 'quote' ? addDays(date, 30) : null, format: kind === 'purchase' ? 'pdf' : 'zugferd', lines: lines.map((l) => ({ ...emptyLine(), ...l })), ...more }), { kind, ...links }, null)
  const item = (number: string, quantity: number, more: Partial<SalesLine> = {}): Partial<SalesLine> => {
    const a = db.one<{ id: number; number: string; name: string; unit: string; price: number }>('SELECT id, number, name, unit, price FROM articles WHERE clientId = ? AND number = ?', [client.id, number])!
    return { articleId: a.id, articleNumber: a.number, name: a.name, unit: a.unit, unitPrice: a.price, quantity, ...more }
  }
  db.tx(() => {
    saveSettings(db, client, { color: '#7a4a21', logo: { sha: saveBytes(db, logo()), mime: 'image/png' }, articleNumbers: false, patterns: { invoice: '{JJJJ}-{NNN}' } })
    client = getClient(db, client.id)
    const wholesale = db.insert('priceLists', { clientId: client.id, name: 'Wiederverkäufer', discountPercent: 12 })
    const article = (number: string, name: string, unit: string, price: number, category: string, more: Partial<ArticleInput> = {}) => (id[number] = saveArticle(db, client, zArticle.parse({ number, name, unit, price, category, ...more })))
    const stock = (cost: number, minStock: number, supplier: string) => ({ stock: true, cost, minStock, supplierId: partner[supplier]!.id })
    article('T-100', 'Innentür Eiche furniert', 'H87', 48_900, 'Türen', { details: 'Türblatt 86 × 198,5 cm, Kante Eiche massiv', cost: 21_000, prices: [{ priceListId: 0, minQuantity: 10, price: 45_500 }, { priceListId: wholesale, minQuantity: 1, price: 39_900 }] })
    article('T-110', 'Zarge Eiche', 'H87', 18_900, 'Türen', { cost: 8400 })
    article('M-200', 'Regalwand nach Maß', 'MTR', 69_000, 'Möbel')
    article('M-210', 'Einbauschrank nach Maß', 'MTR', 115_000, 'Möbel')
    article('M-300', 'Esstisch Eiche massiv', 'H87', 248_000, 'Möbel', { details: '220 × 100 cm, geölt' })
    article('S-001', 'Arbeitsstunde Geselle', 'HUR', 5800, 'Arbeit', { kind: 'service', costCenter: '100' })
    article('S-002', 'Arbeitsstunde Meister', 'HUR', 7400, 'Arbeit', { kind: 'service', costCenter: '100' })
    article('S-010', 'Montage', 'LS', 48_000, 'Arbeit', { kind: 'service', costCenter: '200' })
    article('S-020', 'Anfahrt', 'KMT', 85, 'Arbeit', { kind: 'service', costCenter: '200' })
    article('H-500', 'Eichenplatte 27 mm', 'MTK', 9650, 'Holz', stock(5840, 20, '70001'))
    article('H-510', 'Multiplexplatte Birke 18 mm', 'MTK', 4800, 'Holz', stock(2690, 30, '70001'))
    article('B-600', 'Topfscharnier', 'H87', 490, 'Beschläge', stock(215, 100, '70002'))
    article('B-610', 'Türdrücker Edelstahl', 'H87', 3900, 'Beschläge', stock(2150, 15, '70002'))
    article('L-700', 'Holzöl 1 l', 'LTR', 2450, 'Oberfläche', { ...stock(1280, 10, '70003'), details: 'Farblos, seidenmatt' })
    for (const [number, quantity, cost, used] of [['H-500', 64, 5620, 38], ['H-510', 90, 2590, 41], ['B-600', 400, 205, 262], ['B-610', 40, 2080, 29], ['L-700', 24, 1240, 9]] as const) {
      addMove(db, client.id, { articleId: id[number]!, date: `${y}-01-02`, kind: 'opening', quantity, cost, text: 'Inventur zum Jahresanfang' }, null)
      addMove(db, client.id, { articleId: id[number]!, date: `${y}-02-20`, kind: 'correction', quantity: -used, text: 'Verbrauch Werkstatt' }, null)
    }
    const extra = (account: string, row: Record<string, string | number>) => db.insert('salesCustomers', { partnerId: partner[account]!.id, clientId: client.id, ...row })
    extra('10004', { format: 'xrechnung', buyerReference: '08127071-0001-56' })
    extra('10005', { priceListId: wholesale })
    extra('10007', { taxCase: 'eu' })
    linkInvoices(db, client, { cases: { 8400: 'domestic', 8125: 'eu' }, hours: { id: id['S-001']!, number: 'S-001', price: 5800 }, counter: (n) => Number(n.slice(5)), seed: 71 })
    saveSubscription(db, client, { name: 'Wartung Türanlagen', months: 3, nextDate: addMonths(`${today().slice(0, 7)}-01`, 1), endDate: null, period: 'current', mode: 'draft', active: true, template: zDoc.parse({ date: today(), dueDate: addDays(today(), 30), partnerId: partner['10003']!.id, lines: [{ ...emptyLine(), name: 'Wartung Türanlagen {Zeitraum}', details: 'Nach Vertrag, 14 Türen', unit: 'LS', unitPrice: 42_000 }] }) })
    saveSubscription(db, client, { name: 'Lagerfläche Halle 2', months: 1, nextDate: addMonths(`${today().slice(0, 7)}-01`, 1), endDate: makeDate(year(today()) + 1, 12, 31), period: 'current', mode: 'send', active: true, template: zDoc.parse({ date: today(), dueDate: addDays(today(), 14), partnerId: partner['10005']!.id, lines: [{ ...emptyLine(), name: 'Lagerfläche {Zeitraum}', quantity: 80, unit: 'MTK', unitPrice: 450 }] }) })
    draft('invoice', end, '10006', [item('M-300', 1), item('S-020', 24)], { deliveryDate: addDays(end, -1) })
    draft('quote', end, '10002', [item('M-200', 6.4), item('S-001', 16)])
  })
  const done = async (doc: number) => (await finalize(db, client, doc, null), doc)
  const rejected = await done(draft('quote', addDays(end, -75), '10006', [item('M-210', 3.2), item('S-010', 1)]))
  const won = await done(draft('quote', addDays(end, -41), '10001', [item('T-100', 12, { unitPrice: 45_500 }), item('T-110', 12), item('B-610', 12), item('S-010', 1)]))
  await done(draft('quote', addDays(end, -9), '10003', [item('M-210', 11.5), item('S-002', 30), item('S-001', 60)]))
  const doors = await done(draft('order', addDays(end, -34), '10001', [item('T-100', 12, { unitPrice: 45_500 }), item('T-110', 12), item('B-610', 12), item('S-010', 1)], { orderNumber: 'GA-4711' }, { sourceId: won }))
  const stairs = await done(draft('order', addDays(end, -24), '10004', [{ name: 'Empfangstheke Rathaus', details: 'Eiche mit Linoleum, 4,20 m, mit Kabelführung', unit: 'LS', unitPrice: 1_480_000 }, item('S-002', 24)], { format: 'xrechnung', buyerReference: '08127071-0001-56' }))
  const lines = db.all<{ id: number; articleNumber: string }>('SELECT id, articleNumber FROM salesLines WHERE docId = ? ORDER BY position', [doors])
  for (const [days, count] of [[-13, 7], [-5, 4]] as const)
    await done(draft('delivery', addDays(end, days), '10001', lines.filter((l) => /^[TB]/.test(l.articleNumber)).map((l) => item(l.articleNumber, count, { rootLineId: l.id, ...(l.articleNumber === 'T-100' ? { unitPrice: 45_500 } : {}) })), { deliveryDate: addDays(end, days), orderNumber: 'GA-4711' }, { orderId: doors, sourceId: doors }))
  await done(draft('advance', end, '10004', [{ name: '1. Abschlag 30 % zum Auftrag', unit: 'LS', unitPrice: 497_280 }], { format: 'xrechnung', buyerReference: '08127071-0001-56' }, { orderId: stairs, sourceId: stairs }))
  const wrong = await done(draft('invoice', end, '10002', [item('S-002', 6), item('S-020', 38)], { deliveryDate: addDays(end, -3) }))
  await cancelInvoice(db, client, wrong, { date: end, reason: 'Falscher Empfänger.' }, null)
  const came = await done(draft('purchase', addDays(end, -30), '70001', [item('H-500', 30, { unitPrice: 5980 }), item('H-510', 40, { unitPrice: 2740 })]))
  await done(draft('purchase', addDays(end, -4), '70002', [item('B-600', 200, { unitPrice: 219 })]))
  db.tx(() => {
    receiveGoods(db, client, came, addDays(end, -22), db.all<{ id: number; quantity: number }>('SELECT id, quantity FROM salesLines WHERE docId = ?', [came]).map((l) => ({ lineId: l.id, quantity: l.quantity })), null)
    db.update('salesDocs', rejected, { status: 'rejected' })
    db.run("UPDATE salesDocs SET sentAt = date || 'T10:00:00.000Z' WHERE clientId = ? AND sentAt IS NULL AND status <> 'draft' AND kind <> 'delivery'", [client.id])
  })
}

function nordlicht(db: Db): void {
  let client = demoClient(db, 'nordlicht')
  db.tx(() => {
    saveSettings(db, client, { color: '#0f5c6e', patterns: { invoice: 'NL{JJ}{NNN}' }, grossPrices: false })
    client = getClient(db, client.id)
    const hours = saveArticle(db, client, zArticle.parse({ number: '1001', name: 'Entwicklung', kind: 'service', unit: 'HUR', price: 11_500, category: 'Leistungen' }))
    saveArticle(db, client, zArticle.parse({ number: '1002', name: 'Beratung', kind: 'service', unit: 'HUR', price: 13_500, category: 'Leistungen' }))
    saveArticle(db, client, zArticle.parse({ number: '2001', name: 'Lizenz Nordlicht Board', kind: 'service', unit: 'MON', price: 89_000, category: 'Lizenzen' }))
    linkInvoices(db, client, { cases: { 4400: 'domestic', 4336: 'euService', 4338: 'abroad' }, language: (p) => (p.country === 'NL' ? 'en' : 'de'), hours: { id: hours, number: '1001', price: 11_500 }, counter: (n) => Number(n.slice(4)), seed: 73 })
    db.run("INSERT INTO salesCustomers (partnerId, clientId, language, taxCase) SELECT id, clientId, CASE country WHEN 'NL' THEN 'en' ELSE 'de' END, CASE country WHEN 'NL' THEN 'euService' WHEN 'CH' THEN 'abroad' END FROM partners WHERE clientId = ? AND kind = 'customer'", [client.id])
  })
}

export async function demo(db: Db): Promise<void> {
  await brandt(db)
  nordlicht(db)
  db.tx(() => {
    brandtProjects(db, demoClient(db, 'brandt'), demoEnd())
    nordlichtProjects(db, demoClient(db, 'nordlicht'), demoEnd())
  })
  await kitchenPlan(db, demoClient(db, 'brandt'), demoEnd())
}
