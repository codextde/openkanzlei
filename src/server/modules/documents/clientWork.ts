import { z } from 'zod'
import { addMonths, today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { AppError, client, type Client, type ClientCtx, zId } from '../../module.ts'
import { clientSetting, saveClientSetting } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { readDoc, requireStaff } from './access.ts'
import type { Changes } from './edit.ts'
import { accountsFor } from './keywords.ts'
import { propose, type ProposedLine } from './proposal.ts'
import { dataOf, type Doc, isVoucher, setData } from './store.ts'

/** How far the people of the client take part: hand in, enter the basic data, or look at the posting proposal too. */
export const depths = ['upload', 'data', 'proposal'] as const
export type Depth = (typeof depths)[number]
export const depthOf = (c: Client): Depth => clientSetting<{ depth: Depth }>(c, 'documentClient', { depth: 'upload' }).depth

const basics = new Set<keyof Changes>(['kind', 'partnerName', 'number', 'date', 'dueDate', 'amount', 'payment'])
function requireDepth(c: ClientCtx, depth: Depth): void {
  if (depths.indexOf(depthOf(c.client)) < depths.indexOf(depth)) throw new AppError('Diese Angaben übernimmt Ihre Kanzlei.', undefined, 403)
}
/** Fresh and not yet in the hands of the firm. */
function requireFresh(doc: Doc): void {
  if (doc.status !== 'new' || dataOf(doc).touched) throw new AppError('Diesen Beleg bearbeitet schon Ihre Kanzlei.', undefined, 403)
  if (doc.readState === 'waiting') throw new AppError('Der Beleg wird gerade noch gelesen. Bitte gleich noch einmal versuchen.')
}

export const mayEdit = (c: ClientCtx, doc: Doc): boolean => c.user.kind !== 'staff' && depthOf(c.client) !== 'upload' && doc.status === 'new' && doc.readState !== 'waiting' && !doc.deletedAt && !dataOf(doc).touched

/** What a person of the client may change, by the depth the firm has set. */
export function requireClientChange(c: ClientCtx, doc: Doc, change: Changes): void {
  const keys = (Object.keys(change) as (keyof Changes)[]).filter((k) => change[k] !== undefined)
  if (keys.every((k) => k === 'title') && doc.createdBy === c.user.id) return requireFresh(doc)
  requireDepth(c, 'data')
  requireFresh(doc)
  if (keys.some((k) => !basics.has(k) && k !== 'title')) throw new AppError('Diese Angaben übernimmt Ihre Kanzlei.', undefined, 403)
  if (change.kind && !isVoucher(change.kind)) throw new AppError('Bitte Rechnung oder Quittung wählen. Alles andere ordnet Ihre Kanzlei zu.', 'kind')
}

const taxWords = (l: ProposedLine): string => (l.category === 'AE' || l.category === 'K' ? 'Steuer schulden Sie als Empfänger' : l.rate > 0 ? `${String(l.rate).replace('.', ',')} % Umsatzsteuer` : 'ohne Umsatzsteuer')

/** Accounts in plain words: what this client used lately and the usual ones for documents. Never bank, tax or personal accounts. */
function choices(db: Db, c: Client, out: boolean, proposed: string[]): { nr: string; name: string }[] {
  const chart = getChart(db, c)
  const used = db.all<{ account: string }>('SELECT DISTINCT account FROM postings WHERE clientId = ? AND date >= ?', [c.id, addMonths(today(), -24)]).map((r) => r.account)
  const wanted = new Set([...used, ...(out ? [] : accountsFor(c.chart).map(chart.std)), ...proposed])
  return chart.all().filter((a) => wanted.has(a.nr) && !a.partnerId && (a.kind === (out ? 'revenue' : 'expense') || (!out && a.asset))).map((a) => ({ nr: a.nr, name: a.name }))
}

export const clientWorkApi = {
  clientWork: client('belege:read', {}, (c) => ({ depth: depthOf(c.client) })),
  saveClientWork: client('belege:write', { depth: z.enum(depths) }, (c, i) => {
    requireStaff(c)
    saveClientSetting(c.db, c.clientId, 'documentClient', i)
    c.audit('save', 'documentClient', c.clientId, i)
    return true
  }),
  /** The posting proposal in plain words, for people of the client. */
  clientProposal: client('belege:read', { id: zId }, (c, i) => {
    requireDepth(c, 'proposal')
    const doc = readDoc(c, i.id)
    const data = dataOf(doc)
    const proposal = doc.status === 'booked' || doc.readState === 'waiting' ? null : propose(c.db, c.client, { ...doc, data: JSON.stringify({ ...data, suggestion: undefined }) })
    const chart = getChart(c.db, c.client)
    if (!proposal) return null
    return {
      lines: proposal.lines.map((l) => ({ account: l.account, name: chart.get(l.account)?.name ?? null, amount: l.amount, tax: taxWords(l), text: l.text })),
      choices: choices(c.db, c.client, proposal.direction === 'out', proposal.lines.map((l) => l.account)),
      checked: data.suggestion ? { accounts: data.suggestion.accounts, note: data.suggestion.note, at: data.suggestion.at } : null,
      open: doc.status === 'new' && !data.touched,
    }
  }),
  /** "Stimmt so", or another account for a line. The firm decides. */
  checkProposal: client('belege:write', { id: zId, accounts: z.array(z.string().max(9)).max(100), note: z.string().trim().max(500).nullable().default(null) }, (c, i) => {
    requireDepth(c, 'proposal')
    const doc = readDoc(c, i.id)
    requireFresh(doc)
    const allowed = new Set(choices(c.db, c.client, doc.kind === 'invoice_out', propose(c.db, c.client, doc)?.lines.map((l) => l.account) ?? []).map((a) => a.nr))
    if (i.accounts.some((nr) => nr && !allowed.has(nr))) throw new AppError('Dieses Konto steht nicht zur Auswahl. Schreiben Sie Ihrer Kanzlei bitte eine Notiz dazu.', 'accounts')
    setData(c.db, doc.id, { ...dataOf(doc), suggestion: { accounts: i.accounts, note: i.note || null, by: c.user.id, at: new Date().toISOString() } })
    c.audit('checkProposal', 'document', doc.id, { accounts: i.accounts, note: i.note })
    return true
  }),
  /** The client is done with the data. Nothing waits for it, but both sides see it. */
  handOver: client('belege:write', { ids: z.array(zId).min(1).max(200) }, (c, i) => {
    if (c.user.kind !== 'staff') requireDepth(c, 'data')
    for (const id of i.ids) {
      const doc = readDoc(c, id)
      requireFresh(doc)
      setData(c.db, id, { ...dataOf(doc), handedOver: { by: c.user.id, at: new Date().toISOString() } })
      c.audit('handOver', 'document', id)
    }
    return i.ids.length
  }),
}
