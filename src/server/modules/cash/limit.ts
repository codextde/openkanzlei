import { cashLimit, type CashPayment, isTakings, limitText, type OverLimit, overLimit, paysForGoods, type Way } from '../../../core/cash/limit.ts'
import type { Split } from '../../../core/cash/lines.ts'
import type { Account } from '../../../core/ledger/types.ts'
import { sum } from '../../../core/money.ts'
import { docKey, references } from '../../../core/opos/match.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { settledItems } from '../opos/service.ts'
import { entriesWhere } from './entries.ts'

/** apart: belongs to another deal. exempt: the rule is not meant. done: looked at, and nothing is left to do. */
export type Cleared = 'apart' | 'exempt' | 'done'
export interface Payment extends CashPayment {
  /** Exactly one of the two: a line of a cash book, or an entry made directly on a cash account. */
  cashEntryId: number | null
  entryId: number | null
  bookId: number | null
  account: string
  name: string
  doc: string | null
  text: string
  /** Entries in the ledger; none while the line waits in the cash book. */
  ledger: number[]
  cleared: Exclude<Cleared, 'apart'> | null
}
export type Over = OverLimit<Payment>

interface Facts {
  date: string
  way: Way
  text: string
  doc: string | null
  documentId: number | null
}
type Known = (account: string) => ReadonlySet<string>
/** Numbers of the invoices a partner has in the books. */
function invoiceNumbers(db: Db, clientId: number): Known {
  const by = new Map<string, ReadonlySet<string>>()
  return (account) => {
    if (!by.has(account)) by.set(account, new Set(db.all<{ docKey: string }>("SELECT DISTINCT docKey FROM opItems WHERE clientId = ? AND account = ? AND type IN ('invoice','opening') AND docKey IS NOT NULL", [clientId, account]).map((r) => r.docKey)))
    return by.get(account)!
  }
}
/** What ties payments together: the same partner with the same invoice, without a number on the same day; the same receipt of a year; the same document. */
function linksOf(a: Account, p: Facts, known: Known): string[] {
  const links = p.documentId ? [`d${p.documentId}`] : []
  const own = docKey(p.doc)
  // Receipts of the client start again every year.
  if (a.kind !== 'customer' && a.kind !== 'supplier') return own && own.length >= 3 ? [...links, `r${a.nr}:${p.date.slice(0, 4)}:${own}`] : links
  const docs = new Set([...(own ? [own] : []), ...(/\d/.test(p.text) ? references(p.text, known(a.nr)) : [])])
  return [...links, ...(docs.size ? [...docs].map((d) => `p${a.nr}:${d}`) : [`p${a.nr}:${p.date}`])]
}

const nothing = new Set<string>()
/** A sum onto a revenue account counts only when something says it was one sale: takings of a day come from many customers. */
const single = (p: Facts) => !isTakings(p.text) && (p.documentId !== null || references(p.doc, nothing).size > 0 || references(p.text, nothing).size > 0)
const other = (way: Way): Way => (way === 'in' ? 'out' : 'in')

function ofBooks(db: Db, client: Client, chart: Chart, known: Known): Omit<Payment, 'cleared'>[] {
  const lines = entriesWhere(db, "clientId = ? AND kind = 'entry' AND date >= ? AND NOT EXISTS (SELECT 1 FROM cashEntries r WHERE r.reversalOf = cashEntries.id)", [client.id, cashLimit.from])
  return lines.flatMap((e) => {
    const facts: Facts = { date: e.date, way: e.amount < 0 ? 'out' : 'in', text: e.text, doc: e.receipt, documentId: e.documentId }
    const all = e.splits.map((s, i) => ({ s, i, a: s.account ? chart.get(s.account) : undefined })).map((x) => ({ ...x, pays: x.a ? paysForGoods(x.a, facts.way) : 'no' }))
    const paid = all.filter(({ pays }) => pays === 'yes' || (pays === 'ask' && single(facts)))
    const parts = paid.length ? paid : all.filter(({ pays }) => pays === 'back')
    if (!parts.length) return []
    const whole = e.entryIds.length === e.splits.length ? parts.map((p) => e.entryIds[p.i]!) : e.entryIds
    const first = parts[0]!.a!
    return [{ ...facts, ...(paid.length ? {} : { way: other(facts.way), back: true }), amount: Math.abs(sum(parts.map((p) => p.s.amount))), links: [...new Set(parts.flatMap((p) => linksOf(p.a!, facts, known)))], cashEntryId: e.id, entryId: null, bookId: e.bookId, account: first.nr, name: first.name, ledger: whole }]
  })
}

interface LedgerRow {
  id: number
  date: string
  amount: number
  side: 'S' | 'H'
  account: string
  contra: string
  doc1: string | null
  text: string | null
  documentId: number | null
  reversal: number
}
function ofLedger(db: Db, client: Client, chart: Chart, known: Known): Omit<Payment, 'cleared'>[] {
  const cash = JSON.stringify(chart.all().filter((a) => a.cash).map((a) => a.nr))
  const rows = db.all<LedgerRow>(
    `SELECT id, date, amount, side, account, contra, doc1, text, documentId, reversal FROM entries e WHERE clientId = $id AND date >= $from AND phase <> 'open' AND book IN ('all','hgb') AND reversalOf IS NULL
       AND (account IN (SELECT value FROM json_each($cash)) OR contra IN (SELECT value FROM json_each($cash))) AND (origin IS NULL OR origin NOT LIKE 'cash:%')
       AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id)`,
    { id: client.id, from: cashLimit.from, cash },
  )
  return rows.flatMap((e) => {
    const onAccount = Boolean(chart.get(e.account)?.cash)
    const contra = chart.get(onAccount ? e.contra : e.account)
    // Written with minus, the entry takes an earlier one back.
    const facts: Facts = { date: e.date, way: onAccount === (e.side === 'S') ? 'in' : 'out', text: e.text ?? '', doc: e.doc1, documentId: e.documentId }
    const pays = !contra || contra.cash ? 'no' : paysForGoods(contra, facts.way)
    if (!contra || pays === 'no' || pays === 'ask') return []
    return [{ ...facts, ...(pays === 'back' ? { way: other(facts.way), back: true } : {}), amount: e.reversal ? -e.amount : e.amount, links: linksOf(contra, facts, known), cashEntryId: null, entryId: e.id, bookId: null, account: contra.nr, name: contra.name, ledger: [e.id] }]
  })
}

/** Every payment in cash for goods or services since the limit counts, without those somebody has set apart. */
export function cashPayments(db: Db, client: Client): Payment[] {
  const chart = getChart(db, client)
  const known = invoiceNumbers(db, client.id)
  const cleared = new Map(db.all<{ line: string; kind: Cleared }>("SELECT COALESCE('c' || cashEntryId, 'e' || entryId) AS line, kind FROM cashCleared WHERE clientId = ?", [client.id]).map((r) => [r.line, r.kind]))
  const list = [...ofBooks(db, client, chart, known), ...ofLedger(db, client, chart, known)].flatMap((p): Payment[] => {
    const kind = cleared.get(p.cashEntryId ? `c${p.cashEntryId}` : `e${p.entryId}`) ?? null
    return kind === 'apart' ? [] : [{ ...p, cleared: kind }]
  })
  const settled = Map.groupBy(settledItems(db, client.id, list.flatMap((p) => p.ledger)), (s) => s.entryId)
  for (const p of list) for (const id of p.ledger) for (const s of settled.get(id) ?? []) p.links.push(`i${s.itemId}`)
  return list
}
/** Payments above the limit the rule is meant for. */
export const overCashLimit = (db: Db, client: Client): Over[] => overLimit(cashPayments(db, client)).filter((o) => o.payments.some((p) => !p.back && p.cleared !== 'exempt'))
/** Somebody still has to look at it. A later payment opens a settled case again. */
export const isOpen = (o: Over): boolean => o.payments.some((p) => !p.back && !p.cleared)

export interface Typed {
  date: string
  /** Signed, plus into the drawer. */
  parts: Pick<Split, 'account' | 'amount'>[]
  text: string
  doc: string | null
  documentId: number | null
}
/** What to say about a payment that is being typed; null when all is well. `except` is the line being changed. */
export function limitNote(db: Db, client: Client, typed: Typed, except: { cashEntryId?: number | null; entryId?: number | null } = {}): string | null {
  if (typed.date < cashLimit.from) return null
  const chart = getChart(db, client)
  const known = invoiceNumbers(db, client.id)
  const total = sum(typed.parts.map((p) => p.amount))
  const facts: Facts = { date: typed.date, way: total < 0 ? 'out' : 'in', text: typed.text, doc: typed.doc, documentId: typed.documentId }
  // Without an account nobody knows yet, so the person is asked.
  const parts = typed.parts.map((p) => ({ ...p, a: p.account ? chart.get(p.account) : undefined })).map((p) => ({ ...p, pays: !p.a ? (p.account && chart.isPersonal(p.account) ? 'yes' : 'ask') : p.a.cash ? 'no' : paysForGoods(p.a, facts.way) })).filter((p) => p.pays === 'yes' || (p.pays === 'ask' && !(facts.way === 'in' && isTakings(facts.text))))
  const amount = Math.abs(sum(parts.map((p) => p.amount)))
  if (!parts.length || !amount) return null
  const own = { ...facts, amount, links: parts.flatMap((p) => (p.a ? linksOf(p.a, facts, known) : [])), mine: true }
  const others = cashPayments(db, client).filter((p) => (p.cashEntryId === null || p.cashEntryId !== except.cashEntryId) && (p.entryId === null || p.entryId !== except.entryId)).map((p) => ({ ...p, mine: false }))
  const group = overLimit<CashPayment & { mine: boolean }>([...others, own]).find((g) => g.payments.some((p) => p.mine))
  return group ? limitText(facts.way, group.payments.filter((p) => !p.mine && !p.back), group.total, parts.every((p) => p.pays === 'yes')) : null
}
