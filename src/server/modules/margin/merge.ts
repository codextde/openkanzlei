import { today, year as yearOf } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { getItems, type Item, type MarginSettings, marginSettings, settleGoods, totalIn } from './goodsTax.ts'

/** Numbers the program gives by itself, see nextNumber in goods.ts and trips.ts. */
export const givenNumbers: Record<string, RegExp> = { marginItems: /^DB-\d{4}-\d{4,}$/, marginTrips: /^RV-\d{4}-\d{3,}$/ }

/**
 * Two clients become one business, and that has one method for all pieces (§ 25a Abs. 4 UStG, Abschnitt 25a.1 Abs. 13 und 14 UStAE): the one
 * of whoever has pieces. With different methods on both sides the merge would tax what is filed another way, so it is refused.
 */
export function joinedMethod(db: Db, from: Client, into: Client): { settings: MarginSettings; both: boolean; refused: string | null } {
  const [theirs, own] = [from, into].map((client) => ({ client, items: getItems(db, client.id), settings: marginSettings(client) })) as [Side, Side]
  const both = theirs.items.length > 0 && own.items.length > 0
  const settings = { total: (!own.items.length && (theirs.items.length || !Object.keys(own.settings.total).length) ? theirs : own).settings.total, declared: { ...theirs.settings.declared, ...own.settings.declared } }
  const total = both && [theirs, own].some((s) => totalIn(s.settings, yearOf(today())) || Object.keys(s.settings.total).length)
  if (!total) return { settings, both: false, refused: null }
  const start = Math.min(...[...theirs.items, ...own.items].map((i) => yearOf(i.boughtOn)))
  const years = Array.from({ length: yearOf(today()) - start + 2 }, (_, i) => start + i)
  const year = years.find((y) => totalIn(theirs.settings, y) !== totalIn(own.settings, y))
  if (year === undefined) return { settings, both: totalIn(own.settings, yearOf(today())), refused: null }
  const method = (s: Side) => `${s.client.name} ${s === theirs ? `rechnet ${year} ` : ''}mit der ${totalIn(s.settings, year) ? 'Gesamtdifferenz' : 'Einzeldifferenz'}`
  return { settings, both, refused: `${method(theirs)}, ${method(own)}. Ein Unternehmen hat nur ein Verfahren (Abschnitt 25a.1 Abs. 13 UStAE), und was gemeldet ist, bleibt. Bitte zuerst bei ${from.name} unter „Differenzbesteuerung“, „Einstellungen“ für ${year} dasselbe Verfahren wählen; dort ist noch nichts gemeldet.` }
}
interface Side {
  client: Client
  items: Item[]
  settings: MarginSettings
}

/** One total of both afterwards. What that changes in a filed month counts today. */
export const settleJoined = (db: Db, client: Client, userId: number | null): void => settleGoods(db, client, getItems(db, client.id).map((i) => i.id), userId, 'filed')
