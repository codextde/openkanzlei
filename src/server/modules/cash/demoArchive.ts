import { zipSync } from 'fflate'
import { addDays } from '../../../core/dates.ts'
import type { TillReceipt, TillUnit } from '../../../core/cash/export.ts'
import { readCertificates } from '../../../core/cash/tse/certificate.ts'
import { tarFiles } from '../../../core/cash/tse/tar.ts'
import { demoAuthority, type LogEvent, p256Signer, serialOf, writeRevocations, writeTse } from '../../../core/cash/tse/write.ts'
import { sampleReceipt, type SampleSale, signReceipts, utcTime, writeDsfinvk } from '../../../core/cash/write.ts'
import type { Db } from '../../db.ts'
import { random } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { runImport } from './import.ts'
import { checkFiles } from './revocation.ts'
import { saveRoot } from './roots.ts'
import { readUpload } from './upload.ts'

type Dish = [text: string, price: number]
const food: Dish[] = [['Apfelkuchen', 4_20], ['Käsekuchen', 4_50], ['Frühstück Linde', 12_90], ['Tagessuppe mit Brot', 7_80], ['Flammkuchen', 11_50], ['Belegtes Brot', 6_40], ['Quiche mit Salat', 10_90], ['Croissant', 2_60]]
const drinks: Dish[] = [['Cappuccino', 3_60], ['Espresso', 2_40], ['Milchkaffee', 4_10], ['Apfelschorle 0,4 l', 3_90], ['Hausgemachte Limonade', 4_80], ['Tee im Kännchen', 4_40], ['Weißwein 0,2 l', 6_50], ['Mineralwasser 0,5 l', 4_20]]

/** The device of the café. Its key is a fixed number: it protects nothing and only makes the demo the same every time. */
const signer = p256Signer(715517n ** 7n)
export const demoUnit: TillUnit = { serial: Buffer.from(serialOf(signer)).toString('hex'), algorithm: 'ecdsa-plain-SHA256' }

export interface DemoDay {
  date: string
  number: number
  /** Gross at the rate for food and at 19 %. */
  food: number
  drinks: number
  tips?: number
  card?: number
}
type Extra = Partial<SampleSale> & Pick<SampleSale, 'lines'> & { /** Name for a receipt others refer to. */ key?: string; of?: string }
const clock = (minutes: number, seconds = 0) => [Math.floor(minutes / 60), minutes % 60, seconds].map((n) => String(n).padStart(2, '0')).join(':')

/** Receipts whose sums are exactly those of the day. `extras` come on top and must not change them. */
function receiptsOf(day: DemoDay, rate: number, r: ReturnType<typeof random>, till: string, extras: Extra[] = []): TillReceipt[] {
  const left = { food: day.food, drinks: day.drinks, card: day.card ?? 0, tips: day.tips ?? 0 }
  const sales: Extra[] = []
  while (left.food > 0 || left.drinks > 0) {
    const lines: SampleSale['lines'] = []
    const order = (menu: Dish[], key: 'food' | 'drinks', vat: number, rest: string) => {
      const [text, price] = r.pick(menu)
      const quantity = r.int(1, 3)
      // The last order takes what is left of the day.
      if (left[key] >= quantity * price + 15_00) (lines.push({ text, quantity, price, rate: vat }), (left[key] -= quantity * price))
      else if (left[key] > 0) (lines.push({ text: rest, quantity: 1, price: left[key], rate: vat }), (left[key] = 0))
    }
    order(food, 'food', rate, 'Gebäck nach Gewicht')
    order(drinks, 'drinks', 19, 'Getränke, gemischt')
    if (r.next() < 0.4) order(food, 'food', rate, 'Gebäck nach Gewicht')
    if (r.next() < 0.5) order(drinks, 'drinks', 19, 'Getränke, gemischt')
    if (lines.length) sales.push({ lines })
  }
  // Every second guest pays by card and leaves a tip; the last one makes up what is missing.
  const guests = sales.filter((_, i) => i % 2 === 0)
  for (const [i, s] of guests.entries()) {
    const tip = i === guests.length - 1 ? left.tips : Math.min(left.tips, r.int(1, 4) * 50)
    if (tip) (s.lines.push({ text: 'Trinkgeld', quantity: 1, price: tip, rate: 0, type: 'TrinkgeldAN' }), (left.tips -= tip))
  }
  for (const s of [...guests, ...sales.filter((_, i) => i % 2)]) {
    s.card = Math.min(left.card, s.lines.reduce((n, l) => n + l.quantity * l.price, 0))
    left.card -= s.card
  }
  for (const [i, extra] of extras.entries()) sales.splice(Math.floor((sales.length * (i + 2)) / (extras.length + 4)), 0, extra)
  const uid = (i: number) => `${till}-${day.number}-${String(i + 1).padStart(3, '0')}`
  return sales.map(({ key: _, of, ...s }, i) => {
    const minute = 8 * 60 + 30 + Math.floor((i * 555) / sales.length)
    return sampleReceipt({ operator: i % 3 ? 'Marta' : 'Jule', place: `Tisch ${(i * 7) % 12 + 1}`, ...s, uid: uid(i), number: i + 1, start: `${day.date}T${clock(minute, (i * 17) % 60)}`, end: `${day.date}T${clock(minute + 1 + (i % 3), (i * 17) % 60)}`, voids: of && uid(sales.findIndex((x) => x.key === of)) })
  })
}

const createdAt = (date: string, time: string) => `${utcTime(`${date}T${time}`)}Z`

/** Two weeks of receipts that add up to the takings already in the books, with things to find: a void, training, a discount, a struck line and one receipt that only the TSE knows. */
export function demoArchive(db: Db, client: Client, weeks: { end: string; food: number; drinks: number }[], busy: DemoDay[], rateOn: (date: string) => number, userId: number | null): void {
  const r = random(41)
  const share = [0.11, 0.12, 0.13, 0.14, 0.16, 0.18]
  const days = weeks.flatMap((w, week) => {
    const parts = [...share, 0].map((s, i): DemoDay => ({ date: addDays(w.end, i - 6), number: 1101 + week * 7 + i, food: Math.round(w.food * s), drinks: Math.round(w.drinks * s) }))
    const last = parts.at(-1)!
    last.food = w.food - parts.reduce((n, p) => n + p.food, 0)
    last.drinks = w.drinks - parts.reduce((n, p) => n + p.drinks, 0)
    return parts
  })
  const cake = { text: 'Käsekuchen', quantity: 2, price: 4_50, rate: 7 }
  const wrong = { text: 'Frühstück Linde', quantity: 1, price: 12_90, rate: 7 }
  const extras: Record<number, Extra[]> = {
    2: [{ key: 'a', lines: [{ ...cake, rate: 7 }] }, { of: 'a', lines: [{ ...cake, quantity: -2 }] }],
    4: [{ type: 'AVTraining', operator: 'Aushilfe', lines: [wrong, { text: 'Cappuccino', quantity: 2, price: 3_60, rate: 19 }] }],
    8: [{ key: 'gone', lines: [{ text: 'Flammkuchen', quantity: 1, price: 11_50, rate: 7 }, { text: 'Weißwein 0,2 l', quantity: 1, price: 6_50, rate: 19 }] }],
  }
  const closings = days.map((day, i) => ({ number: String(day.number), date: day.date, createdAt: createdAt(day.date, '18:20:00'), receipts: receiptsOf(day, rateOn(day.date), r, 'T1', extras[i]) }))
  // A regular gets a quarter off: the same amount, from a higher price.
  const regular = closings[5]?.receipts[4]
  if (regular) {
    for (const l of regular.lines) l.discount = Math.round(l.gross / 3)
    regular.discount = regular.lines.reduce((n, l) => n + l.discount, 0)
  }
  closings[6]?.receipts[2]?.lines.push({ text: 'Espresso', type: 'Umsatz', quantity: 1, price: 2_40, rate: 19, gross: 2_40, discount: 0, void: true })

  const all = closings.flatMap((c) => c.receipts)
  const events: LogEvent[] = [{ time: utcTime(`${days[0]!.date}T07:45:00`), counter: 20_481, operation: 'updateTime' }, ...signReceipts(all, demoUnit, 'KS-2204-0117', { transaction: 9_874, counter: 20_482 })]
  const missing = closings[8]?.receipts
  missing?.splice(missing.findIndex((x) => x.gross === 18_00 && x.lines[0]!.text === 'Flammkuchen'), 1)

  const owner = { name: client.name, taxNumber: client.taxNumber ?? '', vatId: client.vatId ?? '' }
  const second: TillUnit = { serial: 'c4'.repeat(32), algorithm: 'ecdsa-plain-SHA256' }
  const saturdays = busy.map((day) => ({ number: String(day.number), date: day.date, createdAt: createdAt(day.date, '18:25:00'), receipts: receiptsOf(day, rateOn(day.date), r, 'K1') }))
  signReceipts(saturdays.flatMap((c) => c.receipts), second, 'RK-88-20931', { transaction: 31, counter: 78 })
  const encoder = new TextEncoder()
  const folder = (name: string, files: Map<string, string>) => Object.fromEntries([...files].map(([file, text]) => [`${name}/${file}`, encoder.encode(text)]))
  const zip = zipSync({
    ...folder('Theke', writeDsfinvk({ register: { id: 'Theke', serial: 'KS-2204-0117', brand: 'Beispielkasse', model: 'Tablet', software: 'Theke 5.2' }, owner, unit: demoUnit, closings })),
    ...(saturdays.length ? folder('Kasse 1', writeDsfinvk({ register: { id: 'Kasse 1', serial: 'RK-88-20931', brand: 'Beispielkasse', model: 'RK 88', software: '' }, owner, unit: second, closings: saturdays })) : {}),
  }, { level: 1 })
  const from = `${Number(days[0]!.date.slice(0, 4)) - 1}-01-01T00:00:00`
  const root = p256Signer(990_881n ** 7n)
  const tar = writeTse(events, { signer, root, from, to: `${Number(from.slice(0, 4)) + 8}-01-01T00:00:00`, maker: 'Beispielkasse (erfunden)', model: 'Demo', description: 'Selbst erzeugt, keine echte TSE' })
  for (const file of [{ name: 'Kassendaten Theke und Kasse 1.zip', bytes: zip }, { name: 'TSE-Export Theke.tar', bytes: tar }]) runImport(db, client, null, readUpload([file]), [file], {}, userId)

  // The firm compared the invented root and looked at an invented list, so that the page shows how a finished check reads.
  const file = [...tarFiles(tar)].filter((f) => f.name.endsWith('.cer')).map((f) => f.bytes).find((b) => readCertificates(b)[0]!.authority)!
  const printed = readCertificates(file)[0]!.fingerprint
  saveRoot(db, { operator: 'Beispielkasse, erfunden', page: 'https://beispielkasse.example/tse', printed, file, from: null }, userId)
  const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString().slice(0, 19)
  checkFiles(db, client.id, db.value<number>("SELECT id FROM tillFiles WHERE clientId = ? AND format = 'tse'", [client.id])!, [writeRevocations({ issuer: demoAuthority, from: at(-5), until: at(43), entries: [] }, root)])
}
