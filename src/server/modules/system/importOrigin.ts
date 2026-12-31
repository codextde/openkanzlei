import { z } from 'zod'
import type { Db } from '../../db.ts'
import { getSetting, setSetting } from './settings.ts'

/** Columns of a locked entry that hold a number, with their tables. */
export const lockedRefs = { clientId: 'clients', fiscalYearId: 'fiscalYears', batchId: 'batches', reversalOf: 'entries', documentId: 'documents' } as const

/**
 * Clients read from another installation have new numbers for the same rows. The hash chains of locked books hold the old ones.
 * They are kept here, so that a chain is checked with exactly the values that were locked; no hash is ever written anew.
 * Whoever changes a locked row or this record breaks the chain.
 */
const id = z.number().int()
export const zOrigins = z
  .array(
    z.object({
      at: z.string().max(40),
      firm: z.string().max(300),
      number: id,
      /** New number minus old number, by table. */
      shift: z.record(z.string().max(60), id),
      /** Highest imported number, by table. */
      last: z.record(z.string().max(60), id),
      /** By fiscal year: the last journal number that was locked before the import, and who had created the entries, as [how many, person]. */
      locked: z.record(z.string().regex(/^\d+$/), z.object({ through: id, authors: z.array(z.tuple([id, id.nullable()])) })),
      /** Locked values that cannot be told from the shift, such as a document that no longer exists: "fiscal year:journal number". Only numbers: a changed amount must not be able to hide here. */
      kept: z.record(z.string().regex(/^\d+:\d+$/), z.partialRecord(z.enum([...(Object.keys(lockedRefs) as (keyof typeof lockedRefs)[]), 'createdBy']), id.nullable())),
      /** Seal over the answers to approvals as they arrived; their own key stayed in the other installation. */
      approvals: z.string().max(100).nullable(),
    }),
  )
  .max(50)
export type Origin = z.output<typeof zOrigins>[number]

const key = (clientId: number) => `origin:${clientId}`
/** Oldest first. */
export const originsOf = (db: Db, clientId: number): Origin[] => getSetting<Origin[]>(db, key(clientId), [])
export const saveOrigins = (db: Db, clientId: number, origins: Origin[]): void => setSetting(db, key(clientId), origins)

interface Locked {
  fiscalYearId: number
  journalNo: number | null
}

/** Gives locked entries the numbers back they were locked with. Entries locked here stay as they are. */
export function asLocked(origins: Origin[]): <T extends Locked>(entry: T) => T {
  if (origins.length === 0) return (entry) => entry
  /** Up to which journal number each person goes. The counts come from the file and may be any, so nothing is laid out by them. */
  const ends = new Map<object, number[]>()
  const endsOf = (year: Origin['locked'][string]) => {
    let last = 0
    return ends.get(year) ?? ends.set(year, year.authors.map(([n]) => (last += n))).get(year)!
  }
  const authorOf = (year: Origin['locked'][string], journalNo: number): number | null => {
    const list = endsOf(year)
    let [low, high] = [0, list.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (list[middle]! < journalNo) low = middle + 1
      else high = middle
    }
    return year.authors[low]?.[1] ?? null
  }
  return (entry) => {
    const { journalNo, fiscalYearId } = entry
    const origin = journalNo === null ? undefined : origins.find((o) => (o.locked[fiscalYearId]?.through ?? 0) >= journalNo)
    if (!origin) return entry
    const before = Object.fromEntries(Object.entries(lockedRefs).map(([column, table]) => {
      const now = (entry as Record<string, unknown>)[column]
      return [column, typeof now === 'number' ? now - (origin.shift[table] ?? 0) : now]
    }))
    return { ...entry, ...before, createdBy: authorOf(origin.locked[fiscalYearId]!, journalNo!), ...origin.kept[`${fiscalYearId}:${journalNo}`] }
  }
}
export const lockedEntries = (db: Db, clientId: number) => asLocked(originsOf(db, clientId))

/** The old number of a reference in an imported row, for chains by row number: cash days, log books. */
export function oldNumber(origins: Origin[], rowTable: string, rowId: number, table: string, value: number | null): number | null {
  const origin = value === null ? undefined : origins.find((o) => (o.last[rowTable] ?? 0) >= rowId)
  return value === null || !origin ? value : value - (origin.shift[table] ?? 0)
}
