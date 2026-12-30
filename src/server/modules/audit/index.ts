import { z } from 'zod'
import { digitTest, enoughAmounts, fitNames } from '../../../core/audit/benford.ts'
import { bases } from '../../../core/audit/materiality.ts'
import { checklist, positionOf, purposes } from '../../../core/audit/programme.ts'
import { json } from '../../db.ts'
import { AppError, type Client, client, type ClientCtx, defineModule, fileResponse, type Permission, type RouteCtx, zCents, zDate, zId } from '../../module.ts'
import { fiscalYear, saveClientSetting } from '../clients/index.ts'
import { namesFor } from '../documents/access.ts'
import { getDocument, readDocument, saveDocument } from '../files/service.ts'
import { getChart } from '../ledger/chart.ts'
import { amountSets, bookOf, courseOf, pickAmounts, settingsOf, structureOf, trades, tradeSource } from './analysis.ts'
import { demoAudit } from './demo.ts'
import { bookCorrection, type Correction, effectOf, findFile, getFile, openPoints, savePlan, startFile, type Ticks, viewFile } from './file.ts'
import { decide, findingLines, getAnalysis, linesOf, runAnalysis } from './findings.ts'
import { opinionApi, opinionPdf, opinionRoutes } from './opinion.ts'
import { assertUnsigned, papersApi, uploadPaper } from './papers.ts'
import { analysisPdf, filePdf } from './print.ts'
import { requestRoutes, requestsApi } from './requests.ts'
import { auditSchema } from './schema.ts'
import { drawSample, getSample, planSample, population, sampleSources } from './samples.ts'
import { associationFile, associationPdf, specialRoutes, zAssociation, zCooperative } from './special.ts'
import { getSourceAnalysis, listSources, removeSource, sourceBook, sourceFindingLines, sourceLines } from './sources.ts'
import { tillView } from './till.ts'

/** Everything here reads the books; the right for advice alone does not open them. */
function mayRead(c: ClientCtx) {
  if (!c.can('rewe:read')) throw new AppError('Dafür fehlt das Recht, die Buchführung zu lesen.', undefined, 403)
}
function yearOf(c: ClientCtx, id: number) {
  mayRead(c)
  return fiscalYear(c.db, c.clientId, id)
}
const read = <S extends z.ZodRawShape, O>(shape: S, run: (c: ClientCtx, i: z.output<z.ZodObject<S>>) => O) => client('beratung:read', shape, run)
const write = <S extends z.ZodRawShape, O>(shape: S, run: (c: ClientCtx, i: z.output<z.ZodObject<S>>) => O) => client('beratung:write', shape, run)
const year = { fiscalYearId: zId }
/** Our own books of a year, or data of another program. */
const books = { fiscalYearId: zId.optional(), sourceId: zId.optional() }
function bookFor(c: ClientCtx, i: { fiscalYearId?: number; sourceId?: number }) {
  mayRead(c)
  if (i.sourceId) return sourceBook(c.db, c.client, i.sourceId)
  return bookOf(c.db, c.client, yearOf(c, i.fiscalYearId ?? 0)).book
}
const keysOf = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]]
const zText = z.string().trim().max(4000)

const zPlan = z.object({
  purpose: z.enum(keysOf(purposes)), lead: zText, reviewer: zText, start: zDate.nullable(), until: zDate.nullable(), business: zText, base: z.enum(keysOf(bases)), percent: z.number().min(0.1).max(20), performancePercent: z.number().min(10).max(100), trivialPercent: z.number().min(0).max(20), baseReason: zText, conclusion: zText, cooperative: zCooperative, association: zAssociation,
})
const zCorrection = { text: z.string().trim().min(1, 'Bitte die Korrektur beschreiben.').max(200), debit: z.string().max(12), credit: z.string().max(12), taxKey: z.string().max(4).nullable().optional(), amount: zCents.positive('Der Betrag fehlt.') }
const zSample = { source: z.enum(keysOf(sampleSources)), account: z.string().max(12).nullable().optional(), method: z.enum(['random', 'units', 'layers']), limits: z.array(zCents.positive()).max(5).optional(), size: z.number().int().min(1).max(500).optional(), confidence: z.number().min(0.5).max(0.99), tolerable: zCents.positive('Bitte den zulässigen Fehler angeben.'), expected: zCents.nonnegative().optional() }

function correctionOf(c: ClientCtx, id: number): { row: Correction; fiscalYearId: number } {
  const row = c.db.one<Correction & { fileId: number }>('SELECT * FROM auditCorrections WHERE id = ? AND clientId = ?', [id, c.clientId])
  if (!row) throw new AppError('Diese Korrektur gibt es nicht.', undefined, 404)
  return { row, fiscalYearId: getFile(c.db, c.clientId, row.fileId).fiscalYearId }
}
/** Rows below a file carry no client of their own, so the way to them leads through the file. */
function partOf(c: ClientCtx, table: 'auditSteps' | 'auditRisks', id: number): { fileId: number; position: string; own?: number } {
  const row = c.db.one<{ fileId: number; position: string; own?: number }>(`SELECT t.* FROM ${table} t JOIN auditFiles f ON f.id = t.fileId WHERE t.id = ? AND f.clientId = ?`, [id, c.clientId])
  if (!row) throw new AppError('Diesen Eintrag gibt es nicht.', undefined, 404)
  getFile(c.db, c.clientId, row.fileId)
  if (table === 'auditSteps') assertUnsigned(c.db, row.fileId, row.position)
  return row
}

const pdf = (name: string, make: (c: RouteCtx, client: Client, yearId: number) => Promise<Uint8Array>) => async (c: RouteCtx) => {
  const mandant = c.requireClient(Number(c.params.clientId), 'beratung:read')
  c.requireClient(mandant.id, 'rewe:read')
  const fy = fiscalYear(c.db, mandant.id, Number(c.params.year))
  return fileResponse(await make(c, mandant, fy.id), `${name} ${mandant.name} ${fy.name.replace('/', '-')}.pdf`, 'application/pdf', true)
}
const mayPayroll = (c: { can(p: Permission, clientId?: number): boolean }, clientId: number) => c.can('lohn:read', clientId)

export default defineModule({
  migrations: auditSchema,
  api: {
    analysis: read(year, (c, i) => ({ ...getAnalysis(c.db, yearOf(c, i.fiscalYearId), c.can('lohn:read')), payroll: c.can('lohn:read') })),
    runAnalysis: write(year, (c, i) => {
      const result = runAnalysis(c.db, c.client, yearOf(c, i.fiscalYearId), c.user.id, c.can('lohn:read'))
      c.audit('analyse', 'fiscalYear', i.fiscalYearId, result)
      return result
    }),
    findingLines: read({ id: zId, source: z.boolean().default(false) }, (c, i) => (!c.can('rewe:read') ? [] : i.source ? sourceFindingLines(c.db, c.client, i.id) : findingLines(c.db, c.client, i.id, c.can('lohn:read')))),
    sources: read({}, (c) => (c.can('rewe:read') ? listSources(c.db, c.clientId) : [])),
    source: read({ id: zId }, (c, i) => {
      mayRead(c)
      return { ...getSourceAnalysis(c.db, c.clientId, i.id), payroll: true }
    }),
    removeSource: write({ id: zId }, (c, i) => {
      const { name, supplier, start, end, entries } = removeSource(c.db, c.clientId, i.id)
      c.audit('delete', 'auditSource', i.id, { name, supplier, start, end, entries })
      return true
    }),
    decide: write({ ids: z.array(zId).min(1).max(1000), status: z.enum(['open', 'clear', 'error']), note: z.string().max(2000).nullable().optional(), source: z.boolean().default(false) }, (c, i) => {
      const changed = decide(c.db, c.client, i.ids, i.status, i.note ?? null, c.user.id, i.source ? 'auditSourceFindings' : 'auditFindings')
      if (!changed) throw new AppError('Diese Auffälligkeit gibt es nicht.', undefined, 404)
      c.audit('decide', 'auditFinding', i.ids.join(','), { status: i.status, note: i.note })
      return changed
    }),
    digits: read({ ...books, set: z.enum(keysOf(amountSets)), position: z.union([z.literal(1), z.literal(2)]) }, (c, i) => {
      const test = digitTest(pickAmounts(bookFor(c, i), i.set).map((r) => r.amount), i.position)
      return { ...test, verdict: fitNames[test.fit], enough: test.n >= enoughAmounts, needed: enoughAmounts }
    }),
    digitLines: read({ ...books, set: z.enum(keysOf(amountSets)), position: z.union([z.literal(1), z.literal(2)]), digit: z.number().int().min(0).max(9) }, (c, i) => {
      const ids = pickAmounts(bookFor(c, i), i.set).filter((r) => String(r.amount).length >= 4 && String(r.amount)[i.position - 1] === String(i.digit)).map((r) => r.id)
      return i.sourceId ? sourceLines(c.db, c.client, i.sourceId, ids) : linesOf(c.db, c.client, ids)
    }),
    course: read(year, (c, i) => {
      const fy = yearOf(c, i.fiscalYearId)
      const before = c.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ? AND "end" < ? ORDER BY "end" DESC LIMIT 1', [c.clientId, fy.start])
      return { ...courseOf(c.db, c.client, fy), before: before ? courseOf(c.db, c.client, fiscalYear(c.db, c.clientId, before)).points : [] }
    }),
    structure: read(year, (c, i) => ({ ...structureOf(c.db, c.client, yearOf(c, i.fiscalYearId)), trades: trades.map((t) => t.name), source: tradeSource })),
    till: read({ ...year, registerId: zId.optional() }, (c, i) => tillView(c.db, yearOf(c, i.fiscalYearId), i.registerId)),
    settings: read({}, (c) => settingsOf(c.client)),
    saveSettings: write({ floor: zCents.min(0).optional(), limits: z.array(z.object({ amount: zCents.positive('Bitte den Betrag angeben.'), label: z.string().trim().min(1, 'Bitte die Grenze benennen.').max(120) })).max(12).optional(), trade: z.string().max(200).nullable().optional(), production: z.number().min(0).max(100).optional() }, (c, { floor, limits, trade, production }) => {
      if (trade && !trades.some((t) => t.name === trade)) throw new AppError('Diese Branche steht nicht in der Richtsatzsammlung.', 'trade')
      const before = settingsOf(c.client)
      saveClientSetting(c.db, c.clientId, 'audit', { floor: floor ?? before.floor, limits: limits ?? before.limits, trade: trade === undefined ? before.trade : trade, production: production ?? before.production })
      return true
    }),

    file: read(year, (c, i) => {
      const fy = yearOf(c, i.fiscalYearId)
      const file = findFile(c.db, fy)
      if (!file) return null
      const view = viewFile(c.db, c.client, fy, file)
      const named = namesFor(c, c.clientId)
      return { ...view, positions: view.positions.map((p) => ({ ...p, papers: p.papers.map((x) => ({ ...x, name: named(x.documentId, x.name) })) })), open: openPoints(view) }
    }),
    startFile: write({ ...year, purpose: z.enum(keysOf(purposes)) }, (c, i) => {
      const id = startFile(c.db, c.client, yearOf(c, i.fiscalYearId), i.purpose, c.user)
      c.audit('start', 'auditFile', id)
      return id
    }),
    removeFile: write({ id: zId }, (c, i) => {
      const file = getFile(c.db, c.clientId, i.id)
      if (c.db.value("SELECT 1 FROM auditCorrections WHERE fileId = ? AND state = 'booked' LIMIT 1", [file.id])) throw new AppError('Aus dieser Prüfung sind schon Korrekturen gebucht.')
      c.audit('delete', 'auditFile', file.id, file)
      return c.db.remove('auditFiles', file.id) > 0
    }),
    savePlan: write({ id: zId, plan: zPlan.partial() }, (c, i) => {
      const file = getFile(c.db, c.clientId, i.id)
      savePlan(c.db, c.client, fiscalYear(c.db, c.clientId, file.fiscalYearId), file, i.plan)
      return true
    }),
    saveRisk: write({ fileId: zId, id: zId.optional(), position: z.string().max(20), title: z.string().trim().min(1, 'Bitte das Risiko beschreiben.').max(300), likelihood: z.number().int().min(1).max(3), impact: z.number().int().min(1).max(3), response: zText }, (c, { id, fileId, position, title, likelihood, impact, response }) => {
      if (!positionOf(position)) throw new AppError('Bitte den Bereich wählen.', 'position')
      const row = { position, title, likelihood, impact, response }
      if (!id) return c.db.insert('auditRisks', { fileId: getFile(c.db, c.clientId, fileId).id, ...row })
      partOf(c, 'auditRisks', id)
      c.db.update('auditRisks', id, row)
      return id
    }),
    removeRisk: write({ id: zId }, (c, i) => (partOf(c, 'auditRisks', i.id), c.db.remove('auditRisks', i.id) > 0)),
    addStep: write({ fileId: zId, position: z.string().max(20), text: z.string().trim().min(1, 'Bitte den Schritt beschreiben.').max(500) }, (c, i) => {
      if (!positionOf(i.position)) throw new AppError('Diesen Bereich gibt es nicht.')
      const file = getFile(c.db, c.clientId, i.fileId)
      assertUnsigned(c.db, file.id, i.position)
      return c.db.insert('auditSteps', { fileId: file.id, position: i.position, text: i.text, own: 1 })
    }),
    saveStep: write({ id: zId, state: z.enum(['open', 'done', 'skipped']), note: z.string().max(4000).nullable().optional() }, (c, i) => {
      partOf(c, 'auditSteps', i.id)
      if (i.state === 'skipped' && !i.note?.trim()) throw new AppError('Bitte begründen, warum der Schritt entfällt.', 'note')
      c.db.update('auditSteps', i.id, { state: i.state, note: i.note?.trim() || null, at: i.state === 'open' ? null : new Date().toISOString(), userId: i.state === 'open' ? null : c.user.id })
      return true
    }),
    removeStep: write({ id: zId }, (c, i) => {
      if (!partOf(c, 'auditSteps', i.id).own) throw new AppError('Vorgegebene Schritte lassen sich nicht löschen. Mit einer Begründung können sie entfallen.')
      return c.db.remove('auditSteps', i.id) > 0
    }),
    saveCorrection: write({ fileId: zId, id: zId.optional(), ...zCorrection }, (c, { fileId, id, text, debit, credit, taxKey, amount }) => {
      const chart = getChart(c.db, c.client)
      for (const [field, nr] of [['debit', debit], ['credit', credit]] as const) if (!chart.get(nr)) throw new AppError('Bitte ein Konto wählen.', field)
      const file = getFile(c.db, c.clientId, fileId)
      const row = { text, debit: chart.get(debit)!.nr, credit: chart.get(credit)!.nr, taxKey: taxKey || null, amount }
      // Tells right away when the ledger would refuse it.
      effectOf(c.db, c.client, row, fiscalYear(c.db, c.clientId, file.fiscalYearId).end)
      if (!id) return c.db.insert('auditCorrections', { fileId: file.id, clientId: c.clientId, ...row, createdAt: new Date().toISOString(), createdBy: c.user.id })
      if (correctionOf(c, id).row.state === 'booked') throw new AppError('Diese Korrektur ist schon gebucht. Ändern geht im Journal.')
      c.db.update('auditCorrections', id, row)
      return id
    }),
    settleCorrection: write({ id: zId, action: z.enum(['book', 'waive', 'reopen']), reason: z.string().trim().max(1000).optional() }, (c, i) => {
      const { row, fiscalYearId } = correctionOf(c, i.id)
      if (row.state === 'booked') throw new AppError('Diese Korrektur ist schon gebucht. Zurück geht es mit einem Storno im Journal.')
      if (i.action === 'book') {
        if (!c.can('rewe:write')) throw new AppError('Zum Buchen fehlt das Recht in der Buchführung.', undefined, 403)
        const entryId = bookCorrection(c.db, c.client, fiscalYear(c.db, c.clientId, fiscalYearId), row, c.user.id)
        c.audit('book', 'auditCorrection', i.id, { entryId })
        return entryId
      }
      if (i.action === 'waive' && !i.reason) throw new AppError('Bitte begründen, warum die Korrektur unterbleibt.', 'reason')
      c.db.run('UPDATE auditCorrections SET state = ?, reason = ? WHERE id = ?', [i.action === 'waive' ? 'waived' : 'proposed', i.action === 'waive' ? i.reason! : null, i.id])
      return null
    }),
    removeCorrection: write({ id: zId }, (c, i) => {
      if (correctionOf(c, i.id).row.state === 'booked') throw new AppError('Diese Korrektur ist schon gebucht.')
      return c.db.remove('auditCorrections', i.id) > 0
    }),
    tick: write({ id: zId, key: z.enum(checklist.map((x) => x.key) as [string, ...string[]]), done: z.boolean(), note: z.string().max(1000).optional() }, (c, i) => {
      const file = getFile(c.db, c.clientId, i.id)
      const ticks = json<Ticks>(file.checklist, {})
      ticks[i.key] = { done: i.done, note: i.note?.trim() ?? ticks[i.key]?.note ?? '', ...(i.done ? { by: c.user.name, at: new Date().toISOString() } : {}) }
      c.db.update('auditFiles', file.id, { checklist: JSON.stringify(ticks) })
      return true
    }),
    finishFile: write({ id: zId }, async (c, i) => {
      const file = getFile(c.db, c.clientId, i.id)
      const fy = fiscalYear(c.db, c.clientId, file.fiscalYearId)
      const view = viewFile(c.db, c.client, fy, file)
      const open = openPoints(view)
      if (open.length) throw new AppError(`Noch offen: ${open.join('; ')}.`)
      const bytes = await filePdf(c.db, c.client, fy, file, false)
      const result = view.opinion ? await opinionPdf(c.db, c.client, fy, view) : null
      const papers = view.cooperative ? 'Arbeitspapiere der Prüfung' : 'Prüfungsbericht'
      const association = view.cooperative ? await associationPdf(c.db, c.client, fy, view) : null
      return c.db.tx(() => {
        getFile(c.db, c.clientId, i.id)
        const documentId = saveDocument(c.db, { clientId: c.clientId, name: `${papers} ${fy.name.replace('/', '-')}.pdf`, mime: 'application/pdf', bytes, kind: 'report', status: 'filed', folder: 'Prüfung', title: `${papers} ${fy.name}`, date: fy.end, source: 'audit', userId: c.user.id })
        if (result) saveDocument(c.db, { clientId: c.clientId, name: `Prüfungsurteil ${fy.name.replace('/', '-')}.pdf`, mime: 'application/pdf', bytes: result, kind: 'report', status: 'filed', folder: 'Prüfung', title: `Prüfungsurteil ${fy.name} (zum Unterschreiben)`, date: fy.end, source: 'audit', userId: c.user.id })
        if (association) saveDocument(c.db, { clientId: c.clientId, name: associationFile(c.client, fy), mime: 'application/pdf', bytes: association, kind: 'report', status: 'filed', folder: 'Prüfung', title: `Bericht nach § 58 GenG ${fy.name} (zum Unterschreiben)`, date: fy.end, source: 'audit', userId: c.user.id })
        c.db.update('auditFiles', file.id, { finishedAt: new Date().toISOString(), finishedBy: c.user.id, documentId })
        c.audit('finish', 'auditFile', file.id, { documentId })
        return true
      })
    }),
    reopenFile: write({ id: zId, reason: z.string().trim().min(3, 'Bitte einen Grund angeben.').max(500) }, (c, i) => {
      const file = getFile(c.db, c.clientId, i.id, false)
      c.db.update('auditFiles', file.id, { finishedAt: null, finishedBy: null })
      c.audit('reopen', 'auditFile', file.id, { reason: i.reason })
      return true
    }),

    samplePlan: read({ ...year, ...zSample }, (c, i) => planSample(population(c.db, c.client, yearOf(c, i.fiscalYearId), i.source, i.account), i)),
    drawSample: write({ fileId: zId, name: z.string().max(120), seed: z.number().int().min(0).max(4_294_967_295).optional(), ...zSample }, (c, { fileId, ...i }) => {
      const file = getFile(c.db, c.clientId, fileId)
      const id = drawSample(c.db, c.client, yearOf(c, file.fiscalYearId), file.id, i, c.user.id)
      c.audit('draw', 'auditSample', id, i)
      return id
    }),
    sample: read({ ...year, id: zId }, (c, i) => getSample(c.db, c.client, yearOf(c, i.fiscalYearId), i.id)),
    checkItems: write({ id: zId, items: z.array(z.object({ id: zId, audited: zCents.nonnegative().nullable(), note: z.string().max(1000).nullable().optional() })).min(1).max(1000) }, (c, i) => {
      const fileId = c.db.value<number>('SELECT fileId FROM auditSamples WHERE id = ? AND clientId = ?', [i.id, c.clientId])
      if (fileId === null) throw new AppError('Diese Stichprobe gibt es nicht.', undefined, 404)
      getFile(c.db, c.clientId, fileId)
      for (const item of i.items) c.db.run('UPDATE auditSampleItems SET audited = ?, note = COALESCE(?, note) WHERE id = ? AND sampleId = ?', [item.audited, item.note?.trim() ?? null, item.id, i.id])
      return true
    }),
    removeSample: write({ id: zId }, (c, i) => {
      const row = c.db.one<{ fileId: number }>('SELECT * FROM auditSamples WHERE id = ? AND clientId = ?', [i.id, c.clientId])
      if (!row) throw new AppError('Diese Stichprobe gibt es nicht.', undefined, 404)
      getFile(c.db, c.clientId, row.fileId)
      // Drawing until the result suits must leave a trace.
      c.audit('delete', 'auditSample', i.id, row)
      return c.db.remove('auditSamples', i.id) > 0
    }),
    ...papersApi,
    ...requestsApi,
    ...opinionApi,
  },
  routes: {
    'POST /audit/:clientId/papers/:id': uploadPaper,
    ...requestRoutes,
    ...opinionRoutes,
    ...specialRoutes,
    'GET /audit/:clientId/analysis/:year': pdf('Datenanalyse', (c, mandant, yearId) => {
      const fy = fiscalYear(c.db, mandant.id, yearId)
      if (!getAnalysis(c.db, fy, false).run) throw new AppError('Für dieses Jahr gibt es noch keine Auswertung.', undefined, 404)
      return analysisPdf(c.db, mandant, fy, mayPayroll(c, mandant.id))
    }),
    'GET /audit/:clientId/file/:year': pdf('Prüfungsbericht', async (c, mandant, yearId) => {
      const fy = fiscalYear(c.db, mandant.id, yearId)
      const file = findFile(c.db, fy)
      if (!file) throw new AppError('Für dieses Jahr gibt es keine Prüfung.', undefined, 404)
      if (file.finishedAt && file.documentId) return readDocument(c.db, getDocument(c.db, mandant.id, file.documentId))
      return filePdf(c.db, mandant, fy, file, true)
    }),
  },
  demo: demoAudit,
})
