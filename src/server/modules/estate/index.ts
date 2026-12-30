import { z } from 'zod'
import { defineModule, fileResponse, type RouteCtx, client, zDate, zId } from '../../module.ts'
import { saveDocument } from '../files/service.ts'
import { requireStaff } from '../portal/service.ts'
import { demo } from './demo.ts'
import { assetsCsv, calculationPdf, formsCsv, formsPdf, laterPdf, noticePdf, valuationPdf } from './pdf.ts'
import { estateSchema } from './schema.ts'
import { caseApi, type CaseView, fileCase, getCase } from './store.ts'
import { today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'

const open = (c: RouteCtx) => {
  const owner = c.requireClient(Number(c.params.clientId), 'steuern:read')
  return { owner, row: getCase(c.db, owner.id, Number(c.params.id)) }
}
const clean = (name: string) => name.replace(/[\\/:*?"<>|]+/g, ' ')
const pdf = (bytes: Uint8Array, name: string) => fileResponse(bytes, `${clean(name)}.pdf`, 'application/pdf', true)
const csvFile = (text: string, name: string) => fileResponse(text, `${clean(name)}.csv`, 'text/csv; charset=utf-8')

const papers = {
  forms: ['Eingabehilfe', (db: Db, owner: Client, row: CaseView) => formsPdf(db, owner, row)],
  calculation: ['Berechnung', (db: Db, owner: Client, row: CaseView) => calculationPdf(db, owner, row, null)],
  valuation: ['Bewertung', (db: Db, owner: Client, row: CaseView) => valuationPdf(db, owner, row, null)],
} as const
type Paper = keyof typeof papers

/** Puts printed papers into the client's documents. */
async function archive(db: Db, owner: Client, row: CaseView, which: Paper[], userId: number): Promise<number[]> {
  const files = await Promise.all(which.map(async (key) => ({ title: `${papers[key][0]} ${row.title}`, bytes: await papers[key][1](db, owner, row) })))
  return files.map((f) => saveDocument(db, { clientId: owner.id, name: `${clean(f.title)} ${today()}.pdf`, mime: 'application/pdf', bytes: f.bytes, kind: 'report', status: 'filed', title: f.title, date: today(), source: 'estate', userId }))
}

export default defineModule({
  migrations: estateSchema,
  api: {
    ...caseApi,
    archiveCase: client('steuern:write', { id: zId, paper: z.enum(['forms', 'calculation', 'valuation']) }, async (c, i) => {
      requireStaff(c.user)
      const [documentId] = await archive(c.db, c.client, getCase(c.db, c.clientId, i.id), [i.paper], c.user.id)
      c.audit('file', 'estateCase', i.id, { paper: i.paper, documentId })
      return { documentId: documentId! }
    }),
    /** The return went out through ELSTER or by post: closes the case and keeps what was declared. */
    fileCase: client('steuern:commit', { id: zId, date: zDate }, async (c, i) => {
      requireStaff(c.user)
      const row = c.db.tx(() => fileCase(c.db, c.clientId, i.id, i.date, c.user.id))
      const documents = await archive(c.db, c.client, row, ['forms', 'calculation'], c.user.id)
      c.audit('file', 'estateCase', i.id, { date: i.date, documents })
      return { documents }
    }),
  },
  routes: {
    'GET /estate/:clientId/:id/calculation.pdf': async (c) => {
      const { owner, row } = open(c)
      return pdf(await calculationPdf(c.db, owner, row, c.url.searchParams.get('who')), `Berechnung ${row.title}`)
    },
    'GET /estate/:clientId/:id/valuation.pdf': async (c) => {
      const { owner, row } = open(c)
      return pdf(await valuationPdf(c.db, owner, row, c.url.searchParams.get('unit')), `Bewertung ${row.title}`)
    },
    'GET /estate/:clientId/:id/forms.pdf': async (c) => {
      const { owner, row } = open(c)
      return pdf(await formsPdf(c.db, owner, row), `Eingabehilfe ${row.title}`)
    },
    'GET /estate/:clientId/:id/notice.pdf': async (c) => {
      const { row } = open(c)
      return pdf(await noticePdf(c.db, row, c.url.searchParams.get('who') ?? ''), `Anzeige ${row.title}`)
    },
    'GET /estate/:clientId/:id/later.pdf': async (c) => {
      const { row } = open(c)
      return pdf(await laterPdf(c.db, row, c.url.searchParams.get('who') ?? ''), `Anzeige Wegfall ${row.title}`)
    },
    'GET /estate/:clientId/:id/forms.csv': (c) => {
      const { row } = open(c)
      return csvFile(formsCsv(row), `Eingabehilfe ${row.title}`)
    },
    'GET /estate/:clientId/:id/assets.csv': (c) => {
      const { row } = open(c)
      return csvFile(assetsCsv(row), `Vermögen ${row.title}`)
    },
  },
  demo,
})
