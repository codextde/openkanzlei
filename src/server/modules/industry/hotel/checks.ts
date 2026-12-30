import { formatMonth, startOfMonth, today } from '../../../../core/dates.ts'
import type { Check } from '../../../../core/industry/types.ts'
import { formatEuro, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { type Client, corporations } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { overview } from './books.ts'
import { mealRows } from './meals.ts'
import { monthRows } from './months.ts'
import { wrongRates } from './rates.ts'
import { hotelOf } from './settings.ts'

export function checks(db: Db, client: Client, fy: FiscalYear): Check[] {
  const h = hotelOf(db, client)
  const result: Check[] = []
  const wrong = wrongRates(db, client, fy)
  if (wrong.length) {
    const tax = sum(wrong.map((r) => r.difference))
    result.push({ id: 'rates', tone: 'bad', tab: 'steuersaetze', title: `${wrong.length === 1 ? 'Eine Buchung' : `${wrong.length} Buchungen`} mit falschem Steuersatz`, text: tax === 0 ? 'Bitte prüfen.' : `Zusammen ${formatEuro(Math.abs(tax))} ${tax > 0 ? 'zu wenig' : 'zu viel'} Umsatzsteuer.` })
  }
  const closed = startOfMonth(today()).slice(0, 7)
  const { trade } = overview(db, client, fy, fy.end)
  if (trade && trade.state !== 'inside') result.push({ id: 'trade', tone: 'warn', tab: 'uebersicht', title: `Aufschlag auf den Wareneinsatz ${trade.state === 'low' ? 'unter' : 'über'} dem Richtsatz`, text: `${trade.markup} % statt ${trade.range[0]} bis ${trade.range[1]} % (${trade.trade}).` })
  if (!corporations.includes(client.legalForm)) {
    const open = mealRows(db, client, fy).filter((m) => m.month < closed && m.booked.length === 0)
    const none = db.value('SELECT 1 FROM postings WHERE clientId = ? AND fiscalYearId = ? AND account IN (?, ?) LIMIT 1', [client.id, fy.id, h.other.own7, h.other.own19]) === null
    if (open.length && none) result.push({ id: 'own', tone: 'warn', tab: 'mahlzeiten', title: `Eigenverbrauch ${fy.name} fehlt`, text: 'Für Mahlzeiten der Inhaber gelten die Pauschbeträge des Finanzministeriums, wenn nichts einzeln aufgezeichnet ist.' })
  }
  if (h.cityTax.mode !== 'none') {
    const open = monthRows(db, client, fy).filter((m) => m.month < closed && m.cityTax > 0 && !m.cityTaxEntry)
    if (open.length) result.push({ id: 'cityTax', tone: 'warn', tab: 'auslastung', title: `${h.cityTax.name} noch nicht gebucht`, text: open.map((m) => formatMonth(m.month)).join(', ') })
  }
  return result
}
