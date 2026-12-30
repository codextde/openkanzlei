import { addDays, addMonths, endOfMonth, startOfMonth } from '../../../../core/dates.ts'
import { readSettlements } from '../../../../core/industry/retail/read.ts'
import { sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import { demoClient, demoEnd, demoYear, random } from '../../../demo.ts'
import { post } from '../../ledger/service.ts'
import { importFile } from './import.ts'
import { bookSettlement, settlementDetail } from './settlements.ts'
import { saveSettings } from './settings.ts'
import { saveStock } from './stock.ts'
import type { Activate } from '../types.ts'

const dot = (cents: number) => (cents / 100).toFixed(2)
const comma = (cents: number) => dot(cents).replace('.', ',')
const load = (db: Db, client: Client, name: string, text: string, userId: number | null) => importFile(db, client, { name, mime: 'text/csv', bytes: new TextEncoder().encode(text) }, readSettlements(text), userId)

type Order = [day: number, type: string, order: number, gross: number, fee: number]
/** The export of the payouts of Shopify Payments, as far as it is read here. */
function shopifyFile(paid: string, id: string, orders: Order[]): string {
  const head = 'Transaction Date,Type,Order,Card Brand,Card Source,Payout Status,Payout Date,Payout ID,Available On,Amount,Fee,Net,Checkout,Payment Method Name,Presentment Amount,Presentment Currency,Currency'
  return [head, ...orders.map(([days, type, order, gross, fee]) => `${addDays(paid, -days)} 10:15:00 +0100,${type},#${order},visa,online,paid,${paid},${id},${paid},${dot(gross)},${dot(fee)},${dot(gross - fee)},#${order},card,${dot(gross)},EUR,EUR`)].join('\n')
}
type Payment = [day: number, type: string, gross: number, fee: number, tax: number, country: string]
/** The German activity download of PayPal. */
function paypalFile(month: string, payments: Payment[]): string {
  const cells = (list: string[]) => list.map((c) => `"${c}"`).join(',')
  return [
    cells(['Datum', 'Uhrzeit', 'Zeitzone', 'Name', 'Typ', 'Status', 'Währung', 'Brutto', 'Gebühr', 'Netto', 'Transaktionscode', 'Umsatzsteuer', 'Ländervorwahl', 'Auswirkung auf Guthaben']),
    ...payments.map(([day, type, gross, fee, tax, country], n) => cells([`${String(day).padStart(2, '0')}.${month.slice(5)}.${month.slice(0, 4)}`, '09:30:00', 'Europe/Berlin', '', type, 'Abgeschlossen', 'EUR', comma(gross), comma(-fee), comma(gross - fee), `DEMO${month.replace('-', '')}${String(n + 1).padStart(6, '0')}`, tax ? comma(tax) : '', country, gross > 0 ? 'Haben' : 'Soll'])),
  ].join('\r\n')
}

/** Hofladen Petersen: two goods groups with stocks, and an online shop with one payout booked and one PayPal month to check. */
export async function demo(db: Db, activatePack: Activate): Promise<void> {
  const client = demoClient(db, 'petersen')
  const userId = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")
  const r = random(83)
  const y = demoYear()
  const end = demoEnd()
  activatePack(db, client, 'retail', userId)
  saveSettings(db, client, {
    rate: 7, oss: null, transit: null, accounts: null, clearing: null, feeRules: [], trade: 'Nahrungs- und Genussmittel verschiedener Art, Einzelhandel',
    groups: [{ id: 'g7', name: 'Lebensmittel', revenue: ['8300'], goods: ['3300'], stock: null, category: null }, { id: 'g19', name: 'Haushalt und Geschenke', revenue: ['8400'], goods: ['3400'], stock: null, category: null }],
  })
  const months = Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`).filter((m) => endOfMonth(`${m}-01`) <= end)
  post(db, client.id, months.map((m) => ({ date: `${m}-14`, amount: r.euro(1_050, 1_500), side: 'H' as const, account: '1200', contra: '3400', doc1: `KW-${m.slice(5)}`, text: 'Keramikwerkstatt Fördeblick' })), { userId, origin: 'import' })
  for (const m of [addMonths(`${y}-01-01`, -1).slice(0, 7), ...months]) saveStock(db, client, m, [{ group: 'g7', value: r.euro(2_100, 3_100) }, { group: 'g19', value: r.euro(3_400, 4_600) }])

  const last = months.at(-1) ?? startOfMonth(end).slice(0, 7)
  const paid = `${last}-11`
  const shop = load(db, client, `shopify-auszahlung-${paid}.csv`, shopifyFile(paid, '81000000417', [[6, 'charge', 1041, 64_20, 1_26], [6, 'charge', 1042, 38_50, 86], [5, 'charge', 1043, 112_35, 1_99], [4, 'charge', 1044, 27_80, 70], [3, 'refund', 1042, -12_90, 0], [3, 'charge', 1045, 85_60, 1_58]]), userId)
  const { lines, payouts } = settlementDetail(db, client, shop.ids[0]!)
  bookSettlement(db, client, { id: shop.ids[0]!, lines, fxRate: null }, userId)
  post(db, client.id, [{ date: addDays(paid, 1), amount: sum(payouts.map((p) => p.amount)), side: 'S', account: '1200', contra: '1360', text: 'Shopify Auszahlung' }], { userId, origin: 'import' })
  load(db, client, `paypal-${last}.csv`, paypalFile(last, [
    [3, 'PayPal Express-Zahlung', 53_50, 1_98, 3_50, 'DE'], [8, 'PayPal Express-Zahlung', 41_65, 1_63, 6_65, 'DE'], [12, 'PayPal Express-Zahlung', 74_90, 2_59, 4_90, 'DE'], [17, 'PayPal Express-Zahlung', 48_00, 1_78, 0, 'AT'],
    [19, 'Rückzahlung', -21_40, 0, -1_40, 'DE'], [22, 'PayPal Express-Zahlung', 96_30, 3_27, 6_30, 'DE'], [24, 'Von Nutzer eingeleitete Abbuchung', -250_00, 0, 0, ''],
  ]), userId)
}
