import { z } from 'zod'
import { isIban } from '../../../core/checks.ts'
import { addBankDays, bankDay } from '../../../core/bank/target.ts'
import { directDebits } from '../../../core/bank/sepa.ts'
import { isCreditorId } from '../../../core/einvoice/ids.ts'
import { isPattern } from '../../../core/einvoice/sales.ts'
import { addDays, formatDate, isDate, today } from '../../../core/dates.ts'
import { formatEuro, sum } from '../../../core/money.ts'
import { defaultInterest, defaultPoints, defaultStart } from '../../../core/opos/interest.ts'
import { dunningLetters, fill } from '../../../core/practice/letters.ts'
import { getClient, visibleClients, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, fileResponse, firm, type RouteCtx, zCents, zDate, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { addPayments } from '../bank/service.ts'
import { saveClientSetting } from '../clients/index.ts'
import { openItems } from '../opos/service.ts'
import { type FirmProfile, getSetting, setSetting } from '../system/settings.ts'
import { type ClientFees, clientFees, feeSettings } from './feeData.ts'
import { type InvoiceRow, loadInvoice, openSql } from './fees.ts'
import { letterValues } from './letters.ts'
import { createLetter } from './post.ts'
import { inOffice, inSight, mustLead, mustLeadFirm, mustSee, rowOf, seen } from './rights.ts'

type OpenInvoice = InvoiceRow & { open: number; clientName: string; clientNumber: number }
const openInvoices = (db: Db, where: string, params: Record<string, string | number | null>) =>
  db.all<OpenInvoice>(`SELECT i.*, ${openSql} AS open, c.name AS clientName, c.number AS clientNumber FROM feeInvoices i JOIN clients c ON c.id = i.clientId WHERE i.status = 'issued' AND i.kind <> 'credit' AND open > 0 AND ${where} ORDER BY i.due, i.id`, params)

export function addPayment(db: Db, invoiceId: number, p: { date: string; amount: number; method: string; note?: string | null }, userId: number | null): number {
  return db.insert('feePayments', { invoiceId, ...p, createdAt: new Date().toISOString(), createdBy: userId })
}

/** What the firm's own books say was paid; the bank statement is booked there. */
export function syncPayments(db: Db, userId: number | null = null): number {
  const { ownClientId } = feeSettings(db)
  if (!ownClientId) return 0
  const inBooks = new Map(openItems(db, ownClientId, { kind: 'customer' }).map((item) => [item.doc1, item.open]))
  let found = 0
  for (const i of openInvoices(db, 'i.bookedEntryId IS NOT NULL', {})) {
    const paid = i.open - Math.max(0, inBooks.get(i.number) ?? 0)
    if (paid <= 0) continue
    addPayment(db, i.id, { date: today(), amount: paid, method: 'books', note: 'aus der Buchhaltung' }, userId)
    found++
  }
  return found
}

interface DunningCase {
  clientId: number
  name: string
  number: number
  level: number
  invoices: { id: number; number: string; date: string; due: string; open: number; interest: number }[]
  open: number
  interest: number
  blocked: boolean
}
/** Overdue invoices per client with the next step; a client gets one letter with everything. */
export function dunningCases(db: Db, clientIds: Set<number> | null): DunningCase[] {
  const settings = feeSettings(db)
  const now = today()
  const firstLetter = new Map<number, string>()
  const letters = readRows('Mahnung der Kanzlei', db.all<{ id: number; date: string; invoices: string }>('SELECT id, date, invoices FROM feeDunnings ORDER BY id'), (d) => ({ date: d.date, invoices: JSON.parse(d.invoices) as { id: number }[] }))
  for (const d of letters) for (const { id } of d.invoices) if (!firstLetter.has(id)) firstLetter.set(id, d.date)
  return [...Map.groupBy(openInvoices(db, 'i.due < $now', { now }), (i) => i.clientId)].flatMap(([clientId, list]): DunningCase[] => {
    if (clientIds && !clientIds.has(clientId)) return []
    const fees = clientFees(getClient(db, clientId))
    // A new step needs ten days after the last letter.
    const ready = list.filter((i) => !i.dunnedAt || addDays(i.dunnedAt, 10) <= now)
    const blocked = fees.dunningBlocked || list.every((i) => i.dunningBlocked)
    if (ready.length === 0) return []
    const level = Math.min(3, Math.max(...ready.map((i) => i.dunningLevel)) + 1)
    const invoices = list.filter((i) => !i.dunningBlocked).map((i) => {
      const from = defaultStart(i.due, 'law', fees.consumer, firstLetter.get(i.id) ?? null)
      return { id: i.id, number: i.number!, date: i.date, due: i.due, open: i.open, interest: settings.interest && level > 1 && from ? defaultInterest([{ from, amount: i.open }], from, now, defaultPoints(fees.consumer)).total : 0 }
    })
    return [{ clientId, name: list[0]!.clientName, number: list[0]!.clientNumber, level, invoices, open: sum(list.map((i) => i.open)), interest: sum(invoices.map((i) => i.interest)), blocked }]
  })
}

function dun(db: Db, client: Client, d: DunningCase, until: string, userId: number, userName: string): number {
  const letter = dunningLetters[d.level - 1]!
  const rows = d.invoices.map((i) => `- Rechnung ${i.number} vom ${formatDate(i.date)}, fällig am ${formatDate(i.due)}: ${formatEuro(i.open)}`)
  const values = { ...letterValues(db, client, userName), frist: formatDate(until), posten: [...rows, ...(d.interest ? [`- Verzugszinsen bis ${formatDate(today())} (§ 288 BGB): ${formatEuro(d.interest)}`] : []), `- Summe: ${formatEuro(d.open + d.interest)}`].join('\n') }
  const own = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const postId = createLetter(db, { clientId: client.id, templateKey: null, subject: letter.name, body: `${fill(letter.body, values)}${own.iban ? `\n\nUnsere Bankverbindung: IBAN ${own.iban}${own.bank ? `, ${own.bank}` : ''}` : ''}`, userId, userName })
  for (const i of d.invoices) db.update('feeInvoices', i.id, { dunningLevel: d.level, dunnedAt: today() })
  db.insert('feeDunnings', { clientId: client.id, date: today(), level: d.level, invoices: JSON.stringify(d.invoices), amount: d.open, interest: d.interest, postId, createdAt: new Date().toISOString(), createdBy: userId })
  writeAudit(db, userId, client.id, 'dun', 'feeInvoice', null, { level: d.level, invoices: d.invoices.map((i) => i.number) })
  return postId
}

const collectable = (c: Client, i: InvoiceRow): string | null => {
  const fees = clientFees(c)
  if (i.payment !== 'debit') return 'wird überwiesen'
  if (i.collectedAt) return 'schon eingezogen'
  if (!c.iban || !isIban(c.iban)) return 'IBAN fehlt'
  return fees.mandateRef && fees.mandateDate ? null : 'Mandat fehlt'
}

export const feeMoneyApi = {
  payInvoice: firm('kanzlei:write', { id: zId, date: zDate, amount: zCents.refine((n) => n !== 0, 'Betrag fehlt'), method: z.enum(['transfer', 'debit', 'cash', 'setoff', 'writeoff']).default('transfer'), note: z.string().trim().max(200).nullable().optional() }, (c, { id, ...p }) => {
    const row = loadInvoice(c, id)
    if (row.status !== 'issued' || row.kind === 'credit') throw new AppError('Zahlungen gehören zu einer ausgestellten Rechnung.')
    if (p.date > today()) throw new AppError('Die Zahlung liegt in der Zukunft.', 'date')
    if (p.method === 'writeoff') mustLead(c)
    const paymentId = addPayment(c.db, id, p, c.user.id)
    c.audit('pay', 'feeInvoice', id, p)
    return { paymentId, open: c.db.value<number>(`SELECT ${openSql} FROM feeInvoices i WHERE i.id = ?`, [id]) ?? 0 }
  }),
  /** A returned debit or a typing error: the payment stays visible and a second line takes it back. */
  undoPayment: firm('kanzlei:write', { paymentId: zId, note: z.string().trim().min(3, 'Bitte den Grund nennen').max(200) }, (c, i) => {
    const p = c.db.one<{ id: number; invoiceId: number; amount: number; method: string }>('SELECT * FROM feePayments WHERE id = ?', [i.paymentId])
    if (!p) throw new AppError('Diese Zahlung gibt es nicht.', undefined, 404)
    loadInvoice(c, p.invoiceId)
    addPayment(c.db, p.invoiceId, { date: today(), amount: -p.amount, method: p.method, note: i.note }, c.user.id)
    if (p.method === 'debit') c.db.update('feeInvoices', p.invoiceId, { payment: 'transfer', collectedAt: null })
    c.audit('undoPayment', 'feeInvoice', p.invoiceId, i)
    return true
  }),
  syncPayments: firm('kanzlei:write', {}, (c) => {
    if (!feeSettings(c.db).ownClientId) throw new AppError('Die Kanzlei ist noch nicht als eigener Mandant eingetragen (Einstellungen).')
    return { found: syncPayments(c.db, c.user.id) }
  }),

  dunning: firm('kanzlei:read', {}, (c) => dunningCases(c.db, new Set(visibleClients(c.db, c.user, 'kanzlei:read')))),
  dunClients: firm('kanzlei:write', { clientIds: z.array(zId).min(1, 'Bitte Mandanten wählen').max(500), until: zDate }, (c, i) => {
    if (i.until <= today()) throw new AppError('Die Zahlungsfrist liegt in der Vergangenheit.', 'until')
    const cases = new Map(dunningCases(c.db, null).map((d) => [d.clientId, d]))
    const postIds = i.clientIds.flatMap((id) => {
      mustSee(c, id)
      const d = cases.get(id)
      return d && !d.blocked ? [dun(c.db, getClient(c.db, id), d, i.until, c.user.id, c.user.name)] : []
    })
    return { postIds }
  }),
  blockDunning: firm('kanzlei:write', { id: zId, blocked: z.boolean() }, (c, i) => {
    loadInvoice(c, i.id)
    c.audit('blockDunning', 'feeInvoice', i.id, { blocked: i.blocked })
    return c.db.update('feeInvoices', i.id, { dunningBlocked: i.blocked }) > 0
  }),

  debits: firm('kanzlei:read', {}, (c) => {
    const settings = feeSettings(c.db)
    return {
      ready: isCreditorId(settings.creditorId), ownBooks: settings.ownClientId !== null,
      rows: openInvoices(c.db, `${inSight('i.clientId')} AND i.payment = 'debit'`, { seen: seen(c) }).map((i) => ({ id: i.id, number: i.number!, clientName: i.clientName, due: i.due, open: i.open, collectedAt: i.collectedAt, problem: collectable(getClient(c.db, i.clientId), i) })),
    }
  }),
  /** Marks the invoices as collected; the file or the payment list does the rest. */
  collect: firm('kanzlei:commit', { ids: z.array(zId).min(1, 'Bitte Rechnungen wählen').max(2000), date: zDate }, (c, i) => {
    const settings = feeSettings(c.db)
    if (!isCreditorId(settings.creditorId)) throw new AppError('Die Gläubiger-ID der Kanzlei fehlt oder stimmt nicht (Einstellungen).')
    const date = bankDay(i.date)
    if (date < addBankDays(today(), 1)) throw new AppError(`Lastschriften brauchen mindestens einen Bankarbeitstag Vorlauf, frühestens ${formatDate(addBankDays(today(), 1))}.`, 'date')
    const rows = i.ids.map((id) => {
      const row = loadInvoice(c, id)
      const client = getClient(c.db, row.clientId)
      const problem = row.status === 'issued' ? collectable(client, row) : 'ist noch ein Entwurf'
      if (problem) throw new AppError(`Rechnung ${row.number ?? ''} von ${client.name}: ${problem}.`)
      return { row, client, open: c.db.value<number>(`SELECT ${openSql} FROM feeInvoices i WHERE i.id = ?`, [id])! }
    })
    const inBank = settings.ownClientId !== null && c.can('bank:write', settings.ownClientId)
    if (inBank) {
      const entry = (r: InvoiceRow) => r.bookedEntryId
      const partner = (client: Client) => c.db.value<number>("SELECT id FROM partners WHERE clientId = ? AND kind = 'customer' AND customerNumber = ?", [settings.ownClientId!, String(client.number)])
      for (const { client } of rows) {
        const id = partner(client)
        if (id) c.db.update('partners', id, { mandateRef: clientFees(client).mandateRef, mandateDate: clientFees(client).mandateDate, iban: client.iban })
      }
      addPayments(c.db, settings.ownClientId!, rows.map(({ row, client, open }) => ({ kind: 'debit', purpose: 'customer', name: client.name, iban: client.iban!, bic: client.bic, amount: open, text: `Honorar ${row.number}`, date, partnerId: partner(client), entryId: entry(row), ref: `practice:${row.id}` })), c.user.id)
    }
    const at = new Date().toISOString()
    for (const { row } of rows) {
      c.db.update('feeInvoices', row.id, { collectedAt: at })
      c.audit('collect', 'feeInvoice', row.id, { date })
    }
    // One way only: in the payment list of the own books, or as a file. Both would collect twice.
    return { count: rows.length, date, file: inBank ? null : `/practice/debits.xml?at=${encodeURIComponent(at)}&date=${date}` }
  }),

  feeSettings: firm('kanzlei:read', {}, (c) => feeSettings(c.db)),
  saveFeeSettings: firm(
    'kanzlei:write',
    { pattern: z.string().max(40).refine(isPattern, 'Das Muster braucht einen Zähler wie {NNNN}'), creditPattern: z.string().max(40).refine(isPattern, 'Das Muster braucht einen Zähler wie {NNNN}'), termDays: z.number().int().min(0).max(90), ownClientId: zId.nullable(), vatRate: z.number().min(0).max(30), intro: z.string().trim().max(1000), closing: z.string().trim().max(1000), creditorId: z.string().trim().max(35), interest: z.boolean() },
    (c, i) => {
      mustLeadFirm(c)
      if (i.creditorId && !isCreditorId(i.creditorId)) throw new AppError('Diese Gläubiger-ID stimmt nicht.', 'creditorId')
      if (i.pattern === i.creditPattern) throw new AppError('Korrekturen brauchen einen eigenen Nummernkreis.', 'creditPattern')
      if (i.ownClientId) getClient(c.db, i.ownClientId)
      setSetting(c.db, 'practice.fees', i)
      c.audit('save', 'feeSettings', null, i)
      return true
    },
  ),
  clientFees: firm('kanzlei:read', { clientId: zId }, (c, i) => (mustSee(c, i.clientId, 'read'), clientFees(getClient(c.db, i.clientId)))),
  saveClientFees: firm(
    'kanzlei:write',
    { clientId: zId, payment: z.enum(['transfer', 'debit']), mandateRef: z.string().trim().max(35), mandateDate: zDate.nullable(), termDays: z.number().int().min(0).max(90).nullable(), email: z.union([z.email('Die E-Mail-Adresse stimmt nicht.'), z.literal('')]), format: z.enum(['pdf', 'zugferd', 'xrechnung']), reference: z.string().trim().max(60), dunningBlocked: z.boolean(), consumer: z.boolean() },
    (c, { clientId, ...i }) => {
      mustSee(c, clientId)
      if (i.payment === 'debit' && (!i.mandateRef || !i.mandateDate)) throw new AppError('Eine Lastschrift braucht Referenz und Datum des Mandats.', 'mandateRef')
      saveClientSetting(c.db, clientId, 'practice.fees', i satisfies ClientFees)
      c.audit('fees', 'client', clientId, i)
      return true
    },
  ),
}

/** The file for the bank (pain.008), for firms that do not keep their own books here. */
function debitFile(c: RouteCtx): Response {
  inOffice(c, 'commit')
  const at = c.url.searchParams.get('at') ?? ''
  const date = c.url.searchParams.get('date') ?? ''
  if (!isDate(date)) throw new AppError('Das Datum stimmt nicht.')
  const own = getSetting<FirmProfile>(c.db, 'firm', { name: '' })
  if (!own.iban) throw new AppError('In den Kanzleidaten fehlt die IBAN.')
  const rows = c.db.all<InvoiceRow>('SELECT * FROM feeInvoices WHERE collectedAt = ? ORDER BY id', [at]).map((r) => rowOf<InvoiceRow>(c, 'feeInvoices', r.id, 'Diese Rechnung'))
  if (rows.length === 0) throw new AppError('Zu diesem Einzug gibt es keine Rechnungen.', undefined, 404)
  const payments = rows.map((r) => {
    const client = getClient(c.db, r.clientId)
    const fees = clientFees(client)
    return { name: client.name, iban: client.iban!, bic: client.bic, address: { street: client.street, zip: client.zip, city: client.city, country: client.country }, endToEndId: r.number!, amount: c.db.value<number>(`SELECT ${openSql} FROM feeInvoices i WHERE i.id = ?`, [r.id])!, text: `Honorar ${r.number}`, mandate: { ref: fees.mandateRef, date: fees.mandateDate! } }
  }).filter((p) => p.amount > 0)
  const id = `OK-${at.replace(/\D/g, '').slice(0, 14)}`
  const xml = directDebits({ messageId: id, createdAt: at, owner: { name: own.name, iban: own.iban, bic: own.bic }, creditorId: feeSettings(c.db).creditorId, groups: [{ id: `${id}-1`, date, collective: true, scheme: 'CORE', sequence: 'RCUR', payments }] })
  return fileResponse(xml, `Lastschriften ${date}.xml`, 'application/xml')
}
export const feeMoneyRoutes = { 'GET /practice/debits.xml': debitFile }
