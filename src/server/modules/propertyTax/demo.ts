import { makeDate } from '../../../core/dates.ts'
import type { State } from '../../../core/tax/est.ts'
import type { Owner, Parcel } from '../../../core/tax/property/form.ts'
import { type Building, emptyBuilding, emptyFacts, type Facts, type Zone } from '../../../core/tax/property/types.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { demoClient, demoEnd, demoYear } from '../../demo.ts'
import { finishDeadline } from '../practice/service.ts'
import { makeDues, saveNotice, saveRemission, setRate } from './money.ts'
import { saveFacts } from './register.ts'
import { deadlineRef, dues, getProperty, yearView } from './store.ts'

const zone = (area: number, price: number): Zone => ({ area, price: price * 100, stage: 'ready', separate: false })
const parcel = (district: string, sheet: string, field: string, number: string, area: number, numerator = 1, denominator = 1): Parcel => ({ district, sheet, field, parcel: number, area, numerator, denominator })
const building = (change: Partial<Building>): Building => ({ ...emptyBuilding(), ...change })

interface Plan {
  name: string; state: State; street: string; zip: string; place: string; taxOffice: string; fileNumber: string; usage: string; ownership: number; parcels: Parcel[]; owners?: Owner[]
  facts: Facts; rate: number; filed: string
  /** Changes the figures of the three notices, so that the comparison has something to show. */
  error?: { base?: number }
}

/** A property with its general valuation, the three notices and the payments of two years. */
function add(db: Db, owner: Client, p: Plan): number {
  const { facts, rate, filed, error, parcels, owners, ...place } = p
  const id = db.insert('landProperties', { ...place, clientId: owner.id, parcels: JSON.stringify(parcels), owners: JSON.stringify(owners ?? [{ name: owner.name, street: owner.street ?? '', city: `${owner.zip} ${owner.city}`, taxNumber: owner.taxNumber ?? '', taxId: '', numerator: 1, denominator: 1 }]), createdAt: new Date().toISOString() })
  const property = getProperty(db, owner.id, id)
  const statement = saveFacts(db, property, { reason: 'main', changedOn: null, facts, changes: [], text: '' }, null)
  db.update('landFacts', statement, { filedOn: filed })
  setRate(db, id, 2025, rate)
  const view = yearView(db, property, 2025)
  const settle = (notice: number, status = 'accepted') => { db.update('landNotices', notice, { status }); finishDeadline(db, deadlineRef.notice(notice)) }
  if (view.assessment!.value !== null) settle(saveNotice(db, property, { kind: 'value', year: 2022, date: '2023-05-15', amount: view.assessment!.value, rate: null, note: null }, null))
  const base = view.assessment!.base + (error?.base ?? 0)
  settle(saveNotice(db, property, { kind: 'base', year: 2025, date: '2023-05-15', amount: base, rate: null, note: null }, null), error ? 'open' : 'accepted')
  settle(saveNotice(db, property, { kind: 'tax', year: 2025, date: '2025-01-20', amount: error ? Math.floor((base * rate) / 10_000) : view.tax!, rate, note: null }, null), error ? 'open' : 'accepted')
  const y = demoYear()
  for (let year = 2026; year <= y; year++) makeDues(db, property, year, null)
  const end = demoEnd()
  for (const d of dues(db, id)) if (d.due <= end) { db.update('landDues', d.id, { paidOn: d.due }); finishDeadline(db, deadlineRef.due(d.id)) }
  return id
}

export function demo(db: Db): void {
  if (db.value('SELECT id FROM landProperties LIMIT 1')) return
  const y = demoYear()
  db.tx(() => {
    const kern = demoClient(db, 'kern')
    const both: Owner[] = ['Thomas Kern', 'Lena Kern'].map((name) => ({ name, street: kern.street ?? '', city: `${kern.zip} ${kern.city}`, taxNumber: kern.taxNumber ?? '', taxId: '', numerator: 1, denominator: 2 }))
    const home = add(db, kern, {
      name: 'Eigenheim Michelfeld', state: 'BW', street: 'Lindenweg 5', zip: '74545', place: 'Michelfeld', taxOffice: 'Finanzamt Schwäbisch Hall', fileNumber: '84 123 0045 001 4', usage: 'Selbst bewohnt', ownership: 4, owners: both,
      parcels: [parcel('Michelfeld', '1204', '3', '218/4', 640)], facts: { ...emptyFacts('single'), zones: [zone(640, 210)], living: true }, rate: 41_000, filed: '2022-10-12',
    })
    makeDues(db, getProperty(db, kern.id, home), y + 1, null)
    const houses: Building = building({ name: 'Mietshaus', year: 1964, homes: [{ count: 2, area: 104 }, { count: 6, area: 432 }, { count: 0, area: 0 }], garages: 4 })
    const rental = add(db, kern, {
      name: 'Mietshaus Dortmund', state: 'NW', street: 'Kastanienallee 27', zip: '44139', place: 'Dortmund', taxOffice: 'Finanzamt Dortmund-Ost', fileNumber: '315 012 3 04567 8', usage: 'Vermietet, 8 Wohnungen', ownership: 4, owners: both,
      parcels: [parcel('Dortmund', '8831', '12', '402', 780)], facts: { ...emptyFacts('rental'), zones: [zone(780, 390)], level: 3, buildings: [houses] }, rate: 62_500, filed: '2022-12-05',
    })
    const changedOn = makeDate(y, 6, 30)
    const larger: Facts = { ...emptyFacts('rental'), zones: [zone(780, 390)], level: 3, buildings: [{ ...houses, homes: [{ count: 2, area: 104 }, { count: 6, area: 432 }, { count: 2, area: 214 }] }] }
    const property = getProperty(db, kern.id, rental)
    saveFacts(db, property, { reason: 'value', changedOn, facts: larger, changes: ['32', '36'], text: 'Dachgeschoss ausgebaut, zwei neue Wohnungen mit zusammen 214 m², bezugsfertig seit 30. Juni.' }, null)
    saveRemission(db, property, { year: y, input: { kind: 'rent', normal: 5_472_000, actual: 2_390_000, idle: 0, ownShare: 0 }, reason: 'Vier Wohnungen waren nach einem Wasserschaden vom 9. Februar bis Dezember nicht bewohnbar. Die Schadensmeldung und die Rechnungen der Handwerker liegen bei.' }, null)
    add(db, kern, {
      name: 'Ferienwohnung Oberstdorf', state: 'BY', street: 'Bergweg 11', zip: '87561', place: 'Oberstdorf', taxOffice: 'Finanzamt Kempten', fileNumber: '127 110 2045 003 018 5', usage: 'Vermietet an Feriengäste', ownership: 4, owners: both,
      parcels: [parcel('Oberstdorf', '5512', '0', '1377/9', 1480, 62, 1000)], facts: { ...emptyFacts('flat'), zones: [zone(1480, 0)], numerator: 62, denominator: 1000, buildings: [building({ name: 'Wohnung 7', useful: 58 })] }, rate: 38_000, filed: '2023-02-20',
    })

    const brandt = demoClient(db, 'brandt')
    add(db, brandt, {
      name: 'Werkstatt und Lager', state: 'BW', street: 'Industriestraße 8', zip: '74523', place: 'Schwäbisch Hall', taxOffice: 'Finanzamt Schwäbisch Hall', fileNumber: '84 100 0812 002 7', usage: 'Eigener Betrieb', ownership: 2,
      parcels: [parcel('Schwäbisch Hall', '3310', '7', '1502', 2150), parcel('Schwäbisch Hall', '3310', '7', '1503/1', 650)], facts: { ...emptyFacts('business'), zones: [zone(2800, 95)], living: false, buildings: [] }, rate: 46_000, filed: '2022-09-30', error: { base: 6175 },
    })

    const nordlicht = demoClient(db, 'nordlicht')
    const office = add(db, nordlicht, {
      name: 'Büro Hafenstraße', state: 'HH', street: 'Hafenstraße 41', zip: '20359', place: 'Hamburg', taxOffice: 'Finanzamt für Verkehrsteuern und Grundbesitz', fileNumber: '27 214 10987', usage: 'Eigenes Büro', ownership: 2,
      parcels: [parcel('St. Pauli Süd', '4471', '0', '903', 1120, 41, 1000)], facts: { ...emptyFacts('unit'), zones: [zone(1120, 0)], numerator: 41, denominator: 1000, buildings: [building({ name: 'Büroeinheit', useful: 128 })] }, rate: 97_500, filed: '2023-01-18',
    })
    saveRemission(db, getProperty(db, nordlicht.id, office), { year: y, input: { kind: 'hardship', hardship: 'barred', normal: 0, actual: 0, idle: 25, ownShare: 0 }, reason: 'Das Bezirksamt hat die Nutzung des hinteren Raums wegen einer Schadstoffbelastung untersagt. Er macht ein Viertel der Fläche aus. Der Bescheid und das Gutachten liegen bei.' }, null)

    const petersen = demoClient(db, 'petersen')
    add(db, petersen, {
      name: 'Hof Petersen', state: 'SH', street: 'Dorfstraße 1', zip: '24361', place: 'Groß Wittensee', taxOffice: 'Finanzamt Eckernförde-Schleswig', fileNumber: '58 004 00123 7', usage: 'Eigene Landwirtschaft', ownership: 7,
      parcels: [parcel('Groß Wittensee', '188', '4', '21/3', 312_000), parcel('Groß Wittensee', '188', '4', '22', 46_000), parcel('Groß Wittensee', '188', '4', '19', 8400)],
      facts: { ...emptyFacts('farm'), farm: { rows: [{ use: 'land', area: 312_000, yield: 146_640, forest: null }, { use: 'wood', area: 46_000, yield: 0, forest: 1 }, { use: 'yard', area: 8400, yield: 0, forest: null }], animals: [{ index: 14, count: 38 }, { index: 10, count: 16 }], leasedOut: 0, leasedIn: 95_000, buildings: 0, wind: 0 } },
      rate: 34_000, filed: '2022-11-28',
    })
    add(db, petersen, {
      name: 'Hofladen', state: 'SH', street: 'Dorfstraße 1a', zip: '24361', place: 'Groß Wittensee', taxOffice: 'Finanzamt Eckernförde-Schleswig', fileNumber: '58 004 00124 5', usage: 'Verkauf und Lager', ownership: 7,
      parcels: [parcel('Groß Wittensee', '188', '4', '20/1', 1350)], facts: { ...emptyFacts('business'), zones: [zone(1350, 85)], shares: [{ place: 'Groß Wittensee', size: 860 }, { place: 'Klein Wittensee', size: 490 }], buildings: [building({ name: 'Hofladen', year: 2014, type: '10.1', gross: 240 }), building({ name: 'Kühllager', year: 2009, type: '12.2', gross: 130 })] }, rate: 36_000, filed: '2022-11-28',
    })
    // Invented rates; one of them differs from the rate in use.
    for (const [ags, name, b] of [['08127059', 'Michelfeld', 43_000], ['08127076', 'Schwäbisch Hall, Stadt', 48_000]] as const)
      db.insert('municipalRates', { year: demoYear(), ags, name, a: 42_000, b, trade: 39_000, source: 'Beispielliste.csv', createdAt: new Date().toISOString() })
  })
}
