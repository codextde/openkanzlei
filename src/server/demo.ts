import { addDays, addMonths, daysInMonth, endOfMonth, makeDate, month, pad, today, year } from '../core/dates.ts'
import type { EntryInput } from '../core/ledger/types.ts'
import { nextWorkday } from '../core/tax/deadlines.ts'
import type { Db } from './db.ts'
import type { Module } from './module.ts'
import { addFiscalYear, createClient, fiscalYears } from './modules/clients/index.ts'
import { type Batch, commitBatch, type Partner, post, savePartner } from './modules/ledger/service.ts'
import { setSetting } from './modules/system/settings.ts'
import { demoTaxesPaid } from './modules/taxes/demoPaid.ts'
import { getClient } from './access.ts'

/** Client numbers of the demo; modules look them up with demoClient(). The tax numbers are ELSTER's official test numbers. */
export const demoNumbers = { brandt: 10001, linde: 10002, nordlicht: 10003, weber: 10004, kern: 10005, petersen: 10006 } as const
export const demoClient = (db: Db, key: keyof typeof demoNumbers) => getClient(db, db.value<number>('SELECT id FROM clients WHERE number = ?', [demoNumbers[key]])!)

/** The year with the current bookings; early in the year the one before, so that there is something to see. */
export const demoYear = (): number => (month(today()) < 3 ? year(today()) - 1 : year(today()))
/** Last day with bookings. */
export const demoEnd = (): string => (demoYear() < year(today()) ? makeDate(demoYear(), 12, 31) : addDays(today(), -1))

/** Food eaten in the café: 7 % from 2026, § 12 Abs. 2 Nr. 15 UStG; until then only what people took home. */
export const foodRate = (date: string): 7 | 19 => (date < '2026-01-01' ? 19 : 7)

/** Same numbers on every run. */
export function random(seed: number) {
  let state = seed
  const next = () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!,
    /** An amount in cents between two euro values. */
    euro: (min: number, max: number) => Math.round((min + next() * (max - min)) * 100),
  }
}

/** Valid check digits for invented accounts. */
export function demoIban(bank: string, account: number): string {
  const bban = `${bank}${pad(account, 10)}`
  return `DE${pad(98 - Number(BigInt(`${bban}131400`) % 97n))}${bban}`
}

type Customer = Partial<Partner> & { name: string }
const address = (street: string, zip: string, city: string) => ({ street, zip, city })

export async function seedDemo(db: Db, modules: Record<string, Module>): Promise<void> {
  const now = new Date().toISOString()
  const passwordHash = await Bun.password.hash('demo-openkanzlei')
  const y = demoYear()
  const end = demoEnd()
  db.tx(() => {
    setSetting(db, 'demo', true)
    setSetting(db, 'firm', {
      name: 'Sommer & Partner Steuerberatung', owner: 'Johanna Sommer', street: 'Gerbergasse 12', zip: '74523', city: 'Schwäbisch Hall', phone: '0791 5550100', email: 'kanzlei@openkanzlei.example',
      website: 'openkanzlei.example', taxNumber: '84/123/45678', vatId: 'DE123456788', iban: demoIban('62250030', 1234567), bic: 'SOLADES1SHA', bank: 'Sparkasse Schwäbisch Hall', chamber: 'Steuerberaterkammer Nordbaden', state: 'BW',
    })
    const user = (email: string, name: string, kind: string, role: string, extra: Record<string, string | number> = {}) => db.insert('users', { email, name, kind, role, passwordHash, createdAt: now, ...extra })
    const chief = user('demo@openkanzlei.example', 'Johanna Sommer', 'staff', 'admin', { allClients: 1, initials: 'JS' })
    const all = JSON.stringify({ stammdaten: 'write', belege: 'write', rewe: 'commit', bank: 'write', auftrag: 'write', lohn: 'read', steuern: 'write', abschluss: 'write', beratung: 'read', kanzlei: 'write' })
    user('mehmet@openkanzlei.example', 'Mehmet Aydin', 'staff', 'staff', { allClients: 1, initials: 'MA', perms: all })
    user('clara@openkanzlei.example', 'Clara Neumann', 'staff', 'staff', { allClients: 1, initials: 'CN', perms: JSON.stringify({ stammdaten: 'read', lohn: 'commit', kanzlei: 'write' }) })
    const outside = user('brandt@openkanzlei.example', 'Jonas Brandt', 'client', 'client')

    const base = { country: 'DE', state: 'BW', fiscalYearStart: `${y - 1}-01-01` } as const
    createClient(db, { ...base, number: demoNumbers.brandt, name: 'Tischlerei Brandt GmbH', legalForm: 'gmbh', chart: 'skr03', profitMethod: 'bilanz', vatMethod: 'soll', vatPeriod: 'month', vatExtension: true, taxNumber: '9198011310010', vatId: 'DE811128135', taxOffice: '9198', ...address('Industriestraße 8', '74523', 'Schwäbisch Hall'), email: 'buero@tischlerei-brandt.example', phone: '0791 5550210', contact: 'Jonas Brandt', industry: 'Bau- und Möbeltischlerei', registerCourt: 'Stuttgart', registerNumber: 'HRB 700123', tradeTaxRate: 380, bankName: 'VR Bank', iban: demoIban('62290110', 5550210), bic: 'GENODES1SHA', creditorId: 'DE98ZZZ09999999999', since: `${y - 6}-04-01` })
    createClient(db, { ...base, number: demoNumbers.linde, name: 'Café Linde, Inh. Marta Linde', legalForm: 'einzelunternehmen', chart: 'skr04', profitMethod: 'euer', vatMethod: 'ist', vatPeriod: 'quarter', taxNumber: '9198011310029', taxOffice: '9198', ...address('Am Markt 3', '74523', 'Schwäbisch Hall'), email: 'marta@cafe-linde.example', phone: '0791 5550330', contact: 'Marta Linde', industry: 'Café', tradeTaxRate: 380, bankName: 'Sparkasse', iban: demoIban('62250030', 5550330), bic: 'SOLADES1SHA', since: `${y - 3}-01-01` })
    createClient(db, { ...base, number: demoNumbers.nordlicht, name: 'Nordlicht Software UG (haftungsbeschränkt)', legalForm: 'ug', chart: 'skr04', profitMethod: 'bilanz', vatMethod: 'soll', vatPeriod: 'month', state: 'HH', taxNumber: '9198011310037', vatId: 'DE136695976', taxOffice: '9198', ...address('Hafenstraße 41', '20359', 'Hamburg'), email: 'hallo@nordlicht-software.example', contact: 'Svea Harms', industry: 'Softwareentwicklung', registerCourt: 'Hamburg', registerNumber: 'HRB 155001', tradeTaxRate: 470, bankName: 'Hamburger Sparkasse', iban: demoIban('20050550', 5550440), bic: 'HASPDEHHXXX', since: `${y - 2}-07-01` })
    createClient(db, { ...base, number: demoNumbers.weber, name: 'Zahnarztpraxis Dr. Weber', legalForm: 'freiberufler', chart: 'skr03', profitMethod: 'euer', vatMethod: 'ist', vatPeriod: 'none', taxNumber: '9198011310045', taxOffice: '9198', ...address('Bahnhofstraße 20', '74564', 'Crailsheim'), email: 'praxis@dr-weber.example', contact: 'Dr. Anke Weber', industry: 'Zahnarztpraxis', bankName: 'Apobank', iban: demoIban('30060601', 5550550), bic: 'DAAEDEDDXXX', since: `${y - 9}-01-01` })
    createClient(db, { ...base, number: demoNumbers.kern, name: 'Kern, Thomas und Lena', legalForm: 'privat', chart: 'skr03', profitMethod: 'euer', vatMethod: 'none', vatPeriod: 'none', taxNumber: '9198011310053', taxId: '65929970489', taxOffice: '9198', ...address('Lindenweg 5', '74545', 'Michelfeld'), email: 'familie@kern.example', contact: 'Thomas Kern', since: `${y - 4}-01-01` })
    createClient(db, { ...base, number: demoNumbers.petersen, name: 'Hofladen Petersen GbR', legalForm: 'gbr', chart: 'skr03', profitMethod: 'euer', vatMethod: 'soll', vatPeriod: 'quarter', state: 'SH', taxNumber: '9198015000040', taxOffice: '9198', ...address('Dorfstraße 1', '24361', 'Groß Wittensee'), email: 'moin@hofladen-petersen.example', contact: 'Inga Petersen', industry: 'Einzelhandel mit Lebensmitteln', tradeTaxRate: 350, bankName: 'Förde Sparkasse', iban: demoIban('21050170', 5550660), bic: 'NOLADE21KIE', since: `${y - 1}-01-01` })
    for (const key of Object.keys(demoNumbers) as (keyof typeof demoNumbers)[]) addFiscalYear(db, demoClient(db, key).id, `${y}-01-01`)
    db.insert('clientAccess', { userId: outside, clientId: demoClient(db, 'brandt').id, perms: JSON.stringify({ stammdaten: 'read', belege: 'write', rewe: 'read', bank: 'write', auftrag: 'write', lohn: 'read', steuern: 'read', abschluss: 'read' }) })

    seedTrade(db, chief, y, end)
    seedCafe(db, chief, y, end)
    seedSoftware(db, chief, y, end)
    seedPractice(db, chief, y, end)
    seedFarmShop(db, chief, y, end)
    demoTaxesPaid(db, chief, y, end)

    // Everything older than two months is locked, as in a firm that works monthly.
    const lockBefore = addMonths(`${end.slice(0, 7)}-01`, -1)
    for (const batch of db.all<Batch>('SELECT * FROM batches WHERE "end" < ? ORDER BY start, id', [lockBefore])) commitBatch(db, batch.clientId, batch.id, chief)
  })
  const steps = Object.entries(modules)
  for (const [name, demo] of [...steps.map(([name, m]) => [name, m.demo] as const), ...steps.map(([name, m]) => [name, m.demoLast] as const)]) {
    try {
      await demo?.(db)
    } catch (cause) {
      throw new Error(`Demodaten von „${name}“: ${cause instanceof Error ? cause.message : String(cause)}`, { cause })
    }
  }
}

interface Books {
  add(entry: EntryInput): void
  months: string[]
}
function writer(db: Db, userId: number, clientId: number, y: number, end: string): Books & { flush(): void } {
  const entries: EntryInput[] = []
  const months = Array.from({ length: 24 }, (_, i) => `${y - 1 + Math.floor(i / 12)}-${pad((i % 12) + 1)}`).filter((m) => `${m}-01` <= end)
  return {
    months,
    add: (e) => void (e.date <= end && e.amount > 0 && entries.push(e)),
    flush() {
      entries.sort((a, b) => a.date.localeCompare(b.date))
      for (const phase of ['open', 'run'] as const) post(db, clientId, entries.filter((e) => (e.phase ?? 'run') === phase), { userId, origin: phase === 'open' ? 'opening' : 'manual' })
    },
  }
}
const at = (m: string, day: number) => `${m}-${pad(Math.min(day, daysInMonth(Number(m.slice(0, 4)), Number(m.slice(5)))))}`

function openings(books: Books, date: string, carry: string, balancesSide: [account: string, amount: number, side: 'S' | 'H'][]) {
  for (const [account, amount, side] of balancesSide) books.add({ date, amount: amount * 100, side, account, contra: carry, text: 'Eröffnungsbilanz', phase: 'open' })
}

/** GmbH, SKR03, accrual accounting, customers and suppliers, loan, cars. Wages of the current year come from the payroll module. */
function seedTrade(db: Db, userId: number, y: number, end: string) {
  const client = demoClient(db, 'brandt')
  const r = random(11)
  const customers: Customer[] = [
    { name: 'Hotel Goldener Adler KG', ...address('Marktplatz 11', '74523', 'Schwäbisch Hall'), email: 'einkauf@goldener-adler.example', termDays: 14 },
    { name: 'Architekturbüro Lenz + Krämer', ...address('Neue Straße 6', '74523', 'Schwäbisch Hall'), email: 'office@lenz-kraemer.example', termDays: 30 },
    { name: 'Wohnbau Hohenlohe eG', ...address('Karl-Kurz-Straße 44', '74523', 'Schwäbisch Hall'), email: 'rechnung@wohnbau-hohenlohe.example', termDays: 30, discountDays: 10, discountPercent: 2 },
    { name: 'Gemeinde Rosengarten', ...address('Hauptstraße 39', '74538', 'Rosengarten'), email: 'kasse@rosengarten.example', termDays: 30 },
    { name: 'Dietrich Möbelhaus GmbH', ...address('Daimlerstraße 19', '74564', 'Crailsheim'), email: 'buchhaltung@dietrich-moebel.example', termDays: 21 },
    { name: 'Sabine Vogt', ...address('Rosenweg 2', '74547', 'Untermünkheim'), email: 'sabine.vogt@post.example', termDays: 14 },
    { name: 'Tischlerei Moser GmbH, Wien', ...address('Mariahilfer Straße 80', '1070', 'Wien'), country: 'AT', vatId: 'ATU12345675', email: 'office@moser.example', termDays: 30 },
  ]
  const suppliers: Customer[] = [
    { name: 'Holzgroßhandel Kocher GmbH', ...address('Sägewerkstraße 1', '74405', 'Gaildorf'), termDays: 30, discountDays: 14, discountPercent: 2, defaultAccount: '3400', iban: demoIban('62250030', 700110) },
    { name: 'Beschläge Franke AG', ...address('Gewerbepark 12', '74653', 'Künzelsau'), termDays: 30, defaultAccount: '3400', iban: demoIban('62091800', 700220) },
    { name: 'Lacke & Farben Riedel', ...address('Talstraße 77', '71522', 'Backnang'), termDays: 14, defaultAccount: '3400', iban: demoIban('60250010', 700330) },
    { name: 'Stadtwerke Hall', ...address('An der Limpurgbrücke 1', '74523', 'Schwäbisch Hall'), termDays: 14, defaultAccount: '4240', iban: demoIban('62250030', 700440) },
    { name: 'Legno Bello S.r.l.', ...address('Via Roma 12', '39100', 'Bolzano'), country: 'IT', vatId: 'IT12345670017', termDays: 30, defaultAccount: '3425', iban: 'IT60X0542811101000000123456' },
  ]
  const cs = customers.map((c, i) => (savePartner(db, client, { kind: 'customer', ...c, account: String(10001 + i) }), { ...c, account: String(10001 + i) }))
  const ss = suppliers.map((s, i) => (savePartner(db, client, { kind: 'supplier', ...s, account: String(70001 + i) }), { ...s, account: String(70001 + i) }))
  for (const [nr, name] of [['100', 'Werkstatt'], ['200', 'Montage'], ['300', 'Verwaltung']] as const) db.insert('costCenters', { clientId: client.id, dimension: 1, nr, name })

  const books = writer(db, userId, client.id, y, end)
  openings(books, `${y - 1}-01-01`, '9000', [['0210', 86_400, 'S'], ['0320', 41_200, 'S'], ['0410', 12_600, 'S'], ['3980', 34_800, 'S'], ['1200', 58_350, 'S'], ['1000', 850, 'S'], ['0800', 25_000, 'H'], ['0860', 113_500, 'H'], ['0650', 72_000, 'H'], ['1790', 23_700, 'H']])
  books.add({ date: nextWorkday(`${y - 1}-02-10`, 'BW'), amount: 2_370_000, side: 'S', account: '1790', contra: '1200', text: `Finanzamt, USt Dezember ${y - 2}` })
  let invoice = 0
  books.months.forEach((m, index) => {
    const season = [0.8, 0.85, 1, 1.05, 1.1, 1.1, 0.95, 0.75, 1.1, 1.15, 1.15, 0.9][index % 12]! * (index >= 12 ? 1.07 : 1)
    if (index % 12 === 0) invoice = 0
    const sold: EntryInput[][] = []
    for (let n = 0, count = r.int(7, 10); n < count; n++) {
      const customer = r.next() < 0.1 ? cs[6]! : r.pick(cs.slice(0, 6))
      const abroad = customer.country === 'AT'
      const date = at(m, r.int(2, 27))
      const amount = Math.round(r.euro(1_900, 12_900) * season * (customer.name.startsWith('Sabine') ? 0.4 : 1))
      const sale: EntryInput[] = [{ date, amount, side: 'S', account: customer.account, contra: abroad ? '8125' : '8400', text: r.pick(['Einbauschränke', 'Innentüren', 'Treppe Eiche', 'Empfangstheke', 'Fenster Austausch', 'Tische nach Maß', 'Regalwand']), dueDate: addDays(date, customer.termDays ?? 14), vatId: abroad ? customer.vatId : undefined, cost1: r.pick(['100', '200']) }]
      const pays = addDays(date, r.int(6, 38))
      if (r.next() < 0.955 || pays < addDays(end, -120)) {
        const quick = customer.discountPercent && pays <= addDays(date, 10)
        const discount = quick ? Math.round(amount * 0.02) : 0
        sale.push({ date: pays, amount: amount - discount, side: 'S', account: '1200', contra: customer.account, text: `Zahlung ${customer.name}`.slice(0, 60), discount: discount || undefined, taxKey: discount ? '3' : undefined })
      }
      sold.push(sale)
    }
    // Numbers follow the days and only go to what is booked, or the invoicing module would later find gaps and used numbers.
    for (const sale of sold.filter(([first]) => first!.date <= end).sort((a, c) => a[0]!.date.localeCompare(c[0]!.date))) {
      const doc1 = `${m.slice(0, 4)}-${pad(++invoice, 3)}`
      for (const entry of sale) books.add({ ...entry, doc1 })
    }
    for (let n = 0, count = r.int(5, 7); n < count; n++) {
      const supplier = r.pick([...ss.slice(0, 3), ss[0]!, ss[4]!])
      const italy = supplier.country === 'IT'
      const date = at(m, r.int(1, 26))
      const amount = Math.round(r.euro(900, 5_600) * season)
      const number = `${r.pick(['RE', 'R', 'F'])}${r.int(10_000, 99_999)}`
      books.add({ date, amount, side: 'H', account: supplier.account, contra: italy ? '3425' : '3400', doc1: number, text: italy ? 'Nussbaum furniert' : r.pick(['Eiche Rohware', 'Multiplex Platten', 'Beschläge', 'Lacke', 'Kantenumleimer']), dueDate: addDays(date, supplier.termDays ?? 30), vatId: italy ? supplier.vatId : undefined })
      const pays = addDays(date, r.int(8, 29))
      books.add({ date: pays, amount, side: 'H', account: '1200', contra: supplier.account, doc1: number, text: `Überweisung ${supplier.name}`.slice(0, 60) })
    }
    const power = r.euro(480, 760)
    books.add({ date: at(m, 5), amount: power, side: 'H', account: ss[3]!.account, contra: '4240', taxKey: '9', doc1: `SW${m.replace('-', '')}`, text: 'Strom und Gas', cost1: '100' })
    books.add({ date: at(m, 19), amount: power, side: 'H', account: '1200', contra: ss[3]!.account, doc1: `SW${m.replace('-', '')}`, text: 'Lastschrift Stadtwerke Hall' })
    const fixed: [day: number, account: string, euro: number, text: string, key?: string, cost?: string][] = [
      [1, '4210', 3_332, 'Miete Werkstatt', '9', '100'], [3, '4570', 611.66, 'Leasing Transporter', '9', '200'], [10, '4920', 118.88, 'Telefon und Internet', '9', '300'],
      [15, '4360', 412, 'Betriebshaftpflicht', undefined, '300'], [20, '4955', 535.5, 'Buchführung Sommer & Partner', '9', '300'], [28, '2120', 243.5 - index * 3.5, 'Zinsen Darlehen'], [28, '0650', 1_500, 'Tilgung Darlehen'],
    ]
    for (const [day, account, euro, text, key, cost] of fixed) books.add({ date: at(m, day), amount: Math.round(euro * 100), side: 'H', account: '1200', contra: account, text, taxKey: key, cost1: cost })
    for (let n = 0; n < 3; n++) books.add({ date: at(m, r.int(2, 28)), amount: r.euro(62, 148), side: 'H', account: '1200', contra: '4530', taxKey: '9', text: 'Diesel', cost1: '200' })
    if (index % 3 === 0) books.add({ date: at(m, 6), amount: 20_000, side: 'S', account: '1000', contra: '1200', text: 'Bargeld für die Kasse' })
    if (index % 3 === 1) books.add({ date: at(m, 17), amount: r.euro(74, 190), side: 'H', account: '1000', contra: '4650', taxKey: '9', text: 'Bewirtung Architekturbüro Lenz' })
    books.add({ date: at(m, 12), amount: r.euro(180, 640), side: 'H', account: '1200', contra: '4600', taxKey: '9', text: r.pick(['Anzeige Kochertal-Anzeiger', 'Suchmaschinenwerbung', 'Fahrzeugbeschriftung']) })
    if (index < 12) {
      books.add({ date: endOfMonth(`${m}-01`), amount: 1_420_000, side: 'S', account: '4120', contra: '1200', text: 'Löhne und Gehälter', cost1: '100' })
      books.add({ date: endOfMonth(`${m}-01`), amount: 305_000, side: 'S', account: '4130', contra: '1200', text: 'Sozialversicherung' })
    }
    if (index === 11) books.add({ date: `${y - 1}-12-31`, amount: 2_140_000, side: 'S', account: '4830', contra: '0210', text: 'Abschreibung Maschinen' })
    if (index === 11) books.add({ date: `${y - 1}-12-31`, amount: 1_030_000, side: 'S', account: '4832', contra: '0320', text: 'Abschreibung Fahrzeuge' })
    if (index === 4) books.add({ date: at(m, 9), amount: 1_178_100, side: 'H', account: '1200', contra: '0410', taxKey: '9', text: 'Kantenanleimmaschine gebraucht' })
  })
  books.flush()
}

/** Sole trader, SKR04, cash basis, café with cash register. */
function seedCafe(db: Db, userId: number, y: number, end: string) {
  const client = demoClient(db, 'linde')
  const r = random(23)
  const books = writer(db, userId, client.id, y, end)
  openings(books, `${y - 1}-01-01`, '9000', [['1600', 640, 'S'], ['1800', 9_870, 'S'], ['2010', 10_510, 'H']])
  books.months.forEach((m, index) => {
    const season = [0.75, 0.8, 0.95, 1.05, 1.2, 1.25, 1.3, 1.25, 1.1, 1, 0.9, 1.05][index % 12]!
    for (let week = 0; week < 4; week++) {
      const day = 6 + week * 7
      const food = Math.round(r.euro(2_100, 2_900) * season)
      const drinks = Math.round(r.euro(1_300, 1_900) * season)
      books.add({ date: at(m, day), amount: food, side: 'S', account: '1600', contra: foodRate(at(m, day)) === 7 ? '4300' : '4410', text: `Tageseinnahmen Speisen Woche ${week + 1}` })
      books.add({ date: at(m, day), amount: drinks, side: 'S', account: '1600', contra: '4400', text: `Tageseinnahmen Getränke Woche ${week + 1}` })
      books.add({ date: at(m, day + 1), amount: food + drinks, side: 'S', account: '1800', contra: '1600', text: 'Einzahlung Tageseinnahmen' })
      books.add({ date: at(m, day + 1), amount: Math.round(r.euro(620, 980) * season), side: 'H', account: '1800', contra: '5300', text: r.pick(['Großmarkt', 'Bäckerei Schmid', 'Molkerei Hohenlohe']) })
      books.add({ date: at(m, day), amount: Math.round(r.euro(210, 420) * season), side: 'H', account: '1800', contra: '5400', text: r.pick(['Getränke Fischer', 'Kaffeerösterei Süd']) })
    }
    const fixed: [day: number, account: string, euro: number, text: string, key?: string][] = [
      [1, '6310', 2_380, 'Miete Am Markt 3', '9'], [4, '6325', 389.4, 'Strom', '9'], [10, '6805', 59.9, 'Telefon', '9'], [15, '6400', 128, 'Betriebshaftpflicht'], [27, '6020', 4_650, 'Löhne Aushilfen und Service'],
      [27, '6110', 1_010, 'Sozialversicherung'], [22, '6830', 297.5, 'Buchführung', '9'], [28, '2100', 2_200, 'Privatentnahme'],
    ]
    for (const [day, account, euro, text, key] of fixed) books.add({ date: at(m, day), amount: Math.round(euro * 100), side: 'H', account: '1800', contra: account, text, taxKey: key })
    if (index % 4 === 2) books.add({ date: at(m, 14), amount: r.euro(90, 420), side: 'H', account: '1800', contra: '6335', taxKey: '9', text: 'Reparatur Kaffeemaschine' })
  })
  books.flush()
}

/** UG, SKR04, EU services, reverse charge from Ireland, One-Stop-Shop free. */
function seedSoftware(db: Db, userId: number, y: number, end: string) {
  const client = demoClient(db, 'nordlicht')
  const r = random(37)
  const customers: Customer[] = [
    { name: 'Reederei Janssen GmbH', ...address('Elbchaussee 200', '22605', 'Hamburg'), email: 'ap@janssen.example', termDays: 14 },
    { name: 'Vandenberg Logistics B.V.', ...address('Keizersgracht 12', '1015 CR', 'Amsterdam'), country: 'NL', vatId: 'NL123456789B13', email: 'finance@vandenberg.example', termDays: 30 },
    { name: 'Klinikum Altona gGmbH', ...address('Paul-Ehrlich-Straße 1', '22763', 'Hamburg'), email: 'rechnung@klinikum-altona.example', termDays: 30 },
    { name: 'Alpen Analytics AG', ...address('Bahnhofstrasse 5', '8001', 'Zürich'), country: 'CH', email: 'invoices@alpen.example', termDays: 30 },
  ]
  customers.forEach((c, i) => savePartner(db, client, { kind: 'customer', ...c, account: String(10001 + i) }))
  savePartner(db, client, { kind: 'supplier', name: 'Cloudbase Ireland Ltd.', ...address('Grand Canal Square 4', 'D02', 'Dublin'), country: 'IE', vatId: 'IE6388047V', account: '70001', termDays: 0, defaultAccount: '6837', defaultTaxKey: '506' })
  const books = writer(db, userId, client.id, y, end)
  openings(books, `${y - 1}-01-01`, '9000', [['0650', 4_300, 'S'], ['1800', 21_900, 'S'], ['2900', 5_000, 'H'], ['2970', 21_200, 'H']])
  let invoice = 0
  books.months.forEach((m, index) => {
    if (index % 12 === 0) invoice = 0
    customers.forEach((c, i) => {
      if (i === 3 && index % 2) return
      const date = at(m, 2 + i * 3)
      const amount = [952_000, 640_000, 535_500, 420_000][i]! + r.int(-4, 9) * 10_000 + (index > 11 ? 50_000 : 0)
      const number = `NL${m.slice(2, 4)}${pad(++invoice, 3)}`
      books.add({ date, amount, side: 'S', account: String(10001 + i), contra: i === 1 ? '4336' : i === 3 ? '4338' : '4400', doc1: number, text: r.pick(['Wartung und Betrieb', 'Entwicklung Sprint', 'Lizenz Monat']), dueDate: addDays(date, c.termDays!), vatId: i === 1 ? c.vatId : undefined })
      books.add({ date: addDays(date, c.termDays! + r.int(-4, 9)), amount, side: 'S', account: '1800', contra: String(10001 + i), doc1: number, text: `Zahlung ${c.name}`.slice(0, 60) })
    })
    const cloud = r.euro(690, 1_180)
    books.add({ date: at(m, 3), amount: cloud, side: 'H', account: '70001', contra: '6837', taxKey: '506', doc1: `IE${m.replace('-', '')}`, text: 'Cloud Hosting', vatId: 'IE6388047V' })
    books.add({ date: at(m, 6), amount: cloud, side: 'H', account: '1800', contra: '70001', doc1: `IE${m.replace('-', '')}`, text: 'Cloudbase Kreditkarte' })
    const fixed: [day: number, account: string, euro: number, text: string, key?: string][] = [[1, '6310', 1_428, 'Büro Hafenstraße', '9'], [9, '6805', 89.9, 'Telefon und Internet', '9'], [14, '6600', 416.5, 'Werbung', '9'], [21, '6830', 357, 'Buchführung', '9'], [25, '6815', 74.2, 'Bürobedarf', '9']]
    for (const [day, account, euro, text, key] of fixed) books.add({ date: at(m, day), amount: Math.round(euro * 100), side: 'H', account: '1800', contra: account, text, taxKey: key })
    if (index < 12) {
      books.add({ date: endOfMonth(`${m}-01`), amount: 1_160_000, side: 'S', account: '6020', contra: '1800', text: 'Gehälter' })
      books.add({ date: endOfMonth(`${m}-01`), amount: 238_000, side: 'S', account: '6110', contra: '1800', text: 'Sozialversicherung' })
    }
  })
  books.flush()
}

/** Dentist, SKR03, cash basis, tax-free turnover. */
function seedPractice(db: Db, userId: number, y: number, end: string) {
  const client = demoClient(db, 'weber')
  const r = random(41)
  const books = writer(db, userId, client.id, y, end)
  openings(books, `${y - 1}-01-01`, '9000', [['1200', 31_400, 'S'], ['0880', 31_400, 'H']])
  books.months.forEach((m) => {
    books.add({ date: at(m, 10), amount: r.euro(31_000, 37_000), side: 'S', account: '1200', contra: '8100', text: 'Kassenzahnärztliche Vereinigung' })
    for (let n = 0; n < 5; n++) books.add({ date: at(m, r.int(3, 28)), amount: r.euro(900, 3_900), side: 'S', account: '1200', contra: '8100', text: 'Privatliquidation' })
    const fixed: [day: number, account: string, euro: number, text: string][] = [[1, '4210', 3_900, 'Praxismiete'], [6, '3200', 4_100 + r.int(0, 900), 'Dentallabor und Material'], [26, '4120', 12_400, 'Gehälter Praxisteam'], [26, '4130', 2_680, 'Sozialversicherung'], [12, '4360', 390, 'Berufshaftpflicht'], [18, '4920', 96, 'Telefon'], [24, '4955', 640, 'Buchführung'], [28, '1800', 9_500, 'Privatentnahme']]
    for (const [day, account, euro, text] of fixed) books.add({ date: at(m, day), amount: Math.round(euro * 100), side: 'H', account: '1200', contra: account, text })
  })
  books.flush()
}

/** Partnership, SKR03, mostly 7 %. */
function seedFarmShop(db: Db, userId: number, y: number, end: string) {
  const client = demoClient(db, 'petersen')
  const r = random(59)
  const books = writer(db, userId, client.id, y, end)
  openings(books, `${y - 1}-01-01`, '9000', [['1200', 6_200, 'S'], ['1000', 300, 'S'], ['0880', 6_500, 'H']])
  books.months.forEach((m) => {
    for (let week = 0; week < 4; week++) {
      const day = 7 + week * 7
      const take = r.euro(2_400, 3_700)
      const extra = r.euro(320, 760)
      books.add({ date: at(m, day), amount: take, side: 'S', account: '1000', contra: '8300', text: `Einnahmen Hofladen Woche ${week + 1}` })
      books.add({ date: at(m, day), amount: extra, side: 'S', account: '1000', contra: '8400', text: `Einnahmen Non-Food Woche ${week + 1}` })
      books.add({ date: at(m, day + 1), amount: take + extra, side: 'S', account: '1200', contra: '1000', text: 'Einzahlung' })
      books.add({ date: at(m, day), amount: r.euro(1_000, 1_700), side: 'H', account: '1200', contra: '3300', text: r.pick(['Obsthof Lürssen', 'Meierei Nord', 'Imkerei Petersen']) })
    }
    const fixed: [day: number, account: string, euro: number, text: string, key?: string][] = [[1, '4210', 850, 'Pacht Verkaufsraum'], [8, '4240', 214.2, 'Strom', '9'], [27, '4120', 1_266, 'Aushilfen'], [28, '1800', 1_800, 'Entnahmen Gesellschafter']]
    for (const [day, account, euro, text, key] of fixed) books.add({ date: at(m, day), amount: Math.round(euro * 100), side: 'H', account: '1200', contra: account, text, taxKey: key })
  })
  books.flush()
}

export const demoYears = (db: Db, key: keyof typeof demoNumbers) => fiscalYears(db, demoClient(db, key).id)
