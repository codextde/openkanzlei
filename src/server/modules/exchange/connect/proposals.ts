import { z } from 'zod'
import { formatDate, formatMonth } from '../../../../core/dates.ts'
import { expand } from '../../../../core/ledger/expand.ts'
import { type EntryInput, LedgerError } from '../../../../core/ledger/types.ts'
import { type Db, json } from '../../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../../module.ts'
import { fiscalYearAt } from '../../clients/index.ts'
import { type Chart, getChart } from '../../ledger/chart.ts'
import { complete, ledgerContext, onPosted, onRemoved, post } from '../../ledger/service.ts'

/** Postings another program sends. They wait here; only a person books them. */

const word = (max: number) => z.string().trim().max(max)
export const zPosting = z.object({
  date: zDate, amount: zCents.positive('Der Betrag muss größer als null sein.').describe('Bruttobetrag in Cent'),
  debit: word(12).min(1).describe('Konto im Soll'), credit: word(12).min(1).describe('Konto im Haben'),
  taxKey: word(4).optional().describe('Steuerschlüssel, zum Beispiel 9 für 19 % Vorsteuer. Automatikkonten brauchen keinen.'),
  number: word(36).optional().describe('Belegnummer'), text: word(60).optional(), costCenter: word(36).optional(), costObject: word(36).optional(),
  serviceDate: zDate.optional(), dueDate: zDate.optional(),
})
export type PostingInput = z.output<typeof zPosting>

const entryOf = (p: PostingInput, documentId: number | null, id?: number): EntryInput => ({
  date: p.date, amount: p.amount, side: 'S', account: p.debit, contra: p.credit, taxKey: p.taxKey || null, doc1: p.number || null, text: p.text || null, cost1: p.costCenter || null, cost2: p.costObject || null, serviceDate: p.serviceDate ?? null, dueDate: p.dueDate ?? null, documentId, origin: id ? `connect:${id}` : null,
})
/** Refuses what the ledger would refuse, with the name of the field the sender used. */
export function checkPosting(db: Db, client: Client, chart: Chart, p: PostingInput): void {
  for (const field of ['debit', 'credit'] as const) if (!chart.get(p[field])) throw new AppError(`Konto ${p[field]} gibt es nicht.`, field)
  const year = fiscalYearAt(db, client.id, p.date)
  if (!year) throw new AppError(`Für den ${formatDate(p.date)} ist kein Wirtschaftsjahr angelegt.`, 'date')
  if (year.status === 'closed') throw new AppError(`Das Wirtschaftsjahr ${year.name} ist abgeschlossen.`, 'date')
  try {
    expand(complete(db, client, entryOf(p, null)), ledgerContext(chart, client))
  } catch (error) {
    if (!(error instanceof LedgerError)) throw error
    throw new AppError(error.message, ({ account: 'debit', contra: 'credit' } as Record<string, string>)[error.field ?? ''] ?? error.field)
  }
}

interface Row {
  id: number
  source: string
  data: string
  documentId: number | null
  status: 'open' | 'booked' | 'rejected'
  entryId: number | null
  reason: string | null
  createdAt: string
}
export const addProposal = (db: Db, clientId: number, connection: { id: number; name: string }, posting: PostingInput, documentId: number | null): number =>
  db.insert('exchangeProposals', { clientId, connectionId: connection.id, source: connection.name, data: JSON.stringify(posting), documentId, createdAt: new Date().toISOString() })
export function getProposal(db: Db, clientId: number, id: number): Row {
  const row = db.one<Row>('SELECT * FROM exchangeProposals WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diesen Vorschlag gibt es nicht.', undefined, 404)
  return row
}
function openOne(db: Db, clientId: number, id: number): Row {
  const row = getProposal(db, clientId, id)
  if (row.status !== 'open') throw new AppError(`${titleOf(row)} ist schon ${row.status === 'booked' ? 'gebucht' : 'abgelehnt'}.`)
  return row
}
function titleOf(row: Row): string {
  const p = json<PostingInput>(row.data, null as never)
  return `„${[p.number, p.text].filter(Boolean).join(' ') || formatDate(p.date)}“`
}

// The journal decides: an entry that is taken back there waits here again.
const proposalId = (origin: string | null) => (origin?.startsWith('connect:') ? Number(origin.slice(8)) : null)
onPosted((db, { client, entry }) => {
  const id = proposalId(entry.origin)
  if (id !== null && !entry.reversal) db.run("UPDATE exchangeProposals SET status = 'booked', entryId = ? WHERE id = ? AND clientId = ?", [entry.id, id, client.id])
})
onRemoved((db, { client, entry }) => {
  if (proposalId(entry.origin) !== null) db.run("UPDATE exchangeProposals SET status = 'open', entryId = NULL WHERE entryId = ? AND clientId = ?", [entry.id, client.id])
})

const zIds = z.array(zId).min(1).max(2000)
export const proposalApi = {
  proposals: client('rewe:read', { status: z.enum(['open', 'booked', 'rejected']) }, (c, i) => {
    const chart = getChart(c.db, c.client)
    const rows = c.db.all<Row>('SELECT * FROM exchangeProposals WHERE clientId = ? AND status = ? ORDER BY id LIMIT 1000', [c.clientId, i.status])
    return {
      count: c.db.value<number>('SELECT COUNT(*) FROM exchangeProposals WHERE clientId = ? AND status = ?', [c.clientId, i.status]) ?? 0,
      rows: rows.map(({ data, ...r }) => {
        const posting = json<PostingInput>(data, null as never)
        return { ...r, posting, debitName: chart.get(posting.debit)?.name ?? '', creditName: chart.get(posting.credit)?.name ?? '' }
      }),
    }
  }),
  saveProposal: client('rewe:write', { id: zId, posting: zPosting }, (c, i) => {
    const before = openOne(c.db, c.clientId, i.id)
    checkPosting(c.db, c.client, getChart(c.db, c.client), i.posting)
    c.db.update('exchangeProposals', i.id, { data: JSON.stringify(i.posting) })
    c.audit('update', 'exchangeProposal', i.id, { before: json(before.data, null), after: i.posting })
    return true
  }),
  bookProposals: client('rewe:write', { ids: zIds }, (c, i) => {
    const chart = getChart(c.db, c.client)
    for (const id of i.ids) {
      const row = openOne(c.db, c.clientId, id)
      const posting = json<PostingInput>(row.data, null as never)
      try {
        checkPosting(c.db, c.client, chart, posting)
        post(c.db, c.clientId, [entryOf(posting, row.documentId, id)], { origin: 'import', batchName: `${row.source} ${formatMonth(posting.date)}`, userId: c.user.id })
      } catch (error) {
        if (error instanceof AppError || error instanceof LedgerError) throw new AppError(`${titleOf(row)}: ${error.message}`)
        throw error
      }
      c.db.update('exchangeProposals', id, { decidedAt: new Date().toISOString(), decidedBy: c.user.id })
    }
    c.audit('book', 'exchangeProposal', i.ids.join(','), { count: i.ids.length })
    return i.ids.length
  }),
  rejectProposals: client('rewe:write', { ids: zIds, reason: z.string().trim().min(3, 'Bitte einen Grund angeben. Der Absender sieht ihn.').max(500) }, (c, i) => {
    for (const id of i.ids) {
      openOne(c.db, c.clientId, id)
      c.db.update('exchangeProposals', id, { status: 'rejected', reason: i.reason, decidedAt: new Date().toISOString(), decidedBy: c.user.id })
    }
    c.audit('reject', 'exchangeProposal', i.ids.join(','), { reason: i.reason })
    return i.ids.length
  }),
}
