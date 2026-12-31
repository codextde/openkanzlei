import { z } from 'zod'
import { formatDate, year } from '../../../core/dates.ts'
import { isA, type Side, under } from '../../../core/public/accounts.ts'
import { type StateProfile, states } from '../../../core/public/state.ts'
import { deemedDelivery, type Place } from '../../../core/tax/deadlines.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, type ClientCtx, type Permission, withOlderDays } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { clientSetting, type FiscalYear, fiscalYearAt, saveClientSetting } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import type { Partner } from '../ledger/service.ts'
import { ownProfile, ownState } from './frames.ts'

const text = z.string().catch('')
const amount = z.number().nullable().catch(null)
/** Settings travel with the export of a client, so what does not fit counts as not set. */
const zConfig = z.object({
  state: z.string().nullable().catch(null),
  /** What happens to an entry without funds. */
  fundsCheck: z.enum(['block', 'warn']).catch('block'),
  /** Text below every notice; empty takes the one of the state. */
  remedy: text,
  /** Where objections go. */
  office: text,
  /** Named in reminders, § 19 VwVG NRW. */
  enforcement: text,
  /** For the direct debits and as sender. */
  mayor: text,
  treasurer: text,
  /** Consent of the council from this amount on; null takes the one of the state. */
  materiality: amount,
  /** Own reminder fee where the rule of the state is not in the program. */
  reminderFee: amount,
  /** Law a seizure rests on, where the program does not carry the one of the state. */
  enforcementLaw: text,
  /** The same for asset disclosure, sale of goods, the land register and the arrest. */
  disclosureLaw: text,
  saleLaw: text,
  landLaw: text,
  arrestLaw: text,
  /** Text below a seizure; empty: the letter has none and the debtor a year to object, § 58 Abs. 2 VwGO. */
  enforcementRemedy: text,
  /** Own amounts where the cost rules of the state are not in the program. */
  seizureFee: amount,
  disclosureFee: amount,
  travelFee: amount,
  /** The declaration under § 27 Abs. 22 UStG holds: VAT by the law before § 2b. */
  oldVat: z.boolean().catch(false),
  /** Set once the municipality files VAT returns; the finance accounts it chose, and the product that bears what belongs to none. */
  vat: z.object({ product: z.string(), received: z.string(), refunded: z.string(), paid: z.string(), remitted: z.string() }).nullable().catch(null),
})
export type Config = z.output<typeof zConfig>

/** JSON of a row that may come from the file of another firm. What the form would not take counts as missing; text that is no JSON is named on a page and stops what is written. */
export function stored<S extends z.ZodType>(schema: S, value: unknown, fallback: z.output<S>): z.output<S> {
  if (value === null || value === undefined || value === '') return fallback
  const [row] = readRows('Angaben zu einem Vorgang', [{ value: String(value) }], (r) => ({ data: JSON.parse(r.value) as unknown }))
  const read = row && withOlderDays(() => schema.safeParse(row.data))
  return read?.success ? read.data : fallback
}

export const isPublic = (c: Pick<Client, 'legalForm'>): boolean => c.legalForm === 'kommune'
export const configOf = (c: Client): Config => zConfig.parse(clientSetting(c, 'public', {}))
export const saveConfig = (db: Db, clientId: number, config: Config): void => saveClientSetting(db, clientId, 'public', config)
export function profileOf(db: Db, c: Client): StateProfile | null {
  if (!isPublic(c)) return null
  const { state } = configOf(c)
  return state === ownState ? ownProfile(db, c.id) : (states[state ?? ''] ?? null)
}

/** The books of one municipality. Everything below works on it. */
export interface Books {
  db: Db
  client: Client
  clientId: number
  profile: StateProfile
  config: Config
  userId: number | null
}
export function booksOf(db: Db, c: Client, userId: number | null = null): Books {
  if (!isPublic(c)) throw new AppError('Dieser Bereich gehört zu Mandanten mit der Rechtsform „Kommune, öffentliche Körperschaft“.')
  const profile = profileOf(db, c)
  if (!profile) throw new AppError('Bitte richten Sie zuerst unter Kommunal, Übersicht den Kontenrahmen des Landes ein.')
  return { db, client: c, clientId: c.id, profile, config: configOf(c), userId }
}

/** A procedure of a municipality that is set up. */
type BodyCtx = ClientCtx & Books & { userId: number }
export const body = <S extends z.ZodRawShape, O>(permission: Permission, shape: S, run: (c: BodyCtx, i: z.output<z.ZodObject<S>>) => O | Promise<O>) =>
  client(permission, shape, (c, i): O | Promise<O> => run({ ...c, ...booksOf(c.db, c.client, c.user.id), userId: c.user.id }, i))

export interface Product {
  id: number
  nr: string
  name: string
  area: string
  group: string
  responsible: string | null
  goal: string | null
  active: number
}
export const products = (b: Books): Product[] => b.db.all<Product>('SELECT * FROM publicProducts WHERE clientId = ? ORDER BY nr', [b.clientId])
export function requireProduct(b: Books, nr: string, field = 'product'): Product {
  const row = b.db.one<Product>('SELECT * FROM publicProducts WHERE clientId = ? AND nr = ?', [b.clientId, nr])
  if (!row) throw new AppError(nr ? `Das Produkt ${nr} gibt es nicht.` : 'Bitte ein Produkt wählen.', field)
  return row
}
export interface Measure {
  id: number
  nr: string
  name: string
  product: string
  start: number | null
  end: number | null
  total: number
  note: string | null
}
export const measures = (b: Books): Measure[] => b.db.all<Measure>('SELECT * FROM publicMeasures WHERE clientId = ? ORDER BY nr', [b.clientId])
export function requireMeasure(b: Books, nr: string): void {
  if (nr && !b.db.value('SELECT 1 FROM publicMeasures WHERE clientId = ? AND nr = ?', [b.clientId, nr])) throw new AppError(`Die Maßnahme ${nr} gibt es nicht.`, 'measure')
}

export function requireAccount(b: Books, nr: string, sides: Side[], field = 'account'): string {
  const account = getChart(b.db, b.client).get(nr)
  if (!account || !sides.some((s) => isA(b.profile, s, account.nr))) throw new AppError(`Das Konto ${nr || '(leer)'} passt hier nicht. Möglich sind Konten, die mit ${[...new Set(sides.flatMap((s) => b.profile.classes[s]))].join(', ')} beginnen.`, field)
  return account.nr
}
/** An account the asset register keeps. */
export function requireFixed(b: Books, nr: string): string {
  const account = getChart(b.db, b.client).get(nr)
  if (!account || !under(b.profile.register, account.nr)) throw new AppError(`Das Konto ${nr || '(leer)'} gehört nicht zu den Anlagen. Möglich sind Konten, die mit ${b.profile.register.join(', ')} beginnen.`, 'account')
  return account.nr
}
/** Condition for a query: the column begins like one of these account numbers. They come from the rules of the state, never from outside. */
export const begins = (column: string, starts: string[]): string => `(${starts.map((s) => `${column} LIKE '${s}%'`).join(' OR ')})`
export const accountName = (b: Books, nr: string): string => getChart(b.db, b.client).get(nr)?.name ?? nr
export const hasAccount = (b: Books) => (nr: string): boolean => Boolean(getChart(b.db, b.client).get(nr))
/** Bank accounts and cash. */
export const liquid = (b: Books): { nr: string; name: string }[] => getChart(b.db, b.client).all().filter((a) => under(b.profile.liquid, a.nr)).map((a) => ({ nr: a.nr, name: a.name }))
export function requireLiquid(b: Books, nr: string): string {
  if (!liquid(b).some((a) => a.nr === nr)) throw new AppError(`Bitte ein Bankkonto oder die Barkasse wählen (Konten ${b.profile.liquid.join(', ')}).`, 'account')
  return nr
}

export function requirePartner(b: Books, id: number): Partner {
  const row = b.db.one<Partner>('SELECT * FROM partners WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!row) throw new AppError('Diese Person gibt es hier nicht.', 'partnerId')
  return row
}

export function yearOf(b: Books, date: string): FiscalYear {
  const fy = fiscalYearAt(b.db, b.clientId, date)
  if (!fy) throw new AppError(`Für den ${formatDate(date)} ist kein Haushaltsjahr angelegt. Neue Jahre legen Sie unter Stammdaten an.`, 'date')
  return fy
}
export const yearNumber = (fy: Pick<FiscalYear, 'start'>): number => year(fy.start)
export const fiscalYearOf = (b: Books, number: number): FiscalYear | null => fiscalYearAt(b.db, b.clientId, `${number}-07-01`)

export type OfficerRole = 'order' | 'cash'
export interface Officer {
  userId: number
  name: string
  role: OfficerRole
  payLimit: number | null
}
export const officers = (b: Books): Officer[] => b.db.all<Officer>('SELECT o.userId, u.name, o.role, o.payLimit FROM publicOfficers o JOIN users u ON u.id = o.userId WHERE o.clientId = ? ORDER BY o.role, u.name', [b.clientId])
/** Orders and cash are in different hands: one person holds one of the two roles. */
export function requireOfficer(b: Books, role: OfficerRole, amount = 0): void {
  const mine = b.db.one<Officer>('SELECT * FROM publicOfficers WHERE clientId = ? AND userId = ?', [b.clientId, b.userId])
  if (mine?.role !== role) throw new AppError(`${role === 'cash' ? 'Das darf nur die Gemeindekasse' : 'Dafür brauchen Sie die Anordnungsbefugnis'}. Zuständigkeiten vergeben Sie unter Kommunal, Übersicht (${b.profile.texts.separationLaw}).`, undefined, 403)
  if (mine.payLimit !== null && amount > mine.payLimit) throw new AppError('Der Betrag liegt über Ihrer Anordnungsbefugnis. Bitte lassen Sie jemanden mit höherer Grenze anordnen.', undefined, 403)
}
export const nameOf = (db: Db, userId: number | null): string => (userId ? (db.value<string>('SELECT name FROM users WHERE id = ?', [userId]) ?? '') : '')

/** Weekends and holidays count by the state. */
export const placeOfClient = (c: Client): Place => c.state as Place
/** Day a notice by post reaches its reader, § 122 Abs. 2 AO. */
export const effectiveDay = (b: Books, date: string): string => deemedDelivery(date, 'post', placeOfClient(b.client))

/** Next number inside one municipality. */
export const nextNumber = (b: Books, table: 'publicOrders' | 'publicReservations' | 'publicSeizures' | 'publicErrands' | 'publicRequests' | 'publicDisclosures' | 'publicSales' | 'publicMortgages' | 'publicArrests' | 'publicLandCases'): number => (b.db.value<number>(`SELECT MAX(nr) FROM ${table} WHERE clientId = ?`, [b.clientId]) ?? 0) + 1

/** Towns take an article in a sentence: "die Gemeinde Auenrode". Other names stay as they are. */
export const named = (name: string, article: 'die' | 'der'): string => (/^\S*(gemeinde|stadt)\s/i.test(name) ? `${article} ${name}` : name)
