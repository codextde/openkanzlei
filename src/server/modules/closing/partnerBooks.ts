import { bookAccount, type BookAsset, type BookEntry, type BookKind, assetPlan, capitalNr, partnerBook, type PartnerBook } from '../../../core/closing/partnerBook.ts'
import { type CarTerms, carTermsAt, partnerCar } from '../../../core/closing/partnerCar.ts'
import type { CarResult } from '../../../core/closing/privateUse.ts'
import type { YearRow } from '../../../core/assets/depreciation.ts'
import { type Cents, sum } from '../../../core/money.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { calendarOf } from '../assets/store.ts'
import { type FiscalYear, fiscalYearAt, fiscalYears } from '../clients/index.ts'
import { legalGroup } from '../reports/data.ts'
import { isCarCost, paidMoves } from './eur/partnerParts.ts'
import { requireOpenYear } from './helpers/frame.ts'
import { fullName, type Shareholder, shareholders } from './shareholders.ts'

export interface PartnerEntry extends BookEntry {
  /** null: follows from an asset on the list. */
  id: number | null
  date: string
  text: string
  /** The partner's car these costs belong to. */
  carId?: number | null
}
interface AssetRow {
  id: number
  shareholderId: number
  kind: BookKind
  account: string
  name: string
  acquired: string
  cost: Cents
  months: number | null
  rate: number | null
  takenOn: string | null
  takenValue: Cents | null
  leftOn: string | null
  /** Private use of a car, by the year it holds from. */
  car: CarTerms[]
}
export interface PartnerAsset extends AssetRow {
  /** Terms and result of this year. */
  use: { terms: CarTerms; costs: Cents; result: CarResult } | null
  /** The fiscal year of the page. */
  year: Pick<YearRow, 'opening' | 'additions' | 'depreciation' | 'disposed' | 'closing'>
}
export interface PartnerYear extends PartnerBook {
  entries: PartnerEntry[]
  goods: PartnerAsset[]
}

export const hasPartnerBooks = (client: Client): boolean => legalGroup(client) === 'persges'
const termsOf = (a: AssetRow): BookAsset => ({ acquired: a.acquired, cost: a.cost, months: a.months, rate: a.rate, takeover: a.takenOn && a.takenValue !== null ? { date: a.takenOn, value: a.takenValue } : null, left: a.leftOn })

/** What an asset does in a year: it comes in, loses value, goes out. */
function assetEntries(a: AssetRow, y: YearRow | undefined, fy: FiscalYear): PartnerEntry[] {
  const list: PartnerEntry[] = []
  // A lower value stands on the other side.
  const add = (date: string, debit: string, credit: string, amount: Cents, text: string, opening = false) => {
    if (amount) list.push({ id: null, date, debit: amount > 0 ? debit : credit, credit: amount > 0 ? credit : debit, amount: Math.abs(amount), opening, text: `${text} ${a.name}` })
  }
  if (a.takenOn === fy.start && a.takenValue) add(fy.start, a.account, capitalNr, a.takenValue, 'Anfangsbestand', true)
  if (!a.takenOn && a.acquired >= fy.start && a.acquired <= fy.end) a.cost > 0 ? add(a.acquired, a.account, '2100', a.cost, 'Zugang') : add(a.acquired, a.account, '2200', a.cost, 'Zugang')
  if (!y) return list
  if (y.depreciation > 0) add(fy.end, '5000', a.account, y.depreciation, 'Abschreibung')
  if (y.depreciation < 0) add(fy.end, a.kind === 'special' ? '5000' : '4000', a.account, y.depreciation, 'Auflösung')
  if (y.disposed) add(a.leftOn ?? fy.end, a.kind === 'special' ? '2200' : y.disposed > 0 ? '5500' : '4000', a.account, y.disposed, 'Abgang')
  return list
}

/** The private use of the partner's cars as entries: income, and the ways to the business that cannot be deducted. */
function carUse(goods: Omit<PartnerAsset, 'use'>[], entries: PartnerEntry[], fy: FiscalYear): { uses: Map<number, PartnerAsset['use']>; entries: PartnerEntry[] } {
  const cars = goods.flatMap((g) => (g.kind === 'special' && carTermsAt(g.car, fy.start) ? [{ g, terms: carTermsAt(g.car, fy.start)! }] : []))
  const isCost = (nr: string) => bookAccount('special', nr)?.side === 'cost'
  const uses = new Map<number, PartnerAsset['use']>()
  const list: PartnerEntry[] = []
  for (const { g, terms } of cars) {
    // With one car the text is enough, with more the entry names it.
    const own = entries.filter((e) => e.id !== null && !e.opening && (e.carId ? e.carId === g.id : cars.length === 1 && isCarCost(e.text)))
    const other = sum(own.map((e) => (isCost(e.debit) ? e.amount : 0) - (isCost(e.credit) ? e.amount : 0)))
    const result = partnerCar(terms, { acquired: g.takenOn && g.takenOn > g.acquired ? g.takenOn : g.acquired, left: g.leftOn }, fy, { depreciation: g.year.depreciation, other })
    uses.set(g.id, { terms, costs: g.year.depreciation + other, result })
    const add = (credit: string, amount: Cents, text: string) => amount > 0 && list.push({ id: null, date: g.leftOn && g.leftOn < fy.end ? g.leftOn : fy.end, debit: '2200', credit, amount, opening: false, text: `${text} ${g.name}`, carId: g.id })
    add('4700', result.withdrawal, 'Private Nutzung')
    add('5600', result.commuteRefused, 'Wege zum Betrieb')
  }
  return { uses, entries: list }
}

/** A partner's book in a year; the years before run through, so that every year starts where the last one ended. */
export function partnerYear(db: Db, client: Client, fy: FiscalYear, shareholderId: number, kind: BookKind): PartnerYear {
  const calendar = calendarOf(db, client.id)
  const assets = db.all<Omit<AssetRow, 'car'> & { car: string | null }>('SELECT id, shareholderId, kind, account, name, acquired, cost, months, rate, takenOn, takenValue, leftOn, car FROM partnerAssets WHERE clientId = ? AND shareholderId = ? AND kind = ? ORDER BY account, acquired, id', [client.id, shareholderId, kind]).map((a) => ({ ...a, car: json<CarTerms[]>(a.car, []) }))
  const typed = db.all<Omit<PartnerEntry, 'opening'> & { fiscalYearId: number; opening: number }>('SELECT id, fiscalYearId, date, debit, credit, amount, opening, text, carId FROM partnerEntries WHERE clientId = ? AND shareholderId = ? AND kind = ? ORDER BY date, id', [client.id, shareholderId, kind])
  let book: PartnerYear | null = null
  for (const year of fiscalYears(db, client.id).filter((y) => y.start <= fy.start).sort((a, b) => a.start.localeCompare(b.start))) {
    const period = calendar.at(year.start)
    const rows = assets.filter((a) => a.acquired <= year.end && (!a.leftOn || a.leftOn >= year.start)).map((a) => ({ a, y: assetPlan(termsOf(a), calendar, period.year).find((r) => r.year === period.year) }))
    const booked: PartnerEntry[] = [...typed.filter((e) => e.fiscalYearId === year.id).map(({ fiscalYearId: _, ...e }) => ({ ...e, opening: Boolean(e.opening) })), ...rows.flatMap(({ a, y }) => assetEntries(a, y, year))]
    // Without a row the plan has ended: everything is written off.
    const none = { opening: 0, additions: 0, depreciation: 0, disposed: 0, closing: 0 }
    const goods = rows.map(({ a, y }) => ({ ...a, year: y ? { opening: y.opening, additions: y.additions, depreciation: y.depreciation, disposed: y.disposed, closing: y.closing } : none }))
    const cars = carUse(goods, booked, year)
    const entries = [...booked, ...cars.entries].sort((a, b) => Number(b.opening) - Number(a.opening) || a.date.localeCompare(b.date))
    book = { ...partnerBook(kind, book, entries), entries, goods: goods.map((g) => ({ ...g, use: cars.uses.get(g.id) ?? null })) }
  }
  return book!
}

export interface PartnerBooks {
  shareholder: Shareholder
  name: string
  special: PartnerYear
  supplement: PartnerYear
}
/** Both books of every partner; nothing for other legal forms. */
export const partnerBooks = (db: Db, client: Client, fy: FiscalYear): PartnerBooks[] =>
  hasPartnerBooks(client) ? shareholders(db, client.id, fy.end).map((shareholder) => ({ shareholder, name: fullName(shareholder), special: partnerYear(db, client, fy, shareholder.id, 'special'), supplement: partnerYear(db, client, fy, shareholder.id, 'supplement') })) : []
export const isEmpty = (y: PartnerYear): boolean => !y.entries.length && y.rows.every((r) => !r.end && !r.start)

type IncomeRows = Pick<PartnerYear, 'rows'>
/** Income and costs that count for tax, by account; only partners with entries. With cash accounting what was paid (§ 11 EStG). */
export function partnerIncome(db: Db, client: Client, fy: FiscalYear): { shareholder: Shareholder; special: IncomeRows; supplement: IncomeRows }[] {
  const cash = client.profitMethod === 'euer'
  const of = (kind: BookKind, y: PartnerYear): IncomeRows => {
    const moves = cash ? paidMoves(kind, y).moves : []
    return { rows: y.rows.filter((r) => r.side === 'income' || r.side === 'cost').map((r) => (cash ? { ...r, end: sum(moves.filter((m) => m.nr === r.nr).map((m) => m.amount)) } : r)) }
  }
  return partnerBooks(db, client, fy).filter((p) => !isEmpty(p.special) || !isEmpty(p.supplement)).map((p) => ({ shareholder: p.shareholder, special: of('special', p.special), supplement: of('supplement', p.supplement) }))
}

export interface PartnerEntryInput {
  shareholderId: number
  kind: BookKind
  date: string
  debit: string
  credit: string
  amount: Cents
  opening: boolean
  text: string
  carId?: number | null
}
function requirePartner(db: Db, client: Client, id: number): void {
  if (!hasPartnerBooks(client)) throw new AppError('Sonder- und Ergänzungsbilanzen gibt es nur bei Personengesellschaften.')
  if (!shareholders(db, client.id).some((s) => s.id === id)) throw new AppError('Diese Person gibt es nicht.')
}

export function savePartnerEntry(db: Db, client: Client, fy: FiscalYear, input: PartnerEntryInput, userId: number | null, id?: number): number {
  requireOpenYear(fy)
  requirePartner(db, client, input.shareholderId)
  const [debit, credit] = [bookAccount(input.kind, input.debit), bookAccount(input.kind, input.credit)]
  if (!debit || !credit) throw new AppError('Dieses Konto gibt es in der Bilanz nicht.', debit ? 'credit' : 'debit')
  const cash = client.profitMethod === 'euer'
  if (!cash && (debit.cash || credit.cash)) throw new AppError('Umsatzsteuer ist mit einer Bilanz kein Ertrag und kein Aufwand. Bitte auf Forderungen oder Schulden buchen.', debit.cash ? 'debit' : 'credit')
  if (input.carId && !db.value("SELECT 1 FROM partnerAssets WHERE id = ? AND clientId = ? AND shareholderId = ? AND kind = 'special'", [input.carId, client.id, input.shareholderId])) throw new AppError('Dieses Fahrzeug gibt es in der Sonderbilanz nicht.', 'carId')
  if (debit === credit) throw new AppError('Soll und Haben brauchen verschiedene Konten.', 'credit')
  if (input.date < fy.start || input.date > fy.end) throw new AppError(`Das Datum liegt nicht im Wirtschaftsjahr ${fy.name}.`, 'date')
  if (input.opening && [debit, credit].some((a) => a.side === 'income' || a.side === 'cost' || a.flow)) throw new AppError('Ein Anfangsbestand steht zwischen einem Bestandskonto und dem Kapital.')
  if (input.opening && fiscalYears(db, client.id).some((y) => y.start < fy.start)) throw new AppError('Anfangsbestände gibt es nur im ersten Jahr. Danach laufen die Bestände weiter.')
  const row = { ...input, carId: input.kind === 'special' ? (input.carId ?? null) : null, date: input.opening ? fy.start : input.date, fiscalYearId: fy.id, clientId: client.id }
  if (!id) return db.insert('partnerEntries', { ...row, createdAt: new Date().toISOString(), createdBy: userId })
  if (!db.value('SELECT id FROM partnerEntries WHERE id = ? AND clientId = ? AND fiscalYearId = ?', [id, client.id, fy.id])) throw new AppError('Diese Buchung gibt es nicht.')
  db.update('partnerEntries', id, row)
  return id
}
export function removePartnerEntry(db: Db, client: Client, fy: FiscalYear, id: number): void {
  requireOpenYear(fy)
  if (!db.run('DELETE FROM partnerEntries WHERE id = ? AND clientId = ? AND fiscalYearId = ?', [id, client.id, fy.id]).changes) throw new AppError('Diese Buchung gibt es nicht.')
}

/** `car`: terms from the saved year on, null when it is no car, undefined to leave them. */
export type PartnerAssetInput = Omit<AssetRow, 'id' | 'car'> & { car?: Omit<CarTerms, 'from'> | null }
/** The year an asset starts to count in the books kept here. */
const firstYear = (db: Db, client: Client, a: Pick<AssetRow, 'acquired' | 'takenOn'>) => fiscalYearAt(db, client.id, a.takenOn ?? a.acquired)

/** Years before the one that is saved keep their terms, so closed years do not move. */
function carList(old: CarTerms[], fy: FiscalYear, car: Omit<CarTerms, 'from'> | null): CarTerms[] {
  const later = old.filter((t) => t.from > fy.start)
  if (car?.logbook && car.listPrice <= 0) throw new AppError('Bitte den Listenpreis eintragen.', 'listPrice')
  if (car?.logbook && (car.logbook.total <= 0 || car.logbook.private + car.logbook.commute > car.logbook.total)) throw new AppError('Die Kilometer passen nicht zusammen.', 'logbook')
  const before = old.filter((t) => t.from < fy.start)
  const none = before.length ? { drive: 'normal' as const, listPrice: 0, commuteKm: 0, commuteDays: null, logbook: null } : null
  const now = car ?? none
  return [...before, ...(now ? [{ ...now, from: fy.start }] : []), ...later]
}

export function savePartnerAsset(db: Db, client: Client, fy: FiscalYear, { car, ...input }: PartnerAssetInput, id?: number): number {
  requirePartner(db, client, input.shareholderId)
  if (bookAccount(input.kind, input.account)?.side !== 'asset') throw new AppError('Bitte ein Konto der Aktivseite wählen.', 'account')
  if (!input.cost) throw new AppError('Bitte die Anschaffungskosten eintragen.', 'cost')
  if (input.kind === 'special' && input.cost < 0) throw new AppError('Anschaffungskosten können nicht negativ sein.', 'cost')
  if (input.months && input.rate) throw new AppError('Bitte Nutzungsdauer oder Satz angeben, nicht beides.', 'months')
  if (input.leftOn && input.leftOn < input.acquired) throw new AppError('Der Abgang liegt vor dem Zugang.', 'leftOn')
  const first = fiscalYears(db, client.id).at(-1)
  const old = id ? db.one<Omit<AssetRow, 'car'> & { car: string | null }>('SELECT * FROM partnerAssets WHERE id = ? AND clientId = ?', [id, client.id]) : null
  if (id && !old) throw new AppError('Dieses Wirtschaftsgut gibt es nicht.')
  if (first && input.acquired < first.start) {
    if (input.takenValue === null) throw new AppError(`Bitte den Buchwert am ${first.start.split('-').reverse().join('.')} eintragen. Dort beginnt die Rechnung.`, 'takenValue')
    input = { ...input, takenOn: first.start }
  } else input = { ...input, takenOn: null, takenValue: null }
  const start = firstYear(db, client, input)
  if (!start) throw new AppError('Für dieses Datum gibt es noch kein Wirtschaftsjahr.', 'acquired')
  const fixed = (['shareholderId', 'kind', 'account', 'acquired', 'cost', 'months', 'rate', 'takenOn', 'takenValue'] as const).some((k) => old && old[k] !== input[k])
  // What a closed year shows stays as it is.
  if (!old || fixed) for (const y of [start, old && firstYear(db, client, old)]) if (y) requireOpenYear(y)
  for (const day of [input.leftOn, old?.leftOn]) {
    const y = input.leftOn !== (old?.leftOn ?? null) && day ? fiscalYearAt(db, client.id, day) : null
    if (y) requireOpenYear(y)
  }
  const known = json<CarTerms[]>(old?.car, [])
  const terms = input.kind === 'special' && car !== undefined ? carList(known, fy, car) : known
  const row = { ...input, car: terms.length ? JSON.stringify(terms) : null }
  if (!id) return db.insert('partnerAssets', { ...row, clientId: client.id })
  db.update('partnerAssets', id, row)
  return id
}
export function removePartnerAsset(db: Db, client: Client, id: number): void {
  const old = db.one<Pick<AssetRow, 'acquired' | 'takenOn'>>('SELECT acquired, takenOn FROM partnerAssets WHERE id = ? AND clientId = ?', [id, client.id])
  if (!old) throw new AppError('Dieses Wirtschaftsgut gibt es nicht.')
  const start = firstYear(db, client, old)
  if (start) requireOpenYear(start)
  db.remove('partnerAssets', id)
}
