import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { computeDrinks, type DrinkFacts, drinkLaw, type DrinkRow, type DrinkWay, drinkWays, noDrinkFacts } from '../../../core/tax/reliefs/drinks.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zDate, zId } from '../../module.ts'
import { requireStaff } from '../portal/service.ts'
import { placeOf } from '../practice/place.ts'
import { keepDeadline } from './deadline.ts'
import { addressOf } from './energySheets.ts'
import { type FormSection, section } from './form.ts'
import { zMonthKey } from './shapes.ts'

interface Filed {
  filedOn: string
  amount: number
}
const zYear = z.number().int().min(drinkLaw.from).max(2099)
const zMonth = zMonthKey.refine((m) => Number(m.slice(0, 4)) >= drinkLaw.from, `Die Steuer gilt erst ab ${drinkLaw.from}`)
const zWay = z.enum(Object.keys(drinkWays) as [DrinkWay])
const monthName = (month: string) => `${month.slice(5)}/${month.slice(0, 4)}`

const factsOf = (db: Db, clientId: number, year: number): DrinkFacts => {
  const row = db.one<{ year: number; small: number; produced: number | null; makerMonthly: number; buyerMonthly: number }>('SELECT year, small, produced, makerMonthly, buyerMonthly FROM drinkTaxYears WHERE clientId = ? AND year <= ? ORDER BY year DESC LIMIT 1', [clientId, year])
  // What was produced belongs to its year, everything else goes on.
  return row ? { small: Boolean(row.small), produced: row.year === year ? row.produced : null, makerMonthly: Boolean(row.makerMonthly), buyerMonthly: Boolean(row.buyerMonthly) } : noDrinkFacts
}
export function loadDrinks(db: Db, owner: Client, year: number) {
  const facts = factsOf(db, owner.id, year)
  const rows = db.all<DrinkRow>("SELECT id, month, way, product, sugar, litres, bought FROM drinkTaxRows WHERE clientId = ? AND month LIKE ? || '-%' ORDER BY month, way, id", [owner.id, String(year)])
  const filed = new Map(db.all<Filed & { month: string; way: DrinkWay }>("SELECT month, way, filedOn, amount FROM drinkTaxFiled WHERE clientId = ? AND month LIKE ? || '-%'", [owner.id, String(year)]).map((f) => [`${f.month}:${f.way}`, { filedOn: f.filedOn, amount: f.amount }]))
  const result = computeDrinks(rows, facts, placeOf(db, owner.id))
  return { year, facts, rows, ...result, months: result.months.map((m) => ({ ...m, filed: filed.get(`${m.month}:${m.way}`) ?? null })) }
}
export type DrinkData = ReturnType<typeof loadDrinks>

/** One entry in the book of deadlines for each month and way that is still to be declared, or paid where the declaration was due at once. */
export function settleDrinks(db: Db, owner: Client, year: number, o: { userId?: number; again?: boolean } = {}): void {
  const { months } = loadDrinks(db, owner, year)
  const refOf = (month: string, way: string) => `relief:drinks:${owner.id}:${month}:${way}`
  const known = db.all<{ ref: string }>("SELECT ref FROM deadlines WHERE clientId = ? AND ref LIKE ? AND status = 'open'", [owner.id, `relief:drinks:${owner.id}:${year}-%`]).map((d) => d.ref.split(':').slice(0, 5).join(':'))
  const wanted = new Map(months.filter((m) => m.due && m.amount && !(m.declare && m.filed)).map((m) => [refOf(m.month, m.way), m]))
  for (const ref of new Set([...known, ...wanted.keys()])) {
    const m = wanted.get(ref)
    keepDeadline(db, m ? { clientId: owner.id, kind: 'other', title: `Zuckergetränkesteuer ${monthName(m.month)} ${m.declare ? `anmelden, zu zahlen bis ${formatDate(m.due!)}` : 'zahlen, Bezug aus der EU'}`, due: m.declare ?? m.due!, ref, strict: true } : null, ref, o)
  }
}

const rowOf = (db: Db, clientId: number, id: number): DrinkRow => {
  const row = db.one<DrinkRow>('SELECT * FROM drinkTaxRows WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Menge gibt es nicht.', undefined, 404)
  return row
}
const unlocked = (db: Db, clientId: number, x: Pick<DrinkRow, 'month' | 'way'>) => {
  if (db.value('SELECT 1 FROM drinkTaxFiled WHERE clientId = ? AND month = ? AND way = ?', [clientId, x.month, x.way])) throw new AppError(`${monthName(x.month)} ist schon angemeldet. Nehmen Sie die Anmeldung zuerst zurück, dann lassen sich die Mengen ändern.`)
}
export function saveDrink(db: Db, owner: Client, i: Omit<DrinkRow, 'id' | 'bought'> & { bought?: number }, id?: number): number {
  const before = id ? rowOf(db, owner.id, id) : null
  for (const x of before ? [before, i] : [i]) unlocked(db, owner.id, x)
  const saved = id ?? db.insert('drinkTaxRows', { ...i, clientId: owner.id })
  if (id) db.update('drinkTaxRows', id, { ...i })
  for (const year of new Set([before ?? i, i].map((x) => Number(x.month.slice(0, 4))))) settleDrinks(db, owner, year)
  return saved
}

/** What has to be typed into the declaration of one month. */
export function drinkSheet(db: Db, owner: Client, month: string, way: string): { title: string; name: string; sections: FormSection[] } {
  const m = zMonth.safeParse(month).success ? loadDrinks(db, owner, Number(month.slice(0, 4))).months.find((x) => x.month === month && x.way === way) : undefined
  if (!m?.amount) throw new AppError('Für diesen Monat ist nichts anzumelden.', undefined, 404)
  const kind = drinkWays[m.way]
  const litres = (n: number) => `${n.toLocaleString('de-DE', { maximumFractionDigits: 2 })} l`
  return {
    title: 'Zuckergetränkesteuer', name: `Zuckergetränkesteuer ${month}${m.way === 'warehouse' ? '' : ` ${kind.debtor}`}`,
    sections: [
      section('Steuerschuldner', ['Name', owner.name], ['Anschrift', addressOf(owner)], ['Telefon', owner.phone], ['Schuldet die Steuer als', `${kind.debtor} (${kind.law} ZuckergetränkeStG)`], ['Steuer entstanden in', monthName(month)]),
      ...m.bands.map((b) => section(`Zucker ${b.label} je 100 ml, ${b.law}`, ['Menge', litres(b.litres)], ['Steuersatz je Liter', b.cents], ['Steuer', b.amount])),
      section('Anmeldung', ['Steuer insgesamt', m.amount], ['Anmelden bis', m.declare ? formatDate(m.declare) : 'sofort'], ['Fällig am', m.due ? formatDate(m.due) : 'sofort'], ['Zuständig', 'Zolldirektion (früher Hauptzollamt)']),
    ],
  }
}
export const drinkNote = `Zum Eintippen in die Steueranmeldung beim Zoll. Das Gesetz verlangt den amtlichen Vordruck; er und die Verordnung nach § 23 ZuckergetränkeStG waren am ${formatDate(drinkLaw.checked)} noch nicht veröffentlicht. Die Reihenfolge der Felder kann deshalb abweichen.`

export const drinkApi = {
  drinks: client('steuern:read', { year: zYear }, (c, i) => loadDrinks(c.db, c.client, i.year)),
  saveDrink: client('steuern:write', { id: zId.optional(), month: zMonth, way: zWay, product: z.string().trim().max(120), sugar: z.number().min(0).max(100, 'Mehr als 100 g je 100 ml gibt es nicht'), litres: z.number().positive('Menge fehlt').max(1e10), bought: z.boolean().default(false) }, (c, { id, ...i }) => {
    const saved = saveDrink(c.db, c.client, { ...i, sugar: Math.round(i.sugar * 100) / 100, litres: Math.round(i.litres * 100) / 100, bought: Number(i.bought && i.way === 'warehouse') }, id)
    c.audit(id ? 'update' : 'create', 'drinkTaxRow', saved)
    return { id: saved }
  }),
  removeDrink: client('steuern:write', { id: zId }, (c, i) => {
    const row = rowOf(c.db, c.clientId, i.id)
    unlocked(c.db, c.clientId, row)
    c.db.remove('drinkTaxRows', row.id)
    settleDrinks(c.db, c.client, Number(row.month.slice(0, 4)))
    c.audit('delete', 'drinkTaxRow', row.id)
  }),
  saveDrinkFacts: client('steuern:write', { year: zYear, small: z.boolean(), produced: z.number().min(0).max(1e10).nullable().default(null), makerMonthly: z.boolean(), buyerMonthly: z.boolean() }, (c, i) => {
    const values = [Number(i.small), i.produced, Number(i.makerMonthly), Number(i.buyerMonthly)]
    c.db.run('INSERT INTO drinkTaxYears (clientId, year, small, produced, makerMonthly, buyerMonthly) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET small = excluded.small, produced = excluded.produced, makerMonthly = excluded.makerMonthly, buyerMonthly = excluded.buyerMonthly', [c.clientId, i.year, ...values])
    // It holds for the years after as well, until one of them says otherwise.
    for (const { year } of c.db.all<{ year: number }>('SELECT DISTINCT CAST(substr(month, 1, 4) AS INTEGER) AS year FROM drinkTaxRows WHERE clientId = ? AND year >= ?', [c.clientId, i.year])) settleDrinks(c.db, c.client, year)
    c.audit('update', 'drinkTaxYear', i.year)
  }),
  fileDrinks: client('steuern:commit', { month: zMonth, way: zWay, date: zDate }, (c, i) => {
    requireStaff(c.user)
    const year = Number(i.month.slice(0, 4))
    const m = loadDrinks(c.db, c.client, year).months.find((x) => x.month === i.month && x.way === i.way)
    if (!m?.amount) throw new AppError('Für diesen Monat ist nichts anzumelden.')
    unlocked(c.db, c.clientId, i)
    if (i.date > today() || i.date < `${i.month}-01`) throw new AppError('Bitte den Tag der Anmeldung prüfen.', 'date')
    c.db.insert('drinkTaxFiled', { clientId: c.clientId, month: i.month, way: i.way, filedOn: i.date, amount: m.amount })
    settleDrinks(c.db, c.client, year, { userId: c.user.id })
    c.audit('file', 'drinkTaxMonth', year, { month: i.month, way: i.way })
  }),
  withdrawDrinks: client('steuern:commit', { month: zMonth, way: zWay }, (c, i) => {
    requireStaff(c.user)
    c.db.run('DELETE FROM drinkTaxFiled WHERE clientId = ? AND month = ? AND way = ?', [c.clientId, i.month, i.way])
    const year = Number(i.month.slice(0, 4))
    settleDrinks(c.db, c.client, year, { again: true })
    c.audit('delete', 'drinkTaxMonth', year, { month: i.month, way: i.way })
  }),
}
