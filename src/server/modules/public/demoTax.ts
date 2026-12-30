import { addDays } from '../../../core/dates.ts'
import { bankDay } from '../../../core/bank/target.ts'
import { vatAccounts } from '../../../core/public/vat.ts'
import { nextWorkday } from '../../../core/tax/deadlines.ts'
import { getClient } from '../../access.ts'
import { demoIban } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { createClient } from '../clients/index.ts'
import { fileByHand } from '../elster/sending.ts'
import { getSetting, setSetting } from '../system/settings.ts'
import { prepareReturn } from '../vat/returns.ts'
import { type Books, booksOf, fiscalYearOf } from './base.ts'
import { activities, linkBooks, saveActivity, takeOver } from './businesses.ts'
import { payAll, type Town } from './demoYear.ts'
import { approve, determine } from './orders.ts'
import { orderPeriod, settlePeriod, setUpVat } from './vat.ts'
import { bookFinal } from './vatKeys.ts'
import { fileYield, orderYield, saveYield } from './yields.ts'

const parking = 'Parkdeck am Markt'
const solar = 'Photovoltaik auf der Grundschule'
const plain = { sovereign: false, assets: false, lease: false, competition: false, vatRule: '' as const, note: null }

/** VAT of the municipality with a key per product, and what the tax office takes each of its jobs for. */
export function taxes(t: Town): void {
  const { clerk } = t.by
  const { received, refunded, paid, remitted } = vatAccounts[clerk.profile.state]!
  setUpVat(clerk, { method: 'soll', period: 'quarter', extension: false, product: '111', received, refunded, paid, remitted })
  // Everybody's books hold a copy of the client from before.
  for (const b of Object.values(t.by)) Object.assign(b, booksOf(t.db, getClient(t.db, b.clientId), b.userId))
  const key = (product: string, year: number, basis: string, share: number, more: Record<string, number | string | null> = {}) => t.db.insert('publicVatKeys', { clientId: clerk.clientId, product, year, basis, share, ...more })
  for (const product of ['531', '573']) key(product, t.y - 1, 'full', 100)
  key('424', t.y - 1, 'time', 30, { used: 720, total: 2_400, final: 32, note: 'Belegungsplan der Sporthalle: Schule und Vereine' })
  key('424', t.y, 'time', 32, { used: 768, total: 2_400, note: 'Belegungsplan der Sporthalle: Schule und Vereine' })
  saveActivity(clerk, { ...plain, name: 'Ausweise und Beglaubigungen', products: ['111'], accounts: ['4311'], sovereign: true, vatRule: 'noCompetition', note: 'Nur die Gemeinde darf Ausweise ausstellen.' })
  saveActivity(clerk, { ...plain, name: 'Wohnung im Rathaus', products: ['111'], accounts: ['4411'], assets: true, vatRule: 'exempt', note: 'Vermietung zum Wohnen, § 4 Nr. 12 UStG.' })
  saveActivity(clerk, { ...plain, name: parking, products: ['573'], accounts: ['4411'], competition: true })
  saveActivity(clerk, { ...plain, name: solar, products: ['531'], accounts: ['4421'], competition: true })
  const hall = saveActivity(clerk, { ...plain, name: 'Sporthalle', products: ['424'], accounts: ['4461'], competition: true })
  t.db.update('publicActivities', hall, { lasting: true, lossReason: 'health', lossNote: 'Die Mieten decken nur einen kleinen Teil der Kosten. Der Rat hält die Preise für Vereine bewusst niedrig, die Halle trägt sich auf Dauer nicht.' })
  setSetting(t.db, 'vat.offices', { ...getSetting<object>(t.db, 'vat.offices', {}), [clerk.client.taxOffice!]: { iban: demoIban('41050095', 5_303_000_303), bic: 'WELADED1HAM' } })
}
const idOf = (b: Books, name: string): number => activities(b).find((a) => a.name === name)!.id
const pay = (t: Town, orderId: number): void => {
  determine(t.by.clerk, orderId)
  approve(t.by.chief, orderId)
}

/** The returns of a year: advance returns four times, and the tax on the profit of the car park that leaves it. */
export function taxYear(t: Town, y: number, at: (date: string, run: () => void) => void): void {
  const { clerk } = t.by
  const quarters = [1, 2, 3, 4].map((q) => ({ period: `${y}-Q${q}`, due: nextWorkday(`${q === 4 ? y + 1 : y}-${['04', '07', '10', '01'][q - 1]}-10`, 'NW') }))
  // The last quarter of the year before is due in the new one.
  for (const { period, due } of [...(y === t.y ? [{ period: `${y - 1}-Q4`, due: nextWorkday(`${y}-01-10`, 'NW') }] : []), ...quarters]) at(addDays(due, -3), () => {
    const day = addDays(due, -3)
    if (!period.endsWith('Q4')) settlePeriod(clerk, period)
    const { filingId } = prepareReturn(t.db, clerk.client, period, {}, clerk.userId)
    t.db.update('filings', filingId, { createdAt: `${day}T08:40:00.000Z` })
    fileByHand(t.db, clerk.clientId, filingId, { date: day, ticket: `et${day.replaceAll('-', '')}000530317` }, clerk.userId)
    t.db.run('UPDATE filingLog SET at = ? WHERE filingId = ?', [`${day}T09:15:00.000Z`, filingId])
    pay(t, orderPeriod(clerk, period, day))
  })
  for (const { due } of quarters.slice(0, 3)) at(bankDay(due), () => payAll(t, 'out', bankDay(due)))
  if (y !== t.y) return
  at(bankDay(quarters[3]!.due.replace(String(y + 1), String(y))), () => payAll(t, 'out', bankDay(nextWorkday(`${y}-01-10`, 'NW'))))
  const [adopted, filed, due] = [`${y}-05-20`, `${y}-06-08`, bankDay(`${y}-06-10`)]
  at(adopted, () => saveYield(clerk, activities(clerk).find((a) => a.name === parking)!, y - 1, { profit: 39_000_00, turnover: null, kept: 15_000_00, keptOn: adopted, invested: 0, paidOut: 0, paidOutOn: null, adoptedOn: adopted, released: 0, releasedOn: null, hidden: 0, paidIn: 0, equity: 0, nominal: 0, opening: 0, certified: false, note: 'Rücklage für die neue Schrankenanlage' }))
  at(filed, () => {
    const id = idOf(clerk, parking)
    fileYield(clerk, id, { year: y - 1, month: `${y}-05`, date: filed, note: null })
    pay(t, orderYield(clerk, id, { year: y - 1, month: `${y}-05`, product: '611' }, filed))
  })
  at(due, () => payAll(t, 'out', due))
}
/** Before the books of a year close: the final keys, and the tax of the last quarter. */
export function closeTaxes(b: Books, y: number): void {
  bookFinal(b, y)
  settlePeriod(b, `${y}-Q4`)
}

/** The car park keeps books with a balance sheet, the small solar plant one of cash. */
export function businesses(t: Town, c: Client): void {
  const { clerk } = t.by
  const { state, street, zip, city, taxOffice, email, phone } = c
  const own = (number: number, name: string, more: Pick<Client, 'profitMethod' | 'industry'>) => createClient(t.db, { number, name: `${c.name}, ${name}`, legalForm: 'bga', chart: 'skr03', vatMethod: 'soll', vatPeriod: 'none', state, street, zip, city, taxOffice, email, phone, fiscalYearStart: `${t.y}-01-01`, contact: 'Ingo Thiele', tradeTaxRate: 418, since: `${t.y}-01-01`, ...more })
  linkBooks(clerk, idOf(clerk, parking), { booksId: own(10021, parking, { profitMethod: 'bilanz', industry: 'Parkdeck' }), settling: '1792', mapping: { '4411': '8200', '5241': '4240' } })
  linkBooks(clerk, idOf(clerk, solar), { booksId: own(10022, solar, { profitMethod: 'euer', industry: 'Stromerzeugung' }), settling: '1890', mapping: { '1792': '1576', '3713': '1776', '3714': '1780', '4421': '8200', '5241': '4240' } })
  t.db.tx(() => { for (const a of activities(clerk)) if (a.booksId) takeOver(clerk, a, fiscalYearOf(clerk, t.y)!) })
}
