import type { Cents } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'
import { words } from './read/parties.ts'

export interface Decision {
  account: string
  taxKey: string | null
  cost1: string | null
  cost2: string | null
  category: string
  rate: number
  words: string
  text: string | null
  settle: string | null
  date: string
  number: string | null
  documentId: number | null
}

/** Words that tell one kind of purchase from another; numbers and units do not. */
export const keywords = (text: string): string[] => [...new Set(words(text).filter((w) => w.length > 3 && !/\d/.test(w)))].slice(0, 12)

/** What people booked for this partner before, newest first. Every accepted booking adds one line per account. */
export const decisionsFor = (db: Db, clientId: number, direction: 'in' | 'out', partner: { id: number | null; name: string | null }): Decision[] =>
  partner.id === null && !partner.name
    ? []
    : db.all<Decision>(
        `SELECT m.account, m.taxKey, m.cost1, m.cost2, m.category, m.rate, m.words, m.text, m.settle, m.date, d.number, m.documentId FROM bookingMemory m LEFT JOIN documents d ON d.id = m.documentId
         WHERE m.clientId = $clientId AND m.direction = $direction AND (($id IS NOT NULL AND m.partnerId = $id) OR ($id IS NULL AND lower(m.partnerName) = lower($name))) ORDER BY m.date DESC, m.id DESC LIMIT 80`,
        { clientId, direction, id: partner.id, name: partner.name },
      )

export interface Teaching {
  direction: 'in' | 'out'
  partnerId: number | null
  partnerName: string | null
  documentId: number
  date: string
  settle: string | null
  lines: { account: string; taxKey: string | null; cost1: string | null; cost2: string | null; category: string; rate: number; text: string; words: string[] }[]
}
export function remember(db: Db, clientId: number, t: Teaching, userId: number | null): void {
  forget(db, t.documentId)
  for (const l of t.lines) {
    db.insert('bookingMemory', {
      clientId, direction: t.direction, partnerId: t.partnerId, partnerName: t.partnerName, words: l.words.join(' '), account: l.account, taxKey: l.taxKey, cost1: l.cost1, cost2: l.cost2, settle: t.settle, category: l.category, rate: l.rate, text: l.text, date: t.date,
      documentId: t.documentId, createdAt: new Date().toISOString(), createdBy: userId,
    })
  }
}
export const forget = (db: Db, documentId: number): void => void db.run('DELETE FROM bookingMemory WHERE documentId = ?', [documentId])

export interface PastEntry {
  date: string
  account: string
  taxKey: string | null
  cost1: string | null
  text: string | null
  doc1: string | null
  amount: Cents
}
/** The same knowledge out of the books, for clients whose history came before their documents. */
export function pastEntries(db: Db, client: Client, partnerAccount: string): PastEntry[] {
  const chart = getChart(db, client)
  return db
    .all<PastEntry>(
      `SELECT date, CASE account WHEN $p THEN contra ELSE account END AS account, taxKey, cost1, text, doc1, amount FROM entries
       WHERE clientId = $clientId AND (account = $p OR contra = $p) AND reversal = 0 AND phase = 'run' ORDER BY date DESC, id DESC LIMIT 60`,
      { clientId: client.id, p: partnerAccount },
    )
    .filter((e) => {
      const a = chart.get(e.account)
      return a !== undefined && !a.bank && !a.cash && ['expense', 'revenue', 'asset'].includes(a.kind)
    })
}
