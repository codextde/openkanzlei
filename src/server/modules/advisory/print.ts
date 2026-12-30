import type { Content } from 'pdfmake/interfaces'
import { caseKinds } from '../../../core/advisory/cases.ts'
import { today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { client, type Client, fileResponse, type RouteCtx, zId } from '../../module.ts'
import { reportPdf } from '../../pdf.ts'
import { saveDocument } from '../files/service.ts'
import { type AnyCase, getCase } from './cases.ts'
import { ratingOf } from './books.ts'
import { caseContent } from './printCases.ts'
import { ratingContent } from './printFinance.ts'
import { h2, keep, small } from './printKit.ts'

async function casePdf(db: Db, person: Client, row: AnyCase): Promise<Uint8Array> {
  const { content, landscape } = caseContent(row, person)
  return reportPdf(db, person, {
    title: row.title, subtitle: row.title.startsWith(caseKinds[row.kind]) ? undefined : caseKinds[row.kind], landscape,
    content: keep([...content, ...(row.notes ? [h2('Unser Rat'), { text: row.notes }] : []), { ...(small('Modellrechnung nach Ihren Angaben und dem heutigen Rechtsstand. Sie bindet weder das Finanzamt noch einen anderen Beteiligten.') as object), margin: [0, 14, 0, 0] } as Content]),
  })
}
const fileName = (row: Pick<AnyCase, 'title'>) => `${row.title.replace(/[\\/:*?"<>|]+/g, ' ')} ${today()}.pdf`

export const printRoutes = {
  'GET /advisory/:client/cases/:id/pdf': async (c: RouteCtx) => {
    const person = c.requireClient(Number(c.params.client), 'beratung:read')
    const row = getCase(c.db, person.id, Number(c.params.id))
    return fileResponse(await casePdf(c.db, person, row), fileName(row), 'application/pdf', true)
  },
  'GET /advisory/:client/rating/pdf': async (c: RouteCtx) => {
    const person = c.requireClient(Number(c.params.client), 'beratung:read')
    const report = ratingOf(c.db, person)
    return fileResponse(await reportPdf(c.db, person, { title: 'Kennzahlen für das Bankgespräch', subtitle: report.year ? `Wirtschaftsjahr ${report.year}` : undefined, content: ratingContent(report) }), `Bankgespräch ${today()}.pdf`, 'application/pdf', true)
  },
}
export const printApi = {
  /** Puts the PDF into the client's documents. */
  fileCase: client('beratung:write', { id: zId }, async (c, i) => {
    const row = getCase(c.db, c.clientId, i.id)
    const bytes = await casePdf(c.db, c.client, row)
    return c.db.tx(() => {
      const id = saveDocument(c.db, { clientId: c.clientId, name: fileName(row), mime: 'application/pdf', bytes, kind: 'report', status: 'filed', title: row.title, date: today(), source: 'advisory', userId: c.user.id })
      c.audit('file', 'advisoryCase', i.id, { documentId: id })
      return { documentId: id }
    })
  }),
}
