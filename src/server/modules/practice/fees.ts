import { z } from 'zod'
import { addDays, formatDate, today } from '../../../core/dates.ts'
import { suggestTaxCase, type TaxCase } from '../../../core/einvoice/sales.ts'
import { sum } from '../../../core/money.ts'
import { activityLabel, computeLine, type Figures, type FeeLine, type FeeLineInput, hectaresOf, lineKinds, type LineKind, monthlyServices, postage, totals, yearlyBooks } from '../../../core/practice/fee.ts'
import { periodLabel } from '../../../core/practice/schedule.ts'
import { getClient, visibleClients } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, type Ctx, firm, zCents, zDate, zId, zMonth } from '../../module.ts'
import { readRows } from '../../rows.ts'
import type { EngagementRow } from './engagements.ts'
import { autoValue, clientFees, feeSettings, isBilled, lastMonth, monthSpan, openMonths, orderedOf, servicesOf } from './feeData.ts'
import { monthlyKinds } from './kinds.ts'
import { inSight, mustSee, rowOf, seen } from './rights.ts'
import type { TimeRow } from './times.ts'
import { figures } from './values.ts'

export interface InvoiceRow {
  id: number
  number: string | null
  kind: 'invoice' | 'advance' | 'credit'
  clientId: number
  status: 'draft' | 'issued'
  date: string
  serviceFrom: string | null
  serviceTo: string | null
  due: string
  title: string
  net: number
  taxCase: TaxCase
  vatRate: number
  vat: number
  gross: number
  /** Gross amount of the paid advances taken off. */
  deducted: number
  intro: string | null
  closing: string | null
  recipient: string | null
  postage: number
  timesheet: number
  payment: 'transfer' | 'debit'
  cancels: number | null
  cancelledBy: number | null
  run: string | null
  documentId: number | null
  eDocumentId: number | null
  eFormat: 'zugferd' | 'xrechnung' | null
  signedBy: number | null
  issuedAt: string | null
  sentAt: string | null
  sentTo: string | null
  collectedAt: string | null
  bookedEntryId: number | null
  dunningLevel: number
  dunnedAt: string | null
  dunningBlocked: number
  createdAt: string
  createdBy: number | null
}
export interface LineRow extends Omit<FeeLine, 'kind' | 'warnings' | 'quantity'> {
  id: number
  invoiceId: number
  position: number
  kind: LineKind | 'postage'
  quantity: number
}
export interface ExpenseRow {
  id: number
  clientId: number
  engagementId: number | null
  date: string
  text: string
  amount: number
  invoiceId: number | null
}

/** What a customer still has to pay: less paid advances, corrections and payments. */
export const openSql = `(i.gross - i.deducted + COALESCE((SELECT SUM(gross - deducted) FROM feeInvoices WHERE cancels = i.id AND status = 'issued'), 0) - COALESCE((SELECT SUM(amount) FROM feePayments WHERE invoiceId = i.id), 0))`
export const linesOf = (db: Db, invoiceId: number) => db.all<LineRow>('SELECT * FROM feeLines WHERE invoiceId = ? ORDER BY position', [invoiceId])
export const loadInvoice = (c: Ctx, id: number) => rowOf<InvoiceRow>(c, 'feeInvoices', id, 'Diese Rechnung')
export function draftOf(c: Ctx, id: number): InvoiceRow {
  const row = loadInvoice(c, id)
  if (row.status !== 'draft') throw new AppError('Diese Rechnung ist schon ausgestellt. Ändern geht nur mit einer Korrektur.')
  return row
}

const openTimes = (db: Db, clientId: number) => db.all<TimeRow>('SELECT * FROM workTimes WHERE clientId = ? AND billable = 1 AND invoiceId IS NULL ORDER BY date, id', [clientId])
const openExpenses = (db: Db, clientId: number) => db.all<ExpenseRow>('SELECT * FROM feeExpenses WHERE clientId = ? AND invoiceId IS NULL ORDER BY date', [clientId])
/** Paid advances that no final invoice has taken off yet (§ 14 Abs. 5 UStG). */
export const paidAdvances = (db: Db, clientId: number) =>
  db.all<InvoiceRow>(`SELECT i.* FROM feeInvoices i WHERE i.clientId = ? AND i.kind = 'advance' AND i.status = 'issued' AND i.cancelledBy IS NULL AND ${openSql} <= 0 AND NOT EXISTS (SELECT 1 FROM feeDeductions WHERE advanceId = i.id) ORDER BY i.date`, [clientId])

/** Lines an engagement would bring onto the next invoice. */
function linesFor(db: Db, e: EngagementRow, client: Client, known: Figures, times: TimeRow[], until: string): FeeLineInput[] {
  const own = times.filter((t) => t.engagementId === e.id)
  const ordered = orderedOf(e)
  if (e.billing === 'none') return []
  if (e.billing === 'hours') return hourLines(own, e)
  if (e.billing === 'flat') return e.fee && !isBilled(db, e.id) ? [{ engagementId: e.id, kind: 'flat', text: e.title, quantity: 1, rate: e.fee }] : []
  if (e.billing === 'monthly') return e.fee ? openMonths(db, e, until).map((m) => ({ engagementId: e.id, kind: 'flat', text: `${e.title.replace(/ \d{4}$/, '')} ${periodLabel(m)}`, quantity: 1, rate: e.fee, period: m, ordered })) : []
  const services = servicesOf(db, e, client)
  const line = (s: (typeof services)[number], quantity: number, period: string | null): FeeLineInput => ({ engagementId: e.id, kind: 'stbvv', service: s.service, text: activityLabel(s.service).replace(/, (je Monat|jährlich)$/, '') + (period ? ` ${periodLabel(period)}` : ` ${e.year}`), value: s.value ?? autoValue(s.service, known, ordered, period), rate: s.rate, hectares: s.hectares ?? hectaresOf(s.service, known), quantity, period, ordered })
  if (monthlyKinds.includes(e.kind)) {
    const over = e.status === 'done' || until >= (e.due ?? `${e.year}-12-31`).slice(0, 7)
    const yearly = over ? services.filter((s) => yearlyBooks.includes(s.service) && !isBilled(db, e.id, s.service)) : []
    return [...openMonths(db, e, until).flatMap((m) => services.filter((s) => monthlyServices.includes(s.service)).map((s) => line(s, s.quantity, m))), ...yearly.map((s) => line(s, s.quantity, null))]
  }
  return isBilled(db, e.id) ? [] : services.map((s) => line(s, s.quantity, null))
}
/** § 9 Abs. 2 StBVV: hours at the same rate may be one line. */
function hourLines(times: TimeRow[], e: EngagementRow | null): FeeLineInput[] {
  return [...Map.groupBy(times, (t) => t.rate)].map(([rate, list]) => {
    const from = list[0]!.date
    const to = list.at(-1)!.date
    return { engagementId: e?.id ?? null, kind: 'hours', text: `${e?.title ?? 'Weitere Beratung'}, ${from === to ? formatDate(from) : `${formatDate(from)} bis ${formatDate(to)}`}`, quantity: 1, minutes: sum(list.map((t) => t.minutes)), rate }
  })
}

export interface Proposal {
  clientId: number
  lines: FeeLineInput[]
  timeIds: number[]
  expenses: ExpenseRow[]
}
export function propose(db: Db, clientId: number, until = lastMonth(), only?: number[]): Proposal {
  const client = getClient(db, clientId)
  const known = new Map<number, Figures>()
  const times = openTimes(db, clientId).filter((t) => t.date.slice(0, 7) <= until || until >= today().slice(0, 7))
  const engagements = db.all<EngagementRow>('SELECT * FROM engagements WHERE clientId = ? ORDER BY year, id', [clientId]).filter((e) => !only || only.includes(e.id))
  const ready = engagements.filter((e) => only || e.billing === 'hours' || e.billing === 'monthly' || monthlyKinds.includes(e.kind) || e.status === 'done')
  const lines = ready.flatMap((e) => {
    if (!known.has(e.year)) known.set(e.year, figures(db, clientId, e.year))
    return linesFor(db, e, client, known.get(e.year)!, times, until)
  })
  const loose = only ? [] : times.filter((t) => t.engagementId === null)
  const used = new Set(lines.map((l) => l.engagementId))
  return { clientId, lines: [...lines, ...hourLines(loose, null)], timeIds: [...times.filter((t) => t.engagementId !== null && used.has(t.engagementId)), ...loose].map((t) => t.id), expenses: only ? openExpenses(db, clientId).filter((x) => x.engagementId === null || only.includes(x.engagementId)) : openExpenses(db, clientId) }
}

/** Recomputes everything from the inputs; the browser never decides an amount. */
export function writeLines(db: Db, invoice: InvoiceRow, inputs: FeeLineInput[], advanceIds: number[]): string[] {
  const lines = inputs.map(computeLine)
  const extra = invoice.postage && invoice.kind === 'invoice' ? postage(lines) : { amount: 0, matters: 0 }
  db.run('DELETE FROM feeLines WHERE invoiceId = ?', [invoice.id])
  const write = (l: Omit<FeeLine, 'kind' | 'warnings'> & { kind: LineRow['kind'] }, position: number) =>
    db.insert('feeLines', { invoiceId: invoice.id, position, engagementId: l.engagementId, kind: l.kind, service: l.service, law: l.law, table: l.table, text: l.text, value: l.value, rate: l.rate, hectares: l.hectares, quantity: l.quantity, minutes: l.minutes, fullFee: l.fullFee, amount: l.amount, period: l.period, ordered: l.ordered, detail: l.detail })
  lines.forEach(({ warnings: _, ...l }, n) => write(l, n))
  if (extra.amount > 0) write({ kind: 'postage', text: 'Post- und Telekommunikation, pauschal', law: '§ 16 StBVV', table: null, fullFee: null, quantity: extra.matters, rate: null, amount: extra.amount, detail: extra.matters > 1 ? `${extra.matters} Angelegenheiten` : null }, lines.length)
  const t = totals([...lines.map((l) => l.amount), extra.amount], invoice.vatRate)
  db.run('DELETE FROM feeDeductions WHERE invoiceId = ?', [invoice.id])
  let deducted = 0
  if (advanceIds.length) {
    const paid = new Map(paidAdvances(db, invoice.clientId).map((a) => [a.id, a]))
    for (const id of advanceIds) {
      const advance = paid.get(id)
      if (!advance) throw new AppError('Dieser Vorschuss ist nicht bezahlt oder schon verrechnet.')
      db.insert('feeDeductions', { invoiceId: invoice.id, advanceId: id, net: advance.net, vat: advance.vat })
      deducted += advance.gross
    }
    if (deducted > t.gross) throw new AppError('Die Vorschüsse sind höher als die Rechnung. Bitte einen Vorschuss weglassen oder zurückzahlen.')
  }
  db.update('feeInvoices', invoice.id, { ...t, deducted })
  return [...new Set(lines.flatMap((l) => l.warnings.map((w) => `${l.text}: ${w}`)))]
}

/** § 3a Abs. 2 UStG: advice to a business abroad is taxed there, the customer owes the tax. */
const taxCaseFor = (c: Client, ownRate: number): TaxCase => suggestTaxCase({ smallBusiness: ownRate === 0, country: c.country, vatId: c.vatId, service: true })

export function createDraft(db: Db, p: Proposal, o: { userId: number | null; run?: string; date?: string }): number {
  const settings = feeSettings(db)
  const client = getClient(db, p.clientId)
  const fees = clientFees(client)
  const date = o.date ?? today()
  const taxCase = taxCaseFor(client, settings.vatRate)
  const months = p.lines.flatMap((l) => l.period ?? []).sort()
  const days = p.timeIds.length ? db.one<{ a: string; b: string }>(`SELECT MIN(date) AS a, MAX(date) AS b FROM workTimes WHERE id IN (SELECT value FROM json_each(?))`, [JSON.stringify(p.timeIds)]) : null
  const [from, to] = months.length ? monthSpan(months) : days?.a ? [days.a, days.b] : [date, date]
  const id = db.insert('feeInvoices', {
    kind: 'invoice', clientId: p.clientId, date, serviceFrom: from, serviceTo: to, due: addDays(date, fees.termDays ?? settings.termDays), title: 'Rechnung', taxCase, vatRate: taxCase === 'domestic' ? settings.vatRate : 0, intro: settings.intro, closing: settings.closing,
    payment: fees.payment, dunningBlocked: fees.dunningBlocked, run: o.run, createdAt: new Date().toISOString(), createdBy: o.userId,
  })
  const row = db.one<InvoiceRow>('SELECT * FROM feeInvoices WHERE id = ?', [id])!
  writeLines(db, row, [...p.lines, ...p.expenses.map((x): FeeLineInput => ({ engagementId: x.engagementId, kind: 'expense', text: `${x.text}, ${formatDate(x.date)}`, quantity: 1, rate: x.amount }))], [])
  for (const t of p.timeIds) db.update('workTimes', t, { invoiceId: id })
  for (const x of p.expenses) db.update('feeExpenses', x.id, { invoiceId: id })
  return id
}
/** Times and expenses go back on the pile. */
export function release(db: Db, invoiceId: number): void {
  db.run('UPDATE workTimes SET invoiceId = NULL WHERE invoiceId = ?', [invoiceId])
  db.run('UPDATE feeExpenses SET invoiceId = NULL WHERE invoiceId = ?', [invoiceId])
}

const zLine = z.object({
  engagementId: zId.nullable().optional(), kind: z.enum(Object.keys(lineKinds) as [LineKind]), service: z.string().max(12).nullable().optional(), text: z.string().trim().min(1, 'Bitte die Leistung benennen').max(500), value: zCents.nonnegative().nullable().optional(), rate: z.number().nullable().optional(),
  hectares: z.number().nonnegative().nullable().optional(), quantity: z.number().positive('Menge fehlt').max(100_000).default(1), minutes: z.number().int().nonnegative().max(1_000_000).nullable().optional(), period: zMonth.nullable().optional(), ordered: zDate.nullable().optional(),
})
const view = `SELECT i.*, c.name AS clientName, c.number AS clientNumber, c.email AS clientEmail, ${openSql} AS open, x.number AS cancelsNumber FROM feeInvoices i JOIN clients c ON c.id = i.clientId LEFT JOIN feeInvoices x ON x.id = i.cancels`
export type InvoiceView = InvoiceRow & { clientName: string; clientNumber: number; clientEmail: string | null; open: number; cancelsNumber: string | null }
/** Corrections settle the invoice they belong to, so they are never open themselves. */
const settled = (r: InvoiceView): InvoiceView => (r.kind === 'credit' ? { ...r, open: 0 } : r)

export const feeApi = {
  /** Everything ready to be billed, per client. */
  unbilled: firm('kanzlei:read', { until: zMonth.optional() }, (c, i) =>
    readRows('Mandant', visibleClients(c.db, c.user, 'kanzlei:read').map((id) => getClient(c.db, id)), (client) => {
      const { id } = client
      const p = propose(c.db, id, i.until ?? lastMonth())
      if (p.lines.length === 0 && p.expenses.length === 0) return []
      if (client.archived) return []
      const lines = p.lines.map(computeLine)
      return [{ clientId: id, number: client.number, name: client.name, net: sum(lines.map((l) => l.amount)) + sum(p.expenses.map((x) => x.amount)) + postage(lines).amount, items: lines.map((l) => l.text), hours: p.timeIds.length, warnings: lines.flatMap((l) => l.warnings).length, payment: clientFees(client).payment }]
    }).flat(),
  ),
  createInvoice: firm('kanzlei:write', { clientId: zId, kind: z.enum(['invoice', 'advance']).default('invoice'), engagementIds: z.array(zId).optional(), until: zMonth.optional(), empty: z.boolean().default(false), advance: z.object({ text: z.string().trim().min(3).max(300), amount: zCents.positive() }).optional() }, (c, i) => {
    mustSee(c, i.clientId)
    if (i.kind === 'advance') {
      if (!i.advance) throw new AppError('Bitte den Vorschuss angeben.', 'advance')
      const id = createDraft(c.db, { clientId: i.clientId, lines: [{ kind: 'flat', text: i.advance.text, quantity: 1, rate: i.advance.amount }], timeIds: [], expenses: [] }, { userId: c.user.id })
      c.db.update('feeInvoices', id, { kind: 'advance', title: 'Vorschussrechnung', intro: 'für unsere beauftragte Tätigkeit bitten wir nach § 8 StBVV um einen Vorschuss:', postage: 0 })
      writeLines(c.db, draftOf(c, id), [{ kind: 'flat', text: i.advance.text, quantity: 1, rate: i.advance.amount }], [])
      return { id }
    }
    for (const id of i.engagementIds ?? []) if (rowOf<EngagementRow>(c, 'engagements', id, 'Diesen Auftrag').clientId !== i.clientId) throw new AppError('Der Auftrag gehört zu einem anderen Mandanten.')
    const p = i.empty ? { clientId: i.clientId, lines: [], timeIds: [], expenses: [] } : propose(c.db, i.clientId, i.until, i.engagementIds)
    if (!i.empty && p.lines.length === 0 && p.expenses.length === 0) throw new AppError('Für diesen Mandanten gibt es nichts Neues abzurechnen.')
    return { id: createDraft(c.db, p, { userId: c.user.id }) }
  }),
  /** One draft per client, each to be looked at before it goes out. */
  runInvoices: firm('kanzlei:write', { clientIds: z.array(zId).min(1, 'Bitte Mandanten wählen').max(2000), until: zMonth, date: zDate }, (c, i) => {
    const run = `${i.until}/${new Date().toISOString().slice(0, 16)}`
    let created = 0
    for (const clientId of i.clientIds) {
      mustSee(c, clientId)
      const p = propose(c.db, clientId, i.until)
      if (p.lines.length === 0 && p.expenses.length === 0) continue
      createDraft(c.db, p, { userId: c.user.id, run, date: i.date })
      created++
    }
    c.audit('run', 'feeInvoice', null, { run, created })
    return { created }
  }),

  invoices: firm('kanzlei:read', { state: z.enum(['draft', 'open', 'overdue', 'all']).default('all'), clientId: zId.optional(), year: z.number().int().optional() }, (c, i) =>
    c.db
      .all<InvoiceView>(
        `${view} WHERE ${inSight('i.clientId')} AND ($clientId IS NULL OR i.clientId = $clientId) AND ($year IS NULL OR substr(i.date, 1, 4) = $year) AND ($state = 'all' OR ($state = 'draft' AND i.status = 'draft') OR (i.status = 'issued' AND i.kind <> 'credit' AND open > 0 AND ($state = 'open' OR i.due < $now)))
         ORDER BY i.status = 'draft' DESC, i.date DESC, i.id DESC LIMIT 5000`,
        { seen: seen(c), clientId: i.clientId, year: i.year && String(i.year), state: i.state, now: today() },
      )
      .map(settled),
  ),
  invoice: firm('kanzlei:read', { id: zId }, (c, i) => {
    rowOf(c, 'feeInvoices', i.id, 'Diese Rechnung', 'read')
    const row = settled(c.db.one<InvoiceView>(`${view} WHERE i.id = ?`, [i.id])!)
    const lines = linesOf(c.db, i.id)
    const client = getClient(c.db, row.clientId)
    return {
      row, lines,
      warnings: row.status === 'draft' ? lines.flatMap((l) => (l.kind === 'postage' ? [] : computeLine({ ...l, kind: l.kind }).warnings.map((w) => `${l.text}: ${w}`))) : [],
      payments: c.db.all<{ id: number; date: string; amount: number; method: string; note: string | null }>('SELECT id, date, amount, method, note FROM feePayments WHERE invoiceId = ? ORDER BY date, id', [i.id]),
      corrections: c.db.all<{ id: number; number: string | null; date: string; gross: number }>("SELECT id, number, date, gross FROM feeInvoices WHERE cancels = ? AND status = 'issued'", [i.id]),
      deductions: c.db.all<{ id: number; number: string; net: number; vat: number }>('SELECT a.id, a.number, d.net, d.vat FROM feeDeductions d JOIN feeInvoices a ON a.id = d.advanceId WHERE d.invoiceId = ?', [i.id]),
      advances: row.status === 'draft' && row.kind === 'invoice' ? paidAdvances(c.db, row.clientId).map((a) => ({ id: a.id, number: a.number!, gross: a.gross })) : [],
      times: c.db.all<{ id: number; date: string; minutes: number; text: string | null; name: string; activity: string }>('SELECT w.id, w.date, w.minutes, w.text, u.name, a.name AS activity FROM workTimes w JOIN users u ON u.id = w.userId LEFT JOIN activities a ON a.code = w.activity WHERE w.invoiceId = ? ORDER BY w.date', [i.id]),
      client: { ...clientFees(client), billEmail: clientFees(client).email || client.email, iban: client.iban, engagements: c.db.all<EngagementRow>('SELECT * FROM engagements WHERE clientId = ? ORDER BY year DESC, id', [row.clientId]).map((e) => ({ id: e.id, title: e.title, ordered: orderedOf(e) })) },
    }
  }),
  saveInvoice: firm(
    'kanzlei:write',
    {
      id: zId, title: z.string().trim().min(3).max(120), date: zDate, due: zDate, serviceFrom: zDate, serviceTo: zDate, intro: z.string().trim().max(2000), closing: z.string().trim().max(2000), postage: z.boolean(), timesheet: z.boolean(), payment: z.enum(['transfer', 'debit']),
      lines: z.array(zLine).max(300), advanceIds: z.array(zId).max(50).default([]),
    },
    (c, { id, lines, advanceIds, ...i }) => {
      const before = draftOf(c, id)
      if (i.serviceTo < i.serviceFrom) throw new AppError('Das Ende der Leistung liegt vor dem Anfang.', 'serviceTo')
      if (i.due < i.date) throw new AppError('Die Rechnung wäre schon bei Ausstellung fällig.', 'due')
      for (const l of lines) if (l.engagementId && c.db.value('SELECT clientId FROM engagements WHERE id = ?', [l.engagementId]) !== before.clientId) throw new AppError('Der Auftrag gehört zu einem anderen Mandanten.')
      c.db.update('feeInvoices', id, i)
      // Taking a line of hours off puts the hours back on the pile.
      const kept = new Set(lines.filter((l) => l.kind !== 'expense').map((l) => l.engagementId ?? 0))
      for (const t of c.db.all<{ id: number; engagementId: number | null }>('SELECT id, engagementId FROM workTimes WHERE invoiceId = ?', [id])) if (!kept.has(t.engagementId ?? 0)) c.db.run('UPDATE workTimes SET invoiceId = NULL WHERE id = ?', [t.id])
      // The same for expenses; a changed text or amount still belongs to its expense.
      const wanted = lines.filter((l) => l.kind === 'expense')
      const linked = c.db.all<ExpenseRow>('SELECT * FROM feeExpenses WHERE invoiceId = ?', [id])
      const gone = linked.filter((x) => !wanted.some((l) => l.rate === x.amount && l.text.startsWith(x.text)))
      for (const x of gone.slice(0, Math.max(0, linked.length - wanted.length))) c.db.update('feeExpenses', x.id, { invoiceId: null })
      return { warnings: writeLines(c.db, draftOf(c, id), lines, advanceIds) }
    },
  ),
  removeInvoices: firm('kanzlei:write', { ids: z.array(zId).min(1).max(2000) }, (c, i) => {
    for (const id of i.ids) {
      const row = draftOf(c, id)
      release(c.db, id)
      c.db.remove('feeInvoices', id)
      c.audit('delete', 'feeInvoice', id, { clientId: row.clientId, gross: row.gross })
    }
    return true
  }),
}
