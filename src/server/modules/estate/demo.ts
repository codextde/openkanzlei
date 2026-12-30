import { emptyBusiness } from '../../../core/advisory/businessRelief.ts'
import { addDays, today } from '../../../core/dates.ts'
import { emptyFarm } from '../../../core/tax/estate/farm.ts'
import { emptyProperty, type Property, sampleBuilding } from '../../../core/tax/estate/property.ts'
import { type Acquirer, type Asset, type AssetKind, type Debt, type DebtKind, emptyAcquirer, emptyAsset, emptyDebt, emptyEstate, type Estate, type Person } from '../../../core/tax/estate/types.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoYear } from '../../demo.ts'
import { addCase, syncDeadlines } from './store.ts'

const euro = (n: number) => n * 100
const ha = (n: number) => Math.round(n * 10_000)
const who = (id: string, over: Partial<Acquirer>): Acquirer => ({ ...emptyAcquirer(id), ...over })
const asset = (id: string, kind: AssetKind, name: string, value: number, over: Partial<Asset> = {}): Asset => ({ ...emptyAsset(id, kind), name, value: euro(value), ...over })
const debt = (id: string, kind: DebtKind, name: string, value: number, over: Partial<Debt> = {}): Debt => ({ ...emptyDebt(id, kind), name, value: euro(value), ...over })
const property = (id: string, over: Partial<Property>): Property => ({ ...emptyProperty(id), ...over })
const person = (name: string, birthDate: string, street: string, city: string, taxOffice: string): Person => ({ name, birthDate, street, city, taxId: '', taxOffice, taxNumber: '' })

/** A mother leaves a house, a flat, a share in a company and savings to two children and a legacy to a granddaughter. */
function inheritance(y: number): Estate {
  const died = `${y}-10-18`
  const mother = person('Gerda Kern', '1941-03-08', 'Rosenstraße 14', '74523 Schwäbisch Hall', 'Finanzamt Schwäbisch Hall')
  return {
    ...emptyEstate('death', died), giver: mother, place: 'Schwäbisch Hall', will: 'will', official: true,
    acquirers: [
      who('thomas', { ...person('Thomas Kern', '1972-05-14', 'Lindenweg 5', '74545 Michelfeld', 'Finanzamt Schwäbisch Hall'), num: 1, den: 2, knownOn: died, prior: [{ id: 'v1', date: `${y - 6}-04-02`, label: 'Geldgeschenk zum Hausbau', value: euro(120_000), allowance: euro(120_000), tax: 0, favoured: 0, office: '' }] }),
      who('birgit', { ...person('Birgit Haas', '1969-11-30', 'Rosenstraße 14', '74523 Schwäbisch Hall', 'Finanzamt Schwäbisch Hall'), num: 1, den: 2, knownOn: died, care: euro(20_000) }),
      who('anna', { ...person('Anna Kern', '2003-07-21', 'Lindenweg 5', '74545 Michelfeld', 'Finanzamt Schwäbisch Hall'), relation: 'grandchild', num: 0, den: 1, knownOn: addDays(died, 20) }),
    ],
    assets: [
      asset('haus', 'land', 'Wohnhaus Rosenstraße 14', 0, { property: 'p1', home: { area: 148, by: ['birgit'] }, total: 148, housing: 100 }),
      asset('wohnung', 'land', 'Eigentumswohnung Gartenweg 3', 0, { property: 'p2', rented: 72, total: 72, housing: 100 }),
      asset('gmbh', 'shares', 'Kern Metallbau GmbH, 40 %', 620_000, { detail: 'Finanzamt Schwäbisch Hall', business: { ...emptyBusiness, sharePercent: 40, adminAssets: euro(48_000), cash: euro(110_000), debts: euro(70_000), employees: 14, payroll: euro(610_000) } }),
      asset('depot', 'securities', 'Depot, Anteile an Fonds', 184_300, { detail: 'Sparkasse Schwäbisch Hall' }), asset('konto', 'bank', 'Festgeld', 96_450, { detail: 'Sparkasse Schwäbisch Hall' }), asset('giro', 'bank', 'Girokonto', 12_870, { detail: 'VR Bank Heilbronn' }),
      asset('police', 'insurance', 'Lebensversicherung', 40_000, { detail: 'Hohenloher Lebensversicherung', to: [{ who: 'thomas', num: 1, den: 1 }], via: 'contract' }), asset('hausrat', 'household', 'Hausrat', 18_000), asset('auto', 'movables', 'Auto und Schmuck', 21_500),
    ],
    debts: [
      debt('darlehen', 'loan', 'Restschuld Dachausbau', 38_000, { creditor: 'Sparkasse Schwäbisch Hall', asset: 'haus' }), debt('steuer', 'tax', `Einkommensteuer ${y - 1}`, 4_120, { creditor: 'Finanzamt Schwäbisch Hall' }),
      debt('begraebnis', 'funeral', 'Bestattung', 9_800), debt('grab', 'grave', 'Grabstein', 5_400), debt('pflege', 'graveCare', 'Grabpflege', 380), debt('anna', 'legacy', 'Geld für das Studium', 25_000, { receiver: 'anna' }),
    ],
    properties: [
      property('p1', { name: 'Wohnhaus Rosenstraße 14', place: 'Rosenstraße 14, 74523 Schwäbisch Hall', register: 'Schwäbisch Hall, Flur 2, Flurstück 311/7', taxOffice: 'Finanzamt Schwäbisch Hall', kind: 'house', area: 612, landValue: euro(290), landValueDate: `${y}-01-01`, method: 'cost', regionFactor: 1.05, buildings: [{ ...sampleBuilding('b1'), label: 'Wohnhaus', code: '1.01', area: 262, year: 1984, points: 7 }], outside: [] }),
      property('p2', { name: 'Eigentumswohnung Gartenweg 3', place: 'Gartenweg 3, 74523 Schwäbisch Hall', register: 'Schwäbisch Hall, Blatt 4410', taxOffice: 'Finanzamt Schwäbisch Hall', kind: 'condo', area: 1_280, shareNum: 62, shareDen: 1000, landValue: euro(270), landValueDate: `${y}-01-01`, comparison: { price: euro(2_850), area: 72, withLand: true, adjust: 0 } }),
    ],
  }
}

/** A father hands the farm to his daughter and keeps a payment for life. */
function farmGift(y: number): Estate {
  const date = `${y}-07-01`
  const father = person('Hinrich Petersen', '1955-02-11', 'Dorfstraße 1', '24361 Groß Wittensee', 'Finanzamt Eckernförde-Schleswig')
  return {
    ...emptyEstate('gift', date), giver: father, place: 'Notar Dr. Boysen, Eckernförde', official: true,
    acquirers: [who('inga', { ...person('Inga Petersen', '1986-09-04', 'Dorfstraße 1', '24361 Groß Wittensee', 'Finanzamt Eckernförde-Schleswig'), knownOn: date })],
    assets: [asset('hof', 'farm', 'Hof Petersen', 0, { farm: 'f1', total: 0 }), asset('gbr', 'farm', 'Anteil an der Ferkelaufzucht', 0, { farm: 'f2', total: 0 })],
    debts: [debt('rente', 'annuity', 'Baraltenteil', 0, { creditor: 'Hinrich Petersen', asset: 'hof', right: { yearly: euro(9_600), until: 'life', birthDate: '1955-02-11', sex: 'm' } }), debt('notar', 'costs', 'Notar und Grundbuch', 4_350)],
    properties: [property('w1', { name: 'Bauernhaus', place: 'Dorfstraße 1, 24361 Groß Wittensee', taxOffice: 'Finanzamt Eckernförde-Schleswig', kind: 'house', area: 2_400, landValue: euro(140), landValueDate: `${y}-01-01`, method: 'cost', buildings: [{ ...sampleBuilding('b2'), label: 'Bauernhaus', code: '1.01', area: 310, year: 1968, points: 14 }] })],
    farms: [{
      ...emptyFarm('f1'), name: 'Hof Petersen', place: 'Dorfstraße 1, 24361 Groß Wittensee', register: 'Groß Wittensee, Flur 4', taxOffice: 'Finanzamt Eckernförde-Schleswig', region: 'Schleswig-Holstein', debts: euro(65_000),
      margins: [{ code: 'D/01', amount: 24 }, { code: 'D/04', amount: 14 }, { code: 'D/26', amount: 11 }],
      uses: [{ id: 'u1', group: 'agriculture', code: '', age: 0, owned: ha(38), worked: ha(49), profit: 0, stock: 0 }, { id: 'u2', group: 'forest', code: 'beech2', age: 4, owned: ha(3.5), worked: ha(3.5), profit: 0, stock: 0 },
        { id: 'u3', group: 'side', code: 'Hofkäserei', age: 0, owned: 0, worked: 0, profit: 0, stock: euro(28_000), results: [31_500, 29_200, 26_800, 30_100, 24_400].map(euro), wage: euro(19_000) }],
      homes: [{ id: 'h1', property: 'w1', use: 'owner', built: 170, near: true, debts: 0 }], liquidation: { landValue: euro(1_330_000), other: euro(90_000) },
    }, {
      ...emptyFarm('f2'), name: 'Ferkelaufzucht Hüttener Berge GbR', place: 'Bistensee', taxOffice: 'Finanzamt Eckernförde-Schleswig', region: 'Schleswig-Holstein', form: 'pigs', size: 1, debts: euro(12_000),
      uses: [{ id: 'g1', group: 'agriculture', code: '', age: 0, owned: ha(4), worked: ha(9), profit: 0, stock: 0 }], animals: [{ unit: 'Mastschweine', count: 900 }],
      joint: { kind: 'livestock', goods: euro(210_000), mine: 'hp', given: 100, givenOwn: 100, partners: [{ id: 'hp', name: 'Hinrich Petersen', share: 60, goods: euro(35_000), debts: 0, area: ha(49), units: 110 }, { id: 'jt', name: 'Jörn Thode', share: 40, goods: 0, debts: 0, area: ha(36), units: 70 }] },
    }],
  }
}

/** The savings of the grandfather pass on with the death of the aunt, who was only his prior heir. */
function secondHeir(y: number): Estate {
  const died = `${y}-09-05`
  return {
    ...emptyEstate('death', died), giver: person('Hedwig Kern', '1938-06-21', 'Am Kocher 2', '74523 Schwäbisch Hall', 'Finanzamt Schwäbisch Hall'), place: 'Schwäbisch Hall', will: 'will', official: true,
    acquirers: [who('thomas', { ...person('Thomas Kern', '1972-05-14', 'Lindenweg 5', '74545 Michelfeld', 'Finanzamt Schwäbisch Hall'), relation: 'nephew', knownOn: died, noticeSent: `${y}-10-02`, after: { on: true, relation: 'grandchild', paid: 0, kept: 0 } })],
    assets: [asset('depot', 'securities', 'Depot aus dem Nachlass des Großvaters', 310_000, { detail: 'Sparkasse Schwäbisch Hall', bound: true }), asset('spar', 'bank', 'Eigenes Sparbuch der Tante', 48_000, { detail: 'VR Bank Heilbronn' })],
  }
}
/** Thirty years after the family foundation was set up. */
function foundation(y: number): Estate {
  return {
    ...emptyEstate('gift', `${y}-08-01`), periodic: true, acquirers: [who('stiftung', { ...person('Kern Familienstiftung', '', 'Rosenstraße 14', '74523 Schwäbisch Hall', 'Finanzamt Schwäbisch Hall'), birthDate: null })],
    assets: [asset('mietshaus', 'land', 'Mietshaus Haller Straße 20', 1_450_000, { detail: 'Haller Straße 20', rented: 620, total: 620 }), asset('papiere', 'securities', 'Depot', 380_000, { detail: 'VR Bank Heilbronn' })],
    debts: [debt('kredit', 'loan', 'Modernisierung', 210_000, { creditor: 'VR Bank Heilbronn', asset: 'mietshaus' })],
  }
}
/** An aunt in Switzerland leaves a flat in Germany; neither side lives here. */
function fromAbroad(y: number): Estate {
  const died = `${y}-05-19`
  return {
    ...emptyEstate('death', died), liability: 'limited', giver: person('Margrit Kern', '1944-01-30', 'Seestrasse 8', '8002 Zürich', 'Finanzamt Schwäbisch Hall'), place: 'Zürich', will: 'will',
    acquirers: [who('lea', { ...person('Lea Kern', '1979-12-03', 'Bahnhofstrasse 3', '8001 Zürich', ''), knownOn: died, noticeSent: `${y}-06-30` })],
    assets: [asset('wohnung', 'land', 'Eigentumswohnung Gelbinger Gasse 7', 420_000, { detail: 'Schwäbisch Hall', rented: 80, total: 80 }), asset('zkb', 'bank', 'Konto in Zürich', 280_000, { place: 'third' })],
  }
}

export function demo(db: Db): void {
  if (db.value('SELECT id FROM estateCases LIMIT 1')) return
  // Both cases lie behind us, however early in the year the demo is made.
  const y = today() < `${demoYear()}-11-15` ? demoYear() - 1 : demoYear()
  db.tx(() => {
    const kern = demoClient(db, 'kern').id
    addCase(db, { clientId: kern, title: 'Nachlass Margrit Kern, Zürich', input: fromAbroad(y), userId: null })
    addCase(db, { clientId: kern, title: 'Ersatzerbschaftsteuer Kern Familienstiftung', input: foundation(y), userId: null })
    addCase(db, { clientId: kern, title: 'Nacherbfolge nach Hedwig Kern', input: secondHeir(y), userId: null })
    const caseId = addCase(db, { clientId: kern, title: 'Nachlass Gerda Kern', input: inheritance(y), tracked: true, userId: null })
    db.insert('estateLater', { caseId, clientId: kern, kind: 'sale', who: 'thomas', asset: 'gmbh', date: `${y}-11-10`, percent: 25, createdAt: new Date().toISOString() })
    syncDeadlines(db, caseId, null)
    addCase(db, { clientId: demoClient(db, 'petersen').id, title: 'Hofübergabe an Inga Petersen', input: farmGift(y), tracked: true, userId: null })
  })
}
