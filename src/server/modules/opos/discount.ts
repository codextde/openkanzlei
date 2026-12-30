import { keyForCode, parseTaxKey } from '../../../core/ledger/taxkeys.ts'
import type { Account, EntryInput } from '../../../core/ledger/types.ts'
import { docKey, type ItemType, plan } from '../../../core/opos/match.ts'
import { vatRules } from '../../../core/vat/codes.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'
import { onCompleting } from '../ledger/service.ts'
import { taxParts } from './clearing.ts'
import { getItem, type ItemRow } from './engine.ts'

/** VAT a cash discount has to correct (§ 17 Abs. 1 UStG), read from the invoices the payment settles. */
export interface DiscountTax {
  /** found: `key` corrects it. none: the invoice has no VAT. mixed, unknown: a person has to say. */
  state: 'found' | 'none' | 'mixed' | 'unknown'
  key: string | null
  /** Number of the invoice. */
  doc1: string | null
  kind: 'customer' | 'supplier'
}

// What the entry being changed has settled itself counts as open again.
const openSql = `SELECT * FROM (SELECT i.id, i.type, i.docKey AS key, e.text, e.doc1, i.date, ABS(i.rest) + COALESCE((SELECT SUM(m.amount) FROM opMatches m JOIN opItems own ON own.id IN (m.debitId, m.creditId)
    WHERE own.entryId = $entryId AND own.id <> i.id AND i.id IN (m.debitId, m.creditId) AND m.until IS NULL), 0) AS rest
  FROM opItems i JOIN entries e ON e.id = i.entryId WHERE i.clientId = $clientId AND i.account = $account AND i.state = 'live' AND i.amount * $side < 0 AND i.noAuto = 0) WHERE rest > 0 ORDER BY date, id`

/** Null when the entry is no payment with a discount, or already says how to tax it. */
export function discountTax(db: Db, client: Client, entry: EntryInput, entryId: number | null = null): DiscountTax | null {
  const typed = parseTaxKey(entry.taxKey)
  if (!entry.discount || !typed || typed.code || typed.suppressAuto || typed.reversal || entry.reversal) return null
  const chart = getChart(db, client)
  const [account, contra] = [entry.account, entry.contra].map((nr): Pick<Account, 'nr' | 'kind' | 'auto' | 'bank' | 'cash' | 'openItem'> | undefined => chart.get(nr) ?? (chart.isPersonal(nr) ? { nr, kind: chart.personalKind(nr) } : undefined))
  const isPerson = (a: typeof account) => a?.kind === 'customer' || a?.kind === 'supplier'
  const person = isPerson(account) ? account : isPerson(contra) ? contra : undefined
  const other = person === account ? contra : account
  if (!person || !other || other.auto || !(other.bank || other.cash || other.openItem || isPerson(other))) return null

  const side = (person === account) === (entry.side === 'S') ? 1 : -1
  const open = db.all<{ id: number; type: ItemType; rest: number; key: string | null; text: string | null; doc1: string | null }>(openSql, { clientId: client.id, account: person.nr, side, entryId })
  const settled = plan({ id: 0, type: 'payment', rest: entry.amount + entry.discount, key: docKey(entry.doc1), text: entry.text ?? null }, open).map(({ id }) => getItem(db, id))
  const doc1 = open.find((o) => o.id === settled[0]?.id)?.doc1 ?? null
  const answer = (state: DiscountTax['state'], key: string | null = null): DiscountTax => ({ state, key, doc1, kind: person.kind as DiscountTax['kind'] })
  if (settled.length === 0 || settled.some((i) => openingWithoutTax(db, i))) return answer('unknown')
  const codes = new Set(settled.flatMap((i) => { const parts = taxParts(db, i); return parts.length ? parts.map((p) => p.code) : [null] }))
  if (codes.size > 1) return answer('mixed')
  const [code] = codes
  if (!code) return answer('none')
  const key = keyForCode(code)
  return key ? answer('found', key) : answer(vatRules[code].rate === 0 ? 'none' : 'unknown')
}

/** An opening balance does not show which VAT its invoice had. */
const openingWithoutTax = (db: Db, item: ItemRow) => item.type === 'opening' && taxParts(db, item).length === 0

// A cancellation mirrors its original. An import has looked for the invoice in its own file and reports what stayed without a key.
onCompleting((db, client, entry, entryId) => {
  if (entry.origin?.startsWith('reversal:') || (entryId === null && entry.origin?.startsWith('import:'))) return entry
  const tax = discountTax(db, client, entry, entryId)
  return tax?.key ? { ...entry, taxKey: tax.key } : entry
})
