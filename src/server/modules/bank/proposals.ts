import { addDays, today } from '../../../core/dates.ts'
import { type MatchContext, type MatchEntry, type MatchLine, type MatchPast, type MatchPayment, type MatchRule, type Proposal, proposeAll } from '../../../core/bank/match.ts'
import { sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import type { Client } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { getChart } from '../ledger/chart.ts'
import type { Partner } from '../ledger/service.ts'
import { openItems } from '../opos/service.ts'
import { type BankAccount, bankAccounts, loneEntriesSql, specialAccounts } from './accounts.ts'
import { firmMatches } from './firmRules.ts'
import { foreignOpen, type Rate, rateOn, toEuro } from './rates.ts'
import { isWage, paymentLines, paymentSql, taxKeysOf, toPayment } from './payments.ts'

export interface TransactionRow extends Omit<MatchLine, 'returned' | 'fx'> {
  bankAccountId: number
  statementId: number | null
  valueDate: string
  bic: string | null
  mandateRef: string | null
  creditorId: string | null
  returned: number
  reason: string | null
  fxCurrency: string | null
  fxAmount: number | null
  archived: number
  ignored: number
  note: string | null
  documentId: number | null
}
export const toTransaction = (row: Omit<TransactionRow, 'parts'> & { parts: string }): TransactionRow => readRow('Bankumsatz', row, (r) => ({ ...r, parts: json(r.parts, []) }))

function payments(db: Db, client: Client, a: BankAccount, transit: string): MatchPayment[] {
  const rows = db.all<Parameters<typeof toPayment>[0] & { collective: number; transit: number }>(
    `SELECT x.*, r.collective, r.transit FROM (${paymentSql} WHERE p.clientId = ? AND p.status = 'exported') x JOIN bankRuns r ON r.id = x.runId WHERE x.status = 'exported' AND CASE WHEN x.abroad IS NULL THEN ? ELSE r.bankAccountId = ? END`,
    [client.id, a.currency === 'EUR', a.id],
  )
  const groups = Map.groupBy(rows, (p) => (p.collective || p.purpose === 'salary' ? p.groupId! : `${p.id}`))
  return [...groups.values()].map((list) => {
    const sign = list[0]!.kind === 'transfer' ? -1 : 1
    const amount = sign * sum(list.map((p) => p.amount))
    const single = list.length === 1 ? list[0]! : null
    const lines = list[0]!.transit ? [{ amount, contra: transit, text: single && !isWage(single) ? `Überweisung ${single.name}`.slice(0, 60) : `Sammler ${list[0]!.groupId}` }] : paymentLines(db, client, list.map(toPayment))
    return { ...(single?.abroad ? { fx: { currency: single.currency, amount }, name: single.name } : {}), ids: list.map((p) => p.id), endToEndId: single?.endToEndId ?? null, batchId: list[0]!.groupId, amount, date: list[0]!.date, lines }
  })
}

/** Collected money that goes back because we asked for it: the same bookings the other way round. */
function reversals(db: Db, client: Client): MatchPayment[] {
  const rows = db.all<Parameters<typeof toPayment>[0] & { messageId: string }>(`SELECT x.*, r.messageId FROM (${paymentSql} WHERE p.clientId = ? AND p.recallId IS NOT NULL) x JOIN bankRecalls r ON r.id = x.recallId WHERE r.kind = 'reversal' AND r.documentId IS NOT NULL AND r.transactionId IS NULL`, [client.id])
  return [...Map.groupBy(rows, (r) => r.recallId!).values()].map((list) => ({
    ids: list.map((p) => p.id), endToEndId: list.length === 1 ? list[0]!.endToEndId : null, batchId: `${list[0]!.messageId}-1`, amount: -sum(list.map((p) => p.amount)), date: list[0]!.date,
    lines: paymentLines(db, client, list.map(toPayment)).map(({ itemId: _, settles: __, ...l }) => ({ ...l, amount: -l.amount, text: `Storno ${l.text ?? ''}`.slice(0, 60) })),
  }))
}

/** A line in euro. On an account in another currency it takes the rate of its day; without one there is no value yet. */
export function valued(db: Db, a: BankAccount, t: Pick<TransactionRow, 'amount' | 'date'>): { euro: number | null; rate: Rate | null } {
  if (a.currency === 'EUR') return { euro: t.amount, rate: null }
  const rate = rateOn(db, a.currency, t.date)
  return { euro: rate && toEuro(t.amount, rate.rate), rate }
}

/** Everything the matching needs to know about one bank account. */
export function matchContext(db: Db, client: Client, a: BankAccount, from: string, to: string): MatchContext {
  const nr = specialAccounts(db, client)
  const items = openItems(db, client.id, { asOf: to > today() ? to : today() })
  const inFx = foreignOpen(db, items)
  const euro = a.currency === 'EUR'
  const keys = taxKeysOf(db, client.id, items.map((i) => i.entryId))
  return {
    items: items.map((i) => ({ entryId: i.entryId, account: i.account, partnerId: i.partnerId, name: i.name, kind: i.kind, date: i.date, doc1: i.doc1, open: i.open, documentId: i.documentId, taxKey: keys.get(i.entryId) ?? null, fx: inFx.get(i.entryId) ?? null })),
    partners: db.all<Partner>('SELECT id, account, name, iban, kind, discountDays, discountPercent FROM partners WHERE clientId = ?', [client.id]),
    rules: db.all<MatchRule>('SELECT * FROM bankRules WHERE clientId = ? AND active = 1', [client.id]),
    firmRules: firmMatches(db, client),
    own: bankAccounts(db, client.id).filter((o) => o.id !== a.id && o.iban).map((o) => ({ iban: o.iban!, name: o.name })),
    payments: payments(db, client, a, nr.transit),
    reversals: euro ? reversals(db, client) : [],
    entries: db.all<MatchEntry>(loneEntriesSql, { clientId: client.id, nr: a.account, currency: a.currency, from: addDays(from, -7), to: addDays(to, 7) }),
    rate: (currency, date) => rateOn(db, currency, date)?.rate ?? null,
    transfers: euro || !a.iban ? [] : db.all<{ iban: string; date: string; amount: number }>("SELECT b.iban, t.date, t.amount FROM bankTransactions t JOIN bankAccounts b ON b.id = t.bankAccountId WHERE t.clientId = ? AND t.iban = ? AND b.currency = 'EUR' AND b.iban IS NOT NULL AND t.date BETWEEN ? AND ?", [client.id, a.iban, addDays(from, -7), addDays(to, 7)]),
    past: !euro ? [] : db.all<MatchPast>(
      `SELECT t.date, t.amount, t.iban, t.name, t.endToEndId, CASE WHEN e.account = a.account THEN e.contra ELSE e.account END AS contra, e.taxKey, e.doc1
       FROM bankTransactions t JOIN bankAccounts a ON a.id = t.bankAccountId JOIN bankLinks l ON l.transactionId = t.id JOIN entries e ON e.id = l.entryId
       WHERE t.clientId = ? AND t.date >= ? AND a.currency = 'EUR' AND a.trust = 0 AND (SELECT COUNT(*) FROM bankLinks x WHERE x.transactionId = t.id) = 1 ORDER BY t.date DESC LIMIT 3000`,
      [client.id, addDays(from, -400)],
    ),
    accounts: { transit: nr.transit, fees: nr.fees },
    chart: client.chart,
    deductsVat: client.vatMethod !== 'none' && client.vatPeriod !== 'none',
  }
}

export function proposalsFor(db: Db, client: Client, a: BankAccount, list: TransactionRow[]): Map<number, Proposal> {
  const lines = list.flatMap<MatchLine>((t) => {
    if (a.currency === 'EUR') return [{ ...t, returned: Boolean(t.returned), fx: t.fxCurrency ? { currency: t.fxCurrency, amount: t.fxAmount! } : null }]
    const { euro, rate } = valued(db, a, t)
    return euro === null ? [] : [{ ...t, returned: Boolean(t.returned), amount: euro, fee: toEuro(t.fee, rate!.rate), parts: [], fx: { currency: a.currency, amount: t.amount, own: true } }]
  })
  if (lines.length === 0) return new Map()
  const dates = lines.map((t) => t.date).sort()
  const context = matchContext(db, client, a, dates[0]!, dates.at(-1)!)
  if (!a.trust) {
    const all = proposeAll(lines, context)
    // Hints name accounts of SKR03 and SKR04.
    for (const p of all.values()) if (p.kind === 'hint' && p.lines[0]) p.lines[0].contra = getChart(db, client).std(p.lines[0].contra)
    return all
  }
  // Money of others: what is booked already is found, everything else waits on the account for it.
  const booked = proposeAll(lines, { ...context, items: [], partners: [], rules: [], firmRules: [], own: [], payments: [], past: [] })
  const { trust } = specialAccounts(db, client)
  return new Map(lines.map((t) => {
    const hit = booked.get(t.id)
    return [t.id, hit?.kind === 'entry' ? hit : { kind: 'hint', lines: [{ amount: t.amount, contra: trust, text: (t.name ?? t.text).slice(0, 60) }], confidence: 0.6, reason: 'Anderkonto: fremdes Geld' } satisfies Proposal]
  }))
}
