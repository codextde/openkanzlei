import { addDays, makeDate } from '../../../core/dates.ts'
import { prepayments } from '../../../core/tax/deadlines.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { demoClient } from '../../demo.ts'
import { placeOf } from '../practice/plan.ts'
import { addPayment, dues, setPrepayments } from './account.ts'
import { bookDistribution, bookPayment } from './booking.ts'
import { saveDistribution } from './distributions.ts'

/** Prepayments and the distribution of the demo companies, paid and booked like everything else in the ledger. Runs early, because the accounts of last year rest on it. */
export function demoTaxesPaid(db: Db, userId: number, y: number, end: string): void {
  const [brandt, nordlicht] = [demoClient(db, 'brandt'), demoClient(db, 'nordlicht')]
  for (const [owner, year, kst, soli, gewst] of [[brandt, y - 1, 1_900_00, 104_50, 1_700_00], [brandt, y, 2_300_00, 126_50, 2_100_00], [brandt, y + 1, 2_300_00, 126_50, 2_100_00], [nordlicht, y, 1_500_00, 82_50, 1_650_00]] as const)
    for (const [tax, main, surcharge] of [['kst', kst, soli], ['gewst', gewst, 0]] as const)
      setPrepayments(db, owner, tax, year, prepayments(tax, year, placeOf(db, owner.id)).map((d, i) => ({ quarter: i + 1, due: d.due, main, soli: surcharge, church: 0 })), tax === 'gewst' ? (owner.city ?? '') : '')

  const paidOn = makeDate(y, 6, 18)
  const distribution = saveDistribution(db, brandt, {
    profitYear: y - 1, resolvedOn: addDays(paidOn, -6), paidOn, amount: 15_000_00,
    holders: [
      { name: 'Jonas Brandt', street: 'Kelterweg 7', city: '74523 Schwäbisch Hall', numerator: 3, denominator: 5, church: true },
      { name: 'Miriam Brandt', street: 'Sulmstraße 30', city: '74076 Heilbronn', numerator: 2, denominator: 5, church: false },
    ],
  }, userId)
  if (paidOn <= end) bookDistribution(db, brandt, distribution, userId)

  for (const owner of [brandt, nordlicht])
    for (const d of dues(db, owner.id).reverse())
      if (d.due <= end) bookPayment(db, owner, addPayment(db, owner, d.id, { date: d.due, amount: d.amount, note: d.tax === 'kapest' ? 'Überweisung' : 'Lastschrift' }, userId), userId)
}

/** The group of the cost accounting demo has booked its prepayments; the tax account gets the same ones. */
export function demoGroupPaid(db: Db, userId: number | null): void {
  const paid = db.all<{ clientId: number; tax: 'kst' | 'gewst'; year: number; date: string; amount: number }>(
    `SELECT e.clientId, CASE e.contra WHEN '2200' THEN 'kst' ELSE 'gewst' END AS tax, CAST(substr(e.date, 1, 4) AS INTEGER) AS year, e.date, e.amount FROM entries e
     WHERE e.clientId IN (SELECT parentId FROM consolidationGroups UNION SELECT clientId FROM groupMembers) AND e.account = '1200' AND e.contra IN ('2200','4320') ORDER BY e.date`)
  for (const list of Map.groupBy(paid, (p) => `${p.clientId}:${p.tax}:${p.year}`).values()) {
    const { clientId, tax, year } = list[0]!
    const owner = getClient(db, clientId)
    const soli = (amount: number) => (tax === 'kst' ? amount - Math.round(amount / 1.055) : 0)
    setPrepayments(db, owner, tax, year, prepayments(tax, year, placeOf(db, clientId)).slice(0, list.length).map((d, i) => ({ quarter: i + 1, due: d.due, main: list[i]!.amount - soli(list[i]!.amount), soli: soli(list[i]!.amount), church: 0 })), tax === 'gewst' ? (owner.city ?? '') : '')
    for (const d of dues(db, clientId).filter((x) => x.tax === tax && x.year === year)) addPayment(db, owner, d.id, { date: list[d.quarter! - 1]!.date, amount: d.amount, note: 'Überweisung' }, userId)
  }
}
