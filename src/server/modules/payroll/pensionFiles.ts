import type { Module } from '../../module.ts'
import { clientOf, file } from './files.ts'
import { listPensionNotices } from './pensionNotices.ts'
import { noticeSheets } from './reportPdfs.ts'

export const pensionRoutes: NonNullable<Module['routes']> = {
  'GET /payroll/:clientId/pension-notices': (c) => {
    const client = clientOf(c)
    const ids = (c.url.searchParams.get('ids') ?? '').split(',').map(Number)
    const list = listPensionNotices(c.db, client).filter((n) => ids.includes(n.id)).map((n) => ({ ...n, until: 'Unverzüglich abgeben' }))
    return file(noticeSheets(c.db, client, 'Meldungen der Zahlstelle an die Krankenkassen', list), `Zahlstellen-Meldungen ${client.name}.pdf`)
  },
}
