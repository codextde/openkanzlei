import { formatDate } from '../../../core/dates.ts'
import { expand } from '../../../core/ledger/expand.ts'
import { keyForCode } from '../../../core/ledger/taxkeys.ts'
import { type Account, type EntryInput, LedgerError, type Posting } from '../../../core/ledger/types.ts'
import { formatCents, formatEuro, round, sum } from '../../../core/money.ts'
import type { VatCode } from '../../../core/vat/codes.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { limitNote } from '../cash/limit.ts'
import { fiscalYearAt } from '../clients/index.ts'
import { checkTyped } from '../ledger/accounts.ts'
import { getChart } from '../ledger/chart.ts'
import { complete, ledgerContext, type Partner } from '../ledger/service.ts'
import { type DiscountTax, discountTax } from '../opos/discount.ts'
import { openItems } from '../opos/service.ts'

export interface LinePreview {
  postings: (Posting & { name: string })[]
  /** Balance of the year before and after the line, for account and contra account. */
  balances: { account: string; name: string; before: number; after: number }[]
  problem: { message: string; field?: string } | null
  /** Things worth a look that do not stop the booking. */
  notes: string[]
  /** VAT number of the partner, needed for EU supplies. */
  vatId: string | null
}

const euCodes = ['EUL', 'EUS', 'DREI', 'IGE7', 'IGE19', 'RC13BEU7', 'RC13BEU19']

/** What a line would post, and how both accounts stand afterwards. `id` is the entry being changed. */
export function previewLine(db: Db, client: Client, typed: EntryInput, id: number | null): LinePreview {
  const entry = complete(db, client, typed, id)
  const chart = getChart(db, client)
  const isNew = (nr: string) => !chart.get(nr) && chart.isPersonal(nr) && /^[1-9]\d+$/.test(nr)
  const account = (nr: string): Account | undefined => chart.get(nr) ?? (isNew(nr) ? { nr, name: `Neuer ${chart.personalKind(nr) === 'customer' ? 'Debitor' : 'Kreditor'}`, kind: chart.personalKind(nr), openItem: true } : undefined)
  const name = (nr: string) => account(nr)?.name ?? ''
  const notes: string[] = []
  let postings: Posting[] = []
  let problem: LinePreview['problem'] = null
  try {
    checkTyped(db, client, entry)
    postings = expand(entry, { ...ledgerContext(chart, client), account })
  } catch (error) {
    if (!(error instanceof LedgerError)) throw error
    problem = { message: error.message, field: error.field }
  }
  const year = fiscalYearAt(db, client.id, entry.date)
  if (!year) problem ??= { message: `Für den ${formatDate(entry.date)} ist kein Wirtschaftsjahr angelegt.`, field: 'date' }
  else if (year.status === 'closed') problem ??= { message: `Das Wirtschaftsjahr ${year.name} ist abgeschlossen.`, field: 'date' }

  const balances = [entry.account, entry.contra].map((typed) => {
    const nr = account(typed)?.nr ?? typed
    const before = year
      ? (db.value<number>("SELECT SUM(debit - credit) FROM postings WHERE clientId = ? AND fiscalYearId = ? AND account = ? AND book IN ('all','hgb') AND entryId IS NOT ?", [client.id, year.id, nr, id]) ?? 0)
      : 0
    const after = before + sum(postings.filter((p) => p.account === nr).map((p) => p.debit - p.credit))
    if (isNew(nr)) notes.push(`${nr} wird beim Buchen als neuer ${chart.personalKind(nr) === 'customer' ? 'Debitor' : 'Kreditor'} angelegt.`)
    if (account(nr)?.cash && after < 0 && !problem) notes.push(`Die Kasse ${nr} steht danach im Minus (${formatEuro(after)}).`)
    return { account: nr, name: name(nr), before, after }
  })
  const cash = [entry.account, entry.contra].findIndex((nr) => account(nr)?.cash)
  if (cash >= 0 && !problem && !entry.reversal) {
    const amount = (entry.side === 'S') === (cash === 0) ? entry.amount : -entry.amount
    const note = limitNote(db, client, { date: entry.date, parts: [{ account: cash ? entry.account : entry.contra, amount }], text: entry.text ?? '', doc: entry.doc1 ?? null, documentId: entry.documentId ?? null }, { entryId: id })
    if (note) notes.push(note)
  }

  const [mine, other] = balances as [LinePreview['balances'][number], LinePreview['balances'][number]]
  if (entry.doc1 && !problem) {
    const twin = db.one<{ date: string }>(
      `SELECT date FROM entries WHERE clientId = $clientId AND doc1 = $doc1 AND amount = $amount AND reversal = 0 AND id IS NOT $id AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = entries.id)
         AND ((account = $a AND contra = $b AND side = $side) OR (account = $b AND contra = $a AND side <> $side)) ORDER BY id DESC LIMIT 1`,
      { clientId: client.id, doc1: entry.doc1, amount: entry.amount, id, a: mine.account, b: other.account, side: entry.side },
    )
    if (twin) notes.push(`Beleg ${entry.doc1} ist mit diesem Betrag schon gebucht (${formatDate(twin.date)}).`)
  }
  if (!problem && !entry.reversal) {
    const sides = db.one<{ same: number; other: number }>("SELECT COUNT(CASE WHEN side = ? THEN 1 END) AS same, COUNT(CASE WHEN side <> ? THEN 1 END) AS other FROM entries WHERE clientId = ? AND account = ? AND contra = ? AND reversal = 0 AND id IS NOT ?", [entry.side, entry.side, client.id, mine.account, other.account, id])!
    if (sides.same === 0 && sides.other > 2) notes.push(`${mine.account} stand gegen ${other.account} bisher immer im ${entry.side === 'S' ? 'Haben' : 'Soll'}.`)
  }
  if (!problem && entry.currency && entry.fxAmount && entry.fxRate) {
    const euro = round(entry.fxAmount / entry.fxRate)
    if (Math.abs(euro - entry.amount) > 1) notes.push(`${formatCents(entry.fxAmount)} ${entry.currency} sind zum Kurs ${entry.fxRate.toLocaleString('de-DE', { maximumFractionDigits: 6 })} ${formatEuro(euro)}, gebucht werden ${formatEuro(entry.amount)}.`)
  }
  const discount = problem ? null : discountTax(db, client, typed, id)
  if (discount) notes.push(...discountNote(client, discount))
  let vatId: string | null = null
  if (postings.some((p) => p.vatCode && euCodes.includes(p.vatCode))) {
    vatId = db.value<string>('SELECT vatId FROM partners WHERE clientId = ? AND account IN (?, ?) AND vatId IS NOT NULL', [client.id, mine.account, other.account])
    if (!vatId && !entry.vatId) notes.push('Für die Zusammenfassende Meldung fehlt die USt-IdNr. des Geschäftspartners.')
  }
  return { postings: postings.map((p) => ({ ...p, name: name(p.account) })), balances, problem, notes, vatId }
}

/** A discount lowers the VAT as well; without a key the books would keep the full tax. */
function discountNote(client: Client, { state, key, doc1, kind }: DiscountTax): string[] {
  const tax = kind === 'customer' ? 'Umsatzsteuer' : 'Vorsteuer'
  if (state === 'found') return [`Skonto mit Schlüssel ${key}${doc1 ? ` aus Rechnung ${doc1}` : ' der offenen Rechnung'}.`]
  if (state === 'none' || client.vatMethod === 'none') return []
  const start = `${tax} bleibt unberichtigt (§ 17 Abs. 1 UStG):`
  return [state === 'mixed' ? `${start} Die Rechnung hat mehrere Steuersätze. Bitte den Skonto je Satz mit seinem Schlüssel buchen.` : `${start} Bitte beim Skonto den Schlüssel der Rechnung angeben, oder 40, wenn sie ohne Steuer war.`]
}

export interface Suggestion {
  contra: string
  name: string
  side: 'S' | 'H'
  taxKey: string | null
  text: string | null
  cost1: string | null
  cost2: string | null
  doc1: string | null
  discount: number | null
  /** Why it is offered: an open item, the same amount before, or habit. */
  reason: 'open' | 'amount' | 'often'
  note: string
}
interface SeenRow {
  id: number
  contra: string
  side: 'S' | 'H'
  taxKey: string | null
  text: string | null
  cost1: string | null
  cost2: string | null
  amount: number
  date: string
}

/** Contra account, key and text as booked before on the same account; open items with the same amount come first. */
export function suggestLines(db: Db, client: Client, q: { account: string; contra?: string; amount?: number; side?: 'S' | 'H' }): Suggestion[] {
  const chart = getChart(db, client)
  const account = chart.get(q.account)
  if (!account) return []
  const contra = q.contra && (chart.get(q.contra)?.nr ?? q.contra)
  const columns = 'taxKey, text, cost1, cost2, amount, date'
  const plain = "reversal = 0 AND reversalOf IS NULL AND phase = 'run'"
  const rows = db.all<SeenRow>(
    `SELECT * FROM (SELECT id, contra, side, ${columns} FROM entries WHERE clientId = $clientId AND account = $account AND ($contra IS NULL OR contra = $contra) AND ${plain} ORDER BY id DESC LIMIT 1500)
     UNION ALL
     SELECT * FROM (SELECT id, account, CASE side WHEN 'S' THEN 'H' ELSE 'S' END, ${columns} FROM entries WHERE clientId = $clientId AND contra = $account AND ($contra IS NULL OR account = $contra) AND ${plain} ORDER BY id DESC LIMIT 1500)`,
    { clientId: client.id, account: account.nr, contra },
  )
  const groups = new Map<string, { best: SeenRow; same: boolean; count: number; sideCount: number }>()
  for (const row of rows) {
    const key = `${row.contra}|${row.taxKey ?? ''}`
    const same = q.amount !== undefined && row.amount === q.amount && (!q.side || row.side === q.side)
    const group = groups.get(key)
    if (!group) groups.set(key, { best: row, same, count: 1, sideCount: Number(row.side === q.side) })
    else {
      if ((same && !group.same) || (same === group.same && row.id > group.best.id)) group.best = row
      group.same ||= same
      group.count++
      group.sideCount += Number(row.side === q.side)
    }
  }
  const score = (g: { best: SeenRow; same: boolean; count: number; sideCount: number }) => (g.same ? 1000 : 0) + (q.side && g.sideCount === 0 ? -500 : 0) + Math.log2(1 + g.count) * 10
  const habits = [...groups.values()]
    .sort((a, b) => score(b) - score(a) || b.best.id - a.best.id)
    .slice(0, 5)
    .map(({ best, same, count }): Suggestion => ({
      contra: best.contra, name: chart.get(best.contra)?.name ?? '', side: best.side, taxKey: best.taxKey, text: best.text, cost1: best.cost1, cost2: best.cost2, doc1: null, discount: null,
      reason: same ? 'amount' : 'often', note: same ? `gleicher Betrag am ${formatDate(best.date)}` : count === 1 ? `einmal, am ${formatDate(best.date)}` : `${count}-mal gebucht`,
    }))
  if (contra || !q.amount || !(account.bank || account.cash)) return partnerDefault(db, client, account, habits)
  return [...matchingItems(db, client, q.amount, q.side), ...habits].slice(0, 5)
}

/** A new customer or supplier without history starts with the account and key of the address. */
function partnerDefault(db: Db, client: Client, account: Account, habits: Suggestion[]): Suggestion[] {
  if (!account.partnerId || habits.length) return habits
  const partner = db.one<Partner>('SELECT * FROM partners WHERE id = ? AND clientId = ?', [account.partnerId, client.id])
  if (!partner?.defaultAccount) return habits
  return [{ contra: partner.defaultAccount, name: getChart(db, client).get(partner.defaultAccount)?.name ?? '', side: partner.kind === 'customer' ? 'S' : 'H', taxKey: partner.defaultTaxKey, text: null, cost1: null, cost2: null, doc1: null, discount: null, reason: 'often', note: 'aus der Adresse' }]
}

/** Payments: open invoices whose amount fits, also after cash discount. */
function matchingItems(db: Db, client: Client, amount: number, side?: 'S' | 'H'): Suggestion[] {
  return openItems(db, client.id, side ? { kind: side === 'S' ? 'customer' : 'supplier' } : {})
    .filter((i) => i.open === amount || (i.discount > 0 && i.open - i.discount === amount))
    .slice(0, 4)
    .map((i) => {
      const discount = i.open === amount ? null : i.discount
      const code = discount && db.value<VatCode>("SELECT vatCode FROM postings WHERE entryId = ? AND clientId = ? AND vatRole = 'base'", [i.entryId, client.id])
      return {
        contra: i.account, name: i.name, side: i.kind === 'customer' ? 'S' : 'H', taxKey: code ? keyForCode(code) : null, text: `Zahlung ${i.name}`.slice(0, 60), cost1: null, cost2: null, doc1: i.doc1, discount,
        reason: 'open', note: `offene Rechnung ${i.doc1 ?? ''}${discount ? ', mit Skonto' : ''}`.trim(),
      }
    })
}
