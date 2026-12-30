import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import { categoryNames } from '../../../core/exchange/datevFile.ts'
import { isTableKind, signature, tableKinds } from '../../../core/exchange/tableWords.ts'
import { AppError, client, type ClientCtx, defineModule, fileResponse, type RouteCtx, zDate, zId } from '../../module.ts'
import { createSource } from '../audit/sources.ts'
import { fiscalYear, saveClientSetting } from '../clients/index.ts'
import { readUpload } from '../documents/read/extract.ts'
import { getChart } from '../ledger/chart.ts'
import { auditorApi, auditorDocument, expireAuditors } from './auditors.ts'
import { type AuditArea, auditAreas } from './auditTables.ts'
import { connectionApi, forgetCalls } from './connect/connections.ts'
import { proposalApi } from './connect/proposals.ts'
import { connectRoutes } from './connect/routes.ts'
import { demoExchange } from './demo.ts'
import { planExport, runExport } from './exportDatev.ts'
import { planPackage, runPackage } from './exportDocuments.ts'
import { cancelExport, downloadExport, type ExportKind, listExports } from './exports.ts'
import { checkBookings, forAnalysis } from './importCheck.ts'
import { checkDocuments, runDocuments } from './importDocuments.ts'
import { getImport, type ImportKind, importKinds, importsOf, listImports, receive, remember, sheetOf, startOptions } from './importFile.ts'
import { isMaster, planMaster, runMaster } from './importMaster.ts'
import { isLarge, recover, runBookings, undoImport } from './importRun.ts'
import { compareYear, getMove, moveLetter, moveSteps, moveYears, saveMove } from './move.ts'
import { procedureApi, procedurePdf } from './procedure.ts'
import { exchangeSchema } from './schema.ts'
import { type ExchangeSettings, exchangeSettings, lowest } from './settings.ts'
import { planAudit, runAudit } from './taxAudit.ts'
import { dlsListing, dlsYears, planDls, runDls } from './wageTax.ts'

const zContent = z.array(z.enum(['bookings', 'partners', 'accounts', 'terms', 'recurring', 'texts']))
const zExport = { fiscalYearId: zId, from: zDate, to: zDate, content: zContent, onlyNew: z.boolean().default(true) }
const zDocuments = { from: zDate, to: zDate, onlyNew: z.boolean().default(true) }
const zAudit = { fiscalYearId: zId, from: zDate, to: zDate, areas: z.array(z.enum(Object.keys(auditAreas) as [AuditArea])), files: z.boolean().default(false) }
const zYears = z.array(z.number().int().min(2000).max(2100)).min(1).max(12)
const zKinds = z.array(z.enum(['datev', 'documents', 'z3'])).min(1)
const zAccountRule = z.object({ map: z.string().max(9).optional(), like: z.string().max(9).optional(), name: z.string().trim().max(120).optional() })
const isBookings = (kind: ImportKind): kind is 'bookings' | 'csvBookings' => kind === 'bookings' || kind === 'csvBookings'

function mayPayroll(c: ClientCtx, areas: AuditArea[]): AuditArea[] {
  if (areas.includes('payroll') && !c.can('lohn:read')) throw new AppError('Für die Lohndaten fehlt Ihnen das Recht.', 'areas', 403)
  return areas
}

export default defineModule({
  migrations: exchangeSchema,
  publicRoutes: connectRoutes,
  api: {
    ...connectionApi,
    ...proposalApi,
    settings: client('rewe:read', {}, (c) => exchangeSettings(c.db, c.client)),
    saveSettings: client('rewe:write', { consultant: z.number().int().min(lowest, 'Die Beraternummer hat vier bis sieben Stellen.').max(9_999_999, 'Die Beraternummer hat vier bis sieben Stellen.').nullable(), clientNumber: z.number().int().min(1).max(99_999, 'Die Mandantennummer hat höchstens fünf Stellen.').nullable(), lock: z.enum(['here', 'open']), vatTransfers: z.boolean() }, (c, i: ExchangeSettings) => {
      saveClientSetting(c.db, c.clientId, 'exchange', i)
      c.audit('setting', 'client', c.clientId, { exchange: i })
      return true
    }),

    exportPreview: client('rewe:read', zExport, (c, i) => {
      const plan = planExport(c.db, c.client, c.user, i)
      return { files: plan.files.map(({ bytes, category, ...f }) => ({ ...f, kind: category === null ? 'Tabelle (CSV)' : categoryNames[category], size: bytes.length })), notes: plan.notes, skipped: plan.skipped }
    }),
    runExport: client('rewe:write', zExport, (c, i) => {
      const result = runExport(c.db, c.client, c.user, i)
      c.audit('export', 'exchangeExport', result.id, { ...i, name: result.name, rows: result.rows })
      return result
    }),
    documentsPreview: client('rewe:read', zDocuments, (c, i) => {
      const plan = planPackage(c.db, c.client, i)
      return { parts: plan.parts.length, documents: plan.parts.reduce((n, p) => n + p.documents.length, 0), bytes: plan.parts.reduce((n, p) => n + p.bytes, 0), proposals: plan.proposals, notes: plan.notes }
    }),
    runDocuments: client('rewe:write', zDocuments, (c, i) => {
      const result = runPackage(c.db, c.client, i, c.user.id)
      c.audit('export', 'exchangeExport', result.id, { ...i, parts: result.parts })
      return result
    }),
    exports: client('rewe:read', { kinds: zKinds }, (c, i) => listExports(c.db, c.clientId, i.kinds as ExportKind[])),
    cancelExport: client('rewe:write', { id: zId }, (c, i) => {
      cancelExport(c.db, c.clientId, i.id)
      c.audit('cancelExport', 'exchangeExport', i.id)
      return true
    }),

    imports: client('rewe:read', {}, (c) => listImports(c.db, c.clientId).map(({ info, options: _, ...i }) => ({ ...i, kindName: importKinds[i.kind], why: info.why ?? null, title: info.header?.title ?? null }))),
    importPackage: client('rewe:read', { package: z.string().max(60) }, (c, i) => importsOf(c.db, c.clientId, i.package).map(({ options: _, info: { examples: _e, ...info }, ...r }) => ({ ...r, info, kindName: importKinds[r.kind] }))),
    /** One file with what would happen when it is taken over now. */
    importCheck: client('rewe:read', { id: zId }, (c, i) => {
      const file = getImport(c.db, c.clientId, i.id)
      const head = { ...file, kindName: importKinds[file.kind], large: isLarge(file) }
      if (file.status !== 'new' && file.status !== 'failed' && file.status !== 'undone') return { file: head, bookings: null, master: null }
      if (isBookings(file.kind)) return { file: head, bookings: checkBookings(c.db, c.client, file).check, master: null }
      return { file: head, bookings: null, master: isMaster(file.kind) ? planMaster(c.db, c.client, file).check : file.kind === 'documents' ? checkDocuments(c.db, file) : null }
    }),
    saveImport: client(
      'rewe:write',
      {
        id: zId,
        kind: z.enum(['csvBookings', 'balances', 'csvPartners', 'csvAccounts', 'unknown']).optional(),
        options: z.object({
          accounts: z.record(z.string().max(12), zAccountRule), keys: z.record(z.string().max(6), z.string().max(6)), leaveOut: z.array(z.number().int()).max(100_000), skipDuplicates: z.boolean(), commit: z.boolean(), overwrite: z.boolean(),
          mapping: z.partialRecord(z.enum([...new Set(Object.values(tableKinds).flatMap((k) => Object.keys(k.fields)))] as [string]), z.number().int().min(0)).nullable(), layout: z.enum(['pairs', 'lines']).nullable(), purpose: z.enum(['opening', 'turnover', 'control']), date: zDate.nullable(),
        }).partial(),
      },
      (c, i) => {
        const file = getImport(c.db, c.clientId, i.id)
        if (file.status === 'done' || file.status === 'running') throw new AppError('Diese Datei ist schon eingelesen.')
        const kind = i.kind ?? file.kind
        if (kind !== file.kind && (!file.info.columns || file.kind === 'documents')) throw new AppError('Die Art lässt sich nur bei Tabellen ändern.')
        const chart = getChart(c.db, c.client)
        for (const [raw, rule] of Object.entries(i.options.accounts ?? {})) {
          for (const nr of [rule.map, rule.like]) if (nr && !chart.get(nr) && !(nr === rule.map && chart.isPersonal(nr))) throw new AppError(`Konto ${nr} für ${raw} gibt es im Kontenplan nicht.`, 'accounts')
        }
        const options = { ...file.options, ...(kind === file.kind ? {} : { layout: null, ...startOptions(c.db, c.client, kind, file.info) }), ...i.options }
        if (kind !== file.kind && !i.options.mapping) options.mapping = startOptions(c.db, c.client, kind, file.info).mapping ?? null
        c.db.update('exchangeImports', i.id, { options: JSON.stringify(options), kind: i.kind })
        if (i.options.mapping && file.info.columns && isTableKind(kind)) remember(c.db, c.clientId, kind, signature(file.info.columns), i.options.mapping)
        return true
      },
    ),
    /** Takes the file over. Large ones go on in the background; `importCheck` shows how far. */
    runImport: client('rewe:write', { id: zId }, async (c, i) => {
      const file = getImport(c.db, c.clientId, i.id)
      if (file.status === 'done' || file.status === 'running') throw new AppError('Diese Datei ist schon eingelesen.')
      if (file.options.commit && !c.can('rewe:commit')) throw new AppError('Zum Festschreiben fehlt Ihnen das Recht.', undefined, 403)
      if (isBookings(file.kind)) {
        const work = runBookings(c.db, c.client, i.id, c.user.id)
        work.catch(() => {})
        await Promise.race([work, Bun.sleep(5)])
      } else if (isMaster(file.kind)) runMaster(c.db, c.client, file, c.user.id)
      else if (file.kind === 'documents') c.db.tx(() => runDocuments(c.db, c.client, file, c.user.id))
      else throw new AppError(file.info.why ?? 'Diese Datei lässt sich nicht einlesen.')
      const { status, result } = getImport(c.db, c.clientId, i.id)
      return { status, result }
    }),
    /** Looks at the bookings of a file without booking them; the result is on the page Datenanalyse. */
    analyseImport: client('beratung:write', { id: zId }, (c, i) => {
      if (!c.can('rewe:read')) throw new AppError('Dafür fehlt das Recht, die Buchführung zu lesen.', undefined, 403)
      const file = getImport(c.db, c.clientId, i.id)
      if (!isBookings(file.kind)) throw new AppError('Auswerten lassen sich nur Dateien mit Buchungen.')
      const id = createSource(c.db, c.client, forAnalysis(c.db, c.client, file), c.user.id)
      c.audit('analyse', 'exchangeImport', file.id, { source: id })
      return id
    }),
    undoImport: client('rewe:write', { id: zId }, (c, i) => undoImport(c.db, c.client, i.id, c.user.id)),
    /** Everything of one upload, newest file first. */
    undoPackage: client('rewe:write', { package: z.string().max(60) }, async (c, i) => {
      const list = importsOf(c.db, c.clientId, i.package).filter((f) => f.status === 'done').reverse()
      if (!list.length) throw new AppError('Aus diesem Paket ist nichts eingelesen.')
      for (const f of list) await undoImport(c.db, c.client, f.id, c.user.id)
      return { files: list.length }
    }),
    removeImport: client('rewe:write', { id: zId }, (c, i) => {
      const file = getImport(c.db, c.clientId, i.id)
      if (file.status === 'done' || file.status === 'running') throw new AppError('Eine eingelesene Datei bleibt in der Liste. Sie können den Import zurücknehmen.')
      c.db.remove('exchangeImports', file.id)
      return true
    }),
    /** A few lines of a table from any place, to see what a column holds. */
    importColumns: client('rewe:read', { id: zId }, (c, i) => {
      const file = getImport(c.db, c.clientId, i.id)
      if (!file.info.columns) throw new AppError('Diese Datei ist keine Tabelle.')
      const { header, rows } = sheetOf(c.db, file)
      return header.map((name, n) => ({ name, examples: [...new Set(rows.slice(0, 400).map((r) => r[n]?.trim()).filter(Boolean))].slice(0, 3) as string[] }))
    }),

    move: client('rewe:read', {}, (c) => {
      const state = getMove(c.db, c.clientId)
      return { state, steps: state ? moveSteps(c.db, c.client, state) : [], years: state ? moveYears(c.db, c.client, state).map((y) => ({ id: y.id, name: y.name, start: y.start, end: y.end })) : [] }
    }),
    saveMove: client('rewe:write', { source: z.enum(['datev', 'gobd', 'other']).optional(), firstYear: zDate.nullable().optional(), skipped: z.array(z.string().max(40)).max(60).optional(), oldFirm: z.object({ name: z.string().max(120), street: z.string().max(120), zip: z.string().max(12), city: z.string().max(80) }).optional(), finished: z.boolean().optional() }, (c, { finished, ...change }) => {
      if (finished) {
        const open = moveSteps(c.db, c.client, { ...getMove(c.db, c.clientId)!, ...change }).filter((s) => !s.optional && (s.state === 'open' || s.state === 'bad'))
        if (open.length) throw new AppError(`Offen ist noch: ${open.map((s) => s.title).join(', ')}.`)
      }
      const state = saveMove(c.db, c.clientId, { ...change, ...(finished === undefined ? {} : { finishedAt: finished ? today() : null }) })
      c.audit('move', 'client', c.clientId, change)
      return state
    }),
    compare: client('rewe:read', { yearId: zId }, (c, i) => ({ year: fiscalYear(c.db, c.clientId, i.yearId).name, ...compareYear(c.db, c.client, i.yearId) })),

    auditPreview: client('rewe:read', zAudit, (c, i) => {
      const { tables, notes, wages } = planAudit(c.db, c.client, { ...i, areas: mayPayroll(c, i.areas) })
      return { tables: [...tables.map((t) => ({ file: t.file, name: t.name, about: t.about, rows: t.rows.length })), ...wages.map(dlsListing).map((l) => ({ file: l.name, name: l.title, about: l.about, rows: l.rows }))], notes }
    }),
    runAudit: client('rewe:write', zAudit, (c, i) => {
      const result = runAudit(c.db, c.client, { ...i, areas: mayPayroll(c, i.areas) }, c.user.id)
      c.audit('export', 'exchangeExport', result.id, { kind: 'z3', from: i.from, to: i.to, areas: i.areas, files: i.files })
      return result
    }),
    dlsYears: client('lohn:read', {}, (c) => dlsYears(c.db, c.clientId)),
    dlsPreview: client('lohn:read', { years: zYears }, (c, i) => i.years.flatMap((y) => {
      const plan = planDls(c.db, c.client, y)
      return plan ? [{ year: y, notes: plan.notes, tables: plan.tables.map((t) => ({ name: t.name, rows: t.rows.length })) }] : []
    })),
    runDls: client('rewe:write', { years: zYears }, (c, i) => {
      if (!c.can('lohn:read')) throw new AppError('Für die Lohndaten fehlt Ihnen das Recht.', undefined, 403)
      const result = runDls(c.db, c.client, i.years, c.user.id)
      c.audit('export', 'exchangeExport', result.id, { kind: 'dls', years: i.years })
      return result
    }),
    ...auditorApi,
    ...procedureApi,
  },
  routes: {
    'POST /exchange/:clientId/import': async (c: RouteCtx) => {
      const mandant = c.requireClient(Number(c.params.clientId), 'rewe:write')
      const files = (await c.req.formData()).getAll('file').filter((f): f is File => f instanceof File)
      if (files.length === 0) throw new AppError('Es ist keine Datei angekommen.')
      const list = await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })))
      const looked = await readUpload(list)
      return Response.json(c.db.tx(() => receive(c.db, mandant, looked, c.user.id)))
    },
    'GET /exchange/:clientId/export/:id': downloadExport,
    'GET /exchange/:clientId/letter.pdf': async (c) => {
      const mandant = c.requireClient(Number(c.params.clientId), 'rewe:read')
      return fileResponse(await moveLetter(c.db, mandant), `Datenanforderung ${mandant.name}.pdf`, 'application/pdf', true)
    },
    'GET /exchange/:clientId/procedure/:version': procedurePdf,
    'GET /exchange/room/:room/document/:id': auditorDocument,
  },
  jobs: [
    { name: 'imports', every: 10, run: recover },
    { name: 'auditors', every: 60, run: (db) => void db.tx(() => expireAuditors(db)) },
    { name: 'connections', every: 24 * 60, run: forgetCalls },
  ],
  demo: demoExchange,
})
