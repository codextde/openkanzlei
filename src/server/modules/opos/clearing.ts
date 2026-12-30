import { formatDate } from '../../../core/dates.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { allocate, sum } from '../../../core/money.ts'
import { carryAccount, differenceAccount, lossAccounts, type Purpose } from '../../../core/opos/accounts.ts'
import { type VatCode, vatRules } from '../../../core/vat/codes.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'
import { deleteEntry, type EntryRow, type Partner, post, reverseEntry } from '../ledger/service.ts'
import { clearingOrigin, direction, getItem, type ItemRow, match, type MatchRow, matchesOf, unmatch } from './engine.ts'

/** What an invoice consists of for VAT; gross amounts. Empty when the books do not say (opening balances). */
export function taxParts(db: Db, item: Pick<ItemRow, 'entryId' | 'vatCode'> & { amount: number }): { code: VatCode; gross: number }[] {
  if (item.vatCode) return [{ code: item.vatCode as VatCode, gross: Math.abs(item.amount) }]
  return db
    .all<{ code: VatCode; net: number; tax: number }>(
      `SELECT vatCode AS code, ABS(SUM(CASE WHEN vatRole = 'base' THEN debit - credit ELSE 0 END)) AS net, ABS(SUM(CASE WHEN vatRole <> 'base' THEN debit - credit ELSE 0 END)) AS tax
       FROM postings WHERE entryId = ? AND vatCode IS NOT NULL GROUP BY vatCode`,
      [item.entryId],
    )
    .map(({ code, net, tax }) => ({ code, gross: vatRules[code].direction === 'both' ? net : net + tax }))
    .filter((p) => p.gross > 0)
}

/** The invoice a late payment belongs to that was given up before; its VAT is due again (§ 17 Abs. 2 Nr. 1 Satz 2 UStG). */
export function givenUp(db: Db, client: Client, item: Pick<ItemRow, 'id'>): ItemRow | null {
  const accounts = lossAccounts(client.chart).map((nr) => getChart(db, client).std(nr))
  return db.one<ItemRow>(
    `SELECT i.* FROM opItems c JOIN opItems i ON i.clientId = c.clientId AND i.account = c.account AND i.docKey = c.docKey AND i.type = 'invoice' AND i.state = 'live' AND i.amount > 0
       JOIN opMatches m ON m.debitId = i.id AND m.until IS NULL JOIN opItems l ON l.id = m.creditId JOIN entries e ON e.id = l.entryId
     WHERE c.id = $id AND c.type = 'payment' AND c.rest < 0 AND e.account IN (SELECT value FROM json_each($accounts)) LIMIT 1`,
    { id: item.id, accounts: JSON.stringify(accounts) },
  )
}

export interface ClearInput {
  account: string
  /** Items to clear with each other. */
  ids: number[]
  date: string
  difference: 'open' | Purpose
  /** Tax of the difference when the invoice does not say. */
  taxCode?: VatCode | null
  /** Another account for the difference. */
  contra?: string
  text?: string
}

function ownItems(db: Db, client: Client, account: string, ids: number[]): ItemRow[] {
  return [...new Set(ids)].map((id) => {
    const item = db.one<ItemRow>("SELECT * FROM opItems WHERE id = ? AND clientId = ? AND account = ? AND state = 'live'", [id, client.id, account])
    if (!item) throw new AppError('Diesen Posten gibt es nicht.')
    if (item.rest === 0) throw new AppError('Ein gewählter Posten ist schon ausgeglichen.')
    return item
  })
}

const partnerOf = (db: Db, client: Client, account: string): Partner => {
  const partner = db.one<Partner>('SELECT * FROM partners WHERE clientId = ? AND account = ?', [client.id, account])
  if (!partner) throw new AppError('Diesen Debitor oder Kreditor gibt es nicht.')
  return partner
}

/** The booking lines for a difference, one per tax rate of the invoices. `owed` > 0: less was paid than owed. */
export function differenceEntries(db: Db, client: Client, partner: Partner, list: ItemRow[], owed: number, i: Pick<ClearInput, 'date' | 'difference' | 'taxCode' | 'contra' | 'text'>): EntryInput[] {
  if (i.difference === 'open' || owed === 0) return []
  const sign = direction(partner.kind)
  const claims = list.filter((item) => item.rest * sign > 0)
  const lost = i.difference === 'giveUp' && owed < 0 && claims.length === 0 && partner.kind === 'customer' ? givenUp(db, client, list[0]!) : null
  const purpose = lost ? 'recovered' : i.difference
  const weights = new Map<VatCode | null, number>()
  for (const item of lost ? [{ ...lost, rest: owed }] : claims.length ? claims : list) {
    const parts = taxParts(db, item)
    if (parts.length === 0) weights.set(i.taxCode ?? null, (weights.get(i.taxCode ?? null) ?? 0) + Math.abs(item.rest))
    const total = sum(parts.map((p) => p.gross))
    for (const p of parts) weights.set(p.code, (weights.get(p.code) ?? 0) + (Math.abs(item.rest) * p.gross) / total)
  }
  const codes = i.difference === 'interest' ? [null] : [...weights.keys()]
  const shares = allocate(Math.abs(owed), codes.map((c) => weights.get(c) ?? 1))
  const first = db.one<EntryRow>('SELECT * FROM entries WHERE id = ?', [(claims[0] ?? list[0]!).entryId])!
  const names: Record<Purpose, string> = { discount: 'Skonto', giveUp: owed > 0 ? 'Ausbuchung' : 'Überzahlung', interest: 'Zinsen und Gebühren', recovered: 'Eingang auf ausgebuchte Forderung' }
  return codes.flatMap((code, n) => {
    const target = differenceAccount(client.chart, partner.kind, owed > 0, purpose, code)
    if (!target) throw new AppError('Diese Art passt nicht zu der Differenz.', 'difference')
    if (!shares[n]) return []
    // The partner's account is relieved when less was paid, charged when more came.
    const partnerDebit = owed * sign < 0
    return [{
      date: i.date, amount: shares[n], side: partnerDebit ? 'H' : 'S', account: i.contra ?? getChart(db, client).std(target.account), contra: partner.account, taxKey: i.contra ? taxKeyFor(db, client, i.contra, target.taxKey, code) : target.taxKey,
      doc1: first.doc1, text: (i.text?.trim() || `${names[purpose]} ${partner.name}`).slice(0, 60), vatId: first.vatId, country: first.country,
    } satisfies EntryInput]
  })
}

/** On an account of the user's choice: the automatic of the account wins, otherwise the key of the invoice. */
function taxKeyFor(db: Db, client: Client, account: string, key: string | null, code: VatCode | null): string | null {
  const chosen = getChart(db, client).get(account)
  if (!chosen) throw new AppError(`Konto ${account} gibt es nicht.`, 'contra')
  return chosen.auto || code === null ? null : key
}

/** Matches claims with payments and credit notes, oldest first. */
function pairUp(db: Db, client: Client, ids: number[], options: { clearingId: number; userId: number | null }): void {
  const list = ids.map((id) => getItem(db, id)).filter((i) => i.rest !== 0)
  const debits = list.filter((i) => i.rest > 0).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id - b.id)
  const credits = list.filter((i) => i.rest < 0).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
  let [d, c] = [0, 0]
  while (d < debits.length && c < credits.length) {
    const debit = debits[d]!
    const credit = credits[c]!
    const amount = Math.min(debit.rest, -credit.rest)
    match(db, client, debit.id, credit.id, amount, options)
    if ((debit.rest -= amount) === 0) d++
    if ((credit.rest += amount) === 0) c++
  }
}

const itemOf = (db: Db, entryId: number, account: string) => db.value<number>('SELECT id FROM opItems WHERE entryId = ? AND account = ?', [entryId, account])!
const newClearing = (db: Db, client: Client, account: string, date: string, note: string | null, userId: number | null) =>
  db.insert('opClearings', { clientId: client.id, account, date, note, createdAt: new Date().toISOString(), createdBy: userId })

/** Clears chosen items by hand; a difference stays open or is booked. */
export function clear(db: Db, client: Client, i: ClearInput, userId: number | null): { clearingId: number; entryIds: number[] } {
  return db.tx(() => {
    const partner = partnerOf(db, client, i.account)
    const list = ownItems(db, client, i.account, i.ids)
    const owed = sum(list.map((item) => item.rest)) * direction(partner.kind)
    const entries = differenceEntries(db, client, partner, list, owed, i)
    const bothSides = list.some((x) => x.rest > 0) && list.some((x) => x.rest < 0)
    if (!bothSides && entries.length === 0) throw new AppError('Bitte eine Rechnung und eine Zahlung oder Gutschrift wählen.')
    const clearingId = newClearing(db, client, i.account, i.date, i.text ?? null, userId)
    const entryIds = post(db, client.id, entries.map((e) => ({ ...e, origin: `${clearingOrigin}${clearingId}` })), { userId })
    const ids = [...list.map((x) => x.id), ...entryIds.map((id) => itemOf(db, id, i.account))]
    pairUp(db, client, ids, { clearingId, userId })
    db.run(`UPDATE opItems SET noAuto = 0 WHERE id IN (${ids.join(',')})`)
    return { clearingId, entryIds }
  })
}

/** Takes a match back; one made by hand with everything that belongs to it, also its booking. */
export function unclear(db: Db, client: Client, matchId: number, userId: number | null): void {
  db.tx(() => {
    const chosen = db.one<MatchRow>('SELECT * FROM opMatches WHERE id = ? AND clientId = ?', [matchId, client.id])
    if (!chosen) throw new AppError('Diesen Ausgleich gibt es nicht.')
    if (chosen.until !== null) throw new AppError('Dieser Ausgleich ist schon durch eine Stornobuchung beendet.')
    const together = chosen.clearingId === null ? [chosen] : db.all<MatchRow>('SELECT * FROM opMatches WHERE clearingId = ? AND clientId = ?', [chosen.clearingId, client.id])
    for (const m of together) {
      unmatch(db, client, m, userId)
      db.run('UPDATE opItems SET noAuto = 1 WHERE id IN (?, ?)', [m.debitId, m.creditId])
    }
    if (chosen.clearingId === null) return
    for (const entry of db.all<EntryRow>('SELECT * FROM entries e WHERE clientId = ? AND origin = ? AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id)', [client.id, `${clearingOrigin}${chosen.clearingId}`])) {
      if (entry.journalNo === null) deleteEntry(db, client.id, entry.id, userId)
      else reverseEntry(db, client.id, entry.id, { userId })
    }
    db.remove('opClearings', chosen.clearingId)
  })
}

export interface NettingPair {
  customer: { account: string; name: string; open: number }
  supplier: { account: string; name: string; open: number }
  reason: string
}

/** Partners that are customer and supplier at once: same VAT number, tax number, IBAN, or name. */
export function nettingPairs(db: Db, clientId: number): NettingPair[] {
  const rows = db.all<Partner & { open: number }>(
    'SELECT p.*, (SELECT COALESCE(SUM(rest), 0) FROM opItems i WHERE i.clientId = p.clientId AND i.account = p.account) AS open FROM partners p WHERE clientId = ? ORDER BY account',
    [clientId],
  )
  const plain = (name: string) => name.toLowerCase().replace(/[^a-zäöüß0-9]/g, '')
  return rows.filter((p) => p.kind === 'customer' && p.open > 0).flatMap((c) =>
    rows.filter((s) => s.kind === 'supplier' && s.open < 0).flatMap((s): NettingPair[] => {
      const reason = c.vatId && c.vatId === s.vatId ? 'gleiche USt-IdNr.' : c.taxNumber && c.taxNumber === s.taxNumber ? 'gleiche Steuernummer' : c.iban && c.iban === s.iban ? 'gleiche IBAN' : plain(c.name) === plain(s.name) ? 'gleicher Name' : null
      return reason ? [{ customer: { account: c.account, name: c.name, open: c.open }, supplier: { account: s.account, name: s.name, open: -s.open }, reason }] : []
    }),
  )
}

/** Sets off what they owe us against what we owe them (§ 387 BGB), oldest items first on both sides. */
export function net(db: Db, client: Client, i: { customer: string; supplier: string; amount: number; date: string }, userId: number | null): { clearingId: number } {
  return db.tx(() => {
    const [customer, supplier] = [partnerOf(db, client, i.customer), partnerOf(db, client, i.supplier)]
    if (customer.kind !== 'customer' || supplier.kind !== 'supplier') throw new AppError('Bitte einen Debitor und einen Kreditor wählen.')
    const open = (account: string, sign: 1 | -1) => db.all<ItemRow>("SELECT * FROM opItems WHERE clientId = ? AND account = ? AND state = 'live' AND rest * ? > 0 AND date <= ? ORDER BY dueDate, id", [client.id, account, sign, i.date])
    const [theirs, ours] = [open(i.customer, 1), open(i.supplier, -1)]
    const most = Math.min(sum(theirs.map((x) => x.rest)), -sum(ours.map((x) => x.rest)))
    if (i.amount <= 0 || i.amount > most) throw new AppError('Verrechnen lässt sich höchstens, was auf beiden Seiten am Buchungstag offen ist.', 'amount')
    const clearingId = newClearing(db, client, i.customer, i.date, 'Verrechnung', userId)
    const [entryId] = post(db, client.id, [{ date: i.date, amount: i.amount, side: 'S', account: i.supplier, contra: i.customer, text: `Verrechnung ${customer.name}`.slice(0, 60), origin: `${clearingOrigin}${clearingId}` }], { userId })
    pairUp(db, client, [...theirs.map((x) => x.id), itemOf(db, entryId!, i.customer)], { clearingId, userId })
    pairUp(db, client, [...ours.map((x) => x.id), itemOf(db, entryId!, i.supplier)], { clearingId, userId })
    return { clearingId }
  })
}

export interface OpeningInput {
  account: string
  doc1: string | null
  date: string
  dueDate: string | null
  amount: number
  /** They have a credit with us, or we with them. */
  credit: boolean
  taxCode: VatCode | null
}

/** Open items from before the first year kept here. */
export function addOpening(db: Db, client: Client, start: string, i: OpeningInput, userId: number | null): number {
  const chart = getChart(db, client)
  if (!chart.isPersonal(i.account)) throw new AppError('Bitte einen Debitor oder Kreditor nennen.', 'account')
  if (i.date > start) throw new AppError(`Die Rechnung muss vom ${formatDate(start)} oder früher sein.`, 'date')
  const kind = chart.personalKind(i.account)
  const debit = (kind === 'customer') !== i.credit
  const [entryId] = post(
    db,
    client.id,
    [{ date: start, serviceDate: i.date, dueDate: i.dueDate, amount: i.amount, side: debit ? 'S' : 'H', account: i.account, contra: chart.std(carryAccount(kind)), doc1: i.doc1, text: 'Offener Posten Vorjahr', phase: 'open' }],
    { userId, origin: 'opening' },
  )
  const item = db.one<ItemRow>('SELECT * FROM opItems WHERE entryId = ?', [entryId!])!
  if (item.state !== 'live') throw new AppError('Für dieses Konto gibt es Buchungen aus früheren Jahren. Die offenen Posten kommen von dort.', 'account')
  if (i.taxCode) {
    db.update('opItems', item.id, { vatCode: i.taxCode })
    // A payment that was there first now also moves its tax.
    for (const m of matchesOf(db, item.id)) {
      unmatch(db, client, m, userId)
      match(db, client, m.debitId, m.creditId, m.amount, { userId })
    }
  }
  return entryId!
}
