import { fillText, occurrences, type Rhythm, spread } from '../../../core/booking/schedule.ts'
import { addMonths, today } from '../../../core/dates.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { fiscalYearAt } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { entryPostings, getEntry, post } from '../ledger/service.ts'

/** The line without its date; text and document number may hold {Monat}, {Jahr}, {MM}, {Quartal}. */
export type LineTemplate = Omit<EntryInput, 'date' | 'origin' | 'reversal' | 'documentId'>

interface RecurringTable {
  id: number
  clientId: number
  kind: 'repeat' | 'accrual'
  name: string
  every: Rhythm
  day: number
  start: string
  end: string | null
  entry: string
  /** Accruals: cents per month. */
  amounts: string | null
  skipped: string
  paused: number
}
export interface Recurring extends Omit<RecurringTable, 'entry' | 'amounts' | 'skipped' | 'paused'> {
  entry: LineTemplate
  amounts: Record<string, number> | null
  skipped: string[]
  paused: boolean
  /** Months already booked, "YYYY-MM". */
  booked: string[]
}

const origin = (id: number, month: string) => `recurring:${id}:${month}`

export function recurringList(db: Db, clientId: number): Recurring[] {
  const booked = new Map<number, string[]>()
  for (const { origin } of db.all<{ origin: string }>("SELECT origin FROM entries WHERE clientId = ? AND origin >= 'recurring:' AND origin < 'recurring;' ORDER BY date", [clientId])) {
    const [, id, month] = origin.split(':') as [string, string, string]
    booked.set(Number(id), [...(booked.get(Number(id)) ?? []), month])
  }
  return readRows('Wiederkehrende Buchung', db.all<RecurringTable>('SELECT id, clientId, kind, name, every, day, start, "end", entry, amounts, skipped, paused FROM recurring WHERE clientId = ? ORDER BY name, id', [clientId]), (r) => ({
    ...r, entry: JSON.parse(r.entry), amounts: json(r.amounts, null), skipped: json(r.skipped, []), paused: Boolean(r.paused), booked: booked.get(r.id) ?? [],
  }))
}

export function getRecurring(db: Db, clientId: number, id: number): Recurring {
  const row = recurringList(db, clientId).find((r) => r.id === id)
  if (!row) throw new AppError('Diese wiederkehrende Buchung gibt es nicht.', undefined, 404)
  return row
}

export interface DueItem {
  id: number
  month: string
  name: string
  entry: EntryInput
  /** Why it cannot be booked now. */
  problem: string | null
}

/** Everything whose day has come and that is neither booked nor skipped. */
export function dueItems(db: Db, clientId: number, until: string): DueItem[] {
  const items = recurringList(db, clientId).filter((r) => !r.paused).flatMap((r) => {
    const done = new Set([...r.booked, ...r.skipped])
    return occurrences(r, until).filter((o) => !done.has(o.month)).map(({ month, date }): DueItem => {
      const year = fiscalYearAt(db, clientId, date)
      const { amount, text, doc1, ...rest } = r.entry
      return {
        id: r.id, month, name: r.name,
        entry: { ...rest, amount: r.amounts?.[month] ?? amount, text: text && fillText(text, month).slice(0, 60), doc1: doc1 && fillText(doc1, month).slice(0, 36), date, origin: origin(r.id, month) },
        problem: !year ? 'Für diesen Monat ist kein Wirtschaftsjahr angelegt.' : year.status === 'closed' ? `Das Wirtschaftsjahr ${year.name} ist abgeschlossen.` : null,
      }
    })
  })
  return items.sort((a, b) => a.entry.date.localeCompare(b.entry.date) || a.id - b.id)
}

/** Books the chosen items, or all that are due. */
export function bookDue(db: Db, clientId: number, until: string, chosen: { id: number; month: string }[] | null, userId: number | null): number[] {
  const wanted = chosen && new Set(chosen.map((i) => origin(i.id, i.month)))
  const items = dueItems(db, clientId, until).filter((i) => !i.problem && (!wanted || wanted.has(i.entry.origin!)))
  if (wanted && items.length < wanted.size) throw new AppError('Ein Teil davon ist inzwischen gebucht. Bitte die Liste neu laden.')
  return post(db, clientId, items.map((i) => i.entry), { origin: 'recurring', userId })
}

export interface RecurringInput {
  name: string
  every: Rhythm
  day: number
  start: string
  end: string | null
  paused: boolean
  entry: LineTemplate
}

export function saveRecurring(db: Db, clientId: number, input: RecurringInput, id?: number, userId: number | null = null): number {
  if (input.end && input.end < input.start) throw new AppError('Das Ende liegt vor dem Beginn.', 'end')
  const row = { name: input.name, every: input.every, day: input.day, start: input.start, end: input.end, paused: input.paused, entry: JSON.stringify(input.entry) }
  if (!id) return db.insert('recurring', { ...row, clientId, kind: 'repeat', createdAt: new Date().toISOString(), createdBy: userId })
  if (getRecurring(db, clientId, id).kind !== 'repeat') throw new AppError('Eine Abgrenzung lässt sich nur beenden, nicht ändern.')
  db.update('recurring', id, row)
  return id
}

export interface AccrualInput {
  name: string
  /** Net amount for the whole period, without VAT. */
  amount: number
  /** Expense or revenue account that gets the monthly share. */
  account: string
  /** Deferred item: 0980/1900 for expenses, 0990/3900 for revenue. */
  accrualAccount: string
  from: string
  to: string
  by: 'months' | 'days'
  cost1?: string | null
  doc1?: string | null
  /** The invoice sits on the expense account in full: move it to the deferred item first, on this day. */
  transferOn: string | null
}

/** § 250 HGB: one invoice for several months. Moves it to the deferred item and plans a share per month. */
export function saveAccrual(db: Db, client: Client, i: AccrualInput, userId: number | null = null): number {
  const chart = getChart(db, client)
  const target = chart.get(i.account)
  const deferred = chart.get(i.accrualAccount)
  if (!target || (target.kind !== 'expense' && target.kind !== 'revenue')) throw new AppError('Abgegrenzt wird ein Aufwands- oder Erlöskonto.', 'account')
  if (!deferred || (deferred.kind !== 'asset' && deferred.kind !== 'liability')) throw new AppError('Bitte ein Konto für die Rechnungsabgrenzung wählen.', 'accrualAccount')
  if (i.to < i.from) throw new AppError('Das Ende liegt vor dem Beginn.', 'to')
  if (i.to >= addMonths(i.from, 120)) throw new AppError('Der Zeitraum darf höchstens zehn Jahre lang sein.', 'to')
  const plan = spread(i.amount, i.from, i.to, i.by)
  if (plan.length < 2) throw new AppError('Der Zeitraum liegt in einem Monat. Da gibt es nichts abzugrenzen.', 'to')
  const expense = target.kind === 'expense'
  // The tax was booked with the invoice; key 40 keeps automatic accounts from doing it again.
  const line = { account: target.nr, contra: deferred.nr, taxKey: target.auto ? '40' : null, doc1: i.doc1 || null, cost1: i.cost1 || null }
  if (i.transferOn) post(db, client.id, [{ ...line, date: i.transferOn, amount: i.amount, side: expense ? 'H' : 'S', text: `Abgrenzung ${i.name}`.slice(0, 60) }], { origin: 'recurring', userId })
  return db.insert('recurring', {
    clientId: client.id, kind: 'accrual', name: i.name, every: 'month', day: 31, start: plan[0]!.month, end: plan.at(-1)!.month,
    entry: JSON.stringify({ ...line, amount: plan[0]!.amount, side: expense ? 'S' : 'H', text: `${i.name} {MM}/{Jahr}`.slice(0, 60) } satisfies LineTemplate),
    amounts: JSON.stringify(Object.fromEntries(plan.map((p) => [p.month, p.amount]))), createdAt: new Date().toISOString(), createdBy: userId,
  })
}

/** What an accrual of this entry would look like: net amount, account and deferred item. */
export function accrualFromEntry(db: Db, client: Client, entryId: number) {
  const chart = getChart(db, client)
  const entry = getEntry(db, client.id, entryId)
  const line = entryPostings(db, entryId).find((p) => ['expense', 'revenue'].includes(chart.get(p.account)?.kind ?? ''))
  if (!line) throw new AppError('Diese Buchung berührt kein Aufwands- oder Erlöskonto.')
  return { name: entry.text ?? '', amount: Math.abs(line.debit - line.credit), account: line.account, accrualAccount: deferredAccount(client, chart.get(line.account)!.kind === 'expense', chart.std), date: entry.date, doc1: entry.doc1, cost1: entry.cost1 }
}

export const deferredAccount = (client: Pick<Client, 'chart'>, expense: boolean, std: (nr: string) => string = (nr) => nr): string =>
  std(client.chart === 'skr03' ? (expense ? '0980' : '0990') : expense ? '1900' : '3900')

export const dueCount = (db: Db, clientId: number): number => dueItems(db, clientId, today()).length
