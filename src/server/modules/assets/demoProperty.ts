import { addDays, makeDate } from '../../../core/dates.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import type { Db } from '../../db.ts'
import { demoEnd, demoIban, demoYear } from '../../demo.ts'
import { getClient } from '../../access.ts'
import { addFiscalYear, createClient, fiscalYears, saveClientSetting } from '../clients/index.ts'
import { type Batch, commitBatch, post } from '../ledger/service.ts'
import { captureEntry } from './capture.ts'
import { bookDepreciation } from './due.ts'
import { disposeAsset, type Scope, valueAsset } from './events.ts'
import { saveLease } from './leases.ts'
import { saveLifeTable } from './lifeTables.ts'
import { applyPriceSplit, savePriceSplit } from './priceSplits.ts'
import { saveAsset } from './register.ts'
import { saveReserve, transferReserve } from './reserves.ts'
import { type AssetSettings, getAsset } from './store.ts'
import type { AssetInput, Plan } from './types.ts'

const euro = (n: number) => Math.round(n * 100)
const linear = (months: number): Plan => ({ method: { kind: 'linear', months } })

/** A mould maker with property: sells a yard, buys a hall, restores a listed building, and reports to a group under IFRS. */
export function demoProperty(db: Db, chief: number): void {
  const y = demoYear()
  const end = demoEnd()
  const id = createClient(db, {
    number: 10040, name: 'Weiler Formenbau GmbH', legalForm: 'gmbh', chart: 'skr03', profitMethod: 'bilanz', vatMethod: 'soll', vatPeriod: 'month', fiscalYearStart: `${y - 1}-01-01`, state: 'BW', street: 'Talstraße 21', zip: '74523', city: 'Schwäbisch Hall',
    email: 'buchhaltung@weiler-formenbau.example', contact: 'Ruth Weiler', industry: 'Formen- und Werkzeugbau', taxNumber: '84/086/51002', taxOffice: '2884', tradeTaxRate: 380, bankName: 'VR Bank', iban: demoIban('62290110', 5550880), bic: 'GENODES1SHA', since: `${y - 1}-01-01`,
  })
  addFiscalYear(db, id, `${y}-01-01`)
  const c = getClient(db, id)
  const s: Scope = { db, client: c, userId: chief }
  const last = fiscalYears(db, id).find((f) => f.start === `${y - 1}-01-01`)!
  saveClientSetting(db, id, 'assets', { lowValueGone: false, firstNumber: 1001, ifrs: true, ifrsTaxRate: 30, own: { own1: { name: 'Bankbewertung', method: 'main', rate: null, life: 'percent', value: 125 }, own2: { name: 'Ersatzplanung', method: 'linear', rate: null, life: 'years', value: 8 } } } satisfies AssetSettings)
  saveLifeTable(db, id, { name: 'Eigene Erfahrungswerte', source: 'Auswertung der eigenen Abgänge, mit der Betriebsprüfung abgestimmt', items: [
    { no: 'F1', group: 'Fertigung', item: 'Fräszentrum mit fünf Achsen', years: 10, account: '0210' },
    { no: 'F2', group: 'Fertigung', item: 'Koordinatenmessgerät', years: 8, account: '0210' },
    { no: 'F3', group: 'Fertigung', item: 'Spritzgussform für Serien', years: 3, yearsTo: 5, account: '0400' },
  ] }, undefined, chief)
  const lives = `${db.value<number>('SELECT id FROM assetLifeTables WHERE clientId = ?', [id])}/`

  const start = last.start
  post(db, id, ([['0065', 90_000, 'S'], ['0085', 210_000, 'S'], ['0090', 84_000, 'S'], ['0210', 252_000, 'S'], ['0320', 24_000, 'S'], ['1200', 280_000, 'S'], ['0800', 100_000, 'H'], ['0860', 680_000, 'H'], ['0650', 160_000, 'H']] as const)
    .map(([account, amount, side]): EntryInput => ({ date: start, amount: euro(amount), side, account, contra: '9000', text: 'Eröffnungsbilanz', phase: 'open' })), { userId: chief, origin: 'opening' })
  const known = (a: Omit<AssetInput, 'takeoverDate' | 'plans'>, plan: Plan, value: number, ifrs?: Plan) => saveAsset(db, id, { ...a, cost: euro(a.cost), takeoverDate: start, plans: { hgb: { ...plan, takeover: { value: euro(value) } }, ...(ifrs ? { ifrs } : {}) } }, { userId: chief })
  const none: Plan = { method: { kind: 'none' } }
  const yard = known({ name: 'Lagerplatz Im Grund', account: '0065', type: 'land', acquired: `${y - 16}-05-04`, cost: 90_000 }, none, 90_000)
  const site = known({ name: 'Werksgelände Talstraße', account: '0085', type: 'land', acquired: `${y - 13}-01-10`, cost: 210_000 }, none, 210_000, { ...none, model: 'revaluation' })
  known({ name: 'Alte Schmiede, Verwaltung', account: '0090', type: 'building', acquired: `${y - 13}-01-10`, cost: 120_000, location: 'Talstraße 21', notes: 'Baudenkmal, erbaut 1898.' }, { method: { kind: 'building', rate: 250 } }, 84_000)
  known({ name: 'Fräszentrum mit fünf Achsen', account: '0210', acquired: `${y - 4}-01-15`, cost: 360_000, afaNo: `${lives}F1`, location: 'Halle Talstraße', serial: 'FZ-5-1180', supplier: 'Maschinenbau Tauber GmbH' }, linear(120), 252_000,
    { ...linear(144), components: [{ name: 'Hauptspindel', cost: euro(48_000), months: 60, until: `${y - 1}-06-30` }, { name: 'Steuerung', cost: euro(42_000), months: 96 }, { name: 'Hauptspindel neu', cost: euro(51_000), months: 60, from: `${y - 1}-07-01` }] })
  const van = known({ name: 'Transporter Auslieferung', account: '0320', acquired: `${y - 3}-01-10`, cost: 36_000, afaNo: '4.2.1', serial: 'WV1ZZZ7HZPH044', supplier: 'Autohaus Kress' }, linear(72), 24_000)

  const entries: EntryInput[] = []
  const add = (date: string, account: string, contra: string, amount: number, text: string, taxKey?: string) => void (date <= end && entries.push({ date, amount: euro(amount), side: 'S', account, contra, text, taxKey: taxKey ?? null }))
  const hall = `${y}-02-01`
  const restored = `${y}-05-20`
  for (let m = 0; m < 24; m++) {
    const on = (day: number) => makeDate(y - 1 + Math.floor(m / 12), (m % 12) + 1, day)
    if (on(1) >= `${y - 1}-04-01`) add(on(1), '4570', '1200', 1_059.1, 'Leasing Koordinatenmessgerät', '9')
    add(on(14), '1200', '8400', 71_400, 'Rechnungen Werkzeuge und Formen')
    add(on(18), '3400', '1200', 28_560, 'Stahl und Normalien')
    add(on(20), '4240', '1200', 3_570, 'Strom', '9')
    add(on(26), '4110', '1200', 22_000, 'Löhne')
    add(on(26), '4130', '1200', 4_600, 'Sozialversicherung')
    add(on(28), '2120', '1200', on(28) < hall ? 520 : 2_795, 'Zinsen Darlehen')
  }
  // A repair by commercial and tax law, under IFRS a new component
  add(`${y - 1}-07-01`, '4800', '1200', 60_690, 'Neue Hauptspindel Fräszentrum', '9')
  add(`${y - 1}-09-22`, '4950', '1200', 5_950, 'Notar und Vermessung Lagerplatz')
  add(hall, '0090', '1700', 1_050_000, 'Kauf Halle Gewerbepark 7 mit Nebenkosten')
  add(addDays(hall, 1), '1700', '0650', 700_000, 'Darlehen Halle Gewerbepark')
  add(addDays(hall, 1), '1700', '1200', 350_000, 'Eigenmittel Halle Gewerbepark')
  add(restored, '0090', '1200', 214_200, 'Sanierung Alte Schmiede', '9')
  const ids = post(db, id, entries, { userId: chief })
  const entryOf = (text: string) => ids[entries.findIndex((e) => e.text === text)]

  disposeAsset(s, yard, { date: `${y - 1}-09-15`, kind: 'sale', proceeds: euro(340_000), vat: 'free', contra: '1200', note: 'Verkauf an die Stadt' })
  bookDepreciation(db, id, last.id, { mode: 'year', userId: chief })
  valueAsset(s, site, { date: last.end, value: euro(260_000), books: ['ifrs'], note: 'Gutachten zum Jahresende' })
  const reserve = saveReserve(s, { kind: 'gain', sold: 'land', name: 'Lagerplatz Im Grund', date: `${y - 1}-09-15`, assetId: yard, price: euro(340_000), costs: euro(5_950), bookValue: euro(90_000), amount: euro(244_050), carried: false, urban: false, reason: null, note: null }).id

  const split = savePriceSplit(db, id, 'Halle Gewerbepark 7', {
    method: 'income', price: euro(1_050_000), contract: `${y - 1}-12-10`, built: y - 16, area: 1_400, land: [{ area: 3_200, value: euro(120) }], share: [1, 1], totalLife: 60, remainingLife: null, comparison: null, cost: null,
    income: { rent: euro(7_500), units: 1, condominium: false, business: true, garages: 0, interest: 6 },
  }, chief)
  const bought = entryOf('Kauf Halle Gewerbepark 7 mit Nebenkosten')
  if (bought) {
    const { buildingId } = applyPriceSplit(db, c, split, { acquired: hall, landAccount: '0085', buildingAccount: '0090', residential: false, entryId: bought, entryAccount: '0090' }, chief)
    const { plans, ...building } = getAsset(db, id, buildingId)
    saveAsset(db, id, { ...building, plans: { ...plans, ifrs: { ...linear(600), components: [{ name: 'Dach', cost: euro(110_000), months: 360 }, { name: 'Heizung und Lüftung', cost: euro(65_000), months: 240 }] } } }, { id: buildingId, userId: chief })
    transferReserve(s, reserve, { assetId: buildingId, amount: euro(200_000), note: null })
  }
  const work = entryOf('Sanierung Alte Schmiede')
  if (work) captureEntry(db, c, { entryId: work, account: '0090', assets: [{
    name: 'Alte Schmiede, Sanierung Dach und Fassade', account: '0090', type: 'building', acquired: restored, cost: euro(180_000), location: 'Talstraße 21',
    plans: { hgb: linear(480), tax: { method: { kind: 'monument', law: '7i', rate: 250 }, proof: `Denkmalbehörde, ${restored.slice(8)}.${restored.slice(5, 7)}., Az. 41-364` } },
  }] }, chief)
  // The insurance paid more than the book value: the page offers a reserve for the replacement
  if (`${y}-10-08` <= end) disposeAsset(s, van, { date: `${y}-10-08`, kind: 'loss', proceeds: euro(19_000), contra: '1200', note: 'Diebstahl vom Hof' })
  saveLease(db, id, {
    name: 'Koordinatenmessgerät', lessor: 'Technik Leasing AG', contractNo: 'TL-20418', object: 'Messgerät mit Taster', start: `${y - 1}-04-01`, months: 60, payment: euro(890), account: '4570', rate: 4.5,
    terms: { object: 'movable', coverage: 'partial', partial: 'put', usefulLife: 96, objectCost: euro(56_000), residual: euro(14_000) },
  }, undefined, chief)

  const month = `${end.slice(0, 7)}-01`
  const done = addDays(end, 1).endsWith('-01') ? end : addDays(month, -1)
  if (done.startsWith(String(y))) bookDepreciation(db, id, fiscalYears(db, id).find((f) => f.start === `${y}-01-01`)!.id, { mode: 'month', to: done, eachMonth: true, userId: chief })
  const before = `${addDays(month, -1).slice(0, 8)}01`
  for (const b of db.all<Batch>('SELECT * FROM batches WHERE clientId = ? AND status = ? AND "end" < ? ORDER BY start, id', [id, 'open', before])) commitBatch(db, id, b.id, chief)
}
