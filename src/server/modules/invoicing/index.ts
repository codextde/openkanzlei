import { z } from 'zod'
import { addMonths, today } from '../../../core/dates.ts'
import { billKinds, circles, type Circle, counterYear, formatNumber, type SalesKind, salesKinds } from '../../../core/einvoice/sales.ts'
import { buildCii } from '../../../core/einvoice/cii.ts'
import vatRates from '../../../data/ust-codes-vat.json' with { type: 'json' }
import { mailReady } from '../../mail.ts'
import { AppError, client, defineModule, fileResponse, zDate, zId } from '../../module.ts'
import { getDocument, readBytes, readDocument, saveBytes } from '../files/service.ts'
import { getChart } from '../ledger/chart.ts'
import { thresholdWaiver } from '../vat/service.ts'
import { articles, removeArticle, saveArticle, zArticle } from './articles.ts'
import { advancesOf, paymentStates } from './booking.ts'
import { copyDoc, createFrom, isBilled, nextKinds, progressOf } from './convert.ts'
import { customers, saveCustomer, zCustomer } from './customers.ts'
import { demo } from './demo.ts'
import { getDoc, getPartner, issuesOf, saveDraft, toInvoice, zDoc } from './docs.ts'
import { cancelInvoice, entriesOf, finalize, mailFor, pdfOf, refreshAdvances, sendDoc } from './finish.ts'
import { type ImportKind, readImport, runImport } from './import.ts'
import { listDocs, numberReport, summary, turnover } from './lists.ts'
import { fileName, salesPdf } from './render.ts'
import { priceOpenTimes } from './projects.ts'
import { projectRoutes, projectsApi } from './projectsApi.ts'
import { invoicingSchema, marginLinesSchema, projectPlanSchema, projectsSchema } from './schema.ts'
import { type InvoicingSettings, nextNumber, patternOf, saveSettings, setCounter, settingsOf, textFor, zSettings } from './settings.ts'
import { addMove, countStock, inventoryPdf, type Move, orderMissing, receiptLines, receiveGoods, stockList } from './stock.ts'
import { getSubscription, runDue, runSubscription, saveSubscription, subscriptions, zSubscription } from './subscriptions.ts'

const kinds = Object.keys(salesKinds) as [SalesKind]
const zKind = z.enum(kinds)
const euRates = (vatRates as { rates: { iso: string; name: string; standard: number; reduced: number[] }[] }).rates.map(({ iso, name, standard, reduced }) => ({ country: iso, name, rates: [standard, ...reduced] }))

export default defineModule({
  migrations: [invoicingSchema, projectsSchema, projectPlanSchema, marginLinesSchema],
  api: {
    settings: client('auftrag:read', {}, (c) => {
      const s = settingsOf(c.client)
      const day = today()
      return {
        ...s, mail: mailReady(c.db), euRates, ossWaiver: thresholdWaiver(c.db, c.client),
        standard: Object.fromEntries(kinds.flatMap((k) => (['de', 'en'] as const).flatMap((l) => (['intro', 'closing'] as const).map((p) => [`${k}.${l}.${p}`, textFor({ texts: {} }, k, p, l)])))) as Record<string, string>,
        mailTexts: Object.fromEntries((['de', 'en'] as const).flatMap((l) => (['subject', 'text'] as const).map((p) => [`mail.${l}.${p}`, textFor({ texts: {} }, 'mail', p, l)]))) as Record<string, string>,
        numbers: (Object.keys(circles) as Circle[]).map((circle) => ({ circle, label: circles[circle].label, pattern: patternOf(s, circle), next: nextNumber(c.db, c.client, circle, day) })),
      }
    }),
    saveSettings: client('auftrag:write', { settings: zSettings.partial() }, (c, i) => {
      saveSettings(c.db, c.client, i.settings)
      c.audit('settings', 'invoicing', null, i.settings)
      return true
    }),
    removeLogo: client('auftrag:write', {}, (c) => {
      saveSettings(c.db, c.client, { logo: null })
      return true
    }),
    /** Pattern and next counter of a circle, e.g. when a client comes from another program. */
    setNumber: client('auftrag:write', { circle: z.enum(Object.keys(circles) as [Circle]), pattern: z.string().max(40), next: z.number().int().positive() }, (c, i) => {
      saveSettings(c.db, c.client, { patterns: { ...settingsOf(c.client).patterns, ...zSettings.shape.patterns.parse({ [i.circle]: i.pattern }) } })
      const year = counterYear(i.pattern, today())
      const last = c.db.value<number>(`SELECT MAX(counter) FROM salesDocs WHERE clientId = ? AND counterYear = ? AND kind IN (${kinds.filter((k) => salesKinds[k].circle === i.circle).map((k) => `'${k}'`).join(', ')})`, [c.clientId, year]) ?? 0
      if (i.next <= last && c.db.value('SELECT id FROM salesDocs WHERE clientId = ? AND number = ?', [c.clientId, formatNumber(i.pattern, i.next, today())])) throw new AppError(`Der Zähler muss über ${last} liegen, sonst käme eine Nummer zweimal vor.`, 'next')
      setCounter(c.db, c.clientId, i.circle, year, i.next)
      c.audit('numbers', 'invoicing', i.circle, i)
      return true
    }),
    numberReport: client('auftrag:read', {}, (c) => numberReport(c.db, c.clientId)),

    customers: client('auftrag:read', {}, (c) => customers(c.db, c.clientId, addMonths(today(), -12))),
    saveCustomer: client('auftrag:write', { id: zId.optional(), customer: zCustomer }, (c, i) => {
      const id = saveCustomer(c.db, c.client, i.customer, i.id)
      c.audit(i.id ? 'update' : 'create', 'partner', id, i.customer)
      return { id }
    }),
    suppliers: client('auftrag:read', {}, (c) => c.db.all<{ id: number; account: string; name: string; city: string | null; termDays: number | null }>("SELECT id, account, name, city, termDays FROM partners WHERE clientId = ? AND kind = 'supplier' ORDER BY name COLLATE NOCASE", [c.clientId])),

    articles: client('auftrag:read', { all: z.boolean().default(false) }, (c, i) => articles(c.db, c.clientId, i.all)),
    saveArticle: client('auftrag:write', { id: zId.optional(), article: zArticle }, (c, i) => {
      const id = saveArticle(c.db, c.client, i.article, i.id)
      priceOpenTimes(c.db, c.clientId)
      c.audit(i.id ? 'update' : 'create', 'article', id, i.article)
      return { id }
    }),
    removeArticle: client('auftrag:write', { id: zId }, (c, i) => {
      c.audit('delete', 'article', i.id)
      return removeArticle(c.db, c.clientId, i.id)
    }),
    revenueAccounts: client('auftrag:read', {}, (c) => getChart(c.db, c.client).all().filter((a) => a.kind === 'revenue').map((a) => ({ nr: a.nr, name: a.name, auto: a.auto ?? null }))),
    costCenters: client('auftrag:read', {}, (c) => c.db.all<{ nr: string; name: string }>('SELECT nr, name FROM costCenters WHERE clientId = ? AND dimension = 1 AND active = 1 ORDER BY nr', [c.clientId])),
    priceLists: client('auftrag:read', {}, (c) => c.db.all<{ id: number; name: string; discountPercent: number }>('SELECT id, name, discountPercent FROM priceLists WHERE clientId = ? ORDER BY name', [c.clientId])),
    savePriceList: client('auftrag:write', { id: zId.optional(), name: z.string().trim().min(1).max(60), discountPercent: z.number().min(0).max(100).default(0) }, (c, { id, ...row }) => {
      if (c.db.value('SELECT id FROM priceLists WHERE clientId = ? AND name = ? AND id IS NOT ?', [c.clientId, row.name, id ?? null])) throw new AppError('Eine Preisliste mit diesem Namen gibt es schon.', 'name')
      if (id) c.db.run('UPDATE priceLists SET name = ?, discountPercent = ? WHERE id = ? AND clientId = ?', [row.name, row.discountPercent, id, c.clientId])
      else id = c.db.insert('priceLists', { ...row, clientId: c.clientId })
      return { id }
    }),
    removePriceList: client('auftrag:write', { id: zId }, (c, i) => {
      if (!c.db.value('SELECT id FROM priceLists WHERE id = ? AND clientId = ?', [i.id, c.clientId])) throw new AppError('Diese Preisliste gibt es nicht.')
      c.db.run('DELETE FROM articlePrices WHERE priceListId = ?', [i.id])
      c.db.remove('priceLists', i.id)
      return true
    }),
    runImport: client('auftrag:write', { kind: z.enum(['customers', 'articles']), rows: z.array(z.record(z.string().max(20), z.string().max(4000))).max(20_000) }, (c, i) => {
      const result = runImport(c.db, c.client, i.kind, i.rows, c.user.id)
      c.audit('import', i.kind, null, { created: result.created, updated: result.updated, problems: result.problems.length })
      return result
    }),

    list: client('auftrag:read', { kinds: z.array(zKind).default(billKinds), from: zDate.optional(), to: zDate.optional(), partnerId: zId.optional() }, (c, i) => listDocs(c.db, c.clientId, i)),
    summary: client('auftrag:read', {}, (c) => summary(c.db, c.clientId)),
    get: client('auftrag:read', { id: zId }, (c, i) => {
      const doc = refreshAdvances(c.db, c.client, getDoc(c.db, c.clientId, i.id))
      const account = doc.partnerId ? getPartner(c.db, c.clientId, doc.partnerId).account : null
      const related = c.db.all<{ id: number; kind: SalesKind; number: string | null; date: string; status: string; gross: number }>('SELECT id, kind, number, date, status, gross FROM salesDocs WHERE clientId = $c AND id <> $id AND (id IN ($source, $order) OR sourceId = $id OR orderId = $id OR ($order IS NOT NULL AND orderId = $order)) ORDER BY date, id', { c: c.clientId, id: doc.id, source: doc.sourceId, order: doc.orderId })
      return {
        doc, related, payment: paymentStates(c.db, c.clientId, today())({ ...doc, account }), next: nextKinds[doc.kind] ?? [], entries: entriesOf(c.db, c.clientId, doc), mail: doc.status === 'draft' ? null : mailFor(c.client, doc),
        progress: doc.kind === 'order' ? progressOf(c.db, doc.id) : [], billed: doc.kind === 'delivery' && isBilled(c.db, doc), receipts: doc.kind === 'purchase' && doc.status !== 'draft' ? receiptLines(c.db, doc.id) : [],
        advances: doc.kind === 'final' && doc.status === 'draft' && doc.orderId ? advancesOf(c.db, c.client, doc.orderId, today()) : [],
      }
    }),
    /** What is missing or odd, before a draft is finished. */
    issues: client('auftrag:read', { id: zId }, (c, i) => issuesOf(c.db, c.client, getDoc(c.db, c.clientId, i.id))),
    save: client('auftrag:write', { id: zId.optional(), kind: z.enum(['quote', 'order', 'delivery', 'invoice', 'credit', 'purchase']).optional(), /** Of the version the caller has open. */ updatedAt: z.string().optional(), doc: zDoc }, (c, i) => {
      if (i.id && i.updatedAt && getDoc(c.db, c.clientId, i.id).updatedAt !== i.updatedAt) throw new AppError('Der Entwurf wurde inzwischen an anderer Stelle geändert. Bitte die Seite neu laden.', undefined, 409)
      const id = saveDraft(c.db, c.client, i.doc, i.id ? { id: i.id } : { kind: i.kind ?? 'invoice' }, c.user.id)
      return { id, updatedAt: getDoc(c.db, c.clientId, id).updatedAt }
    }),
    remove: client('auftrag:write', { id: zId }, (c, i) => {
      const doc = getDoc(c.db, c.clientId, i.id)
      if (doc.status !== 'draft') throw new AppError('Fertige Dokumente lassen sich nicht löschen.')
      c.db.remove('salesDocs', doc.id)
      c.audit('delete', 'salesDoc', doc.id, { kind: doc.kind })
      return true
    }),
    copy: client('auftrag:write', { id: zId }, (c, i) => ({ id: copyDoc(c.db, c.client, i.id, c.user.id) })),
    createFrom: client('auftrag:write', { ids: z.array(zId).min(1).max(200), kind: zKind, percent: z.number().positive().max(100).nullable().optional(), amount: z.number().int().positive().nullable().optional() }, (c, i) => ({ id: createFrom(c.db, c.client, i.ids, i.kind, i, c.user.id) })),
    finalize: client('auftrag:write', { id: zId }, async (c, i) => {
      const doc = await finalize(c.db, c.client, i.id, c.user.id)
      return { id: doc.id, number: doc.number, kind: doc.kind }
    }),
    cancel: client('auftrag:write', { id: zId, date: zDate, reason: z.string().trim().max(300).nullable().optional() }, async (c, i) => {
      const doc = await cancelInvoice(c.db, c.client, i.id, i, c.user.id)
      return { id: doc.id, number: doc.number }
    }),
    /** Answer to a quote, end of an order. */
    setStatus: client('auftrag:write', { id: zId, status: z.enum(['final', 'accepted', 'rejected', 'done', 'cancelled']) }, (c, i) => {
      const doc = getDoc(c.db, c.clientId, i.id)
      if (billKinds.includes(doc.kind) || doc.status === 'draft') throw new AppError('Das geht bei diesem Dokument nicht.')
      if (i.status === 'cancelled' && c.db.value("SELECT id FROM salesDocs WHERE (orderId = $id OR sourceId = $id) AND status NOT IN ('draft','cancelled') LIMIT 1", { id: doc.id })) throw new AppError('Dazu gibt es schon weitere Dokumente. Bitte zuerst diese stornieren.')
      if (i.status === 'cancelled' && c.db.value('SELECT id FROM stockMoves WHERE docId = ? LIMIT 1', [doc.id])) throw new AppError('Dazu ist der Bestand schon gebucht. Bitte eine Rücklieferung im Lager erfassen.')
      c.db.update('salesDocs', doc.id, { status: i.status })
      c.audit('status', 'salesDoc', doc.id, { status: i.status })
      return true
    }),
    send: client('auftrag:write', { id: zId, to: z.string().trim().min(3).max(200), subject: z.string().trim().min(1).max(200), text: z.string().max(10_000) }, async (c, i) => {
      await sendDoc(c.db, c.client, i.id, i, c.user.id)
      return true
    }),
    markSent: client('auftrag:write', { id: zId }, (c, i) => {
      const doc = getDoc(c.db, c.clientId, i.id)
      if (doc.status === 'draft') throw new AppError('Bitte zuerst fertigstellen.')
      c.db.update('salesDocs', doc.id, { sentAt: new Date().toISOString(), sentTo: null })
      c.audit('sent', 'salesDoc', doc.id)
      return true
    }),

    subscriptions: client('auftrag:read', {}, (c) => subscriptions(c.db, c.clientId)),
    saveSubscription: client('auftrag:write', { id: zId.optional(), subscription: zSubscription }, (c, i) => {
      const id = saveSubscription(c.db, c.client, i.subscription, i.id)
      c.audit(i.id ? 'update' : 'create', 'subscription', id)
      return { id }
    }),
    removeSubscription: client('auftrag:write', { id: zId }, (c, i) => {
      getSubscription(c.db, c.clientId, i.id)
      c.audit('delete', 'subscription', i.id)
      return c.db.remove('subscriptions', i.id) > 0
    }),
    /** Writes the next invoice now instead of waiting for its day. */
    runSubscription: client('auftrag:write', { id: zId }, async (c, i) => ({ id: await runSubscription(c.db, c.client, getSubscription(c.db, c.clientId, i.id), c.user.id) })),

    stock: client('auftrag:read', {}, (c) => stockList(c.db, c.clientId)),
    moves: client('auftrag:read', { articleId: zId.optional() }, (c, i) => c.db.all<Move & { article: string; unit: string }>('SELECT m.*, a.name AS article, a.unit FROM stockMoves m JOIN articles a ON a.id = m.articleId WHERE m.clientId = $c AND ($a IS NULL OR m.articleId = $a) ORDER BY m.date DESC, m.id DESC LIMIT 20000', { c: c.clientId, a: i.articleId })),
    addMove: client('auftrag:write', { articleId: zId, date: zDate, kind: z.enum(['opening', 'receipt', 'return', 'correction']), quantity: z.number().min(-1e9).max(1e9), cost: z.number().min(0).nullable().default(null), text: z.string().max(200).nullable().default(null) }, (c, i) => {
      const id = addMove(c.db, c.clientId, i, c.user.id)
      c.audit('create', 'stockMove', id, i)
      return { id }
    }),
    count: client('auftrag:write', { date: zDate, counts: z.array(z.object({ articleId: zId, quantity: z.number().min(0) })).max(5000) }, (c, i) => {
      const changed = countStock(c.db, c.client, i.date, i.counts, c.user.id)
      c.audit('count', 'stock', null, { date: i.date, changed })
      return { changed }
    }),
    receive: client('auftrag:write', { id: zId, date: zDate, lines: z.array(z.object({ lineId: zId, quantity: z.number().min(0) })) }, (c, i) => {
      receiveGoods(c.db, c.client, i.id, i.date, i.lines, c.user.id)
      c.audit('receive', 'salesDoc', i.id, i.lines)
      return true
    }),
    orderMissing: client('auftrag:write', {}, (c) => ({ ids: orderMissing(c.db, c.client, c.user.id) })),

    turnover: client('auftrag:read', { by: z.enum(['customer', 'article', 'category', 'month']), from: zDate, to: zDate }, (c, i) => turnover(c.db, c.clientId, i.by, i.from, i.to)),
    ...projectsApi,
  },
  routes: {
    ...projectRoutes,
    'GET /invoicing/:clientId/:id/pdf': async (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'auftrag:read')
      const { bytes, name } = await pdfOf(c.db, owner, Number(c.params.id))
      return fileResponse(bytes, name, 'application/pdf', c.url.searchParams.get('download') !== '1')
    },
    'GET /invoicing/:clientId/:id/xml': (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'auftrag:read')
      const doc = getDoc(c.db, owner.id, Number(c.params.id))
      if (!billKinds.includes(doc.kind) || !doc.number) throw new AppError('Eine XML-Datei gibt es nur für fertige Rechnungen.')
      const xml = doc.xmlDocumentId ? readDocument(c.db, getDocument(c.db, owner.id, doc.xmlDocumentId)) : buildCii(toInvoice(c.db, owner, doc, doc.number), 'zugferd')
      return fileResponse(xml, `${fileName(doc)}.xml`, 'application/xml')
    },
    /** Picture of a draft or of a layout while somebody edits it; nothing is stored. */
    'POST /invoicing/:clientId/preview': async (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'auftrag:read')
      const input = z.object({ kind: zKind.default('invoice'), id: zId.optional(), doc: zDoc, settings: zSettings.partial().optional() }).safeParse(await c.req.json())
      if (!input.success) throw new AppError('Die Eingaben sind noch nicht vollständig.')
      const { kind, id, doc, settings } = input.data
      const stored = id ? getDoc(c.db, owner.id, id) : null
      const partner = doc.partnerId ? getPartner(c.db, owner.id, doc.partnerId) : null
      const s: InvoicingSettings = { ...settingsOf(owner), ...settings }
      const bytes = await salesPdf(c.db, owner, {
        ...doc, id: id ?? 0, clientId: owner.id, kind: stored?.kind ?? kind, status: 'draft', number: null, buyer: partner ? { ...partner } : { name: 'Name des Kunden', street: 'Straße und Hausnummer', zip: 'PLZ', city: 'Ort' }, advances: stored?.advances ?? [], entryIds: [],
        lines: doc.lines.map((l) => ({ ...l, id: 0, net: 0 })), net: 0, tax: 0, gross: 0, prepaid: 0, netEuro: 0, sourceId: stored?.sourceId ?? null, orderId: stored?.orderId ?? null, subscriptionId: null, timeSheet: stored?.timeSheet ?? 0, documentId: null, xmlDocumentId: null, finalizedAt: null, sentAt: null, sentTo: null, createdAt: '', updatedAt: '',
      }, { number: nextNumber(c.db, owner, salesKinds[stored?.kind ?? kind].circle, doc.date).number, settings: s, draft: !settings })
      return fileResponse(bytes, 'Vorschau.pdf', 'application/pdf', true)
    },
    'GET /invoicing/:clientId/logo': (c) => {
      const { logo } = settingsOf(c.requireClient(Number(c.params.clientId), 'auftrag:read'))
      if (!logo) throw new AppError('Es ist kein Logo hinterlegt.', undefined, 404)
      return fileResponse(readBytes(c.db, logo.sha), 'Logo', logo.mime, true)
    },
    'POST /invoicing/:clientId/logo': async (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'auftrag:write')
      const file = (await c.req.formData()).get('file')
      if (!(file instanceof File)) throw new AppError('Die Datei fehlt.')
      const bytes = new Uint8Array(await file.arrayBuffer())
      const mime = bytes[0] === 0x89 && bytes[1] === 0x50 ? 'image/png' : bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg' : null
      if (!mime) throw new AppError('Das Logo muss ein PNG- oder JPG-Bild sein.')
      if (bytes.length > 3_000_000) throw new AppError('Das Logo ist zu groß (höchstens 3 MB).')
      c.db.tx(() => saveSettings(c.db, owner, { logo: { sha: saveBytes(c.db, bytes), mime } }))
      return Response.json({ ok: true })
    },
    'POST /invoicing/:clientId/import/:kind': async (c) => {
      c.requireClient(Number(c.params.clientId), 'auftrag:write')
      if (c.params.kind !== 'customers' && c.params.kind !== 'articles') throw new AppError('Unbekannte Art.')
      const file = (await c.req.formData()).get('file')
      if (!(file instanceof File)) throw new AppError('Die Datei fehlt.')
      return Response.json(readImport(c.params.kind satisfies ImportKind, new Uint8Array(await file.arrayBuffer())))
    },
    'GET /invoicing/:clientId/inventory': async (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'auftrag:read')
      const day = zDate.catch(today()).parse(c.url.searchParams.get('date'))
      return fileResponse(await inventoryPdf(c.db, owner, day), `Bestandsliste ${day}.pdf`, 'application/pdf', true)
    },
  },
  jobs: [{ name: 'subscriptions', every: 60, run: async (db) => void (await runDue(db)) }],
  demo,
})
