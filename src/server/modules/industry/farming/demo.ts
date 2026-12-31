import { addDays, pad } from '../../../../core/dates.ts'
import type { MoveKind } from '../../../../core/industry/farming/register.ts'
import type { EntryInput } from '../../../../core/ledger/types.ts'
import type { Db } from '../../../db.ts'
import { demoClient, demoEnd, demoYear, demoYears, random } from '../../../demo.ts'
import type { Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { post } from '../../ledger/service.ts'
import { saveHerd, saveMove } from './herds.ts'
import { type CropInput, cropsFrom, saveCrop } from './crops.ts'
import { parcelsOf, type ParcelInput, saveParcel, saveRow } from './land.ts'
import { saveAverage } from './profit.ts'
import { farmSettings, saveSettings } from './settings.ts'
import { saveStock, stockFromHerds } from './stock.ts'
import { bookVat, periodRows } from './vat.ts'
import type { Activate } from '../types.ts'

/** Sales and costs of a small farm behind the shop, prices with tax as § 24 UStG has them. */
function bookings(y: number, end: string): EntryInput[] {
  const r = random(83)
  const entries: EntryInput[] = []
  const add = (date: string, side: 'S' | 'H', contra: string, euro: number, text: string) => void (date <= end && entries.push({ date, amount: Math.round(euro * 100), side, account: '1200', contra, text }))
  for (const year of [y - 1, y]) {
    for (let m = 1; m <= 12; m++) {
      const at = (day: number) => `${year}-${pad(m)}-${pad(day)}`
      const sale = (day: number, contra: string, euro: number, text: string) => add(at(day), 'S', contra, euro, text)
      const cost = (day: number, contra: string, euro: number, text: string) => add(at(day), 'H', contra, euro, text)
      sale(6, '6114', r.euro(1_050, 1_320) / 100, 'Eier an Gasthof und Bäckerei')
      if (m <= 3 || m >= 8) sale(12, '6111', r.euro(780, 1_460) / 100, 'Kartoffeln ab Hof')
      if (m <= 2 || m >= 10) sale(17, '6130', r.euro(520, 940) / 100, 'Apfelsaft in Kisten')
      cost(9, '6210', r.euro(410, 590) / 100, 'Hühner- und Schaffutter')
      if (m === 2) sale(20, '6125', 385, 'Brennholz ab Wald'), cost(24, '6211', 1_615, 'Junghennen, 170 Tiere')
      if (m === 3) cost(14, '6201', 1_180, 'Dünger')
      if (m === 4) cost(8, '6200', 1_450, 'Pflanzkartoffeln und Saatgut')
      if (m === 5) cost(18, '6202', 420, 'Pflanzenschutz')
      if (m === 6) cost(4, '6211', 1_020, 'Ferkel, 12 Tiere')
      if (m === 7) sale(24, '6119', 950, 'Mäharbeiten für Nachbarbetrieb')
      if (m === 8) cost(27, '6220', 1_950, 'Lohnunternehmer Kartoffelernte')
      if (m === 9) sale(22, '6117', 3_080, 'Lämmer, 22 Tiere')
      if (m === 11) cost(11, '6222', 2_750, 'Pacht für Weide und Acker'), sale(19, '6116', 4_180, 'Mastschweine, 11 Tiere')
      if (m === 12) sale(20, '6170', 2_670, `Direktzahlungen ${year}`)
      if (m % 3 === 0) cost(26, '6221', r.euro(290, 430) / 100, 'Diesel Schlepper'), cost(28, '6212', r.euro(110, 240) / 100, 'Tierarzt')
    }
  }
  return entries.sort((a, b) => a.date.localeCompare(b.date))
}

function land(db: Db, client: Client, y: number): void {
  const place = { municipality: 'Groß Wittensee', district: 'Groß Wittensee', partner: null, rent: null, until: null, notes: null }
  const parcels: ParcelInput[] = [
    { ...place, name: 'Hofacker', field: '4', parcel: '112/3', area: 3.2, use: 'arable', held: 'own', from: '2004-07-01' },
    { ...place, name: 'Obstwiese', field: '4', parcel: '113', area: 1.1, use: 'orchardMeadow', held: 'own', from: '2004-07-01' },
    { ...place, name: 'Weide am See', field: '2', parcel: '27/1', area: 4.5, use: 'grass', held: 'leased', partner: 'Erbengemeinschaft Thomsen', rent: 380_00, from: `${y - 8}-10-01`, until: `${y + 1}-03-31`, notes: 'Verlängerung mündlich zugesagt' },
    { ...place, name: 'Kartoffelacker', field: '7', parcel: '8', area: 2, use: 'arable', held: 'leased', partner: 'Kirchengemeinde', rent: 520_00, from: `${y - 4}-10-01`, until: `${y + 7}-09-30` },
    { ...place, name: 'Wäldchen', field: '4', parcel: '120', area: 2.4, use: 'forest', held: 'own', from: '2004-07-01' },
    { ...place, name: 'Hofstelle', field: '4', parcel: '111', area: 0.6, use: 'yard', held: 'own', from: '2004-07-01' },
  ]
  for (const p of parcels) saveParcel(db, client, undefined, p)
  for (const year of [y - 1, y]) {
    for (const [kind, amount] of [['basic', 1_640_00], ['redistributive', 720_00], ['eco', 310_00]] as const) saveRow(db, 'farmPayments', client.id, undefined, { year, kind, amount, paidOn: `${year}-12-20` <= demoEnd() ? `${year}-12-20` : null, notes: null })
  }
}

/** What grew where; one plot of the running year still waits for its crop. */
function crops(db: Db, client: Client): void {
  const plots = new Map(parcelsOf(db, client.id).map((p) => [p.name, p]))
  const enter = (fy: FiscalYear, name: string, crop: string, more: Partial<CropInput> = {}) => {
    const p = plots.get(name)!
    saveCrop(db, client, fy, undefined, { parcelId: p.id, name, place: null, area: p.area, crop, extra: false, sown: null, harvested: null, notes: null, ...more })
  }
  const [last, now] = [demoYears(db, 'petersen').find((fy) => fy.start === `${demoYear() - 1}-01-01`), demoYears(db, 'petersen').find((fy) => fy.start === `${demoYear()}-01-01`)]
  if (last) {
    const y = last.start.slice(0, 4)
    enter(last, 'Hofacker', 'Kartoffeln', { area: 2, sown: `${y}-04-12`, harvested: `${y}-09-20` })
    enter(last, 'Hofacker', 'Sommergerste', { area: 1.2, sown: `${y}-03-28`, harvested: `${y}-07-30` })
    enter(last, 'Hofacker', 'Senf', { area: 1.2, extra: true, sown: `${y}-08-08`, notes: 'Zwischenfrucht' })
    enter(last, 'Kartoffelacker', 'Kleegras')
    cropsFrom(db, client, last, 'parcels')
  }
  if (now) {
    enter(now, 'Hofacker', 'Kleegras')
    cropsFrom(db, client, now, 'parcels')
  }
}

function animals(db: Db, client: Client, y: number, end: string): void {
  const herd = (name: string, animal: string, use: 'other' | 'breeding' | 'fattening', boughtAs: string | null = null) => saveHerd(db, client, undefined, { name, animal, boughtAs, use, active: true })
  const hens = herd('Legehennen', 'henBought', 'other')
  const ewes = herd('Mutterschafe', 'ewe', 'breeding')
  const lambs = herd('Lämmer', 'lamb', 'fattening')
  const pigs = herd('Mastschweine', 'pig', 'fattening', 'piglet30')
  const move = (date: string, herdId: number, kind: MoveKind, count: number, toHerdId: number | null = null, notes: string | null = null) => {
    if (date <= end) saveMove(db, client, undefined, { herdId, date, kind, count, toHerdId, notes })
  }
  move(`${y - 1}-01-01`, hens, 'opening', 178)
  move(`${y - 1}-01-01`, ewes, 'opening', 24)
  for (const year of [y - 1, y]) {
    move(`${year}-02-23`, hens, 'sale', 165, null, 'Althennen')
    move(`${year}-02-24`, hens, 'purchase', 170)
    move(`${year}-03-18`, lambs, 'birth', 27)
    move(`${year}-05-06`, hens, 'loss', 3, null, 'Fuchs')
    move(`${year}-06-04`, pigs, 'purchase', 12)
    move(`${year}-08-14`, lambs, 'loss', 1)
    move(`${year}-09-22`, lambs, 'sale', 22)
    move(`${year}-10-01`, lambs, 'move', 4, ewes)
    move(`${year}-10-20`, ewes, 'sale', 4)
    move(`${year}-11-12`, pigs, 'slaughter', 1)
    move(`${year}-11-19`, pigs, 'sale', 11)
  }
}

/** Hofladen Petersen: the shop is a trade, the farm behind it sells its own products at flat rates. */
export async function demo(db: Db, activatePack: Activate): Promise<void> {
  const client = demoClient(db, 'petersen')
  const userId = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")
  const [y, end] = [demoYear(), demoEnd()]
  db.tx(() => {
    activatePack(db, client, 'farming', userId)
    saveSettings(db, client, { ...farmSettings(db, client.id), consumers: 80 })
    land(db, client, y)
    animals(db, client, y, end)
    crops(db, client)
    post(db, client.id, bookings(y, end), { userId, origin: 'manual' })
    for (const fy of demoYears(db, 'petersen').reverse()) {
      for (const p of periodRows(db, client, fy)) if (p.finished && p.open !== 0) bookVat(db, client, p.period, userId)
      saveAverage(db, client, fy, 'alone', { wood: 385_00, standingWood: 0, replanting: 0, services: 950_00, gains: 0, rent: 0, capital: 0, fishing: 0, bees: 0, sheep: 0, profit: null })
      if (addDays(fy.end, -31) > end) continue
      stockFromHerds(db, client, fy)
      saveStock(db, client, fy, undefined, { kind: 'goods', name: 'Speisekartoffeln im Lager', quantity: 6.5, unit: 't', value: 240_00 })
      saveStock(db, client, fy, undefined, { kind: 'goods', name: 'Heu und Silage', quantity: 38, unit: 'Ballen', value: 28_00 })
      saveStock(db, client, fy, undefined, { kind: 'goods', name: 'Apfelsaft', quantity: 210, unit: 'Kisten', value: 9_50 })
    }
  })
}
