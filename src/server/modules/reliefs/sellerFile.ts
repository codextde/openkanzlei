import type { Platform } from '../../../core/tax/reliefs/platform.ts'
import { AppError, type RouteCtx } from '../../module.ts'
import { readList } from '../documents/read/extract.ts'
import { requireStaff } from '../portal/service.ts'
import { loadReport, saveReport, zReportYear } from './dutyReports.ts'

/** POST /reliefs/:clientId/platform-sellers: the whole list of a year. Reading the same file again changes nothing. */
export async function readSellerFile(c: RouteCtx): Promise<Response> {
  requireStaff(c.user)
  const owner = c.requireClient(Number(c.params.clientId), 'steuern:write')
  const form = await c.req.formData()
  const file = form.get('file')
  const year = zReportYear.safeParse(Number(form.get('year')))
  if (!(file instanceof File) || !file.size) throw new AppError('Bitte eine Datei auswählen.')
  if (!year.success) throw new AppError('Bitte ein Jahr angeben.', 'year')
  if (file.size > 20_000_000) throw new AppError('Die Datei ist zu groß. Möglich sind 20 MB.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const sellers = await readList(bytes, 'sellers')
  const saved = c.db.tx(() => {
    const now = loadReport(c.db, owner, 'platform', year.data)
    return saveReport(c.db, owner, { kind: 'platform', year: year.data, id: now.id, version: now.version, data: { ...now.data, sellers } satisfies Platform }, c.user.id)
  })
  c.audit('import', 'dutyReport', saved.id, { kind: 'platform', year: year.data, file: file.name, count: sellers.length })
  return Response.json({ count: sellers.length })
}
