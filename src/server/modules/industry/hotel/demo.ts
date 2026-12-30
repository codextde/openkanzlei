import { addDays, addMonths, daysInMonth, startOfMonth, today } from '../../../../core/dates.ts'
import type { Db } from '../../../db.ts'
import { demoClient, demoEnd, demoYear, demoYears, random } from '../../../demo.ts'
import { bookMeals, saveMeals } from './meals.ts'
import { saveMonth } from './months.ts'
import { saveSettings } from './settings.ts'
import { bookSplit } from './split.ts'
import type { Activate } from '../types.ts'

/** Café Linde: a restaurant without rooms that keeps the accounts it always had. */
export async function demo(db: Db, activatePack: Activate): Promise<void> {
  const client = demoClient(db, 'linde')
  const userId = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")
  const end = demoEnd()
  const year = demoYear()
  const r = random(71)
  activatePack(db, client, 'hotel', userId)
  saveSettings(db, client, {
    scope: 'restaurant', rooms: 0, seats: 38, trade: 'Cafés', own: 'cafe', cityTax: { mode: 'none', name: 'Kurtaxe', perNight: 0 },
    accounts: { lodging: '8450', food7: '4300', food19: '4410', away: '8453', drinks: '4400', breakfast7: '8455', breakfast19: '8456', service: '8457' }, goods: { food: ['5300'], drinks: ['5400'] },
  })
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).filter((m) => `${m}-01` <= end)
  const lastDone = startOfMonth(end).slice(0, 7)
  for (const [i, month] of months.entries()) {
    const days = daysInMonth(year, i + 1) - 4
    if (month < lastDone) saveMonth(db, client, { month, rooms: 0, days, sold: null, guests: null, covers: Math.round([820, 860, 1010, 1120, 1290, 1330, 1380, 1340, 1180, 1080, 960, 1130][i]! * (0.96 + r.next() * 0.08)), taxedNights: null, cityTax: null })
    saveMeals(db, client, { month, breakfast: 0, main: r.int(34, 46), paid: 0, adults: 1, children: 1 })
    if (month < lastDone) bookMeals(db, client, month, userId)
  }
  // A brunch and a take-away order paid by bank transfer; the weekly takings go through the cash book.
  const day = addDays(startOfMonth(addMonths(end, -1)), 9)
  if (demoYears(db, 'linde').some((y) => y.start <= day && y.end >= day) && day <= today()) {
    bookSplit(db, client, { input: { kind: 'inclusive', date: day, gross: 684_00 }, money: '1800', text: 'Brunch für 36 Gäste, Pauschalpreis', doc1: 'BR-07' }, userId)
    bookSplit(db, client, { input: { kind: 'takings', date: addDays(day, 5), food: 0, away: 148_50, drinks: 35_70 }, money: '1800', text: 'Lieferung Büro Lenz', doc1: 'LI-11' }, userId)
  }
}
