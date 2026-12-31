import { z } from 'zod'
import { isDate, today } from '../../../core/dates.ts'
import type { Pieces } from '../../../core/cash/lines.ts'
import { AppError, client, type Client, defineModule, fileResponse, type RouteCtx, zCents, zDate, zId } from '../../module.ts'
import { linkEntry } from '../documents/booking.ts'
import type { Doc } from '../documents/store.ts'
import { requireLink } from '../documents/access.ts'
import { saveDocument } from '../files/service.ts'
import { getChart } from '../ledger/chart.ts'
import { openItems } from '../opos/service.ts'
import { archiveApi } from './archiveApi.ts'
import { type Book, balanceAt, getBook, lastClosing, listBooks, saveBook, type Template, zBook } from './books.ts'
import { cardMoves, settleCards } from './cards.ts'
import { brokenDay, closeDays, compareLedger, countsOf, saveCount, transfer, transferDue } from './closing.ts'
import { demo } from './demo.ts'
import { checkPending } from './devices.ts'
import { dutyApi, dutyCsv } from './dutyApi.ts'
import { assign, entriesWhere, getEntry, removeEntry, reverseEntry, saveEntry, zEntry, zSplit } from './entries.ts'
import { previewUpload, runImport } from './import.ts'
import { limitApi } from './limitApi.ts'
import { cashCsv, cashPdf, closingsOf, linesOf } from './output.ts'
import { checkFiles } from './revocation.ts'
import { saveRoot } from './roots.ts'
import { type Assigned, gapsOf, reportsOf, saveReport, zAssigned, zReport } from './reports.ts'
import { archiveSchema, cashSchema, clearedSchema, noticeSchema, trustSchema } from './schema.ts'
import { listTills, saveTill, tillsPdf, zTill } from './tills.ts'
import { type ImportFile, readUpload } from './upload.ts'

const range = { bookId: zId, from: zDate, to: zDate }
const zPieces = z.record(z.string().regex(/^\d+$/), z.number().int().min(0).max(100_000)) as z.ZodType<Pieces>

const dateParam = (c: RouteCtx, name: string): string => {
  const value = c.url.searchParams.get(name) ?? today()
  if (!isDate(value)) throw new AppError('Das Datum stimmt nicht.', name)
  return value
}
const filesOf = async (c: RouteCtx): Promise<{ files: ImportFile[]; form: FormData }> => {
  const form = await c.req.formData()
  const files = await Promise.all(form.getAll('file').filter((f): f is File => f instanceof File).map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })))
  if (!files.length) throw new AppError('Die Datei fehlt.')
  return { files, form }
}
const pictures: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'application/pdf': 'pdf' }
const cashRoute = (c: RouteCtx, permission: 'bank:read' | 'bank:write'): { owner: Client; book: Book } => {
  const owner = c.requireClient(Number(c.params.clientId), permission)
  return { owner, book: getBook(c.db, owner.id, Number(c.params.bookId)) }
}

/** Without `mapping` it only shows what would happen. */
async function importFiles(c: RouteCtx, owner: Client, book: Book | null): Promise<Response> {
  const { files, form } = await filesOf(c)
  const upload = readUpload(files)
  const mapping = form.get('mapping')
  if (typeof mapping !== 'string') return Response.json(previewUpload(c.db, owner, book, upload))
  const chosen = z.record(z.string(), zAssigned).parse(JSON.parse(mapping)) as Record<string, Assigned>
  const result = runImport(c.db, owner, book, upload, files, chosen, c.user.id)
  c.audit('import', book ? 'cashBook' : 'tillFile', book?.id ?? null, result)
  if (result.devices) {
    // Most exports are done at once, large ones go on while the page is open.
    await checkPending(c.db, 1500)
    void checkPending(c.db).catch((error) => console.error('cash.signatures', error))
  }
  return Response.json(result)
}

export default defineModule({
  migrations: [cashSchema, archiveSchema, noticeSchema, trustSchema, clearedSchema],
  // Goes on with signatures after a restart.
  jobs: [{ name: 'cash.signatures', every: 1, run: (db) => checkPending(db) }],
  api: {
    ...archiveApi,
    ...limitApi,
    ...dutyApi,
    books: client('bank:read', {}, (c) =>
      listBooks(c.db, c.clientId).map((book) => {
        const last = lastClosing(c.db, book)
        const open = entriesWhere(c.db, 'bookId = ? AND closingId IS NULL', [book.id])
        const waiting = entriesWhere(c.db, 'bookId = ? AND closingId IS NOT NULL AND transferredAt IS NULL', [book.id])
        return {
          ...book, balance: balanceAt(c.db, book, today()), closedTo: last?.date ?? null, openFrom: open[0]?.date ?? null, openLines: open.length,
          waiting: waiting.length, unassigned: waiting.filter((e) => e.splits.some((s) => !s.account)).length, compare: compareLedger(c.db, book), used: Boolean(last || open.length),
        }
      }),
    ),
    /** What a new cash book starts with: the next free cash account and its balance in the ledger. */
    suggest: client('bank:read', { date: zDate }, (c, i) => {
      const chart = getChart(c.db, c.client)
      const taken = new Set(listBooks(c.db, c.clientId).map((b) => b.account))
      return chart.all().filter((a) => a.cash && !taken.has(a.nr)).map((a) => ({ nr: a.nr, name: a.name, balance: c.db.value<number>("SELECT SUM(debit - credit) FROM postings WHERE clientId = $id AND account = $nr AND (date < $date OR (date = $date AND phase = 'open')) AND fiscalYearId = (SELECT id FROM fiscalYears WHERE clientId = $id AND start <= $date AND \"end\" >= $date)", { id: c.clientId, nr: a.nr, date: i.date }) ?? 0 }))
    }),
    saveBook: client('bank:write', { id: zId.optional(), book: zBook }, (c, i) => {
      const id = saveBook(c.db, c.client, i.book, i.id)
      c.audit('save', 'cashBook', id, i.book)
      return id
    }),
    lines: client('bank:read', range, (c, i) => {
      const book = getBook(c.db, c.clientId, i.bookId)
      const { opening, lines } = linesOf(c.db, book, i.from, i.to)
      const chart = getChart(c.db, c.client)
      const reversed = new Set(c.db.all<{ id: number }>('SELECT reversalOf AS id FROM cashEntries WHERE bookId = ? AND reversalOf IS NOT NULL', [book.id]).map((r) => r.id))
      return { opening, lines: lines.map((l) => ({ ...l, reversed: reversed.has(l.id), splits: l.splits.map((s) => ({ ...s, name: s.account ? (chart.get(s.account)?.name ?? '') : null })) })) }
    }),
    saveEntry: client('bank:write', { id: zId.optional(), bookId: zId, entry: zEntry }, (c, i) => {
      const before = i.id ? getEntry(c.db, c.clientId, i.id) : null
      requireLink(c, c.clientId, i.entry.documentId, before?.documentId)
      const id = saveEntry(c.db, c.client, getBook(c.db, c.clientId, i.bookId), i.entry, c.user.id, i.id)
      c.audit(before ? 'update' : 'create', 'cashEntry', id, { before, after: i.entry })
      return id
    }),
    removeEntry: client('bank:write', { id: zId }, (c, i) => {
      c.audit('delete', 'cashEntry', i.id, removeEntry(c.db, c.clientId, i.id))
      return true
    }),
    reverseEntry: client('bank:write', { bookId: zId, id: zId, date: zDate, reason: z.string().trim().min(3, 'Bitte den Grund nennen.').max(200) }, (c, i) => {
      const id = reverseEntry(c.db, getBook(c.db, c.clientId, i.bookId), i.id, i.date, i.reason, c.user.id)
      c.audit('reverse', 'cashEntry', i.id, { by: id, reason: i.reason })
      return id
    }),
    assign: client('bank:write', { bookId: zId, id: zId, splits: z.array(zSplit).min(1).max(20), costCenter: z.string().max(36).nullable() }, (c, i) => {
      const book = getBook(c.db, c.clientId, i.bookId)
      assign(c.db, c.client, book, i.id, i)
      c.audit('assign', 'cashEntry', i.id, i.splits)
      const last = lastClosing(c.db, book)
      return last ? transfer(c.db, c.client, book, transferDue(book, last.date), c.user.id) : null
    }),
    /** Unpaid invoices a customer may settle at the counter. */
    openInvoices: client('bank:read', {}, (c) => openItems(c.db, c.clientId, { kind: 'customer' }).filter((o) => o.open > 0).map((o) => ({ account: o.account, name: o.name, doc1: o.doc1, date: o.date, open: o.open }))),

    templates: client('bank:read', {}, (c) => c.db.all<Template>('SELECT * FROM cashTemplates WHERE clientId = ? ORDER BY position, id', [c.clientId]).map((t) => ({ ...t, accountName: t.account ? (getChart(c.db, c.client).get(t.account)?.name ?? null) : null }))),
    saveTemplate: client('bank:write', { id: zId.optional(), template: z.object({ name: z.string().trim().min(2, 'Der Name fehlt.').max(60), direction: z.enum(['in', 'out']), account: z.string().max(9).nullable(), taxKey: z.string().max(4).nullable(), costCenter: z.string().max(36).nullable() }) }, (c, i) => {
      if (i.template.account && !getChart(c.db, c.client).get(i.template.account)) throw new AppError('Dieses Konto gibt es nicht.', 'account')
      if (!i.id) return c.db.insert('cashTemplates', { ...i.template, clientId: c.clientId, position: (c.db.value<number>('SELECT MAX(position) FROM cashTemplates WHERE clientId = ?', [c.clientId]) ?? -1) + 1 })
      if (!c.db.value('SELECT id FROM cashTemplates WHERE id = ? AND clientId = ?', [i.id, c.clientId])) throw new AppError('Diese Vorlage gibt es nicht.', undefined, 404)
      c.db.update('cashTemplates', i.id, i.template)
      return i.id
    }),
    removeTemplate: client('bank:write', { id: zId }, (c, i) => c.db.run('DELETE FROM cashTemplates WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes > 0),

    counts: client('bank:read', range, (c, i) => countsOf(c.db, getBook(c.db, c.clientId, i.bookId), i.from, i.to)),
    expected: client('bank:read', { bookId: zId, date: zDate }, (c, i) => {
      const book = getBook(c.db, c.clientId, i.bookId)
      return { expected: balanceAt(c.db, book, i.date), lines: entriesWhere(c.db, 'bookId = ? AND closingId IS NULL AND date <= ?', [book.id, i.date]).length, counted: countsOf(c.db, book, i.date, i.date)[0] ?? null }
    }),
    count: client('bank:write', { bookId: zId, date: zDate, pieces: zPieces, note: z.string().trim().max(300).nullable(), countedBy: z.string().trim().min(2, 'Bitte sagen, wer gezählt hat.').max(80), difference: z.enum(['keep', 'book', 'takings']), takings: z.array(zSplit).max(5).default([]) }, (c, i) => {
      const result = saveCount(c.db, c.client, getBook(c.db, c.clientId, i.bookId), i, c.user.id)
      c.audit('count', 'cashBook', i.bookId, { ...result, date: i.date })
      return result
    }),
    closings: client('bank:read', range, (c, i) => {
      const book = getBook(c.db, c.clientId, i.bookId)
      return { rows: closingsOf(c.db, book, i.from, i.to), broken: brokenDay(c.db, book) }
    }),
    close: client('bank:write', { bookId: zId, date: zDate }, (c, i) => {
      const book = getBook(c.db, c.clientId, i.bookId)
      const days = closeDays(c.db, book, i.date, c.user.id)
      c.audit('close', 'cashBook', book.id, { date: i.date, days })
      return { days, ...transfer(c.db, c.client, book, transferDue(book, i.date), c.user.id) }
    }),
    transfer: client('bank:write', { bookId: zId }, (c, i) => {
      const book = getBook(c.db, c.clientId, i.bookId)
      const last = lastClosing(c.db, book)
      if (!last) throw new AppError('Es ist noch kein Tag abgeschlossen.')
      const result = transfer(c.db, c.client, book, last.date, c.user.id)
      c.audit('transfer', 'cashBook', book.id, result)
      return result
    }),

    reports: client('bank:read', range, (c, i) => {
      const book = getBook(c.db, c.clientId, i.bookId)
      return { rows: reportsOf(c.db, book, i.from, i.to), gaps: gapsOf(c.db, book) }
    }),
    saveReport: client('bank:write', { bookId: zId, report: zReport }, (c, i) => {
      const id = saveReport(c.db, c.client, getBook(c.db, c.clientId, i.bookId), i.report, null, c.user.id)
      c.audit('create', 'cashReport', id, i.report)
      return id
    }),
    cards: client('bank:read', { bookId: zId }, (c, i) => cardMoves(c.db, c.client, getBook(c.db, c.clientId, i.bookId))),
    settleCards: client('bank:write', { bookId: zId, date: zDate, gross: zCents.positive(), payout: zCents.nonnegative(), taxed: z.boolean(), text: z.string().trim().min(2).max(60) }, (c, i) => {
      const id = settleCards(c.db, c.client, getBook(c.db, c.clientId, i.bookId), i, c.user.id)
      c.audit('settle', 'cashBook', i.bookId, { ...i, entryId: id })
      return id
    }),

    tills: client('bank:read', {}, (c) => listTills(c.db, c.clientId)),
    saveTill: client('bank:write', { id: zId.optional(), till: zTill }, (c, i) => {
      const id = saveTill(c.db, c.client, i.till, i.id)
      c.audit('save', 'cashTill', id, i.till)
      return id
    }),
    removeTill: client('bank:write', { id: zId }, (c, i) => {
      if (c.db.value('SELECT reportedAt FROM cashTills WHERE id = ? AND clientId = ?', [i.id, c.clientId])) throw new AppError('Diese Kasse ist dem Finanzamt gemeldet. Bitte das Datum der Abschaffung eintragen, statt sie zu löschen.')
      return c.db.run('DELETE FROM cashTills WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes > 0
    }),
  },
  routes: {
    /** Clients of the firm that need an electronic till. */
    'GET /cash/duty.csv': (c) => dutyCsv(c),
    'GET /cash/:clientId/:bookId/pdf': async (c) => {
      const { owner, book } = cashRoute(c, 'bank:read')
      const [from, to] = [dateParam(c, 'from'), dateParam(c, 'to')]
      return fileResponse(await cashPdf(c.db, owner, book, from, to), from === to ? `Kassenbericht ${from}.pdf` : `Kassenbuch ${from} bis ${to}.pdf`, 'application/pdf', true)
    },
    'GET /cash/:clientId/:bookId/csv': (c) => {
      const { owner, book } = cashRoute(c, 'bank:read')
      const [from, to] = [dateParam(c, 'from'), dateParam(c, 'to')]
      return fileResponse(cashCsv(c.db, owner, book, from, to), `Kassenbuch ${from} bis ${to}.csv`, 'text/csv; charset=utf-8')
    },
    'GET /cash/:clientId/tills': async (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'bank:read')
      return fileResponse(await tillsPdf(c.db, owner), 'Mitteilung Kassensysteme.pdf', 'application/pdf', true)
    },
    /** Photo or PDF of the receipt; allowed after closing as well, since the voucher only completes the line. */
    'POST /cash/:clientId/entries/:id/receipt': async (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'bank:write')
      const entry = getEntry(c.db, owner.id, Number(c.params.id))
      if (entry.documentId) throw new AppError('Zu dieser Zeile gibt es schon einen Beleg.')
      const form = await c.req.formData()
      const file = form.get('file')
      if (!(file instanceof File) || !pictures[file.type]) throw new AppError('Bitte ein Foto oder ein PDF wählen.')
      if (file.size > 25_000_000) throw new AppError('Die Datei ist zu groß (höchstens 25 MB).')
      const bytes = new Uint8Array(await file.arrayBuffer())
      const documentId = c.db.tx(() => {
        const id = saveDocument(c.db, { clientId: owner.id, name: file.name || `Kassenbeleg.${pictures[file.type]}`, mime: file.type, bytes, kind: 'receipt', status: 'booked', title: entry.text, number: entry.receipt, date: entry.date, amount: Math.abs(entry.amount), source: 'cash', userId: c.user.id })
        c.db.update('cashEntries', entry.id, { documentId: id })
        // Booked already: the posting has its receipt from now on.
        for (const entryId of entry.entryIds) linkEntry(c.db, owner.id, c.db.one<Doc>('SELECT * FROM documents WHERE id = ?', [id])!, entryId, c.user.id)
        return id
      })
      return Response.json({ documentId })
    },
    /** Files of tills into the archive and the closings into the cash book. */
    'POST /cash/:clientId/:bookId/import': (c) => {
      const { owner, book } = cashRoute(c, 'bank:write')
      return importFiles(c, owner, book)
    },
    /** The same without booking, for days that are closed or for a client without a cash book. */
    /** Revocation lists fetched in the browser. */
    'POST /cash/:clientId/archive/:id/lists': async (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'bank:write')
      const { files } = await filesOf(c)
      const { results } = checkFiles(c.db, owner.id, Number(c.params.id), files.slice(0, 6).map((f) => f.bytes))
      c.audit('checkRevocation', 'tillFile', Number(c.params.id), results)
      return Response.json({ revoked: results.filter((r) => r.state === 'revoked').length, open: results.filter((r) => r.state === 'unchecked').length })
    },
    /** A root certificate somebody compared with the page of its operator: as a file, or the one at the top of a stored export. */
    'POST /cash/:clientId/archive/:id/root': async (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'bank:write')
      if (c.user.role !== 'admin') throw new AppError('Einem Wurzelzertifikat vertrauen darf nur die Administration.', undefined, 403)
      const form = await c.req.formData()
      const read = z.object({ operator: z.string().trim().min(2, 'Bitte den Betreiber nennen.').max(100), page: z.url({ protocol: /^https?$/, error: 'Bitte die Adresse der Seite eintragen, auf der der Fingerabdruck steht.' }).max(500), printed: z.string().trim().min(1, 'Bitte den Fingerabdruck eintragen.').max(200), file: z.instanceof(File).optional() }).safeParse(Object.fromEntries(form))
      if (!read.success) throw new AppError(read.error.issues[0]!.message, String(read.error.issues[0]!.path[0]))
      const { file, ...i } = read.data
      if (file && file.size > 100_000) throw new AppError('Diese Datei ist kein lesbares Zertifikat.', 'file')
      const id = saveRoot(c.db, { ...i, file: file ? new Uint8Array(await file.arrayBuffer()) : null, from: { clientId: owner.id, fileId: Number(c.params.id) } }, c.user.id)
      c.audit('create', 'tseRoot', id, i)
      return Response.json({ id })
    },
    'POST /cash/:clientId/import': (c) => importFiles(c, c.requireClient(Number(c.params.clientId), 'bank:write'), null),
  },
  demo,
})
