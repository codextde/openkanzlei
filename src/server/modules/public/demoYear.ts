import { addDays, endOfMonth, pad } from '../../../core/dates.ts'
import { bankDay } from '../../../core/bank/target.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import type { TownVat } from '../../../core/public/vat.ts'
import type { Db } from '../../db.ts'
import { demoIban } from '../../demo.ts'
import { post, savePartner } from '../ledger/service.ts'
import { townMonth } from '../payroll/townDemo.ts'
import { depreciate, extend, saveAsset } from './assets.ts'
import { type Books, fiscalYearOf } from './base.ts'
import { decideChange, requestChange } from './budget.ts'
import { useResult } from './closing.ts'
import { closeDay, dayPreview } from './days.ts'
import { households, incomeList, monthlyList, orderList, planList, quarterlyIn, trades } from './demoData.ts'
import { dueReminders, remind } from './dunning.ts'
import { enforce } from './demoCases.ts'
import { taxYear } from './demoTax.ts'
import { enforcement } from './enforcement.ts'
import { feeBase, saveCalc } from './fees.ts'
import { items } from './items.ts'
import { saveBasis, saveObject } from './levies.ts'
import { prepareLevies, releaseLevies } from './levyRuns.ts'
import { approve, determine, saveOrder } from './orders.ts'
import { due, prepareRun, releaseRun } from './paymentRuns.ts'
import { receive } from './payments.ts'
import { decideRelief, requestRelief } from './reliefs.ts'
import { saveReservation } from './reservations.ts'
import { balanceAmounts } from './statements.ts'

export interface Town {
  db: Db
  by: Record<'chief' | 'clerk' | 'cashA' | 'cashB', Books>
  /** Year with the current bookings; the one before is finished. */
  y: number
  end: string
  partners: Map<string, number>
  /** From this month on the kindergarten is paid by the payroll of the program. */
  wages?: string
}
export const bank = '1891'
const person = (t: Town, name: string) => t.partners.get(name)!
export const address = (street: string) => ({ street, zip: '59999', city: 'Auenrode' })

/** Properties, trades and dogs with what the tax office and the meter readers know about them. */
export function levies(t: Town): void {
  const { clerk } = t.by
  const none = { person: null, end: null, note: null }
  let account = 810_000
  for (const h of [...households, ...trades.filter((x) => !households.some((h) => h.name === x.name))]) t.partners.set(h.name, savePartner(t.db, clerk.client, { kind: 'customer', name: h.name, ...address(h.street), iban: demoIban('41650001', (account += 110)), ...(h.mandate ? { mandateRef: `AUE-${account}`, mandateDate: `${t.y - 2}-11-05` } : {}) }))
  const known = new Map<string, string>()
  const land = (h: (typeof households)[number]) => {
    const partnerId = person(t, h.name)
    const id = saveObject(clerk, { ...none, kind: 'land', partnerId, reference: null, name: h.street, start: '2010-01-01', data: { type: h.type, file: `328/${100 + households.indexOf(h)}-3-01${pad(households.indexOf(h) + 1)}` } })
    known.set(h.name, t.db.value<string>('SELECT reference FROM publicObjects WHERE id = ?', [id])!)
    saveBasis(clerk, { objectId: id, kind: 'basis', year: 2025, amount: h.basis, noticeDate: '2024-10-14', note: null })
    const charges = [...(h.use ? [{ tariff: 'schmutz', quantity: 0 }] : []), ...(h.bin ? [{ tariff: h.bin, quantity: h.bins ?? 1 }] : [])]
    if (!charges.length) return
    const fee = saveObject(clerk, { ...none, kind: 'fee', partnerId, reference: known.get(h.name)!, name: h.street, start: '2010-01-01', data: { items: charges, detail: h.use ? `Zähler ${40_210 + households.indexOf(h) * 37}` : undefined } })
    if (h.use) for (const [back, factor] of [[2, 0.97], [1, 1]] as const) saveBasis(clerk, { objectId: fee, kind: 'use', year: t.y - back, amount: Math.round(h.use * factor), noticeDate: null, note: null })
  }
  households.forEach(land)
  for (const x of trades) {
    const id = saveObject(clerk, { ...none, kind: 'trade', partnerId: person(t, x.name), reference: null, name: x.name, start: '2012-01-01', data: { file: `328/5${trades.indexOf(x)}10/0815` } })
    saveBasis(clerk, { objectId: id, kind: 'advance', year: t.y - 1, amount: x.advance, noticeDate: `${t.y - 2}-10-02`, note: null })
  }
  for (const h of households.filter((x) => x.dog)) saveObject(clerk, { ...none, kind: 'dog', partnerId: person(t, h.name), reference: null, name: h.dog!, start: `${t.y - 3}-04-01`, data: { items: [{ tariff: 'hund1', quantity: 1 }], detail: `Marke ${610 + households.indexOf(h)}` } })
}
export function levyRun(t: Town, kind: 'annual' | 'change', year: number, date: string, references?: string[]): void {
  releaseLevies(t.by.chief, prepareLevies(t.by.clerk, { kind, year, date, references }))
}

export function order(t: Town, i: { vat?: TownVat; direction?: 'in' | 'out'; date: string; days?: number; partner: string; product: string; account: string; amount: number; text: string; measure?: string; reservationId?: number }, until: 'draft' | 'determined' | 'approved' = 'approved'): number {
  const id = saveOrder(t.by.clerk, { direction: i.direction ?? 'out', date: i.date, due: addDays(i.date, i.days ?? 14), partnerId: person(t, i.partner), person: null, amount: i.amount, text: i.text, invoice: i.direction === 'in' ? null : `${i.date.slice(2, 4)}-${i.date.slice(5, 7)}${i.date.slice(8)}`, product: i.product, account: i.account, measure: i.measure ?? '', reservationId: i.reservationId ?? null, documentId: null, vat: i.vat })
  if (until !== 'draft') determine(t.by.clerk, id)
  if (until === 'approved') approve(t.by.chief, id)
  return id
}
/** One transfer or direct debit run with everything due, by two people of the cash office. */
export function payAll(t: Town, direction: 'in' | 'out', date: string): void {
  const list = due(t.by.cashA, direction, date).filter((d) => !d.problem && d.item.date <= date)
  if (list.length) releaseRun(t.by.cashB, prepareRun(t.by.cashA, { direction, date, account: bank, itemIds: list.map((d) => d.item.id) }))
}

/** Months of wages and shares of taxes, orders and their payment, and the days when the levies are due. */
export function runYear(t: Town, y: number): void {
  const { clerk, cashA } = t.by
  const last = y === t.y ? t.end : `${y}-12-31`
  const grow = (n: number) => Math.round(n * 1.02 ** (y - t.y + 1) * 100)
  const plan = (product: string, account: string) => grow(planList.find(([p, a]) => p === product && a === account)![2])
  const events: { date: string; run: () => void }[] = []
  const at = (date: string, run: () => void) => void (date <= last && events.push({ date, run }))
  const book = (date: string, list: Omit<EntryInput, 'date'>[], origin: 'payroll' | 'bank' | 'cash' = 'bank') => at(date, () => post(t.db, clerk.clientId, list.map((e) => ({ ...e, date })), { userId: clerk.userId, origin }))
  const line = (side: 'S' | 'H', account: string, contra: string, amount: number, product: string, text: string, taxKey?: string) => ({ side, account, contra, amount, cost1: product, text, taxKey })

  for (let m = 1; m <= 12; m++) {
    const month = `${y}-${pad(m)}`
    // The raise of the year keeps the wages a little below the plan until it comes.
    book(endOfMonth(`${month}-01`), monthlyList.filter(([product, account]) => !(product === '365' || account === '5011') || !t.wages || month < t.wages).map(([product, account, text]) => line('S', account, bank, Math.round((plan(product, account) / 12) * (m < 5 ? 0.97 : 0.995)), product, `${text} ${pad(m)}/${y}`)), 'payroll')
    book(`${month}-06`, [line('S', bank, '4411', 80_000, '111', 'Miete Wohnung im Rathaus'), line('S', bank, '4321', Math.round(plan('365', '4321') / 12), '365', 'Elternbeiträge Kindergarten'),
      line('S', bank, '4411', 612_000 + ((m * 53) % 7) * 9_500, '573', 'Parkgebühren Parkdeck am Markt', '3'), line('S', '5241', bank, 196_000 + ((m * 31) % 5) * 4_200, '573', 'Betrieb Parkdeck am Markt', '9')])
    book(`${month}-19`, [line('S', '1899', '4311', 158_000 + ((m * 37) % 11) * 4_300, '111', 'Ausweise und Beglaubigungen, Barzahlungen')], 'cash')
    book(`${month}-20`, [{ side: 'S', account: bank, contra: '1899', amount: 155_000, text: 'Einzahlung der Barkasse' }], 'cash')
    if (m % 3 === 0) {
      book(`${month}-28`, [...quarterlyIn.map(([product, account, text]) => line('S', bank, account, Math.round((plan(product, account) / 4) * (account === '4021' ? 0.98 : 1)), product, text)), line('S', '5421', bank, 540_000, '111', 'Sitzungsgelder Rat'), line('S', '1893', '4617', 142_500, '612', 'Zinsen Tagesgeld')])
    }
  }
  if (t.wages && y === t.y) {
    const dates = [`${t.wages}-24`, bankDay(addDays(endOfMonth(`${t.wages}-01`), -4)), bankDay(endOfMonth(`${t.wages}-01`)), bankDay(addDays(endOfMonth(`${t.wages}-01`), 10))]
    at(dates[0]!, () => townMonth(t.db, clerk.client, t.wages!, { clerk: clerk.userId!, chief: t.by.chief.userId! }))
    for (const date of dates) at(date, () => payAll(t, 'out', date))
  }
  for (const half of ['06-30', '12-30']) book(`${y}-${half}`, [line('S', '5517', bank, half === '06-30' ? 2_920_000 : 2_860_000, '612', 'Zinsen Investitionskredit'), line('S', '3271', bank, 5_250_000, '612', 'Tilgung Investitionskredit')])
  for (const [day, partner, product, account, amount, text, vat] of orderList) {
    const date = `${y}-${day}`
    at(date, () => order(t, { date, partner, product, account, amount: y === t.y && account !== '5318' ? grow(amount) : amount * 100, text, vat }))
    at(bankDay(addDays(date, 14)), () => payAll(t, 'out', bankDay(addDays(date, 14))))
  }
  for (const [day, partner, product, account, amount, text] of incomeList) {
    const [date, paid] = [`${y}-${day}`, bankDay(addDays(`${y}-${day}`, 12))]
    let id = 0
    at(date, () => void (id = order(t, { direction: 'in', date, partner, product, account, amount, text, vat: 'UST19' })))
    at(paid, () => void items(cashA, { direction: 'in' }).filter((i) => i.orderId === id && i.open > 0).forEach((i) => receive(cashA, { date: paid, account: bank, amount: i.open, name: i.name, text: i.text, reference: i.reference })))
  }
  taxYear(t, y, at)
  for (const [k, day] of ['02-15', '05-15', '07-01', '08-15', '11-15'].entries()) {
    const date = bankDay(`${y}-${day}`)
    at(date, () => {
      payAll(t, 'in', date)
      const open = items(cashA, { direction: 'in' }).filter((i) => i.open > 0 && i.due <= date && i.levy)
      for (const reference of new Set(open.map((i) => i.reference))) {
        const own = open.filter((i) => i.reference === reference)
        // In the current year one household stops paying in August, and the inn is late in November.
        if (y === t.y && ((k > 2 && own[0]!.name === 'Dirk Overkamp') || (k === 4 && own[0]!.name.startsWith('Gasthof')) || (k === 4 && own[0]!.name.startsWith('Marit')))) continue
        receive(cashA, { date, account: bank, amount: own.reduce((n, i) => n + i.open, 0), name: own[0]!.name, text: `Kassenzeichen ${reference}` })
      }
    })
  }
  for (const e of events.sort((a, b) => a.date.localeCompare(b.date))) e.run()
}

/** The road of the year: order for the whole job, invoices, grant and loan. */
export function invest(t: Town): void {
  const { clerk, chief, cashA } = t.by
  const y = t.y
  const reached = (day: string) => `${y}-${day}` <= t.end
  if (reached('03-02')) {
    const site = saveReservation(clerk, { kind: 'order', date: `${y}-03-02`, payYear: y, product: '541', account: '0912', measure: 'S1', amount: 38_000_000, partnerId: person(t, 'bau'), text: 'Ausbau Bachstraße, 1. Bauabschnitt' })
    saveReservation(clerk, { kind: 'order', date: `${y}-03-02`, payYear: y + 1, product: '541', account: '0912', measure: 'S1', amount: 24_000_000, partnerId: person(t, 'bau'), text: 'Ausbau Bachstraße, 2. Bauabschnitt' })
    const base = { partner: 'bau', product: '541', account: '0912', measure: 'S1', reservationId: site }
    let asset = 0
    if (reached('05-20')) {
      const orderId = order(t, { ...base, date: `${y}-05-20`, amount: 16_000_000, text: 'Bachstraße, 1. Abschlag' })
      asset = saveAsset(clerk, { name: 'Bachstraße, 1. Bauabschnitt', account: '0912', product: '541', lifeKey: null, acquired: `${y}-05-20`, start: `${y}-05-20`, cost: 16_000_000, months: null, lifeReason: null, location: 'Bachstraße', note: null, orderId })
    }
    if (reached('10-08')) extend(clerk, { id: asset, date: `${y}-10-08`, amount: 11_800_000, orderId: order(t, { ...base, date: `${y}-10-08`, amount: 11_800_000, text: 'Bachstraße, 2. Abschlag' }) })
    if (reached('06-15')) {
      const money = [['land', '541', '2311', 14_000_000, 'Zuwendung Ausbau Bachstraße', 'S1'], ['bank', '612', '3271', 25_000_000, 'Investitionskredit Bachstraße', '']] as const
      for (const [partner, product, account, amount, text, measure] of money) order(t, { direction: 'in', date: `${y}-06-15`, partner, product, account, amount, text, measure })
      t.db.insert('publicGrants', { clientId: clerk.clientId, assetId: asset, name: 'Zuwendung kommunaler Straßenbau', account: '2311', amount: 14_000_000, start: `${y}-06-15` })
      for (const i of items(cashA, { direction: 'in' }).filter((x) => x.orderId && x.date === `${y}-06-15`)) receive(cashA, { date: `${y}-06-22`, account: bank, amount: i.open, name: i.name, text: i.text, reference: i.reference })
    }
  }
  if (reached('03-26')) {
    const orderId = order(t, { date: `${y}-03-26`, partner: 'bau', product: '541', account: '0712', measure: 'F1', amount: 6_180_000, text: 'Kommunaltraktor mit Kehrmaschine' })
    saveAsset(clerk, { name: 'Kommunaltraktor', account: '0712', product: '541', lifeKey: '071.45', acquired: `${y}-03-26`, start: `${y}-03-26`, cost: 6_180_000, months: 144, lifeReason: null, location: 'Bauhof', note: null, orderId })
  }
  if (reached('06-25')) {
    const left = -(balanceAmounts(chief, fiscalYearOf(chief, y)!).get(chief.profile.accounts.result) ?? 0)
    if (left) useResult(chief, { date: `${y}-06-25`, equalisation: left, general: 0, lossCarried: 0 })
  }
}

/** Closes the cash office up to a day; bank and cash box agree with the books. */
export async function day(t: Town, date: string): Promise<void> {
  const { accounts } = dayPreview(t.by.cashA, date)
  await closeDay(t.by.cashA, { date, actual: Object.fromEntries(accounts.map((a) => [a.account, a.closing])), note: null })
}

/** What waits on the desks at the end: reminders, a deferral, requests, orders in every state. */
export async function finishYear(t: Town): Promise<void> {
  const { by, y, end } = t
  const reached = (d: string) => `${y}-${d}` <= end
  t.db.tx(() => {
    const last = end === `${y}-12-31` ? `${y}-12` : `${y}-${pad(Number(end.slice(5, 7)) - 1)}`
    if (last >= `${y}-01`) depreciate(by.clerk, last)
    if (reached('09-02')) {
      const swap = requestChange(by.clerk, { year: y, kind: 'transfer', product: '126', account: '5251', measure: '', amount: 250_000, coverProduct: '424', coverAccount: '5241', coverMeasure: '', reason: 'Getriebeschaden am Löschfahrzeug' })
      decideChange(by.chief, swap, true)
      requestChange(by.clerk, { year: y, kind: 'over', product: '541', account: '5242', measure: '', amount: 1_200_000, coverProduct: '611', coverAccount: '4013', coverMeasure: '', reason: 'Unterspülter Durchlass am Mühlenweg nach dem Starkregen' })
    }
  })
  if (reached('09-15')) await remind(by.cashA, dueReminders(by.cashA, `${y}-09-15`).map((r) => r.reference), `${y}-09-15`)
  if (reached('11-20')) await deferral(t, `${y}-11-20`)
  await enforce(t)
  // What waits on the desks still takes money four days before the end.
  if (addDays(end, -4) > `${y}-11-30`) await day(t, `${y}-11-30`)
  t.db.tx(() => {
    if (reached('12-01')) {
      const sprenger = t.db.one<{ id: number; reference: string }>("SELECT id, reference FROM publicObjects WHERE clientId = ? AND kind = 'trade' AND partnerId = ?", [by.clerk.clientId, person(t, trades[0]!.name)])!
      saveBasis(by.clerk, { objectId: sprenger.id, kind: 'final', year: y - 1, amount: 64_850_00, noticeDate: `${y}-11-12`, note: null })
      levyRun(t, 'change', y - 1, `${y}-12-01`, [sprenger.reference])
    }
    waiting(t)
    const calc = feeBase(by.clerk, '538', y)
    saveCalc(by.clerk, { name: `Schmutzwasser ${y + 1}`, product: '538', from: y + 1, to: y + 1, data: { ...calc, interestRate: 2.5, publicShare: 0 } })
  })
  const closed = bankDay(addDays(end, -12))
  if (closed > `${y}-11-30` && closed <= end) await day(t, closed)
}

async function deferral(t: Town, date: string): Promise<void> {
  const open = items(t.by.cashA, { direction: 'in' }).filter((i) => i.open > 0 && i.name.startsWith('Marit') && i.due <= date)
  if (!open.length) return
  const total = open.reduce((n, i) => n + i.open, 0)
  const half = Math.round(total / 2)
  const id = requestRelief(t.by.cashA, { kind: 'deferral', itemIds: open.map((i) => i.id), date, plan: [{ date: `${t.y + 1}-01-15`, amount: total - half }, { date: `${t.y + 1}-03-15`, amount: half }], withInterest: true, reason: 'Elternzeit, das Einkommen steigt im Februar wieder.' })
  await decideRelief(t.by.chief, id, true)
}

function waiting(t: Town): void {
  const { by, end } = t
  const soon = addDays(end, -4)
  const debtor = enforcement(by.cashA, end)[0]
  if (debtor) requestRelief(by.cashA, { kind: 'suspension', itemIds: items(by.cashA, { reference: debtor.reference }).filter((i) => i.kind === 'cost').map((i) => i.id), date: soon, plan: [], withInterest: false, reason: 'Nebenkosten bis zum Abschluss der Vollstreckung nicht weiter verfolgen.' })
  receive(by.cashA, { date: bankDay(soon), account: bank, amount: 25_000, name: 'C. Wendt', text: 'Steuern Mühle' })
  order(t, { date: soon, partner: 'stadtwerke', product: '111', account: '5241', amount: 418_250, text: 'Wärme und Strom Rathaus' }, 'determined')
  order(t, { date: soon, partner: 'buero', product: '211', account: '5271', amount: 42_490, text: 'Bastelmaterial' }, 'draft')
  order(t, { direction: 'in', date: soon, partner: 'verein', product: '424', account: '4461', amount: 36_000, text: 'Nutzung der Sporthalle im Winterhalbjahr', vat: 'UST19' }, 'determined')
  order(t, { date: soon, partner: 'reinigung', product: '365', account: '5241', amount: 186_000, text: 'Reinigung Kindergarten' })
  saveReservation(by.clerk, { kind: 'note', date: soon, payYear: t.y, product: '541', account: '5242', measure: '', amount: 350_000, partnerId: null, text: 'Streusalz und Winterdienst' })
  const next = due(by.cashA, 'out', addDays(end, 30)).filter((d) => !d.problem)
  if (next.length) prepareRun(by.cashA, { direction: 'out', date: addDays(end, 4), account: bank, itemIds: next.map((d) => d.item.id) })
  // A dog has moved in: the change waits for its release.
  const owner = households.find((h) => h.name === 'Kemal Yıldız')!
  const dog = saveObject(by.clerk, { kind: 'dog', partnerId: person(t, owner.name), person: null, reference: null, name: 'Karamell', start: `${t.y}-11-01`, end: null, note: null, data: { items: [{ tariff: 'hund1', quantity: 1 }], detail: 'Marke 640' } })
  prepareLevies(by.clerk, { kind: 'annual', year: t.y, date: soon, references: [t.db.value<string>('SELECT reference FROM publicObjects WHERE id = ?', [dog])!] })
}
