import { addMonths, makeDate, today } from '../../../core/dates.ts'
import { elsterTaxNumber } from '../../../core/elster/taxnumber.ts'
import { type Cbcr, type CbcrCountry, emptyCountry, emptyEntity } from '../../../core/tax/reliefs/cbcr.ts'
import { type Dac6, emptyParty } from '../../../core/tax/reliefs/dac6.ts'
import type { IntrastatLine } from '../../../core/tax/reliefs/intrastat.ts'
import { takeOver } from '../../../core/tax/reliefs/matrix.ts'
import { emptyForeignItem } from '../../../core/tax/reliefs/foreignHoldings.ts'
import { emptyGlobeState, emptyUnit, type GlobeUnit } from '../../../core/tax/reliefs/globe.ts'
import { emptyState } from '../../../core/tax/reliefs/minimumTax.ts'
import { emptyDeal, emptySeller, type PlatformSeller } from '../../../core/tax/reliefs/platform.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoYear } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { saveAnswers } from './duties.ts'
import { loadReport, matrixPartners, type ReportData, type ReportKind, saveReport } from './dutyReports.ts'
import { takeFromBooks } from './intrastat.ts'

const euro = (amount: number) => Math.round(amount * 100)
const mio = (amount: number) => euro(amount * 1_000_000)
function write<K extends ReportKind>(db: Db, owner: Client, kind: K, year: number, change: (data: ReportData[K]) => ReportData[K]): void {
  const now = loadReport(db, owner, kind, year)
  saveReport(db, owner, { kind, year, id: null, version: 0, data: change(now.data) }, null)
}

/** The month before last is complete, the last one waits for code and weight. */
function goods(db: Db): void {
  const owner = demoClient(db, 'brandt')
  write(db, owner, 'intrastat', 0, (d) => ({ ...d, origin: 'DE' }))
  for (const back of [2, 1]) takeFromBooks(db, owner, addMonths(today(), -back).slice(0, 7))
  for (const row of db.all<{ id: number; flow: string; data: string }>('SELECT id, flow, data FROM intrastatLines WHERE clientId = ? AND month = ?', [owner.id, addMonths(today(), -2).slice(0, 7)])) {
    const line = JSON.parse(row.data) as IntrastatLine
    const about = row.flow === 'A' ? { code: '44089085', description: 'Furnierblätter aus Nussbaum', origin: 'IT', mass: Math.round((line.invoiced ?? 0) / 1_400) } : { code: '94036090', description: 'Andere Holzmöbel', origin: 'DE', mass: Math.round((line.invoiced ?? 0) / 2_100) }
    db.update('intrastatLines', row.id, { data: JSON.stringify({ ...line, ...about }) })
  }
}

/** A mould maker that belongs to an invented group with its parent in Austria. */
function group(db: Db, owner: Client, y: number): void {
  const country = (id: string, code: string, change: Partial<CbcrCountry>): CbcrCountry => ({ ...emptyCountry(id, code), ...change })
  const countries = [
    country('de', 'DE', { unrelated: mio(212), related: mio(38), profit: mio(16.4), taxPaid: mio(2.1), taxAccrued: mio(2.2), capital: mio(24), earnings: mio(61), employees: 940, assets: mio(88), entities: [
      { ...emptyEntity('de1'), name: owner.name, street: owner.street ?? '', zip: owner.zip ?? '', city: owner.city ?? '', role: 'reporting', activities: ['CBC504'] }] }),
    country('at', 'AT', { unrelated: mio(541), related: mio(68.4), profit: mio(44.8), taxPaid: mio(9.7), taxAccrued: mio(10.3), capital: mio(120), earnings: mio(204), employees: 2_310, assets: mio(196), entities: [
      { ...emptyEntity('at1'), name: 'Falkenberg Holding AG', tin: '12 345/6789', city: 'Linz', role: 'parent', activities: ['CBC511', 'CBC506'] }] }),
    country('cz', 'CZ', { unrelated: mio(4.1), related: mio(26), profit: mio(1.9), taxPaid: mio(0.3), taxAccrued: mio(0.4), capital: mio(6), earnings: mio(8), employees: 310, assets: mio(17), entities: [
      { ...emptyEntity('cz1'), name: 'Falkenberg Nástroje s.r.o.', tin: 'CZ12345678', city: 'Brno', activities: ['CBC504'] }] }),
  ]
  write(db, owner, 'cbcr', y - 1, (d): Cbcr => ({ ...d, group: 'Falkenberg-Gruppe', bzNumber: 'BZ123456789', role: 'CBC703', entity: { ...d.entity, taxNumber: d.entity.taxNumber || '284712345678' }, countries, info: 'Beträge aus den Konzernberichtspaketen, umgerechnet mit dem Durchschnittskurs.' }))
  const tax: Record<string, [tax: number, payroll: number]> = { DE: [2.2, 52], AT: [10.3, 148], CZ: [0.2, 7.4] }
  // The allowance does not reach the profit in Germany, so the country is calculated in full; Austria and Czechia pass the simplified tests.
  const unit = (id: string, code: string, name: string, tin: string, change: Partial<GlobeUnit>): GlobeUnit => {
    const c = countries.find((x) => x.country === code)!
    return { ...emptyUnit(id, code), name, tin, holders: [{ unit: 'at1', share: 100 }], revenue: c.unrelated + c.related, income: c.profit - mio(tax[code]![0]), taxExpense: mio(tax[code]![0]), current: mio(tax[code]![0]), payroll: mio(tax[code]![1]), assets: c.assets, employees: c.employees, ...change }
  }
  const home = elsterTaxNumber(owner.taxNumber, owner.state) ?? '2847012345678'
  const units = [
    unit('at1', 'AT', 'Falkenberg Holding AG', '12 345/6789', { holders: [] }), unit('de1', 'DE', owner.name, home, { deferred: mio(-0.2), corrections: [{ item: 'dividends', amount: mio(-0.3), other: '', note: 'Ausschüttung der Vertriebsgesellschaft' }] }),
    unit('cz1', 'CZ', 'Falkenberg Nástroje s.r.o.', 'CZ12345678', {}),
  ]
  write(db, owner, 'mintax', y, (d) => ({
    ...d, globe: {
      ...d.globe, units, filing: { ...d.globe.filing, unit: 'de1', role: 'GIR403', group: 'Falkenberg-Gruppe', standard: 'IFRS' },
      states: [emptyGlobeState('DE'), { ...emptyGlobeState('AT'), iir: true, utpr: true, nationalRule: 'harbour', report: true }, { ...emptyGlobeState('CZ'), iir: true, utpr: true, nationalRule: 'harbour', report: true }],
    }, reason: 'common', parent: { ...d.parent, name: 'Falkenberg Holding AG', city: 'Linz', country: 'AT', otherNumber: '12 345/6789' }, since: makeDate(2024, 1, 1),
    states: countries.map((c) => ({ ...emptyState(c.id, c.country), revenue: c.unrelated + c.related, profit: c.profit, assets: c.assets, tax: mio(tax[c.country]![0]), payroll: mio(tax[c.country]![1]) })),
  }))
  write(db, owner, 'dac6', y, (d): Dac6 => ({
    ...d, account: 'BZ123456789', discloser: { ...d.discloser, tin: d.discloser.tin || '84/123/45678', city: d.discloser.city || 'Schwäbisch Hall' }, name: 'Übertragung von Konstruktionsrechten nach Österreich', implementedOn: makeDate(y, 1, 15), reason: 'DAC6701',
    summary: 'Die Rechte an Werkzeugkonstruktionen gehen gegen eine umsatzabhängige Vergütung auf die Muttergesellschaft über. Vergleichspreise gibt es nicht.', provisions: '§ 1 Abs. 3c AStG, § 138e Abs. 2 Nr. 4 Buchst. b AO', hallmarks: ['DAC6E2'], amount: mio(3.2), states: ['DE', 'AT'],
    users: [{ party: { ...emptyParty('u1'), name: owner.name, tin: owner.taxNumber ?? '57123/45678', street: owner.street ?? '', zip: owner.zip ?? '', city: owner.city ?? '' }, implementedOn: null }],
  }))
}

/** A software house with a small marketplace for repairs, a stake in Denmark and two owners. */
function registers(db: Db, owner: Client, y: number): void {
  const quarters = (...pay: number[]) => pay.map((n) => ({ pay: euro(n), deals: Math.round(n / 95), fees: euro(n * 0.08), taxes: 0 }))
  const seller = (id: string, change: Partial<PlatformSeller>): PlatformSeller => ({ ...emptySeller(id), zip: '20357', city: 'Hamburg', ...change })
  write(db, owner, 'platform', y - 1, (d) => ({
    ...d, operator: { ...d.operator, names: ['werkbank-nord.example'] },
    sellers: [
      seller('1004', { first: 'Pia', name: 'Lorenz', birthDate: '1988-07-19', tin: '65929970489', street: 'Schanzenstraße 40', deals: [{ ...emptyDeal('services'), quarters: quarters(2_140, 1_890, 2_460, 3_120) }] }),
      seller('1011', { kind: 'entity', name: 'Radwerk Altona GmbH', tin: '2246081508154', register: 'HRB 91827', street: 'Große Bergstraße 9', zip: '22767', deals: [{ ...emptyDeal('goods'), quarters: quarters(4_300, 6_150, 5_720, 7_980) }, { ...emptyDeal('transport'), quarters: quarters(0, 1_240, 1_610, 0) }] }),
      seller('1017', { first: 'Emil', name: 'Sander', birthDate: '1995-02-03', tin: '47036892816', deals: [{ ...emptyDeal('goods'), quarters: quarters(0, 380, 190, 0) }] }),
    ],
  }))
  write(db, owner, 'foreign', y, (d) => ({ ...d, items: [{ ...emptyForeignItem('dk'), name: 'Fjordkode ApS', legalForm: 'ApS', date: makeDate(y, 3, 12), street: 'Havnegade 4', zip: '8000', city: 'Aarhus', country: 'DK', activity: 'Entwicklung von Software', share: 12.5, cost: euro(24_000) }] }))
  write(db, owner, 'owners', 0, (d) => ({ ...d, persons: d.persons.map((p) => (p.manager ? { ...p, birthDate: '1984-05-21', birthPlace: 'Flensburg', nationalities: ['DE'] } : p)) }))
}

export function reportDemo(db: Db): void {
  const y = demoYear()
  goods(db)
  const software = demoClient(db, 'nordlicht')
  registers(db, software, y)
  const partner = matrixPartners(db, software, y).find((p) => p.name.startsWith('Alpen'))
  if (partner) write(db, software, 'matrix', y, (d) => ({ ...d, rows: takeOver([], partner.rows, () => 'alpen').map((r, n) => ({ ...r, id: `alpen${n}`, subject: 'service', contract: 'Rahmenvertrag Softwarewartung vom 01.10.2024', method: 'cup' as const })) }))
  const mould = db.value<number>("SELECT id FROM clients WHERE name = 'Weiler Formenbau GmbH'")
  if (mould) {
    const owner = getClient(db, mould)
    group(db, owner, y)
    saveAnswers(db, owner, y, { group: 'member', foreignUnit: true, groupTurnover: mio(863), relatedAbroad: true, arrangement: true, hallmark: 'b', arrangementOn: makeDate(y, 1, 15) })
  }
  const add = (owner: Client, kind: string, month: number, material: string, kg: number, note: string) => {
    for (const year of [y - 1, y]) if (makeDate(year, month, 28) < today()) db.insert('dutyQuantities', { clientId: owner.id, kind, month: `${year}-${String(month).padStart(2, '0')}`, material, kg, note })
  }
  const cafe = demoClient(db, 'linde')
  add(cafe, 'plastic', 3, 'cups', 16.8, '1.200 Becher aus Dänemark zu 14 g')
  add(cafe, 'plastic', 9, 'cups', 21, '1.500 Becher zu 14 g')
  add(cafe, 'plastic', 9, 'food', 9.6, '400 Salatschalen zu 24 g')
  const shop = demoClient(db, 'brandt')
  for (const [month, paper, plastic] of [[3, 720, 95], [6, 810, 110], [9, 640, 82], [12, 980, 134]] as const) {
    add(shop, 'packaging', month, 'paper', paper, 'Kartons und Kantenschutz')
    add(shop, 'packaging', month, 'plastic', plastic, 'Luftpolsterfolie')
  }
}
