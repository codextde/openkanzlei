import { addDays, addMonths, formatDate, today, type IsoDate } from '../../../core/dates.ts'
import { eachDay } from '../../../core/hr/days.ts'
import { type AllowanceDay, allowances, expiredDays, kmRate, type TripDay } from '../../../core/hr/travel.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { formatEuro, round, sum } from '../../../core/money.ts'
import { standardWageType } from '../../../core/payroll/wagetypes.ts'
import { writeAudit } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { addPayments } from '../bank/service.ts'
import { fiscalYearAt } from '../clients/index.ts'
import { saveDocument } from '../files/service.ts'
import { getChart } from '../ledger/chart.ts'
import { post } from '../ledger/service.ts'
import { addMovement, isLocked } from '../payroll/service.ts'
import { tellEmployee, tellEmployer } from './absences.ts'
import { person, type Person, requireEmployed } from './people.ts'
import { tripPdf } from './tripPdf.ts'

/** What a receipt is for, and the wage type whose account it is posted to. */
export const expenseKinds = {
  hotel: { label: 'Übernachtung', wageType: '7020', rates: [7, 19] },
  train: { label: 'Bahn, Bus', wageType: '7011', rates: [7] },
  taxi: { label: 'Taxi', wageType: '7011', rates: [7] },
  flight: { label: 'Flug', wageType: '7011', rates: [0] },
  rental: { label: 'Mietwagen', wageType: '7011', rates: [19] },
  fuel: { label: 'Tanken', wageType: '7011', rates: [19] },
  parking: { label: 'Parken, Maut', wageType: '7030', rates: [19] },
  hospitality: { label: 'Bewirtung von Geschäftsfreunden', wageType: null, rates: [7, 19] },
  other: { label: 'Sonstige Reisekosten', wageType: '7030', rates: [19] },
} as const satisfies Record<string, { label: string; wageType: string | null; rates: number[] }>
export type ExpenseKind = keyof typeof expenseKinds

export interface Expense {
  id: number
  kind: ExpenseKind
  day: string
  text: string | null
  /** Cents in euros, with VAT. */
  amount: number
  /** German VAT on the receipt; the rest is without VAT. */
  rates: { rate: 7 | 19; gross: number }[]
  currency: string
  fxAmount: number | null
  fxRate: number | null
  abroad: boolean
  paidBy: 'employee' | 'company'
  documentId: number | null
  guests: string | null
  occasion: string | null
  place: string | null
  tip: number
}
export interface Trip {
  id: number
  employeeId: number
  purpose: string
  site: string | null
  start: string
  end: string
  overnight: boolean
  days: TripDay[]
  km: number
  vehicle: 'car' | 'other'
  route: string | null
  cost: string | null
  status: 'draft' | 'submitted' | 'approved' | 'rejected'
  total: number
  payout: 'payroll' | 'bank' | null
  payMonth: string | null
  documentId: number | null
  createdAt: string
  createdBy: number | null
  submittedAt: string | null
  decidedAt: string | null
  reason: string | null
}
interface TripRow extends Omit<Trip, 'days' | 'overnight'> {
  clientId: number
  days: string
  overnight: number
  result: string | null
}
const toTrip = ({ clientId: _, result: __, ...row }: TripRow): Trip => ({ ...row, overnight: Boolean(row.overnight), days: readRow('Reise', row, (r) => json<TripDay[]>(r.days, [])) })

export const listTrips = (db: Db, clientId: number, q: { employeeId?: number; from?: string; to?: string; status?: Trip['status'][] } = {}): Trip[] =>
  readRows('Reise', db.all<TripRow>(
      `SELECT * FROM hrTrips WHERE clientId = $clientId AND ($employeeId IS NULL OR employeeId = $employeeId) AND ($from IS NULL OR substr("end", 1, 10) >= $from) AND ($to IS NULL OR substr(start, 1, 10) <= $to)
       AND ($status IS NULL OR status IN (SELECT value FROM json_each($status))) ORDER BY start DESC, id DESC`,
      { clientId, employeeId: q.employeeId, from: q.from, to: q.to, status: q.status ? JSON.stringify(q.status) : null },
    ), toTrip)
export function getTrip(db: Db, clientId: number, id: number, employeeId?: number): Trip {
  const row = db.one<TripRow>('SELECT * FROM hrTrips WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row || (employeeId !== undefined && row.employeeId !== employeeId)) throw new AppError('Diese Reise gibt es nicht.', undefined, 404)
  return toTrip(row)
}
export const listExpenses = (db: Db, tripId: number): Expense[] =>
  readRows('Reisebeleg', db.all<Omit<Expense, 'rates' | 'abroad'> & { rates: string; abroad: number }>('SELECT id, kind, day, text, amount, rates, currency, fxAmount, fxRate, abroad, paidBy, documentId, guests, occasion, place, tip FROM hrExpenses WHERE tripId = ? ORDER BY day, id', [tripId]), (e) => ({ ...e, rates: json(e.rates, []), abroad: Boolean(e.abroad) }))

export interface TripResult {
  days: AllowanceDay[]
  meals: number
  nights: number
  km: number
  kmRate: number
  /** Receipts the employee paid. */
  receipts: number
  /** Receipts paid by the company card; no refund. */
  companyPaid: number
  total: number
  /** What the employer should look at. */
  notes: string[]
}
/** Everything the trip is worth, from the rates of its days. */
export function tripResult(db: Db, clientId: number, trip: Trip, expenses = listExpenses(db, trip.id)): TripResult {
  // Three months at the same place count over all trips to it.
  const visits = trip.site
    ? listTrips(db, clientId, { employeeId: trip.employeeId }).filter((t) => t.site?.toLowerCase() === trip.site!.toLowerCase() && t.status !== 'rejected' && t.start <= trip.start).flatMap((t) => [...eachDay(t.start.slice(0, 10), t.end.slice(0, 10))])
    : []
  const expired = expiredDays(visits)
  const days = allowances({ ...trip, expired })
  const rate = kmRate(trip.start.slice(0, 10), trip.vehicle)
  const own = expenses.filter((e) => e.paidBy === 'employee')
  const meals = sum(days.map((d) => d.amount))
  const nights = sum(days.map((d) => d.nightAmount))
  const receipts = sum(own.map((e) => e.amount))
  const notes: string[] = []
  if (days.some((d) => d.note === 'Dreimonatsfrist abgelaufen')) notes.push('Länger als drei Monate am selben Einsatzort: dafür gibt es keine steuerfreie Verpflegungspauschale mehr.')
  if (expenses.some((e) => !e.documentId)) notes.push('Zu mindestens einer Ausgabe fehlt der Beleg.')
  if (days.some((d) => d.night === 'receipt' && d.date < trip.end.slice(0, 10)) && trip.overnight && trip.end.slice(0, 10) > trip.start.slice(0, 10) && !expenses.some((e) => e.kind === 'hotel')) notes.push('Für die Übernachtung liegt keine Rechnung vor.')
  if (expenses.some((e) => e.kind === 'hotel' && e.rates.some((r) => r.rate === 19)) && !days.some((d) => d.breakfast)) notes.push('Auf der Hotelrechnung steht ein Anteil mit 19 %. War das Frühstück dabei, muss es bei der Verpflegung abgezogen werden.')
  return { days, meals, nights, km: trip.km * rate, kmRate: rate, receipts, companyPaid: sum(expenses.filter((e) => e.paidBy === 'company').map((e) => e.amount)), total: meals + nights + trip.km * rate + receipts, notes }
}

export interface TripInput {
  purpose: string
  site?: string | null
  start: string
  end: string
  overnight: boolean
  days: TripDay[]
  km: number
  vehicle: 'car' | 'other'
  route?: string | null
  cost?: string | null
}
const editable = (t: Trip) => t.status === 'draft' || t.status === 'rejected'

export function saveTrip(db: Db, p: Person, input: TripInput, o: { id?: number; userId: number | null }): number {
  if (input.end <= input.start) throw new AppError('Die Rückkehr liegt vor der Abreise.', 'end')
  const [from, to] = [input.start.slice(0, 10), input.end.slice(0, 10)]
  if (from < p.e.start || (p.e.end && to > p.e.end)) throw new AppError('Die Reise liegt außerhalb des Arbeitsverhältnisses.', 'start')
  if (addDays(from, 366) < to) throw new AppError('Bitte höchstens ein Jahr je Reise eintragen.', 'end')
  if (input.km > 0 && !input.route?.trim()) throw new AppError('Bitte die Strecke angeben, zum Beispiel „Schwäbisch Hall – Stuttgart und zurück“.', 'route')
  // One line per day of the trip; what is missing takes the country of the day before.
  const known = new Map(input.days.map((d) => [d.date, d]))
  const days: TripDay[] = []
  for (const date of eachDay(from, to)) days.push(known.get(date) ?? { date, country: days.at(-1)?.country ?? input.days[0]?.country ?? 'Deutschland', place: days.at(-1)?.place, night: date < to ? 'receipt' : undefined })
  const overlap = listTrips(db, p.client.id, { employeeId: p.e.id, from, to }).find((t) => t.id !== o.id && t.status !== 'rejected' && t.start < input.end && t.end > input.start)
  if (overlap) throw new AppError(`In dieser Zeit ist schon die Reise „${overlap.purpose}“ eingetragen.`, 'start')
  const row = { purpose: input.purpose, site: input.site?.trim() || null, start: input.start, end: input.end, overnight: input.overnight, days: JSON.stringify(days), km: input.km, vehicle: input.vehicle, route: input.route, cost: input.cost }
  if (o.id) {
    if (!editable(getTrip(db, p.client.id, o.id, p.e.id))) throw new AppError('Diese Reise ist schon eingereicht.')
    db.update('hrTrips', o.id, { ...row, status: 'draft' })
  } else o.id = db.insert('hrTrips', { ...row, clientId: p.client.id, employeeId: p.e.id, createdAt: new Date().toISOString(), createdBy: o.userId })
  updateTotal(db, p.client.id, o.id)
  return o.id
}
const updateTotal = (db: Db, clientId: number, id: number) => void db.update('hrTrips', id, { total: tripResult(db, clientId, getTrip(db, clientId, id)).total })

export type ExpenseInput = Omit<Expense, 'id' | 'fxRate' | 'amount'> & { amount: number }
export function saveExpense(db: Db, p: Person, tripId: number, e: ExpenseInput, id?: number): number {
  const trip = getTrip(db, p.client.id, tripId, p.e.id)
  if (!editable(trip)) throw new AppError('Diese Reise ist schon eingereicht.')
  if (e.amount <= 0) throw new AppError('Bitte den Betrag eingeben.', 'amount')
  if (sum(e.rates.map((r) => r.gross)) > e.amount) throw new AppError('Die Beträge mit Umsatzsteuer sind höher als der Rechnungsbetrag.', 'amount')
  if (e.kind === 'hospitality' && (!e.guests?.trim() || !e.occasion?.trim() || !e.place?.trim())) throw new AppError('Für eine Bewirtung verlangt das Finanzamt Ort, Anlass und alle Teilnehmer (§ 4 Abs. 5 Nr. 2 EStG).', !e.guests?.trim() ? 'guests' : !e.occasion?.trim() ? 'occasion' : 'place')
  const row = {
    kind: e.kind, day: e.day, text: e.text, amount: e.amount, rates: JSON.stringify(e.abroad ? [] : e.rates.filter((r) => r.gross > 0)), currency: e.currency, fxAmount: e.fxAmount, fxRate: e.fxAmount ? round(e.fxAmount / e.amount, 6) : null,
    abroad: e.abroad, paidBy: e.paidBy, documentId: e.documentId, guests: e.guests, occasion: e.occasion, place: e.place, tip: e.tip,
  }
  if (id) {
    if (!db.value('SELECT id FROM hrExpenses WHERE id = ? AND tripId = ?', [id, tripId])) throw new AppError('Diesen Beleg gibt es nicht.', undefined, 404)
    db.update('hrExpenses', id, row)
  } else id = db.insert('hrExpenses', { ...row, clientId: p.client.id, tripId })
  updateTotal(db, p.client.id, tripId)
  return id
}
export function removeExpense(db: Db, p: Person, tripId: number, id: number): void {
  if (!editable(getTrip(db, p.client.id, tripId, p.e.id))) throw new AppError('Diese Reise ist schon eingereicht.')
  db.run('DELETE FROM hrExpenses WHERE id = ? AND tripId = ?', [id, tripId])
  updateTotal(db, p.client.id, tripId)
}
export function removeTrip(db: Db, p: Person, id: number): void {
  if (!editable(getTrip(db, p.client.id, id, p.e.id))) throw new AppError('Diese Reise ist schon eingereicht.')
  db.remove('hrTrips', id)
}

export function submitTrip(db: Db, p: Person, id: number, userId: number | null): void {
  db.tx(() => {
    requireEmployed(p)
    const trip = getTrip(db, p.client.id, id, p.e.id)
    if (!editable(trip)) throw new AppError('Diese Reise ist schon eingereicht.')
    if (trip.start.slice(0, 10) > today()) throw new AppError('Diese Reise hat noch nicht begonnen.')
    const { total, companyPaid } = tripResult(db, p.client.id, trip)
    if (total === 0 && companyPaid === 0) throw new AppError('Für diese Reise gibt es nichts zu erstatten: keine Pauschale, keine Kilometer, keine Belege.')
    db.update('hrTrips', id, { status: 'submitted', submittedAt: new Date().toISOString(), total, reason: null })
    tellEmployer(db, p.client.id, `${p.name} reicht Reisekosten ein: ${trip.purpose}, ${formatEuro(total)}`, '/reisekosten', userId)
  })
}
export function withdrawTrip(db: Db, p: Person, id: number): void {
  if (getTrip(db, p.client.id, id, p.e.id).status !== 'submitted') throw new AppError('Diese Reise lässt sich nicht mehr zurückholen.')
  db.update('hrTrips', id, { status: 'draft' })
}

/** Input tax only for businesses that may deduct it. */
const deducts = (client: Client) => client.vatMethod !== 'none' && client.vatPeriod !== 'none'
const taxKeys = { 7: '8', 19: '9' } as const

/** The bookings of a trip. Through payroll only the receipts are posted here: the allowances come with the wage types. */
export function tripEntries(db: Db, client: Client, name: string, trip: Trip, expenses: Expense[], result: TripResult, payout: 'payroll' | 'bank'): EntryInput[] {
  const { std } = getChart(db, client)
  const account = (nr: string) => std(standardWageType(nr).accounts[client.chart])
  const owed = payout === 'payroll' ? account('7060') : account('8900')
  const end = trip.end.slice(0, 10)
  const date = fiscalYearAt(db, client.id, end)?.status === 'open' ? end : today()
  const base = { date, side: 'S' as const, doc1: `RK${trip.id}`, cost1: trip.cost, origin: `trip:${trip.id}` }
  const entries: EntryInput[] = []
  const short = `Reise ${name}`
  if (payout === 'bank') {
    if (result.meals) entries.push({ ...base, amount: result.meals, account: account('7000'), contra: owed, text: `${short} Verpflegung`.slice(0, 60) })
    if (result.nights) entries.push({ ...base, amount: result.nights, account: account('7020'), contra: owed, text: `${short} Übernachtung pauschal`.slice(0, 60) })
    if (result.km) entries.push({ ...base, amount: result.km, account: account('7010'), contra: owed, text: `${short} ${trip.km} km`.slice(0, 60) })
  }
  const hospitality = std(client.chart === 'skr03' ? '4650' : '6640')
  for (const e of expenses.filter((x) => x.paidBy === 'employee')) {
    const type = expenseKinds[e.kind].wageType
    const target = type ? account(type) : hospitality
    const text = `${expenseKinds[e.kind].label} ${e.text ?? name}`.slice(0, 60)
    const line = (amount: number, taxKey?: string) => ({ ...base, amount, account: target, contra: owed, text, documentId: e.documentId, taxKey })
    const taxed = deducts(client) && !e.abroad ? e.rates : []
    for (const r of taxed) entries.push(line(r.gross, taxKeys[r.rate]))
    const rest = e.amount - sum(taxed.map((r) => r.gross))
    if (rest) entries.push(line(rest))
  }
  return entries
}

/** Approves, posts and pays: with the next pay run or as a transfer in the payment list. */
export async function approveTrip(db: Db, client: Client, id: number, o: { payout: 'payroll' | 'bank'; payMonth: string; userId: number | null }): Promise<TripResult> {
  const trip = getTrip(db, client.id, id)
  if (trip.status !== 'submitted') throw new AppError('Diese Reise wartet nicht auf eine Entscheidung.')
  const p = person(db, client, trip.employeeId)
  if (o.payout === 'bank' && !p.e.iban) throw new AppError('Für diesen Mitarbeiter ist keine Bankverbindung hinterlegt.', 'payout')
  if (o.payout === 'payroll' && isLocked(db, client.id, o.payMonth)) throw new AppError('Dieser Monat ist schon abgerechnet. Bitte einen späteren wählen.', 'payMonth')
  const expenses = listExpenses(db, id)
  const result = tripResult(db, client.id, trip, expenses)
  const bytes = await tripPdf(db, p, { ...trip, status: 'approved', payout: o.payout, payMonth: o.payMonth, decidedAt: new Date().toISOString() }, expenses, result)
  db.tx(() => {
    if (getTrip(db, client.id, id).status !== 'submitted') throw new AppError('Darüber ist schon entschieden.')
    const entries = tripEntries(db, client, p.name, trip, expenses, result, o.payout)
    if (entries.length) post(db, client.id, entries, { userId: o.userId, origin: 'payroll', batchName: `Reisekosten ${trip.end.slice(5, 7)}/${trip.end.slice(0, 4)}` })
    if (o.payout === 'payroll') {
      const move = (nr: string, amount: number, quantity: number | null) => amount && addMovement(db, client.id, { employeeId: p.e.id, month: o.payMonth, nr, amount, quantity, cost: trip.cost, text: `${trip.purpose} ${formatDate(trip.start.slice(0, 10))}`.slice(0, 80), source: 'travel', ref: `trip:${id}:${nr}`, userId: o.userId })
      move('7000', result.meals, result.days.filter((d) => d.amount > 0).length)
      move('7010', result.km, trip.km)
      move('7020', result.nights, null)
      move('7060', result.receipts, null)
    } else if (result.total) addPayments(db, client.id, [{ kind: 'transfer', purpose: 'other', name: p.e.accountHolder ?? p.name, iban: p.e.iban!, bic: p.e.bic, amount: result.total, text: `Reisekosten ${trip.purpose}`.slice(0, 140), date: today(), ref: `trip:${id}` }], o.userId)
    const documentId = saveDocument(db, { clientId: client.id, name: `Reisekosten ${trip.start.slice(0, 10)} ${p.name}.pdf`, title: `Reisekosten ${trip.purpose}`, mime: 'application/pdf', bytes, kind: 'payroll', status: 'booked', date: trip.end.slice(0, 10), amount: result.total, source: 'hr', userId: o.userId })
    db.update('hrTrips', id, { status: 'approved', payout: o.payout, payMonth: o.payout === 'payroll' ? o.payMonth : null, total: result.total, result: JSON.stringify(result), documentId, decidedAt: new Date().toISOString(), decidedBy: o.userId })
    writeAudit(db, o.userId, client.id, 'approve', 'trip', id, { total: result.total, payout: o.payout })
    tellEmployee(db, p, `Reisekosten „${trip.purpose}“ sind genehmigt: ${formatEuro(result.total)}`, '/reisen')
  })
  return result
}
export function rejectTrip(db: Db, client: Client, id: number, reason: string, userId: number): void {
  db.tx(() => {
    const trip = getTrip(db, client.id, id)
    if (trip.status !== 'submitted') throw new AppError('Diese Reise wartet nicht auf eine Entscheidung.')
    if (!reason.trim()) throw new AppError('Bitte einen Grund nennen, der Mitarbeiter liest ihn.', 'reason')
    db.update('hrTrips', id, { status: 'rejected', reason, decidedAt: new Date().toISOString(), decidedBy: userId })
    writeAudit(db, userId, client.id, 'reject', 'trip', id, { reason })
    tellEmployee(db, person(db, client, trip.employeeId), `Reisekosten „${trip.purpose}“ sind zurückgegeben`, '/reisen', reason)
  })
}
/** The approved result as it was then, otherwise calculated now. */
export function shownResult(db: Db, clientId: number, trip: Trip): TripResult {
  const stored = db.value<string>('SELECT result FROM hrTrips WHERE id = ?', [trip.id])
  return stored && trip.status === 'approved' ? readRow('Reise', { ...trip, stored }, (r) => JSON.parse(r.stored) as TripResult) : tripResult(db, clientId, trip)
}
/** Month a trip is paid with by default: the first one that is not closed. */
export function nextPayMonth(db: Db, clientId: number, from: IsoDate = today()): string {
  let month = from.slice(0, 7)
  while (isLocked(db, clientId, month)) month = addMonths(`${month}-01`, 1).slice(0, 7)
  return month
}
