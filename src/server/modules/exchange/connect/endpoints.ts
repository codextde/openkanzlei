import { z } from 'zod'
import { today } from '../../../../core/dates.ts'
import type { ConnectScope } from '../../../../core/exchange/connect.ts'
import { AppError, zCents, zDate, zMonth } from '../../../module.ts'
import { type FiscalYear, fiscalYearAt, fiscalYears } from '../../clients/index.ts'
import { loadRate } from '../../documents/currency.ts'
import { autoRun } from '../../documents/flows.ts'
import { takeIn, uploadBudget } from '../../documents/store.ts'
import { type DocumentKind, documentKinds } from '../../files/service.ts'
import { saveArticle, zArticle } from '../../invoicing/articles.ts'
import { visibleAccounts } from '../../ledger/accounts.ts'
import { getChart } from '../../ledger/chart.ts'
import { type Partner, savePartner } from '../../ledger/service.ts'
import { items } from '../../opos/service.ts'
import { notify } from '../../portal/service.ts'
import { bwa } from '../../reports/service.ts'
import { trialBalance } from '../../reports/tables.ts'
import { broughtBy, type ConnectCtx, delivered, noteDelivery, perMinute } from './connections.ts'
import { checkSums, dataSheet, fileInvoice, zInvoice } from './invoice.ts'
import { addProposal, checkPosting, getProposal, zPosting } from './proposals.ts'

export { perMinute }

/** Everything another program can call. The description for programmers and the page are made from this list. */
export interface Endpoint {
  method: 'GET' | 'POST'
  /** Below /api/v1. */
  path: string
  scope: ConnectScope | null
  title: string
  text: string
  /** Body of a POST, query of a GET. */
  input: z.ZodType
  output: z.ZodType
  example?: unknown
  prepare?: (c: ConnectCtx, input: never, file: SentFile | null) => Promise<unknown>
  run: (c: ConnectCtx, input: never, file: SentFile | null, prepared: never) => unknown
}
export interface SentFile {
  name: string
  bytes: Uint8Array
}
const endpoint = <I extends z.ZodType, O extends z.ZodType, P = undefined>(e: Omit<Endpoint, 'input' | 'output' | 'run' | 'prepare'> & { input: I; output: O; prepare?: (c: ConnectCtx, input: z.output<I>, file: SentFile | null) => Promise<P>; run: (c: ConnectCtx, input: z.output<I>, file: SentFile | null, prepared: P) => z.output<O> }): Endpoint => e as unknown as Endpoint

const word = (max: number) => z.string().trim().max(max)
const zNumber = z.coerce.number().int()
const externalId = word(120).min(1).optional().describe('Ihre eigene Nummer. Dieselbe Nummer wird nicht zweimal angenommen.')
const zFile = z.object({ name: word(200).min(1), content: z.string() }).describe('Inhalt als Base64. Statt JSON geht auch ein Formular (multipart/form-data) mit dem Feld „file“.')
const documentWords = Object.keys(documentKinds).filter((k) => !['payroll', 'tax', 'assessment', 'report'].includes(k)) as [DocumentKind, ...DocumentKind[]]
const zId = z.number().int()
const path = { id: zNumber.positive() }

/** The fiscal year of a day; without a day the one of today or the latest. */
function yearOf(c: ConnectCtx, date?: string): FiscalYear {
  const year = fiscalYearAt(c.db, c.clientId, date ?? today()) ?? (date ? null : fiscalYears(c.db, c.clientId)[0])
  if (!year) throw new AppError('Für diesen Tag ist kein Wirtschaftsjahr angelegt.', 'date', 404)
  return year
}
const zYearQuery = { date: zDate.optional().describe('Ein Tag des Wirtschaftsjahrs. Ohne Angabe: heute.'), month: zMonth.optional().describe('Nur dieser Monat, zum Beispiel 2026-03') }
const monthDay = (i: { date?: string; month?: string }) => (i.month ? `${i.month}-01` : i.date)
const zTrial = z.object({ number: z.string(), name: z.string(), opening: zCents, debit: zCents, credit: zCents, balance: zCents })

export const endpoints: Endpoint[] = [
  endpoint({
    method: 'GET', path: '/client', scope: null, title: 'Verbindung prüfen', text: 'Nennt den Mandanten, die Wirtschaftsjahre und was dieser Schlüssel darf.',
    input: z.object({}), output: z.object({ number: zId, name: z.string(), chart: z.string(), currency: z.literal('EUR'), scopes: z.array(z.string()), fiscalYears: z.array(z.object({ start: zDate, end: zDate, closed: z.boolean() })) }),
    run: (c) => ({ number: c.client.number, name: c.client.name, chart: c.client.chart, currency: 'EUR' as const, scopes: c.connection.scopes, fiscalYears: fiscalYears(c.db, c.clientId).map((y) => ({ start: y.start, end: y.end, closed: y.status === 'closed' })) }),
  }),

  endpoint({
    method: 'POST', path: '/documents', scope: 'documents:write', title: 'Beleg abgeben', text: 'Legt Dateien in den Belegeingang. Archive (ZIP) werden ausgepackt, E-Rechnungen gelesen. Dieselbe Datei wird nicht zweimal abgelegt.',
    input: z.object({ file: zFile, externalId, title: word(200).optional(), kind: z.enum(documentWords).optional().describe('Ohne Angabe erkennt OpenKanzlei die Art selbst.') }),
    output: z.object({ documents: z.array(z.object({ id: zId, name: z.string(), known: z.boolean() })) }),
    example: { file: { name: 'Rechnung.pdf', content: 'JVBERi0xLjcK…' }, externalId: 'beleg-4711' },
    run(c, i, file) {
      const before = delivered(c, 'document', i.externalId)
      if (before !== null) return { documents: [{ id: before, name: c.db.value<string>('SELECT name FROM documents WHERE id = ?', [before]) ?? '', known: true }] }
      const documents = takeIn(c.db, c.clientId, { name: file!.name, bytes: file!.bytes, source: 'api', userId: c.user.id, target: 'inbox', kind: i.kind ?? null }, uploadBudget())
      documents.forEach((d, n) => {
        if (!broughtBy(c, 'document', d.id)) noteDelivery(c, 'document', d.id, n === 0 ? i.externalId : undefined)
        if (d.known) return
        if (i.title && documents.length === 1) c.db.update('documents', d.id, { title: i.title })
        autoRun(c.db, d.id)
      })
      return { documents }
    },
  }),
  endpoint({
    method: 'GET', path: '/documents/:id', scope: 'documents:write', title: 'Stand eines Belegs', text: 'Nur für Belege und Rechnungen, die über diese Verbindung kamen.',
    input: z.object(path), output: z.object({ id: zId, name: z.string(), title: z.string().nullable(), kind: z.string(), number: z.string().nullable(), date: z.string().nullable(), amount: zCents.nullable(), status: z.string().describe('new: im Eingang, approval: in der Freigabe, approved: freigegeben, booked: gebucht, filed: abgelegt, rejected: abgelehnt'), bookedAt: z.string().nullable() }),
    run(c, { id }) {
      const row = broughtBy(c, 'document', id) ? c.db.one<{ id: number; name: string; title: string | null; kind: string; number: string | null; date: string | null; amount: number | null; status: string; bookedAt: string | null }>('SELECT id, name, title, kind, number, date, amount, status, bookedAt FROM documents WHERE id = ? AND clientId = ? AND deletedAt IS NULL', [id, c.clientId]) : null
      if (!row) throw new AppError('Diesen Beleg gibt es nicht.', undefined, 404)
      return row
    },
  }),

  endpoint({
    method: 'POST', path: '/invoices', scope: 'invoices:write', title: 'Rechnung abgeben', text: 'Für Rechnungen, die Ihr Shop oder Ihre Warenwirtschaft geschrieben oder erhalten hat. Sie liegen danach mit fertigem Buchungsvorschlag im Belegeingang.',
    input: zInvoice, output: z.object({ id: zId.describe('Nummer des Belegs'), gross: zCents, known: z.boolean() }),
    example: { externalId: 'order-1042', direction: 'out', number: 'RE-1042', date: '2026-05-04', dueDate: '2026-05-18', partner: { name: 'Kundin Berg', street: 'Weg 2', zip: '89073', city: 'Ulm' }, lines: [{ text: 'Regal', net: 10000, rate: 19 }], taxes: [{ rate: 19, net: 10000, tax: 1900 }] },
    async prepare(c, i, file) {
      const gross = checkSums(i)
      await loadRate(c.db, i.currency, i.date)
      return { gross, file: file ?? { name: `${i.number.replace(/[^\w.-]+/g, '_')}.pdf`, bytes: await dataSheet(c.db, c.client, i, c.connection.name) } }
    },
    run(c, i, _file, { gross, file }) {
      const before = delivered(c, 'document', i.externalId)
      if (before !== null) return { id: before, gross, known: true }
      const { id, known } = fileInvoice(c.db, c.client, i, file, gross, c.user.id)
      if (!broughtBy(c, 'document', id)) noteDelivery(c, 'document', id, i.externalId)
      return { id, gross, known }
    },
  }),

  endpoint({
    method: 'POST', path: '/postings', scope: 'postings:write', title: 'Buchungen vorschlagen', text: 'Bis zu 500 Buchungen auf einmal, alle oder keine. Sie werden geprüft und warten dann, bis hier jemand sie bucht. Tagesumsätze einer Kasse gehen so: je Steuersatz eine Buchung Kasse an Erlöse.',
    input: z.object({ postings: z.array(zPosting.extend({ externalId, documentId: z.number().int().positive().optional().describe('Beleg, der über diese Verbindung kam') })).min(1).max(500) }),
    output: z.object({ postings: z.array(z.object({ id: zId, externalId: z.string().optional(), known: z.boolean() })) }),
    example: { postings: [{ externalId: 'kasse-2026-05-04-19', date: '2026-05-04', amount: 119000, debit: '1000', credit: '8400', number: 'Z-124', text: 'Tagesumsatz 19 %' }] },
    run(c, i) {
      const chart = getChart(c.db, c.client)
      const postings = i.postings.map(({ externalId: own, documentId, ...posting }, n) => {
        const before = delivered(c, 'posting', own)
        if (before !== null) return { id: before, externalId: own, known: true }
        try {
          checkPosting(c.db, c.client, chart, posting)
          if (documentId && !broughtBy(c, 'document', documentId)) throw new AppError('Diesen Beleg gibt es nicht.', 'documentId')
        } catch (error) {
          throw error instanceof AppError ? new AppError(error.message, `postings[${n}]${error.field ? `.${error.field}` : ''}`) : error
        }
        const id = addProposal(c.db, c.clientId, c.connection, posting, documentId ?? null)
        noteDelivery(c, 'posting', id, own)
        return { id, externalId: own, known: false }
      })
      if (postings.some((p) => !p.known)) notify(c.db, { clientId: c.clientId, to: 'firm', permission: 'rewe:write', title: `Buchungen von „${c.connection.name}“ warten`, text: c.client.name, href: `/m/${c.clientId}/datev?ansicht=schnittstelle` })
      return { postings }
    },
  }),
  endpoint({
    method: 'GET', path: '/postings/:id', scope: 'postings:write', title: 'Stand eines Vorschlags', text: 'open: wartet, booked: gebucht, rejected: abgelehnt mit Grund.',
    input: z.object(path), output: z.object({ id: zId, status: z.enum(['open', 'booked', 'rejected']), entryId: zId.nullable(), reason: z.string().nullable() }),
    run(c, { id }) {
      if (!broughtBy(c, 'posting', id)) throw new AppError('Diesen Vorschlag gibt es nicht.', undefined, 404)
      const { status, entryId, reason } = getProposal(c.db, c.clientId, id)
      return { id, status, entryId, reason }
    },
  }),

  endpoint({
    method: 'POST', path: '/partners', scope: 'partners:write', title: 'Kunde oder Lieferant', text: 'Legt an oder ändert. Gefunden wird über „externalId“ oder die Kontonummer. Felder, die fehlen, bleiben wie sie sind.',
    input: z.object({ kind: z.enum(['customer', 'supplier']), externalId, account: word(12).optional().describe('Kontonummer. Ohne Angabe die nächste freie.'), name: word(120).min(1), contact: word(120).optional(), street: word(120).optional(), zip: word(12).optional(), city: word(80).optional(), country: z.string().length(2).optional(), email: word(120).optional(), phone: word(40).optional(), vatId: word(15).optional(), iban: word(34).optional(), customerNumber: word(40).optional(), termDays: z.number().int().min(0).max(365).optional() }),
    output: z.object({ id: zId, account: z.string(), created: z.boolean() }),
    example: { kind: 'customer', externalId: 'kunde-77', name: 'Kundin Berg', zip: '89073', city: 'Ulm', termDays: 14 },
    run(c, { externalId: own, account, ...i }) {
      const byAccount = account ? c.db.one<Partner>('SELECT * FROM partners WHERE clientId = ? AND account = ?', [c.clientId, account]) : null
      const known = delivered(c, 'partner', own) ?? byAccount?.id ?? null
      const before = known === null ? null : c.db.one<Partner>('SELECT * FROM partners WHERE id = ? AND clientId = ?', [known, c.clientId])
      if (before && before.kind !== i.kind) throw new AppError(`Konto ${before.account} ist ein ${before.kind === 'customer' ? 'Kunde' : 'Lieferant'}.`, 'kind')
      // The number of an account is in the journal; it does not change from outside.
      const id = savePartner(c.db, c.client, before ? i : { ...i, ...(account ? { account } : {}) }, before?.id)
      if (!broughtBy(c, 'partner', id)) noteDelivery(c, 'partner', id, own)
      c.audit(before ? 'update' : 'create', 'partner', id, i)
      return { id, account: c.db.value<string>('SELECT account FROM partners WHERE id = ?', [id])!, created: !before }
    },
  }),
  endpoint({
    method: 'POST', path: '/articles', scope: 'articles:write', title: 'Artikel', text: 'Legt an oder ändert, gefunden über die Artikelnummer. Der Preis steht in Cent, netto oder brutto wie in den Einstellungen der Rechnungen.',
    input: z.object({ number: word(40).min(1), name: word(300).min(1), details: word(4000).optional(), category: word(60).optional(), kind: z.enum(['product', 'service']).optional(), unit: word(3).optional().describe('Einheit nach UN/ECE, zum Beispiel H87 für Stück, HUR für Stunde'), price: z.number().min(0).max(1e12), cost: z.number().min(0).max(1e12).optional(), rate: z.number().min(0).max(30).optional(), active: z.boolean().optional() }),
    output: z.object({ id: zId, number: z.string(), created: z.boolean() }), example: { number: 'A-100', name: 'Regal', price: 10000, rate: 19 },
    run(c, i) {
      const before = c.db.one<Record<string, unknown> & { id: number }>('SELECT * FROM articles WHERE clientId = ? AND number = ?', [c.clientId, i.number])
      const prices = before ? c.db.all('SELECT priceListId, minQuantity, price FROM articlePrices WHERE articleId = ?', [before.id]) : []
      const parsed = zArticle.safeParse({ ...before, ...(before ? { stock: Boolean(before.stock), active: Boolean(before.active) } : {}), prices, ...i })
      if (!parsed.success) throw new AppError(`Eingabe prüfen: ${parsed.error.issues[0]!.path.join('.')} (${parsed.error.issues[0]!.message})`, String(parsed.error.issues[0]!.path[0]))
      const id = saveArticle(c.db, c.client, parsed.data, before?.id)
      c.audit(before ? 'update' : 'create', 'article', id, i)
      return { id, number: i.number, created: !before }
    },
  }),

  endpoint({
    method: 'GET', path: '/accounts', scope: 'reports:read', title: 'Kontenplan', text: 'Alle Sachkonten. „automaticTax“ heißt: Das Konto bucht diese Steuer von selbst.',
    input: z.object({}), output: z.object({ accounts: z.array(z.object({ number: z.string(), name: z.string(), kind: z.string(), automaticTax: z.string().nullable() })) }),
    run: (c) => ({ accounts: visibleAccounts(c.db, c.client).filter((a) => a.kind !== 'customer' && a.kind !== 'supplier').map((a) => ({ number: a.nr, name: a.name, kind: a.kind, automaticTax: a.auto ?? null })) }),
  }),
  endpoint({
    method: 'GET', path: '/partners', scope: 'reports:read', title: 'Kunden und Lieferanten', text: 'Adressen mit Kontonummer.',
    input: z.object({ kind: z.enum(['customer', 'supplier']).optional() }),
    output: z.object({ partners: z.array(z.object({ id: zId, kind: z.string(), account: z.string(), name: z.string(), street: z.string().nullable(), zip: z.string().nullable(), city: z.string().nullable(), country: z.string(), email: z.string().nullable(), vatId: z.string().nullable() })) }),
    run: (c, i) => ({ partners: c.db.all<Pick<Partner, 'id' | 'kind' | 'account' | 'name' | 'street' | 'zip' | 'city' | 'country' | 'email' | 'vatId'>>('SELECT id, kind, account, name, street, zip, city, country, email, vatId FROM partners WHERE clientId = ? AND (? IS NULL OR kind = ?) ORDER BY account', [c.clientId, i.kind ?? null, i.kind ?? null]) }),
  }),
  endpoint({
    method: 'GET', path: '/journal', scope: 'reports:read', title: 'Journal', text: 'Buchungen in der Reihenfolge der Erfassung. „next“ ist der Wert für „after“ der nächsten Seite, am Ende null.',
    input: z.object({ from: zDate.optional(), to: zDate.optional(), after: zNumber.min(0).default(0), limit: zNumber.min(1).max(1000).default(500) }),
    output: z.object({ entries: z.array(z.object({ id: zId, date: zDate, amount: zCents, debit: z.string(), credit: z.string(), taxKey: z.string().nullable(), number: z.string().nullable(), text: z.string().nullable(), costCenter: z.string().nullable(), costObject: z.string().nullable(), documentId: zId.nullable(), reversal: z.boolean().describe('Generalumkehr: der Betrag zählt negativ'), fixed: z.boolean().describe('festgeschrieben, ändert sich nicht mehr') })), next: zId.nullable() }),
    run(c, i) {
      const rows = c.db.all<{ id: number; date: string; amount: number; side: 'S' | 'H'; account: string; contra: string; taxKey: string | null; doc1: string | null; text: string | null; cost1: string | null; cost2: string | null; documentId: number | null; reversal: number; status: string }>(
        'SELECT e.id, e.date, e.amount, e.side, e.account, e.contra, e.taxKey, e.doc1, e.text, e.cost1, e.cost2, e.documentId, e.reversal, b.status FROM entries e JOIN batches b ON b.id = e.batchId WHERE e.clientId = ? AND e.id > ? AND e.date >= ? AND e.date <= ? ORDER BY e.id LIMIT ?', [c.clientId, i.after, i.from ?? '0000', i.to ?? '9999', i.limit + 1])
      const page = rows.slice(0, i.limit)
      return { entries: page.map((e) => ({ id: e.id, date: e.date, amount: e.amount, debit: e.side === 'S' ? e.account : e.contra, credit: e.side === 'S' ? e.contra : e.account, taxKey: e.taxKey, number: e.doc1, text: e.text, costCenter: e.cost1, costObject: e.cost2, documentId: e.documentId, reversal: e.reversal === 1, fixed: e.status === 'committed' })), next: rows.length > i.limit ? page.at(-1)!.id : null }
    },
  }),
  endpoint({
    method: 'GET', path: '/reports/trial-balance', scope: 'reports:read', title: 'Summen und Salden', text: 'Soll ist positiv, Haben negativ. „debit“ und „credit“ gelten für den Monat, wenn einer angegeben ist, sonst für das Jahr.',
    input: z.object(zYearQuery), output: z.object({ from: zDate, to: zDate, accounts: z.array(zTrial), customers: z.array(zTrial), suppliers: z.array(zTrial) }),
    run(c, i) {
      const t = trialBalance(c.db, c.client, yearOf(c, monthDay(i)), i.month ?? null)
      const rows = (list: typeof t.ledger) => list.map((r) => ({ number: r.nr, name: r.name, opening: r.opening, debit: r.debit, credit: r.credit, balance: r.balance }))
      return { from: t.from, to: t.to, accounts: rows(t.ledger), customers: rows(t.customers), suppliers: rows(t.suppliers) }
    },
  }),
  endpoint({
    method: 'GET', path: '/reports/result', scope: 'reports:read', title: 'Kurzfristige Erfolgsrechnung (BWA)', text: 'Monat und Jahr bis zu diesem Monat, daneben das Vorjahr.',
    input: z.object(zYearQuery), output: z.object({ month: zMonth, rows: z.array(z.object({ id: z.string(), label: z.string(), month: zCents, year: zCents, previousMonth: zCents, previousYear: zCents })) }),
    run(c, i) {
      const b = bwa(c.db, c.clientId, yearOf(c, monthDay(i)), { month: i.month ?? i.date?.slice(0, 7) })
      return { month: b.month, rows: b.rows.filter((r) => !r.heading).map((r) => ({ id: r.id, label: r.label, month: r.month, year: r.cumulated, previousMonth: r.previousMonth, previousYear: r.previousCumulated })) }
    },
  }),
  endpoint({
    method: 'GET', path: '/reports/open-items', scope: 'reports:read', title: 'Offene Posten', text: 'Was Kunden oder Lieferanten an einem Tag noch offen hatten. Guthaben sind negativ.',
    input: z.object({ kind: z.enum(['customer', 'supplier']).optional(), date: zDate.optional().describe('Stichtag. Ohne Angabe: heute.') }),
    output: z.object({ date: zDate, items: z.array(z.object({ account: z.string(), name: z.string(), number: z.string().nullable(), date: zDate, dueDate: zDate, amount: zCents, open: zCents, dunningLevel: zId })) }),
    run(c, i) {
      const date = i.date ?? today()
      return { date, items: items(c.db, c.clientId, { kind: i.kind, asOf: date }).map((x) => ({ account: x.account, name: x.name, number: x.doc1, date: x.date, dueDate: x.dueDate, amount: x.amount, open: x.open, dunningLevel: x.dunningLevel })) }
    },
  }),
]
