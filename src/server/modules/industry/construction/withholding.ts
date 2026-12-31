import { z } from 'zod'
import { formatDate, formatMonth, today, year } from '../../../../core/dates.ts'
import { ibanProblem } from '../../../../core/bank/iban.ts'
import { buildRate } from '../../../../core/industry/construction/rates.ts'
import { declarationDue, deduction } from '../../../../core/industry/construction/withholding.ts'
import { formatEuro, percentOf, round, sum } from '../../../../core/money.ts'
import type { State } from '../../../../core/tax/est.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId, zMonth } from '../../../module.ts'
import { addPayments } from '../../bank/service.ts'
import { getPartner } from '../../invoicing/docs.ts'
import { getChart } from '../../ledger/chart.ts'
import { deleteEntry, getEntry, post, reverseEntry } from '../../ledger/service.ts'
import { packSettings, requirePack, savePackSettings } from '../store.ts'
import { dayIn, supplierYears } from './supplierYear.ts'

const pack = 'construction' as const
export interface Settings {
  /** The client only lets flats free of VAT: higher limit. */
  rentOnly: boolean
}
/** What the client owes the tax offices of its suppliers. */
const taxAccount = (db: Db, c: Client) => getChart(db, c).std(c.chart === 'skr03' ? '1749' : '3726')
export const withholdingSettings = (db: Db, clientId: number) => packSettings<Settings>(db, clientId, pack, { rentOnly: false })

export interface WithheldRow {
  id: number
  partnerId: number
  partner: string
  street: string | null
  zip: string | null
  city: string | null
  taxNumber: string | null
  office: string | null
  officeIban: string | null
  doc1: string | null
  docDate: string
  paidOn: string
  base: number
  /** Share of the base that makes up for earlier payments. */
  late: number
  amount: number
  declaredOn: string | null
  entryId: number | null
}
export const withheldRows = (db: Db, clientId: number, ofMonth: string | null = null): WithheldRow[] =>
  db.all(
    `SELECT w.*, p.name AS partner, p.street, p.zip, p.city, p.taxNumber, b.office, b.officeIban FROM buildWithheld w JOIN partners p ON p.id = w.partnerId LEFT JOIN buildPartners b ON b.partnerId = p.id AND b.clientId = w.clientId
     WHERE w.clientId = $clientId AND ($month IS NULL OR substr(w.paidOn, 1, 7) = $month) ORDER BY w.paidOn DESC, w.id DESC`, { clientId, month: ofMonth })

export interface Withhold {
  partnerId: number
  entryId: number
  paidOn: string
  /** Part of the invoice that is paid now, what is withheld included. All of it when missing. */
  paid?: number
  /** Also the deduction that earlier payments of the year lacked. */
  catchUp?: boolean
}
/** Deduction from a payment on a day, and what the supplier still gets. */
export function quote(db: Db, c: Client, i: Withhold) {
  const partner = getPartner(db, c.id, i.partnerId)
  const [row] = supplierYears(db, c, year(i.paidOn), i.paidOn, withholdingSettings(db, c.id).rentOnly, i)
  const bill = row?.bills.find((b) => b.entryId === i.entryId)
  if (!row || !bill) throw new AppError('Diese Rechnung ist nicht mehr offen.')
  if (bill.exempt) throw new AppError(`Am ${formatDate(i.paidOn)} gilt eine Freistellung. Zahlen Sie diese Rechnung ohne Abzug.`)
  if (!row.needed) throw new AppError('Für diese Zahlung ist kein Steuerabzug nötig.')
  if (bill.kept) throw new AppError('Von dieser Rechnung haben Sie die Steuer schon abgezogen.')
  const paid = i.paid ?? bill.free
  if (paid > bill.free) throw new AppError(`Ohne Abzug offen sind nur ${formatEuro(bill.free)}.`, 'paid')
  const owed = paid === bill.free ? bill.owed : round((paid * bill.owed) / bill.free)
  const before = i.catchUp === false ? { ...row.before, base: row.before.declared, kept: percentOf(row.before.declared, buildRate('withholding', i.paidOn)) } : row.before
  const result = deduction({ paid, owed, before, date: i.paidOn })
  return { partner, bill, paid, owed, ...result, rest: paid - result.amount }
}

export function withhold(db: Db, c: Client, i: Withhold, userId: number | null): { id: number; amount: number } {
  const { partner, bill, paid, base, amount, late } = quote(db, c, i)
  return db.tx(() => {
    const [entryId] = post(db, c.id, [{
      date: i.paidOn, account: partner.account, contra: taxAccount(db, c), side: 'S', amount, doc1: bill.doc1,
      dueDate: declarationDue(i.paidOn.slice(0, 7), c.state as State), text: `Bauabzugsteuer ${partner.name}`.slice(0, 60),
    }], { userId, origin: 'invoices' })
    const id = db.insert('buildWithheld', { clientId: c.id, partnerId: partner.id, doc1: bill.doc1, docDate: bill.date, paidOn: i.paidOn, base, amount, entryId, invoiceId: bill.entryId, part: paid, late, createdAt: new Date().toISOString(), createdBy: userId })
    return { id, amount }
  })
}

const zWithhold = { partnerId: zId, entryId: zId, paidOn: zDate, paid: zCents.positive().optional(), catchUp: z.boolean().default(true) }
export const withholdingApi = {
  buildWithholding: client('rewe:read', { year: z.number().int().min(2002).max(2100) }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const months = [...Map.groupBy(withheldRows(c.db, c.clientId).filter((r) => year(r.paidOn) === i.year), (r) => r.paidOn.slice(0, 7))].map(([month, rows]) => ({
      month, rows, amount: sum(rows.map((r) => r.amount)), due: declarationDue(month, c.client.state as State), declared: rows.every((r) => r.declaredOn),
    }))
    return { ...withholdingSettings(c.db, c.clientId), suppliers: supplierYears(c.db, c.client, i.year, dayIn(i.year), withholdingSettings(c.db, c.clientId).rentOnly), months }
  }),
  buildSaveWithholding: client('rewe:write', { rentOnly: z.boolean() }, (c, i) => {
    savePackSettings(c.db, c.clientId, pack, { ...withholdingSettings(c.db, c.clientId), rentOnly: i.rentOnly })
    c.audit('save', 'buildWithholding', null, i)
  }),
  buildWithholdPreview: client('rewe:read', zWithhold, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const { paid, owed, base, amount, late, rest } = quote(c.db, c.client, i)
    return { paid, owed, base, amount, late, rest }
  }),
  /** Takes 15 % off a payment on an open invoice; the supplier gets the rest. */
  buildWithhold: client('rewe:write', zWithhold, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const made = withhold(c.db, c.client, i, c.user.id)
    c.audit('withhold', 'buildWithheld', made.id, { ...i, amount: made.amount })
    return made
  }),
  buildUndoWithhold: client('rewe:write', { id: zId }, (c, i) => {
    const row = c.db.one<{ entryId: number | null; declaredOn: string | null }>('SELECT entryId, declaredOn FROM buildWithheld WHERE id = ? AND clientId = ?', [i.id, c.clientId])
    if (!row) throw new AppError('Diesen Abzug gibt es nicht.')
    if (row.declaredOn) throw new AppError('Der Abzug ist schon angemeldet. Bitte zuerst die Anmeldung zurücknehmen.')
    c.db.tx(() => {
      c.db.remove('buildWithheld', i.id)
      if (row.entryId) getEntry(c.db, c.clientId, row.entryId).journalNo === null ? deleteEntry(c.db, c.clientId, row.entryId, c.user.id) : reverseEntry(c.db, c.clientId, row.entryId, { userId: c.user.id })
      c.audit('delete', 'buildWithheld', i.id, row)
    })
  }),
  buildDeclare: client('rewe:write', { month: zMonth, declared: z.boolean() }, (c, i) => {
    c.audit('declare', 'buildWithheld', null, i)
    return c.db.run('UPDATE buildWithheld SET declaredOn = ? WHERE clientId = ? AND substr(paidOn, 1, 7) = ?', [i.declared ? today() : null, c.clientId, i.month]).changes
  }),
  /** One transfer per supplier to the tax office of that supplier, § 48a Abs. 1 EStG. */
  buildPayTax: client('bank:write', { month: zMonth }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const rows = withheldRows(c.db, c.clientId, i.month)
    if (!rows.length) throw new AppError('In diesem Monat gibt es keinen Steuerabzug.')
    const missing = [...new Set(rows.filter((r) => !r.officeIban || ibanProblem(r.officeIban)).map((r) => r.partner))]
    if (missing.length) throw new AppError(`Bitte zuerst die IBAN des Finanzamts eintragen: ${missing.join(', ')}.`)
    const due = declarationDue(i.month, c.client.state as State)
    const account = taxAccount(c.db, c.client)
    const ids = addPayments(c.db, c.clientId, rows.map((r) => ({
      kind: 'transfer', purpose: 'tax', name: r.office ?? 'Finanzamt', iban: r.officeIban!, amount: r.amount, date: due < today() ? today() : due, account, ref: `build48:${r.id}`,
      text: `Bauabzugsteuer ${formatMonth(i.month)} ${r.partner}${r.taxNumber ? ` StNr ${r.taxNumber}` : ''}`.slice(0, 140),
    })), c.user.id)
    c.audit('pay', 'buildWithheld', null, { month: i.month, ids })
    return { count: ids.length }
  }),
}
