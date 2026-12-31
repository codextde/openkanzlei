import { z } from 'zod'
import { endOfMonth, formatMonth } from '../../../core/dates.ts'
import { bwaRow } from '../../../core/reports/bwa.ts'
import { columnKinds, type CustomDefinition, parseRanges } from '../../../core/reports/custom.ts'
import { explainBwa } from '../../../core/reports/explain.ts'
import { visibleClients, writeAudit } from '../../access.ts'
import { mailReady, sendMail } from '../../mail.ts'
import { AppError, type Client, client, type Ctx, defineModule, fileResponse, firm, type RouteCtx, zDate, zId, zMonth } from '../../module.ts'
import { reportPdf } from '../../pdf.ts'
import { xlsx, xlsxMime } from '../../xlsx.ts'
import { fiscalYear, fiscalYearAt, saveClientSetting } from '../clients/index.ts'
import { planFor } from '../costing/service.ts'
import { getDocument, readDocument } from '../files/service.ts'
import { chartKey } from '../ledger/chart.ts'
import { shareWithClient } from '../portal/service.ts'
import { keepSent } from '../practice/mails.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { demo } from './demo.ts'
import { clientOverview, clientStatuses, type FirmFigures } from './overview.ts'
import { groupsApi } from './groups.ts'
import { fileName, filePackage, getRun, mailText, packageName, packagePdf, packageSettings, type ReportRun, yearOfMonth, zipOf } from './package.ts'
import { printReport, type ReportKind, reportKinds } from './print.ts'
import { printoutContent, printoutSheets } from './render.ts'
import { reportsSchema } from './schema.ts'
import { schemeFor, schemesApi } from './schemes.ts'
import { bwa, cashflow, eur, functionRules, hgbStatement, lastMonth, ratios } from './service.ts'
import { customTable, trialBalance } from './tables.ts'
import { talkApi, talkRoutes } from './talk.ts'
import { getTemplate, templatesFor } from './templates.ts'
import { checkAll, warningsApi } from './warnings.ts'

const kinds = Object.keys(reportKinds) as [ReportKind]
const zStatement = { method: z.enum(['gkv', 'ukv']).optional(), size: z.enum(['kleinst', 'klein', 'mittel', 'gross']).optional(), book: z.enum(['hgb', 'tax', 'calc']).optional(), grossResult: z.boolean().optional() }
const zOptions = z.object({ ...zStatement, to: zDate.optional(), proof: z.boolean().optional(), people: z.boolean().optional(), withoutClosing: z.boolean().optional(), cost1: z.string().max(36).optional(), templateId: zId.optional(), scheme: z.string().max(40).optional() })
const zItems = z.array(z.object({ kind: z.enum(kinds), options: zOptions.optional() })).max(20)
const zRequest = { month: zMonth, items: zItems, explain: z.boolean(), charts: z.boolean().default(true), comment: z.string().max(5000).nullable().optional() }

const zKey = z.string().min(1).max(20)
const zRow = z.object({
  id: zKey, kind: z.enum(['accounts', 'sum', 'percent', 'heading']), label: z.string().trim().max(80), ranges: z.string().max(400).optional(), side: z.enum(['S', 'H']).optional(),
  parts: z.array(z.object({ row: zKey, sign: z.union([z.literal(1), z.literal(-1)]) })).max(60).optional(), of: z.tuple([z.string().max(20), z.string().max(20)]).optional(),
})
const zDefinition = z.object({
  rows: z.array(zRow).min(1).max(120),
  columns: z.array(z.object({ id: zKey, kind: z.enum(Object.keys(columnKinds) as [keyof typeof columnKinds]), label: z.string().max(40).optional(), cost1: z.string().max(36).nullable().optional(), cost2: z.string().max(36).nullable().optional() })).min(1).max(12),
})
function checkDefinition(d: CustomDefinition): void {
  const seen = new Set<string>()
  d.rows.forEach((row, i) => {
    const where = `Zeile ${i + 1}`
    if (row.kind === 'accounts' && !parseRanges(row.ranges ?? '')) throw new AppError(`${where}: Die Konten bitte so angeben: 8000-8999, 2700.`, 'definition')
    if (row.kind === 'sum' && !row.parts?.length) throw new AppError(`${where}: Welche Zeilen zählen zur Summe?`, 'definition')
    const used = row.kind === 'sum' ? row.parts!.map((p) => p.row) : row.kind === 'percent' ? (row.of ?? ['', '']) : []
    if (used.some((id) => !seen.has(id))) throw new AppError(`${where}: Rechnen geht nur mit Zeilen, die weiter oben stehen.`, 'definition')
    seen.add(row.id)
  })
}

const year = (c: { db: Ctx['db']; clientId: number }, id: number) => fiscalYear(c.db, c.clientId, id)
const requireStaff = (c: Ctx) => {
  if (c.user.kind !== 'staff') throw new AppError('Das macht die Kanzlei.', undefined, 403)
}
const firmName = (c: Pick<Ctx, 'db'>) => getSetting<FirmProfile>(c.db, 'firm', { name: '' }).name

async function mailRun(c: Ctx, owner: Client, run: ReportRun, to: string): Promise<void> {
  const doc = getDocument(c.db, owner.id, run.documentId)
  await sendMail(c.db, { to, subject: `${run.title}, ${owner.name}`, text: mailText(owner, run, firmName(c)), attachments: [{ name: doc.name, mime: doc.mime, bytes: readDocument(c.db, doc) }], sent: (message) => keepSent(c.db, message, { clientId: owner.id, to, userId: c.user.id, documentId: run.documentId }) })
  c.db.tx(() => {
    c.db.update('reportRuns', run.id, { sentTo: to, sentAt: new Date().toISOString() })
    writeAudit(c.db, c.user.id, owner.id, 'mail', 'reportRun', run.id, { to })
  })
}
function publish(c: Ctx, run: ReportRun): void {
  shareWithClient(c.db, { clientId: run.clientId, documentId: run.documentId, note: run.comment, userId: c.user.id })
  c.db.update('reportRuns', run.id, { publishedAt: new Date().toISOString() })
  writeAudit(c.db, c.user.id, run.clientId, 'publish', 'reportRun', run.id)
}

/** ?proof=1&month=2026-03 as options of a report. */
function optionsFrom(url: URL) {
  const raw = Object.fromEntries([...url.searchParams].filter(([k, v]) => k in zOptions.shape && v !== ''))
  const flags = ['proof', 'people', 'withoutClosing', 'grossResult']
  const options = zOptions.safeParse({ ...raw, ...Object.fromEntries(flags.filter((f) => f in raw).map((f) => [f, raw[f] === '1'])), ...(raw.templateId ? { templateId: Number(raw.templateId) } : {}) })
  if (!options.success) throw new AppError('Die Angaben zum Bericht stimmen nicht.')
  const month = url.searchParams.get('month')
  return { ...options.data, ...(month === 'year' ? { month: null } : month && /^\d{4}-\d\d$/.test(month) ? { month } : {}) }
}
/** The comparison with other clients is for the firm; what goes into a report is its choice. */
const forStaff = (c: Ctx, items: { kind: ReportKind }[]) => items.some((i) => i.kind === 'industry') && requireStaff(c)
const kindFrom = (value: string | undefined | null): ReportKind => {
  if (!value || !Object.hasOwn(reportKinds, value)) throw new AppError('Diesen Bericht gibt es nicht.', undefined, 404)
  return value as ReportKind
}
const itemsFrom = (value: string | null): unknown => {
  try {
    return JSON.parse(value ?? '')
  } catch {
    return null
  }
}
async function reportFile(c: RouteCtx, owner: Client, yearId: number, kind: ReportKind): Promise<{ name: string; bytes: Uint8Array; mime: string }> {
  const fy = fiscalYear(c.db, owner.id, yearId)
  const p = printReport(c.db, owner, fy, kind, optionsFrom(c.url))
  const name = [p.title, owner.name, p.subtitle.split(',')[0]!]
  if (c.url.searchParams.get('format') === 'xlsx') return { name: fileName(name, 'xlsx'), bytes: xlsx(printoutSheets(p, `${owner.number} ${owner.name}`)), mime: xlsxMime }
  return { name: fileName(name, 'pdf'), bytes: await reportPdf(c.db, owner, { title: p.title, subtitle: p.subtitle, landscape: p.landscape, content: printoutContent(p) }), mime: 'application/pdf' }
}

export default defineModule({
  migrations: reportsSchema,
  demo,
  jobs: [{ name: 'warnings', every: 360, run: (db) => checkAll(db) }],
  api: {
    ...warningsApi,
    ...talkApi,
    ...groupsApi,
    ...schemesApi,
    bwa: client('rewe:read', { fiscalYearId: zId, month: zMonth.nullable().optional(), withoutClosing: z.boolean().default(false), cost1: z.string().max(36).optional(), scheme: z.string().max(40).optional() }, (c, i) => {
      const fy = year(c, i.fiscalYearId)
      const { key, name, scheme } = schemeFor(c.db, c.client, i.scheme)
      const query = { month: i.month ?? undefined, withoutClosing: i.withoutClosing, cost1: i.cost1 || undefined }
      const b = bwa(c.db, c.clientId, fy, query)
      const shown = key === 'standard' ? b : bwa(c.db, c.clientId, fy, { ...query, scheme })
      const plan = planFor(c.db, c.clientId, fy.id)
      return { ...shown, scheme: { key, name }, lastMonth: lastMonth(c.db, fy), plan: Object.keys(plan).length ? plan : null, explain: { month: explainBwa(b), cumulated: explainBwa(b, 'cumulated') } }
    }),
    trial: client('rewe:read', { fiscalYearId: zId, month: zMonth.nullable() }, (c, i) => trialBalance(c.db, c.client, year(c, i.fiscalYearId), i.month)),
    statement: client('rewe:read', { fiscalYearId: zId, to: zDate.optional(), ...zStatement }, (c, { fiscalYearId, ...q }) => hgbStatement(c.db, c.clientId, year(c, fiscalYearId), q)),
    functionRules: client('rewe:read', {}, (c) => functionRules(c.client)),
    saveFunctionRules: client('rewe:write', { rows: z.record(z.string(), z.enum(['ukv.2', 'ukv.4', 'ukv.5', 'ukv.7'])), cost1: z.record(z.string(), z.enum(['ukv.2', 'ukv.4', 'ukv.5', 'ukv.7'])) }, (c, i) => {
      saveClientSetting(c.db, c.clientId, 'ukv', i)
      c.audit('setting', 'client', c.clientId, { ukv: i })
      return true
    }),
    eur: client('rewe:read', { fiscalYearId: zId }, (c, i) => eur(c.db, c.clientId, year(c, i.fiscalYearId))),
    /** § 11 EStG: counts a payment around New Year for this year, wherever it was booked. */
    countEntry: client('rewe:write', { entryId: zId, fiscalYearId: zId }, (c, i) => {
      const fy = year(c, i.fiscalYearId)
      const own = c.db.value<number>('SELECT fiscalYearId FROM entries WHERE id = ? AND clientId = ?', [i.entryId, c.clientId])
      if (!own) throw new AppError('Diese Buchung gibt es nicht.')
      c.db.run('DELETE FROM reportShifts WHERE clientId = ? AND entryId = ?', [c.clientId, i.entryId])
      if (own !== fy.id) c.db.insert('reportShifts', { clientId: c.clientId, entryId: i.entryId, fiscalYearId: fy.id })
      c.audit('shift', 'entry', i.entryId, { countsFor: fy.name })
      return true
    }),
    ratios: client('rewe:read', { fiscalYearId: zId, month: zMonth.nullable().optional() }, (c, i) => ratios(c.db, c.clientId, year(c, i.fiscalYearId), { month: i.month ?? undefined })),
    cashflow: client('rewe:read', { fiscalYearId: zId, to: zDate.optional() }, (c, i) => cashflow(c.db, c.clientId, year(c, i.fiscalYearId), { to: i.to })),
    overview: client('rewe:read', { fiscalYearId: zId, month: zMonth.nullable().optional() }, (c, i) => {
      const o = clientOverview(c.db, c.client, year(c, i.fiscalYearId), i.month ?? undefined)
      return c.can('bank:read') ? o : { ...o, bank: null }
    }),

    templates: client('rewe:read', {}, (c) => templatesFor(c.db, c.client)),
    saveTemplate: client('rewe:write', { id: zId.optional(), name: z.string().trim().min(2).max(80), forFirm: z.boolean(), definition: zDefinition }, (c, i) => {
      requireStaff(c)
      checkDefinition(i.definition)
      const row = { clientId: i.forFirm ? null : c.clientId, chart: chartKey(c.db, c.client), name: i.name, definition: JSON.stringify(i.definition), updatedAt: new Date().toISOString(), updatedBy: c.user.id }
      if (i.id) c.db.update('reportTemplates', getTemplate(c.db, c.client, i.id).id, row)
      const id = i.id ?? c.db.insert('reportTemplates', row)
      c.audit(i.id ? 'update' : 'create', 'reportTemplate', id, i)
      return { id }
    }),
    removeTemplate: client('rewe:write', { id: zId }, (c, i) => {
      requireStaff(c)
      const found = getTemplate(c.db, c.client, i.id)
      c.audit('delete', 'reportTemplate', i.id, found)
      return c.db.remove('reportTemplates', i.id) > 0
    }),
    preview: client('rewe:read', { fiscalYearId: zId, month: zMonth.nullable(), definition: zDefinition }, (c, i) => {
      const fy = year(c, i.fiscalYearId)
      checkDefinition(i.definition)
      return customTable(c.db, c.client, fy, i.month ?? lastMonth(c.db, fy), i.definition)
    }),

    packageSettings: client('rewe:read', {}, (c) => ({ ...packageSettings(c.client), address: c.client.email, mailReady: mailReady(c.db) })),
    savePackageSettings: client('rewe:write', { items: zItems, explain: z.boolean(), charts: z.boolean().default(true), mailTo: z.union([z.literal(''), z.email()]) }, (c, i) => {
      requireStaff(c)
      saveClientSetting(c.db, c.clientId, 'reportPackage', i)
      c.audit('setting', 'client', c.clientId, { reportPackage: i })
      return true
    }),
    createPackage: client('rewe:write', zRequest, async (c, i) => {
      requireStaff(c)
      const bytes = await packagePdf(c.db, c.client, i)
      return c.db.tx(() => {
        const run = filePackage(c.db, c.client, i, bytes, c.user.id)
        c.audit('create', 'reportRun', run.id, { month: i.month })
        return run
      })
    }),
    /** People of the client see what was put into their portal. */
    runs: client('rewe:read', {}, (c) => c.db.all<ReportRun>('SELECT * FROM reportRuns WHERE clientId = ? AND (? OR publishedAt IS NOT NULL) ORDER BY month DESC, id DESC', [c.clientId, c.user.kind === 'staff'])),
    mailRun: client('rewe:write', { id: zId, to: z.email() }, async (c, i) => {
      requireStaff(c)
      await mailRun(c, c.client, getRun(c.db, c.clientId, i.id), i.to)
      return true
    }),
    publishRun: client('rewe:write', { id: zId }, (c, i) => {
      requireStaff(c)
      publish(c, getRun(c.db, c.clientId, i.id))
      return true
    }),
    removeRun: client('rewe:write', { id: zId }, (c, i) => {
      requireStaff(c)
      const run = getRun(c.db, c.clientId, i.id)
      if (run.sentAt || run.publishedAt) throw new AppError('Der Mandant hat diesen Bericht schon. Er bleibt deshalb erhalten.')
      c.db.remove('reportRuns', run.id)
      c.db.update('documents', run.documentId, { deletedAt: new Date().toISOString() })
      c.audit('delete', 'reportRun', run.id, run)
      return true
    }),

    statuses: firm('rewe:read', {}, (c) => clientStatuses(c.db, c.user)),
    /** One line per client for a month: figures and whether the reports went out. */
    firmFigures: firm('rewe:read', { month: zMonth }, (c, i): FirmFigures[] => {
      const ids = visibleClients(c.db, c.user, 'rewe:read')
      const runs = c.db.all<ReportRun>('SELECT * FROM reportRuns WHERE month = ? ORDER BY id', [i.month])
      return c.db.all<Client>("SELECT * FROM clients WHERE archived = 0 AND legalForm <> 'privat' ORDER BY number").filter((x) => ids.includes(x.id)).map((x) => {
        const fy = fiscalYearAt(c.db, x.id, endOfMonth(`${i.month}-01`))
        const b = fy && bwa(c.db, x.id, fy, { month: i.month })
        const run = runs.findLast((r) => r.clientId === x.id)
        const [turnover, result] = b ? [bwaRow(b, 'umsatz'), bwaRow(b, 'vorl_ergebnis')] : []
        return {
          id: x.id, number: x.number, name: x.name, hasYear: fy !== null, turnover: turnover?.month ?? 0, result: result?.month ?? 0, yearTurnover: turnover?.cumulated ?? 0, yearResult: result?.cumulated ?? 0,
          previousTurnover: turnover?.previousCumulated ?? 0, previousResult: result?.previousCumulated ?? 0, run: run ? { id: run.id, documentId: run.documentId, sentAt: run.sentAt, publishedAt: run.publishedAt } : null,
        }
      })
    }),
    /** The monthly package of many clients, each with its own choice of reports. */
    createMany: firm('rewe:write', { clientIds: z.array(zId).min(1).max(200), month: zMonth, deliver: z.enum(['file', 'portal', 'mail']), comment: z.string().max(5000).nullable().optional() }, async (c, i) => {
      const allowed = i.clientIds.filter((id) => c.can('rewe:write', id))
      // Without the right the answer is the same whether the client exists or not.
      const results: { clientId: number; name: string; error: string | null }[] = i.clientIds.filter((id) => !allowed.includes(id)).map((clientId) => ({ clientId, name: '', error: 'Dafür fehlt das Recht.' }))
      const clients = c.db.all<Client>('SELECT * FROM clients ORDER BY number').filter((x) => allowed.includes(x.id))
      for (const owner of clients) {
        try {
          const settings = packageSettings(owner)
          const to = settings.mailTo || owner.email
          if (i.deliver === 'mail' && !to) throw new AppError('Es fehlt eine E-Mail-Adresse.')
          const request = { ...settings, month: i.month, comment: i.comment }
          const bytes = await packagePdf(c.db, owner, request)
          const run = c.db.tx(() => {
            const filed = filePackage(c.db, owner, request, bytes, c.user.id)
            writeAudit(c.db, c.user.id, owner.id, 'create', 'reportRun', filed.id, { month: i.month })
            if (i.deliver === 'portal') publish(c, filed)
            return filed
          })
          if (i.deliver === 'mail') await mailRun(c, owner, run, to!)
          results.push({ clientId: owner.id, name: owner.name, error: null })
        } catch (error) {
          if (!(error instanceof AppError)) throw error
          results.push({ clientId: owner.id, name: owner.name, error: error.message })
        }
      }
      return results
    }),
  },
  routes: {
    ...talkRoutes,
    /** One report as PDF (shown) or Excel (saved). */
    'GET /reports/:clientId/:yearId/:kind': async (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'rewe:read')
      const kind = kindFrom(c.params.kind)
      forStaff(c, [{ kind }])
      const file = await reportFile(c, owner, Number(c.params.yearId), kind)
      return fileResponse(file.bytes, file.name, file.mime, file.mime === 'application/pdf')
    },
    /** The package before it is filed. */
    'GET /reports/:clientId/package': async (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'rewe:read')
      const q = c.url.searchParams
      const request = z.object(zRequest).safeParse({ month: q.get('month'), items: itemsFrom(q.get('items')), explain: q.get('explain') === '1', charts: q.get('charts') !== '0', comment: q.get('comment') })
      if (!request.success) throw new AppError('Die Angaben zum Bericht stimmen nicht.')
      forStaff(c, request.data.items)
      return fileResponse(await packagePdf(c.db, owner, request.data), `${packageName(request.data.month)}.pdf`, 'application/pdf', true)
    },
    /** The same report of many clients in one archive. */
    'GET /reports/many': async (c) => {
      const q = c.url.searchParams
      const month = q.get('month') ?? ''
      const kind = kindFrom(q.get('kind'))
      forStaff(c, [{ kind }])
      if (!/^\d{4}-\d\d$/.test(month)) throw new AppError('Der Monat fehlt.')
      const files: { name: string; bytes: Uint8Array }[] = []
      const skipped: string[] = []
      for (const id of (q.get('ids') ?? '').split(',').map(Number).filter(Boolean)) {
        const owner = c.requireClient(id, 'rewe:read')
        try {
          files.push(await reportFile(c, owner, yearOfMonth(c.db, id, month).id, kind))
        } catch (error) {
          if (!(error instanceof AppError)) throw error
          skipped.push(`${owner.number} ${owner.name}: ${error.message}`)
        }
      }
      if (files.length === 0) throw new AppError(skipped[0] ?? 'Bitte Mandanten auswählen.')
      if (skipped.length) files.push({ name: 'Nicht enthalten.txt', bytes: new TextEncoder().encode(skipped.join('\r\n')) })
      return fileResponse(zipOf(files), fileName([reportKinds[kind], formatMonth(month)], 'zip'), 'application/zip')
    },
  },
})
