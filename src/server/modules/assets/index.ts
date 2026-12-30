import { z } from 'zod'
import { AppError, client, defineModule, fileResponse, type RouteCtx, zId } from '../../module.ts'
import { xlsxMime } from '../../xlsx.ts'
import { actionsApi } from './actionsApi.ts'
import { countsApi, labelsPdf } from './counts.ts'
import { deductionsApi } from './deductions.ts'
import { demo } from './demo.ts'
import { followLedger } from './entries.ts'
import { grantsApi } from './grants.ts'
import { importApi } from './import.ts'
import { leasesApi } from './leases.ts'
import { lifeTablesApi } from './lifeTables.ts'
import { loansApi } from './loans.ts'
import { trackOptions } from './register.ts'
import { registerApi, uploadFiles } from './registerApi.ts'
import { buildReport, countReport, planReport, type Report, reportNames, type ReportName, reportToPdf, reportXlsx } from './reports.ts'
import { priceSplitReport, priceSplitsApi } from './priceSplits.ts'
import { reservesApi } from './reservesApi.ts'
import { assetsSchema } from './schema.ts'
import { getAsset, loadAssets } from './store.ts'
import { zBook } from './types.ts'
import { trackOf } from './valuation.ts'

followLedger()

const zReport = z.enum(Object.keys(reportNames) as [ReportName])

/** Sends a report as PDF, or as a sheet with ?format=xlsx. */
async function send(c: RouteCtx, owner: ReturnType<RouteCtx['requireClient']>, report: Report): Promise<Response> {
  const name = `${report.title} ${owner.name}`.replace(/[\\/:*?"<>|]/g, ' ')
  if (c.url.searchParams.get('format') === 'xlsx') return fileResponse(reportXlsx(owner, report), `${name}.xlsx`, xlsxMime)
  return fileResponse(await reportToPdf(c.db, owner, report), `${name}.pdf`, 'application/pdf', true)
}
const query = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new AppError('Diesen Bericht gibt es nicht.', undefined, 404)
  return parsed.data
}

export default defineModule({
  migrations: assetsSchema,
  demo,
  api: {
    ...registerApi,
    ...actionsApi,
    ...deductionsApi,
    ...grantsApi,
    ...countsApi,
    ...importApi,
    ...leasesApi,
    ...loansApi,
    ...lifeTablesApi,
    ...reservesApi,
    ...priceSplitsApi,
    report: client('rewe:read', { name: zReport, fiscalYearId: zId, book: zBook }, (c, i) => buildReport(c.db, c.client, i.name, i.fiscalYearId, i.book)),
  },
  routes: {
    'GET /assets/:clientId/reports/:name': (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'rewe:read')
      const { searchParams: q } = c.url
      return send(c, owner, buildReport(c.db, owner, query(zReport, c.params.name), query(zId, Number(q.get('year'))), query(zBook, q.get('book') ?? 'hgb')))
    },
    'GET /assets/:clientId/plan/:id': (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'rewe:read')
      const asset = getAsset(c.db, owner.id, Number(c.params.id))
      return send(c, owner, planReport(c.db, owner, trackOf(asset, query(zBook, c.url.searchParams.get('book') ?? 'hgb'), trackOptions(c.db, owner)), Number(asset.acquired.slice(0, 4))))
    },
    'GET /assets/:clientId/split/:id': (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'rewe:read')
      return send(c, owner, priceSplitReport(c.db, owner.id, Number(c.params.id)))
    },
    'GET /assets/:clientId/count/:id': (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'rewe:read')
      return send(c, owner, countReport(c.db, owner, Number(c.params.id)))
    },
    /** Labels for all assets, or for ?ids=1,2,3. */
    'GET /assets/:clientId/labels': async (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'rewe:read')
      const ids = c.url.searchParams.get('ids')?.split(',').map(Number)
      const list = loadAssets(c.db, owner.id).filter((a) => (ids ? ids.includes(a.id) : a.state !== 'disposed' && (a.type === 'movable' || a.type === 'building')))
      if (!list.length) throw new AppError('Es gibt keine Anlagen für Etiketten.')
      const host = c.req.headers.get('x-forwarded-host') ?? c.req.headers.get('host') ?? c.url.host
      const secure = c.req.headers.get('x-forwarded-proto') === 'https' || c.url.protocol === 'https:'
      return fileResponse(await labelsPdf(owner, list, `${secure ? 'https' : 'http'}://${host}`), `Etiketten ${owner.name}.pdf`, 'application/pdf', true)
    },
    'POST /assets/:clientId/:id/files': uploadFiles,
  },
})
