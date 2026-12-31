import { z } from 'zod'
import { addDays, today } from '../../../core/dates.ts'
import { bankOf, ibanProblem } from '../../../core/bank/iban.ts'
import { parseTaxKey } from '../../../core/ledger/taxkeys.ts'
import type { Db } from '../../db.ts'
import { AppError, client, type ClientCtx, firm, zCents, zDate, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { visibleClients } from '../../access.ts'
import { getChart } from '../ledger/chart.ts'
import { type EntryRow, updateEntry } from '../ledger/service.ts'
import { readDoc, requireLink, sightSql } from '../documents/access.ts'
import type { DocumentRow } from '../files/service.ts'
import { bankAccounts, bookedSql, freeLedgerAccounts, getBankAccount, loneEntriesSql, reconcile, saveBankAccount, startAt } from './accounts.ts'
import { bookMany, getTransaction, undoTransaction } from './booking.ts'
import { checkChain } from './importer.ts'
import { liquidity } from './liquidity.ts'
import { proposalsFor, toTransaction, valued } from './proposals.ts'
import { ensureRates } from '../booking/fx.ts'
import { noteReturn } from './returns.ts'
import { currenciesInUse, foreignPositions, rateOn, refreshRates } from './rates.ts'

const account = z.string().regex(/^\d{4,9}$/, 'Kontonummer')
const short = (max: number) => z.string().trim().max(max).nullable().optional()
const zLine = z.object({ amount: zCents, contra: account, taxKey: short(4), doc1: short(36), text: short(60), discount: zCents.nonnegative().nullable().optional(), cost1: short(36), cost2: short(36), documentId: zId.nullable().optional(), itemId: zId.nullable().optional(), settles: zCents.nullable().optional() })

const needsLedger = (c: ClientCtx) => {
  if (!c.can('rewe:write')) throw new AppError('Zum Buchen fehlt das Recht am Rechnungswesen.', undefined, 403)
}

export interface Booking {
  entryId: number
  contra: string
  contraName: string
  amount: number
  taxKey: string | null
  doc1: string | null
  text: string | null
  discount: number | null
  locked: boolean
  /** Made from this statement line, not only linked. */
  own: boolean
}
function bookingsOf(db: Db, c: ClientCtx, ids: number[]): Map<number, Booking[]> {
  const chart = getChart(db, c.client)
  const rows = db.all<{ transactionId: number; id: number; contra: string; amount: number; taxKey: string | null; doc1: string | null; text: string | null; discount: number | null; journalNo: number | null; origin: string | null }>(
    `SELECT l.transactionId, e.id, CASE WHEN e.account = a.account THEN e.contra ELSE e.account END AS contra, e.taxKey, e.doc1, e.text, e.discount, e.journalNo, e.origin,
       COALESCE((SELECT SUM(p.debit - p.credit) FROM postings p WHERE p.entryId = e.id AND p.account = a.account), CASE e.side WHEN 'S' THEN e.amount ELSE -e.amount END) AS amount
     FROM bankLinks l JOIN entries e ON e.id = l.entryId JOIN bankTransactions t ON t.id = l.transactionId JOIN bankAccounts a ON a.id = t.bankAccountId
     WHERE t.clientId = ? AND l.transactionId IN (SELECT value FROM json_each(?)) ORDER BY e.id`,
    [c.clientId, JSON.stringify(ids)],
  )
  const result = new Map<number, Booking[]>()
  for (const r of rows) {
    const booking = { entryId: r.id, contra: r.contra, contraName: chart.get(r.contra)?.name ?? '', amount: r.amount, taxKey: r.taxKey, doc1: r.doc1, text: r.text, discount: r.discount, locked: r.journalNo !== null, own: r.origin === `bank:${r.transactionId}` }
    result.set(r.transactionId, [...(result.get(r.transactionId) ?? []), booking])
  }
  return result
}

export const statementsApi = {
  accounts: client('bank:read', {}, (c) => {
    const open = new Map(
      c.db.all<{ id: number; open: number; last: string | null }>(
        `SELECT t.bankAccountId AS id, SUM(t.ignored = 0 AND t.archived = 0 AND NOT EXISTS (SELECT 1 FROM bankLinks l WHERE l.transactionId = t.id)) AS open, MAX(t.date) AS last FROM bankTransactions t WHERE t.clientId = ? GROUP BY t.bankAccountId`,
        [c.clientId],
      ).map((r) => [r.id, r]),
    )
    return bankAccounts(c.db, c.clientId).map((a) => {
      const state = reconcile(c.db, a, today())
      return { ...a, active: Boolean(a.active), trust: Boolean(a.trust), open: open.get(a.id)?.open ?? 0, last: state.date, balance: state.bank, ledger: state.ledger, difference: state.difference, gaps: checkChain(c.db, a.id).filter((s) => s.gap).length }
    })
  }),
  freeLedgerAccounts: client('bank:read', {}, (c) => freeLedgerAccounts(c.db, c.client)),
  checkIban: client('bank:read', { iban: z.string().max(60) }, (_, i) => ({ problem: ibanProblem(i.iban), bank: bankOf(i.iban) })),
  saveAccount: client(
    'bank:write',
    { id: zId.optional(), kind: z.enum(['giro', 'savings', 'loan', 'card', 'wallet']), name: z.string().trim().min(2, 'Name fehlt').max(60), account, iban: short(42), bic: short(11), holder: short(70), startDate: zDate.nullable().optional(), startBalance: zCents.nullable().optional(), active: z.boolean().default(true), currency: z.string().regex(/^[A-Z]{3}$/, 'Drei Buchstaben, zum Beispiel USD').optional(), trust: z.boolean().optional() },
    (c, { id, ...input }) => {
      const saved = saveBankAccount(c.db, c.client, input, id)
      c.audit(id ? 'update' : 'create', 'bankAccount', saved, input)
      return { id: saved }
    },
  ),
  removeAccount: client('bank:write', { id: zId }, (c, i) => {
    getBankAccount(c.db, c.clientId, i.id)
    if (c.db.value('SELECT 1 FROM bankTransactions WHERE bankAccountId = ? LIMIT 1', [i.id]) || c.db.value('SELECT 1 FROM bankRuns WHERE bankAccountId = ? LIMIT 1', [i.id])) throw new AppError('Zu diesem Konto gibt es Umsätze oder Zahlungsdateien. Bitte stattdessen auf „nicht mehr genutzt“ setzen.')
    c.db.run('DELETE FROM bankStatements WHERE bankAccountId = ?', [i.id])
    c.audit('delete', 'bankAccount', i.id)
    return c.db.remove('bankAccounts', i.id) > 0
  }),

  statements: client('bank:read', { accountId: zId }, (c, i) => checkChain(c.db, getBankAccount(c.db, c.clientId, i.accountId).id).reverse()),
  removeStatement: client('bank:write', { id: zId }, (c, i) => {
    const row = c.db.one<{ id: number }>('SELECT id FROM bankStatements WHERE id = ? AND clientId = ?', [i.id, c.clientId])
    if (!row) throw new AppError('Diesen Kontoauszug gibt es nicht.')
    if (c.db.value('SELECT 1 FROM bankTransactions t JOIN bankLinks l ON l.transactionId = t.id WHERE t.statementId = ? LIMIT 1', [i.id])) throw new AppError('Aus diesem Auszug sind schon Umsätze gebucht. Bitte zuerst die Buchungen zurücknehmen.')
    c.db.run('DELETE FROM bankTransactions WHERE statementId = ?', [i.id])
    c.db.remove('bankStatements', i.id)
    c.audit('delete', 'bankStatement', i.id)
    return true
  }),
  /** Older statements are only kept; their lines can still be offered for booking. */
  archiveStatement: client('bank:write', { id: zId, archived: z.boolean() }, (c, i) => {
    const row = c.db.one<{ bankAccountId: number; fromDate: string | null; opening: number | null }>('SELECT bankAccountId, fromDate, opening FROM bankStatements WHERE id = ? AND clientId = ?', [i.id, c.clientId])
    if (!row) throw new AppError('Diesen Kontoauszug gibt es nicht.')
    c.db.tx(() => {
      if (!i.archived && row.fromDate && row.opening !== null) startAt(c.db, row.bankAccountId, row.fromDate, row.opening)
      c.db.update('bankStatements', i.id, { archived: i.archived })
      c.db.run('UPDATE bankTransactions SET archived = ? WHERE statementId = ?', [i.archived, i.id])
      if (!i.archived) for (const t of c.db.all<{ id: number }>('SELECT id FROM bankTransactions WHERE statementId = ? AND returned = 1 AND id NOT IN (SELECT transactionId FROM bankReturns WHERE transactionId IS NOT NULL)', [i.id])) noteReturn(c.db, t.id)
    })
    c.audit(i.archived ? 'archive' : 'restore', 'bankStatement', i.id)
    return true
  }),
  reconcile: client('bank:read', { accountId: zId, until: zDate }, (c, i) => {
    const a = getBankAccount(c.db, c.clientId, i.accountId)
    const state = reconcile(c.db, a, i.until)
    const range = { clientId: c.clientId, nr: a.account, currency: a.currency, from: a.startDate ?? '0000-01-01', to: state.date ?? i.until }
    return {
      ...state,
      startDate: a.startDate,
      openLines: c.db.all<{ id: number; date: string; name: string | null; text: string; amount: number }>(
        `SELECT id, date, name, text, amount - booked AS amount FROM (SELECT t.id, t.date, t.name, t.text, t.amount, ${bookedSql} AS booked FROM bankTransactions t JOIN bankAccounts a ON a.id = t.bankAccountId WHERE a.id = ? AND t.date <= ? AND t.archived = 0) WHERE amount <> booked ORDER BY date, id LIMIT 200`,
        [a.id, range.to],
      ),
      loneEntries: c.db.all<{ id: number; date: string; text: string | null; doc1: string | null; amount: number }>(`${loneEntriesSql} ORDER BY date, id LIMIT 200`, range),
    }
  }),

  transactions: client(
    'bank:read',
    { accountId: zId, state: z.enum(['open', 'booked', 'ignored', 'archived', 'all']).default('open'), from: zDate, to: zDate, search: z.string().trim().max(100).optional(), limit: z.number().int().max(1000).default(300), offset: z.number().int().min(0).default(0) },
    async (c, i) => {
      const a = getBankAccount(c.db, c.clientId, i.accountId)
      await ensureRates(c.db, currenciesInUse(c.db, c.clientId), i.to < today() ? i.to : today())
      const linked = 'EXISTS (SELECT 1 FROM bankLinks l WHERE l.transactionId = t.id)'
      const cents = i.search ? Math.round(Number(i.search.replace(/\./g, '').replace(',', '.')) * 100) : Number.NaN
      const params = { account: a.id, from: i.from, to: i.to, search: i.search ? `%${i.search}%` : null, cents: Number.isFinite(cents) ? Math.abs(cents) : null }
      const base = `t.bankAccountId = $account AND ($search IS NULL OR t.name LIKE $search OR t.text LIKE $search OR t.iban LIKE $search OR t.type LIKE $search OR ABS(t.amount) = $cents)`
      const period = 't.date >= $from AND t.date <= $to'
      const counts = c.db.one<{ open: number; booked: number; ignored: number; archived: number }>(`SELECT COALESCE(SUM(NOT ${linked} AND ignored = 0 AND archived = 0), 0) AS open, COALESCE(SUM(${linked}), 0) AS booked, COALESCE(SUM(NOT ${linked} AND ignored = 1 AND archived = 0), 0) AS ignored, COALESCE(SUM(archived), 0) AS archived FROM bankTransactions t WHERE ${base} AND ${period}`, params)!
      const earlier = c.db.value<number>(`SELECT COUNT(*) FROM bankTransactions t WHERE t.bankAccountId = ? AND t.date < ? AND ignored = 0 AND archived = 0 AND NOT ${linked}`, [a.id, i.from])!
      const state = { open: `AND NOT ${linked} AND ignored = 0 AND archived = 0`, booked: `AND ${linked}`, ignored: `AND NOT ${linked} AND ignored = 1 AND archived = 0`, archived: 'AND archived = 1', all: '' }[i.state]
      const order = i.state === 'open' ? 't.date, t.id' : 't.date DESC, t.id DESC'
      const rows = readRows('Bankumsatz', c.db.all<Parameters<typeof toTransaction>[0]>(`SELECT t.* FROM bankTransactions t WHERE ${base} AND ${period} ${state} ORDER BY ${order} LIMIT $limit OFFSET $offset`, { ...params, limit: i.limit, offset: i.offset }), toTransaction)
      const bookings = bookingsOf(c.db, c, rows.map((r) => r.id))
      const proposals = proposalsFor(c.db, c.client, a, rows.filter((r) => !bookings.has(r.id) && !r.ignored && !r.archived))
      const chart = getChart(c.db, c.client)
      const named = new Set([...proposals.values()].flatMap((p) => p.lines.map((l) => l.contra)))
      return {
        rows: rows.map((r) => ({ ...r, ...valued(c.db, a, r), ignored: Boolean(r.ignored), proposal: proposals.get(r.id) ?? null, bookings: bookings.get(r.id) ?? [] })),
        counts, earlier,
        names: Object.fromEntries([...named].map((nr) => [nr, chart.get(nr)?.name ?? ''])),
      }
    },
  ),
  book: client('bank:write', { items: z.array(z.object({ id: zId, lines: z.array(zLine).max(60).default([]), entryIds: z.array(zId).max(60).optional(), paymentIds: z.array(zId).max(5000).optional() })).min(1).max(1000) }, (c, i) => {
    needsLedger(c)
    for (const item of i.items) for (const l of item.lines) requireLink(c, c.clientId, l.documentId)
    return bookMany(c.db, c.clientId, i.items, c.user.id)
  }),
  undo: client('bank:write', { ids: z.array(zId).min(1).max(500) }, (c, i) => {
    needsLedger(c)
    for (const id of i.ids) undoTransaction(c.db, c.clientId, id, c.user.id)
    return { count: i.ids.length }
  }),
  /** Lines that need no booking here, e.g. twice on two statements. */
  ignore: client('bank:write', { id: zId, ignored: z.boolean(), note: short(200) }, (c, i) => {
    getTransaction(c.db, c.clientId, i.id)
    c.db.update('bankTransactions', i.id, { ignored: i.ignored, note: i.ignored ? (i.note ?? null) : null })
    c.audit(i.ignored ? 'ignore' : 'restore', 'bankTransaction', i.id)
    return true
  }),
  /** Bookings on the bank account that could be this line. */
  candidates: client('bank:read', { id: zId, search: z.string().trim().max(60).optional() }, (c, i) => {
    const tx = getTransaction(c.db, c.clientId, i.id)
    const a = getBankAccount(c.db, c.clientId, tx.bankAccountId)
    return c.db.all<{ id: number; date: string; text: string | null; doc1: string | null; contra: string; amount: number }>(
      `${loneEntriesSql} AND amount * $amount > 0 AND ($search IS NULL OR text LIKE $search OR doc1 LIKE $search) ORDER BY ABS(amount - $amount), ABS(julianday(date) - julianday($date)) LIMIT 40`,
      { clientId: c.clientId, nr: a.account, currency: a.currency, from: a.startDate ? addDays(a.startDate, -30) : '0000-01-01', to: '9999-12-31', amount: tx.amount, date: tx.date, search: i.search ? `%${i.search}%` : null },
    )
  }),
  /** Receipts that fit by amount, number or name. */
  documentsFor: client('bank:read', { id: zId, search: z.string().trim().max(60).optional() }, (c, i) => {
    if (!c.can('belege:read')) return []
    const tx = getTransaction(c.db, c.clientId, i.id)
    return c.db.all<Pick<DocumentRow, 'id' | 'name' | 'title' | 'number' | 'date' | 'partnerName' | 'amount' | 'kind'>>(
      `SELECT id, name, title, number, date, partnerName, amount, kind FROM documents d WHERE ${sightSql(c)} AND d.deletedAt IS NULL AND kind IN ('invoice_in','invoice_out','receipt','contract','letter','other')
         AND ($search IS NOT NULL AND (name LIKE $search OR title LIKE $search OR number LIKE $search OR partnerName LIKE $search) OR $search IS NULL AND (ABS(amount) = ABS($amount) OR (length(number) >= 4 AND instr($text, number) > 0) OR partnerName = $name))
       ORDER BY ABS(amount) = ABS($amount) DESC, date DESC LIMIT 30`,
      { clientId: c.clientId, amount: tx.amount, text: tx.text, name: tx.name, search: i.search ? `%${i.search}%` : null },
    )
  }),
  attach: client('bank:write', { id: zId, documentId: zId.nullable() }, (c, i) => {
    const before = getTransaction(c.db, c.clientId, i.id).documentId
    if (i.documentId && i.documentId !== before) readDoc(c, i.documentId)
    c.db.run('UPDATE bankTransactions SET documentId = ? WHERE id = ?', [i.documentId, i.id])
    // Bookings that are not locked yet get the receipt as well.
    for (const e of c.db.all<EntryRow>('SELECT * FROM entries WHERE clientId = ? AND origin = ? AND journalNo IS NULL', [c.clientId, `bank:${i.id}`])) updateEntry(c.db, c.clientId, e.id, { ...e, reversal: Boolean(e.reversal), documentId: i.documentId }, c.user.id)
    c.audit('attach', 'bankTransaction', i.id, { documentId: i.documentId })
    return true
  }),
  rules: client('bank:read', {}, (c) => {
    const chart = getChart(c.db, c.client)
    return c.db
      .all<{ id: number; iban: string | null; name: string | null; text: string | null; direction: 'in' | 'out' | null; minAmount: number | null; maxAmount: number | null; account: string; taxKey: string | null; bookingText: string | null; cost1: string | null; cost2: string | null; source: 'user' | 'learned'; hits: number; active: number }>(
        `SELECT r.id, r.iban, COALESCE(r.name, (SELECT t.name FROM bankTransactions t WHERE t.clientId = r.clientId AND t.iban = r.iban AND t.name IS NOT NULL ORDER BY t.date DESC LIMIT 1)) AS name, r.text, r.direction, r.minAmount, r.maxAmount, r.account, r.taxKey, r.bookingText, r.cost1, r.cost2, r.source, r.hits, r.active
         FROM bankRules r WHERE r.clientId = ? ORDER BY r.source DESC, name`,
        [c.clientId],
      )
      .map((r) => ({ ...r, active: Boolean(r.active), accountName: chart.get(r.account)?.name ?? '' }))
  }),
  saveRule: client(
    'bank:write',
    { id: zId.optional(), iban: short(42), name: short(70), text: short(100), direction: z.enum(['in', 'out']).nullable().default(null), minAmount: zCents.nonnegative().nullable().default(null), maxAmount: zCents.nonnegative().nullable().default(null), account, taxKey: short(4), bookingText: short(60), cost1: short(36), cost2: short(36), active: z.boolean().default(true) },
    (c, { id, ...r }) => {
      const row = { ...r, iban: r.iban?.replace(/\s/g, '').toUpperCase() || null, name: r.name || null, text: r.text || null, taxKey: r.taxKey || null, bookingText: r.bookingText || null, cost1: r.cost1 || null, cost2: r.cost2 || null }
      if (!row.iban && !row.name && !row.text) throw new AppError('Eine Regel braucht einen Namen, eine IBAN oder einen Text, an dem sie den Umsatz erkennt.', 'name')
      if (row.minAmount !== null && row.maxAmount !== null && row.minAmount > row.maxAmount) throw new AppError('Der kleinste Betrag ist größer als der größte.', 'minAmount')
      if (!getChart(c.db, c.client).get(row.account)) throw new AppError(`Konto ${row.account} gibt es nicht.`, 'account')
      if (row.taxKey && !parseTaxKey(row.taxKey)) throw new AppError(`Den Steuerschlüssel ${row.taxKey} gibt es nicht.`, 'taxKey')
      if (id) {
        if (!c.db.value('SELECT id FROM bankRules WHERE id = ? AND clientId = ?', [id, c.clientId])) throw new AppError('Diese Regel gibt es nicht.')
        c.db.update('bankRules', id, { ...row, source: 'user' })
      } else id = c.db.insert('bankRules', { ...row, clientId: c.clientId, source: 'user', createdAt: new Date().toISOString() })
      c.audit('save', 'bankRule', id, row)
      return { id }
    },
  ),
  removeRule: client('bank:write', { id: zId }, (c, i) => {
    c.audit('delete', 'bankRule', i.id)
    return c.db.run('DELETE FROM bankRules WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes > 0
  }),
  liquidity: client('bank:read', {}, (c) => liquidity(c.db, c.client)),
  /** Rates of the ECB for the currencies of the client, and what it holds and owes in them. */
  foreign: client('bank:read', { asOf: zDate }, async (c, i) => {
    const currencies = currenciesInUse(c.db, c.clientId)
    await ensureRates(c.db, currencies, i.asOf < today() ? i.asOf : today())
    return { rates: currencies.map((currency) => ({ currency, rate: rateOn(c.db, currency, i.asOf) })), positions: foreignPositions(c.db, c.clientId, i.asOf) }
  }),
  loadRates: client('bank:write', {}, async (c) => {
    const quoted = await refreshRates(c.db, currenciesInUse(c.db, c.clientId))
    if (quoted.length === 0) throw new AppError('Die EZB hat gerade keine Kurse geliefert. Bitte später noch einmal versuchen. Den Betrag in Euro können Sie bei jeder Buchung auch selbst eintragen.')
    return { quoted }
  }),
  /** Clients with lines waiting, for the start page of the firm. */
  waiting: firm('bank:read', {}, (c) => {
    const ids = visibleClients(c.db, c.user, 'bank:read')
    return c.db.all<{ clientId: number; name: string; open: number; oldest: string; last: string }>(
      `SELECT c.id AS clientId, c.name, COUNT(*) AS open, MIN(t.date) AS oldest, (SELECT MAX(date) FROM bankTransactions x WHERE x.clientId = c.id) AS last
       FROM bankTransactions t JOIN clients c ON c.id = t.clientId JOIN bankAccounts a ON a.id = t.bankAccountId WHERE t.ignored = 0 AND t.archived = 0 AND a.trust = 0 AND NOT EXISTS (SELECT 1 FROM bankLinks l WHERE l.transactionId = t.id) AND c.archived = 0 AND c.id IN (SELECT value FROM json_each(?))
       GROUP BY c.id ORDER BY oldest`,
      [JSON.stringify(ids)],
    )
  }),
}
