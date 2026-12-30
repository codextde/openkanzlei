import type { Posting } from '../../../core/ledger/types.ts'
import { allocate } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'
import { deleteEntry, entryPostings, type EntryRow, onPosted, onRemoved } from '../ledger/service.ts'

/** Deletes entries of the register. Locked ones stay, with a reason. */
export function dropEntries(db: Db, clientId: number, ids: number[], userId: number | null): void {
  const rows = ids.length ? db.all<{ id: number; journalNo: number | null }>(`SELECT id, journalNo FROM entries WHERE clientId = ? AND id IN (${ids.map(() => '?').join(',')})`, [clientId, ...ids]) : []
  if (rows.some((r) => r.journalNo !== null)) throw new AppError('Die Buchungen sind festgeschrieben und lassen sich nicht mehr löschen.')
  for (const { id } of rows) deleteEntry(db, clientId, id, userId)
}

interface Links {
  entryId: number
  createdAt: string
  sources: Record<string, string | number | null>[]
  bookings: Record<string, string | number | null>[]
}
/** Links of the entry removed last, so that a change of an entry (remove, then post again) keeps them. */
const removedLinks = new WeakMap<Db, Links>()

const onAccount = (postings: Posting[], account: string) => postings.filter((p) => p.account === account).reduce((n, p) => n + p.debit - p.credit, 0)

function restore(db: Db, entry: EntryRow, postings: Posting[], links: Links): void {
  for (const { id: _, ...source } of links.sources) {
    const now = onAccount(postings, String(source.account))
    if (now) db.insert('assetSources', { ...source, amount: Math.sign(now) * Math.min(Math.abs(now), Math.abs(Number(source.amount))) })
  }
  const old = links.bookings.map((b) => Number(b.amount))
  const before = old.reduce((n, x) => n + x, 0)
  const parts = allocate(before < 0 ? -entry.amount : entry.amount, old)
  links.bookings.forEach(({ id: _, ...b }, i) => db.insert('assetBookings', { ...b, amount: parts[i]! }))
}

/** Keeps the links between ledger and register right when somebody changes or deletes an entry. */
export function followLedger(): void {
  onRemoved((db, { entry }) => {
    const sources = db.all<Links['sources'][number]>('SELECT * FROM assetSources WHERE clientId = ? AND entryId = ?', [entry.clientId, entry.id])
    const bookings = db.all<Links['bookings'][number]>('SELECT * FROM assetBookings WHERE clientId = ? AND entryId = ?', [entry.clientId, entry.id])
    if (!sources.length && !bookings.length) return
    db.run('DELETE FROM assetSources WHERE clientId = ? AND entryId = ?', [entry.clientId, entry.id])
    db.run('DELETE FROM assetBookings WHERE clientId = ? AND entryId = ?', [entry.clientId, entry.id])
    removedLinks.set(db, { entryId: entry.id, createdAt: entry.createdAt, sources, bookings })
  })
  onPosted((db, { entry, postings }) => {
    const links = removedLinks.get(db)
    removedLinks.delete(db)
    if (links && links.entryId === entry.id && links.createdAt === entry.createdAt) restore(db, entry, postings, links)
  })
}

class Rollback {
  constructor(readonly value: unknown) {}
}
/** Runs a change, keeps its result and takes everything back: the preview shows exactly what would be booked. */
export function rehearse<T>(db: Db, fn: () => T): T {
  try {
    return db.tx(() => {
      throw new Rollback(fn())
    })
  } catch (error) {
    if (error instanceof Rollback) return error.value as T
    throw error
  }
}

export interface EntryView {
  id: number
  date: string
  text: string | null
  book: string
  locked: boolean
  lines: { account: string; name: string; debit: number; credit: number; cost1: string | null }[]
}
/** Does something that books and shows its entries. With `dry` nothing is kept. */
export function withEntries<T extends { entryIds: number[] }>(db: Db, client: Client, dry: boolean, fn: () => T): T & { entries: EntryView[] } {
  const work = () => {
    const result = fn()
    return { ...result, entries: viewEntries(db, client, result.entryIds) }
  }
  return dry ? rehearse(db, work) : work()
}
/** Entries as journal lines with account names. */
export function viewEntries(db: Db, client: Client, ids: number[]): EntryView[] {
  const chart = getChart(db, client)
  return ids.flatMap((id) => {
    const entry = db.one<EntryRow>('SELECT * FROM entries WHERE id = ? AND clientId = ?', [id, client.id])
    if (!entry) return []
    return [{ id, date: entry.date, text: entry.text, book: entry.book, locked: entry.journalNo !== null, lines: entryPostings(db, id).map(({ account, debit, credit, cost1 }) => ({ account, name: chart.get(account)?.name ?? '', debit, credit, cost1 })) }]
  })
}
