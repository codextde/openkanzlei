import { z } from 'zod'
import { taxKeys } from '../../../core/ledger/taxkeys.ts'
import { expand } from '../../../core/ledger/expand.ts'
import type { Account } from '../../../core/ledger/types.ts'
import { type VatCode, vatRules } from '../../../core/vat/codes.ts'
import { AppError, client, defineModule, zCents, zDate, zId } from '../../module.ts'
import { fiscalYear } from '../clients/index.ts'
import { requireLink } from '../documents/access.ts'
import { checkFunctions, checkTyped, visibleAccounts } from './accounts.ts'
import { chartsApi, chartRoutes } from './chartsApi.ts'
import { forgetChart, getChart } from './chart.ts'
import { ledgerSchema } from './schema.ts'
import { type Batch, balances, commitBatch, complete, deleteEntry, entryPostings, type EntryRow, getEntry, ledgerContext, nextPartnerAccount, openBatch, type Partner, post, reverseEntry, savePartner, updateEntry, verifyChain } from './service.ts'

const account = z.string().regex(/^\d{4,9}$/, 'Kontonummer')
const short = (max: number) => z.string().trim().max(max).nullable().optional()

export const zEntry = z.object({
  date: zDate,
  amount: zCents.nonnegative(),
  side: z.enum(['S', 'H']),
  account,
  contra: account,
  taxKey: short(4),
  doc1: short(36),
  doc2: short(12),
  text: short(60),
  discount: zCents.nonnegative().nullable().optional(),
  cost1: short(36),
  cost2: short(36),
  quantity: z.number().nullable().optional(),
  dueDate: zDate.nullable().optional(),
  serviceDate: zDate.nullable().optional(),
  vatId: short(15),
  country: short(2),
  vatRate: z.number().nullable().optional(),
  currency: short(3),
  fxAmount: zCents.nullable().optional(),
  fxRate: z.number().positive().nullable().optional(),
  documentId: zId.nullable().optional(),
  book: z.enum(['all', 'hgb', 'tax', 'calc']).optional(),
  phase: z.enum(['open', 'run', 'close']).optional(),
  reversal: z.boolean().optional(),
})

const zPartner = {
  kind: z.enum(['customer', 'supplier']),
  account: account.optional(),
  name: z.string().trim().min(1).max(120),
  contact: short(120), street: short(120), zip: short(12), city: short(80), country: z.string().length(2).default('DE'),
  email: short(120), phone: short(40), vatId: short(15), taxNumber: short(20), iban: short(34), bic: short(11), customerNumber: short(40),
  termDays: z.number().int().min(0).max(365).nullable().optional(),
  discountDays: z.number().int().min(0).max(365).nullable().optional(),
  discountPercent: z.number().min(0).max(100).nullable().optional(),
  dunningBlocked: z.boolean().optional(), paymentBlocked: z.boolean().optional(),
  mandateRef: short(35), mandateDate: zDate.nullable().optional(),
  defaultAccount: account.nullable().optional(), defaultTaxKey: short(4), notes: short(4000),
}

/** `standard`: in a chart of the firm, the number of SKR03 or SKR04 whose work the account does. */
export type AccountRow = Pick<Account, 'nr' | 'name' | 'kind' | 'auto' | 'own' | 'bank' | 'cash' | 'partnerId'> & { standard?: string }

export default defineModule({
  migrations: ledgerSchema,
  api: {
    ...chartsApi,
    accounts: client('rewe:read', {}, (c) => {
      const chart = getChart(c.db, c.client)
      return visibleAccounts(c.db, c.client).map(({ nr, name, kind, auto, own, bank, cash, partnerId, like }): AccountRow => ({ nr, name, kind, auto, own, bank, cash, partnerId, ...(chart.own && like && chart.std(like) === nr && { standard: like }) }))
    }),
    account: client('rewe:read', { nr: account }, (c, i) => {
      const found = getChart(c.db, c.client).get(i.nr)
      if (!found) throw new AppError(`Konto ${i.nr} gibt es nicht.`)
      return found
    }),
    saveAccount: client('rewe:write', { nr: account, name: z.string().trim().min(2).max(80), basedOn: account.optional(), props: z.object({ hgb: z.string(), hgbAlt: z.string(), bwa: z.string(), eur: z.string(), auto: z.string(), bank: z.boolean(), cash: z.boolean(), asset: z.boolean() }).partial().default({}) }, (c, i) => {
      const chart = getChart(c.db, c.client)
      if (i.nr.length !== chart.length) throw new AppError(`Sachkonten haben hier ${chart.length} Stellen.`, 'nr')
      const props = checkFunctions(i.nr, { ...i.props, auto: i.props.auto as VatCode | undefined })
      // From now on it is an account of the user, also when a pack brought it.
      c.db.run('INSERT INTO accountOverrides (clientId, nr, name, basedOn, props) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET name = excluded.name, basedOn = excluded.basedOn, props = excluded.props, source = NULL, hidden = 0', [c.clientId, i.nr, i.name, i.basedOn ?? null, JSON.stringify(props)])
      forgetChart(c.db, c.clientId)
      if (!getChart(c.db, c.client).get(i.nr)) throw new AppError('Bitte ein Konto nennen, von dem die Eigenschaften kommen.', 'basedOn')
      c.audit('save', 'account', i.nr, i)
      return true
    }),
    resetAccount: client('rewe:write', { nr: account }, (c, i) => {
      const standardAccount = c.db.value('SELECT 1 FROM postings WHERE clientId = ? AND account = ? LIMIT 1', [c.clientId, i.nr])
      c.db.run('DELETE FROM accountOverrides WHERE clientId = ? AND nr = ?', [c.clientId, i.nr])
      forgetChart(c.db, c.clientId)
      if (standardAccount && !getChart(c.db, c.client).get(i.nr)) throw new AppError('Auf diesem Konto ist gebucht. Es lässt sich nicht löschen.')
      c.audit('reset', 'account', i.nr)
      return true
    }),
    taxKeys: client('rewe:read', {}, () => taxKeys.map((k) => ({ ...k, rate: k.code ? vatRules[k.code].rate : 0, direction: k.code ? vatRules[k.code].direction : null }))),

    batches: client('rewe:read', { fiscalYearId: zId }, (c, i) =>
      c.db.all<Batch & { entries: number; total: number }>(
        `SELECT b.*, COUNT(e.id) AS entries, COALESCE(SUM(e.amount), 0) AS total FROM batches b LEFT JOIN entries e ON e.batchId = b.id
         WHERE b.clientId = ? AND b.fiscalYearId = ? GROUP BY b.id ORDER BY b.start DESC, b.id DESC`,
        [c.clientId, i.fiscalYearId],
      ),
    ),
    createBatch: client('rewe:write', { month: z.string().regex(/^\d{4}-\d\d$/), name: z.string().trim().min(1).max(60) }, (c, i) => ({ id: openBatch(c.db, c.clientId, `${i.month}-01`, 'manual', c.user.id, i.name) })),
    deleteBatch: client('rewe:write', { id: zId }, (c, i) => {
      if (c.db.value('SELECT id FROM entries WHERE batchId = ? LIMIT 1', [i.id])) throw new AppError('In dem Stapel sind noch Buchungen.')
      c.audit('delete', 'batch', i.id)
      return c.db.run('DELETE FROM batches WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes > 0
    }),
    commitBatch: client('rewe:commit', { id: zId }, (c, i) => ({ entries: commitBatch(c.db, c.clientId, i.id, c.user.id) })),
    /** Locks everything of the year up to a month. */
    commitUntil: client('rewe:commit', { fiscalYearId: zId, month: z.string().regex(/^\d{4}-\d\d$/) }, (c, i) => {
      const ids = c.db.all<{ id: number }>("SELECT id FROM batches WHERE clientId = ? AND fiscalYearId = ? AND status = 'open' AND start <= ? ORDER BY start, id", [c.clientId, i.fiscalYearId, `${i.month}-01`])
      return { batches: ids.length, entries: ids.reduce((n, b) => n + commitBatch(c.db, c.clientId, b.id, c.user.id), 0) }
    }),
    verify: client('rewe:read', { fiscalYearId: zId }, (c, i) => verifyChain(c.db, c.clientId, i.fiscalYearId)),

    entries: client(
      'rewe:read',
      { batchId: zId.optional(), fiscalYearId: zId.optional(), account: account.optional(), from: zDate.optional(), to: zDate.optional(), search: z.string().optional(), documentId: zId.optional(), limit: z.number().int().max(5000).default(1000), offset: z.number().int().default(0) },
      (c, i) => {
        const text = i.search?.trim()
        const cents = text ? Number(text.replace(/\./g, '').replace(',', '.')) : Number.NaN
        const params = { clientId: c.clientId, batchId: i.batchId, fy: i.fiscalYearId, account: i.account, from: i.from, to: i.to, documentId: i.documentId, search: text ? `%${text}%` : null, cents: Number.isFinite(cents) ? Math.round(cents * 100) : null }
        const where = `clientId = $clientId AND ($batchId IS NULL OR batchId = $batchId) AND ($fy IS NULL OR fiscalYearId = $fy) AND ($account IS NULL OR account = $account OR contra = $account)
          AND ($from IS NULL OR date >= $from) AND ($to IS NULL OR date <= $to) AND ($documentId IS NULL OR documentId = $documentId)
          AND ($search IS NULL OR text LIKE $search OR doc1 LIKE $search OR doc2 LIKE $search OR account LIKE $search OR contra LIKE $search OR amount = $cents)`
        const totals = c.db.one<{ count: number; amount: number }>(`SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS amount FROM entries WHERE ${where}`, params)!
        const rows = c.db.all<EntryRow>(`SELECT * FROM entries WHERE ${where} ORDER BY date DESC, id DESC LIMIT $limit OFFSET $offset`, { ...params, limit: i.limit, offset: i.offset })
        return { rows, ...totals }
      },
    ),
    entry: client('rewe:read', { id: zId }, (c, i) => ({ entry: getEntry(c.db, c.clientId, i.id), postings: entryPostings(c.db, i.id), reversedBy: c.db.value<number>('SELECT id FROM entries WHERE reversalOf = ?', [i.id]) })),
    /** What a line would post, without booking it. */
    preview: client('rewe:read', { entry: zEntry }, (c, i) => expand(complete(c.db, c.client, i.entry), ledgerContext(getChart(c.db, c.client), c.client))),
    post: client('rewe:write', { entries: z.array(zEntry).min(1).max(2000), batchId: zId.optional() }, (c, i) => {
      for (const entry of i.entries) {
        checkTyped(c.db, c.client, entry)
        requireLink(c, c.clientId, entry.documentId)
      }
      return { ids: post(c.db, c.clientId, i.entries, { userId: c.user.id, batchId: i.batchId }) }
    }),
    update: client('rewe:write', { id: zId, entry: zEntry }, (c, i) => {
      checkTyped(c.db, c.client, i.entry)
      requireLink(c, c.clientId, i.entry.documentId, c.db.value<number>('SELECT documentId FROM entries WHERE id = ? AND clientId = ?', [i.id, c.clientId]))
      updateEntry(c.db, c.clientId, i.id, i.entry, c.user.id)
      return true
    }),
    remove: client('rewe:write', { id: zId }, (c, i) => {
      deleteEntry(c.db, c.clientId, i.id, c.user.id)
      return true
    }),
    reverse: client('rewe:write', { id: zId, date: zDate.optional(), text: z.string().max(60).optional() }, (c, i) => ({ id: reverseEntry(c.db, c.clientId, i.id, { date: i.date, text: i.text, userId: c.user.id }) })),
    /** Balances of single accounts up to a day, for the entry screen. */
    saldo: client('rewe:read', { fiscalYearId: zId, accounts: z.array(account).max(20) }, (c, i) => {
      const all = balances(c.db, c.clientId, fiscalYear(c.db, c.clientId, i.fiscalYearId))
      return Object.fromEntries(i.accounts.map((nr) => [nr, all.get(nr)?.balance ?? 0]))
    }),

    partners: client('rewe:read', { kind: z.enum(['customer', 'supplier']).optional(), search: z.string().optional() }, (c, i) =>
      c.db.all<Partner & { balance: number }>(
        `SELECT p.*, COALESCE((SELECT SUM(debit - credit) FROM postings WHERE clientId = p.clientId AND account = p.account AND (phase <> 'open' OR fiscalYearId = (SELECT MIN(fiscalYearId) FROM postings WHERE clientId = p.clientId AND account = p.account))), 0) AS balance
         FROM partners p WHERE p.clientId = $clientId AND ($kind IS NULL OR p.kind = $kind) AND ($search IS NULL OR p.name LIKE $search OR p.account LIKE $search OR p.city LIKE $search OR p.customerNumber LIKE $search) ORDER BY p.account`,
        { clientId: c.clientId, kind: i.kind, search: i.search ? `%${i.search}%` : null },
      ),
    ),
    partner: client('rewe:read', { id: zId }, (c, i) => {
      const row = c.db.one<Partner>('SELECT * FROM partners WHERE id = ? AND clientId = ?', [i.id, c.clientId])
      if (!row) throw new AppError('Diese Adresse gibt es nicht.')
      return row
    }),
    savePartner: client('rewe:write', { id: zId.optional(), partner: z.object(zPartner) }, (c, i) => {
      const id = savePartner(c.db, c.client, { ...i.partner, dunningBlocked: Number(i.partner.dunningBlocked ?? 0), paymentBlocked: Number(i.partner.paymentBlocked ?? 0) }, i.id)
      c.audit(i.id ? 'update' : 'create', 'partner', id, i.partner)
      return { id }
    }),
    nextPartnerAccount: client('rewe:read', { kind: z.enum(['customer', 'supplier']) }, (c, i) => nextPartnerAccount(c.db, c.client, i.kind)),

    costCenters: client('rewe:read', {}, (c) => c.db.all<{ id: number; dimension: 1 | 2; nr: string; name: string; active: number }>('SELECT id, dimension, nr, name, active FROM costCenters WHERE clientId = ? ORDER BY dimension, nr', [c.clientId])),
    saveCostCenter: client('rewe:write', { dimension: z.union([z.literal(1), z.literal(2)]), nr: z.string().trim().min(1).max(36), name: z.string().trim().min(1).max(80), active: z.boolean().default(true) }, (c, i) => {
      c.db.run('INSERT INTO costCenters (clientId, dimension, nr, name, active) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET name = excluded.name, active = excluded.active', [c.clientId, i.dimension, i.nr, i.name, i.active])
      c.audit('save', 'costCenter', i.nr, i)
      return true
    }),
  },
  routes: chartRoutes,
})
