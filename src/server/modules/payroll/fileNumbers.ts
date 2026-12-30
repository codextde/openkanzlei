import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { getSetting, setSetting } from '../system/settings.ts'
import { eubpSettings } from './eubp.ts'
import { reportNumbers } from './reportNumbers.ts'

/** Files between one sender and one office carry numbers without a gap. After a backup was brought back nobody knows what went out since: then somebody names the last numbers. */
interface Numbers {
  /** The backup these numbers were named for. */
  backup: string | null
  last: Record<string, number>
  /** Corrected downwards: files up to this row do not count in the chain any more. */
  since?: Record<string, number>
}
/** The number has six digits in every file. */
export const lastNumber = 999_999
const numbers = (db: Db) => getSetting<Numbers>(db, 'payroll.svNumbers', { backup: null, last: {} })
/** Files for the audit count for each client. */
export const chainOf = (sender: string, procedure: string, receiver: string, clientId?: number): string => [sender, procedure, receiver, ...(clientId === undefined ? [] : [clientId])].join(' ')
export const namedNumber = (db: Db, chain: string): number => numbers(db).last[chain] ?? 0
export const nextNumber = (db: Db, sender: string, procedure: string, receiver: string): number =>
  1 + usedNumber(db, sender, procedure, receiver)
function usedNumber(db: Db, sender: string, procedure: string, receiver: string): number {
  const chain = chainOf(sender, procedure, receiver)
  return Math.max(namedNumber(db, chain), db.value<number>('SELECT MAX(number) FROM payFiles WHERE sender = ? AND procedure = ? AND receiver = ? AND id > ?', [sender, procedure, receiver, numbers(db).since?.[chain] ?? 0]) ?? 0)
}
/** The number under which an imported client has sent by itself, so that its files go on counting. Null when they went through a firm, or when somebody here has this number: an export can be edited, and its files must not count, answer or go out as theirs. */
export function importedSender(db: Db, settings: string): string | null {
  const own = (JSON.parse(settings) as { payroll?: { companyNumber?: unknown } }).payroll?.companyNumber
  if (typeof own !== 'string' || !own) return null
  const here = db.value('SELECT 1 FROM svKeys WHERE number = ?', [own]) !== null || db.all<Client>('SELECT * FROM clients').some((c) => eubpSettings(db, c).sender === own || Object.values(reportNumbers(c)).flat().includes(own))
  return here ? null : own
}

/** The moment of the backup this data came from, as long as nobody has confirmed the numbers; null: nothing to wait for. */
export function unconfirmedBackup(db: Db): string | null {
  const from = getSetting<string | null>(db, 'system.restoredFrom', null)
  return from !== numbers(db).backup ? from : null
}
export function confirmNumbers(db: Db, list: Chain[]): void {
  const before = numbers(db)
  const known = new Map(chains(db).map((c) => [chainOf(c.sender, c.procedure, c.receiver, c.clientId ?? undefined), c.number]))
  const newest = db.value<number>('SELECT MAX(id) FROM payFiles') ?? 0
  const since = Object.fromEntries(list.map((c) => [chainOf(c.sender, c.procedure, c.receiver, c.clientId ?? undefined), c.number] as const).filter(([chain, n]) => n < (known.get(chain) ?? 0)).map(([chain]) => [chain, newest]))
  const last = Object.fromEntries(list.map((c) => [chainOf(c.sender, c.procedure, c.receiver, c.clientId ?? undefined), c.number]))
  setSetting(db, 'payroll.svNumbers', { backup: getSetting<string | null>(db, 'system.restoredFrom', null), last: { ...before.last, ...last }, since: { ...before.since, ...since } } satisfies Numbers)
}

export interface Chain {
  sender: string
  procedure: string
  receiver: string
  /** Of files for the audit. */
  clientId: number | null
  number: number
}
/** Every row of numbers there is, with the last one. */
export function chains(db: Db): Chain[] {
  const rows = db.all<Chain>("SELECT sender, procedure, receiver, CASE WHEN procedure LIKE 'audit%' THEN clientId END AS clientId, MAX(number) AS number FROM payFiles WHERE sender <> '' GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4")
  const { last } = numbers(db)
  const known = new Set(rows.map((r) => chainOf(r.sender, r.procedure, r.receiver, r.clientId ?? undefined)))
  return [
    ...rows.map((r) => ({ ...r, number: r.clientId === null ? usedNumber(db, r.sender, r.procedure, r.receiver) : Math.max(r.number, last[chainOf(r.sender, r.procedure, r.receiver, r.clientId)] ?? 0) })),
    ...Object.entries(last).filter(([chain]) => !known.has(chain)).map(([chain, number]): Chain => {
      const [sender, procedure, receiver, clientId] = chain.split(' ')
      return { sender: sender!, procedure: procedure!, receiver: receiver!, clientId: clientId ? Number(clientId) : null, number }
    }),
  ]
}
