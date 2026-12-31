import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { Failures } from '../../jobs.ts'
import { defineModule, fileResponse, type RouteCtx } from '../../module.ts'
import { onFilingSent } from '../elster/service.ts'
import { onApprovalAnswered } from '../portal/service.ts'
import { accountApi } from './account.ts'
import { assessmentApi, getAssessment, marginalRateOf } from './assessments.ts'
import { boardApi } from './board.ts'
import { bookingApi } from './booking.ts'
import { certificateApi } from './certificates.ts'
import { collectApi, receiptFile, uploadReceipts } from './collect.ts'
import { taxDemo } from './demo.ts'
import { certificatePdf, distributionApi } from './distributions.ts'
import { annexes, entriesCsv } from './entries.ts'
import { figuresOf } from './figures.ts'
import { takeReturns } from './fromReturns.ts'
import { approvalAnswered, filingApi, filingSent } from './filing.ts'
import { formApi } from './formApi.ts'
import { lossApi } from './losses.ts'
import { isSheetKind } from './officialLines.ts'
import { officialSheet, sheetCsv } from './officialSheet.ts'
import { paperApi } from './papers.ts'
import { accountPdf, assessmentPdf, calculationPdf, entryAidPdf, returnPdf } from './pdf.ts'
import { planningApi } from './planning.ts'
import { previewApi } from './preview.ts'
import { nameOf, refreshTotals, returnApi, uploadAssessment, uploadToReturn } from './returns.ts'
import { requestApi } from './requests.ts'
import { taxSchema } from './schema.ts'
import { statementApi } from './statement.ts'
import { getReturn } from './store.ts'
import { variantApi } from './variants.ts'

onFilingSent(filingSent)
onFilingSent((db, filing) => takeReturns(db, getClient(db, filing.clientId)))
onApprovalAnswered(approvalAnswered)

const open = (c: RouteCtx) => c.requireClient(Number(c.params.clientId), 'steuern:read')
const pdf = (bytes: Uint8Array, name: string) => fileResponse(bytes, `${name}.pdf`, 'application/pdf', true)

/** Books, dues and shares move on; the overview follows once a day. */
function refreshOpen(db: Db): void {
  const failed = new Failures('Summen der Steuererklärungen')
  for (const r of db.all<{ id: number; clientId: number }>("SELECT id, clientId FROM taxReturns WHERE kind <> 'other' AND status NOT IN ('filed','assessed')")) {
    try {
      db.tx(() => refreshTotals(db, getClient(db, r.clientId), r.id))
    } catch (error) {
      failed.add(r.clientId, error)
    }
  }
  failed.report(db)
}
function takeAllReturns(db: Db): void {
  const failed = new Failures('Zahlungen aus den Anmeldungen')
  for (const { id } of db.all<{ id: number }>('SELECT id FROM clients WHERE archived = 0')) {
    try {
      db.tx(() => takeReturns(db, getClient(db, id)))
    } catch (error) {
      failed.add(id, error)
    }
  }
  failed.report(db)
}

export default defineModule({
  migrations: taxSchema,
  api: { ...returnApi, ...requestApi, ...paperApi, ...collectApi, ...certificateApi, ...filingApi, ...assessmentApi, ...accountApi, ...statementApi, ...bookingApi, ...distributionApi, ...lossApi, ...formApi, ...planningApi, ...previewApi, ...variantApi, ...boardApi },
  routes: {
    'POST /taxes/:clientId/assessment-file': uploadAssessment,
    'POST /taxes/:clientId/:id/upload': uploadToReturn,
    'POST /taxes/:clientId/collect/:id': uploadReceipts,
    'GET /taxes/:clientId/collect/:id/files/:receiptId': receiptFile,
    'GET /taxes/:clientId/account.pdf': async (c) => {
      const owner = open(c)
      return pdf(await accountPdf(c.db, owner), `Steuerkonto ${owner.number}`)
    },
    'GET /taxes/:clientId/assessments/:id/report.pdf': async (c) => {
      const owner = open(c)
      const row = getAssessment(c.db, owner.id, Number(c.params.id))
      const outcome = row.returnId ? figuresOf(c.db, owner, getReturn(c.db, owner.id, row.returnId)).outcome : null
      return pdf(await assessmentPdf(c.db, owner, row, marginalRateOf(outcome, row.kind)), `Bescheidprüfung ${row.year}`)
    },
    'GET /taxes/:clientId/distributions/:id/:holder/certificate.pdf': async (c) => {
      const owner = open(c)
      return pdf(await certificatePdf(c.db, owner, Number(c.params.id), Number(c.params.holder)), 'Steuerbescheinigung')
    },
    'GET /taxes/:clientId/:id/calculation.pdf': async (c) => {
      const owner = open(c)
      const row = getReturn(c.db, owner.id, Number(c.params.id))
      return pdf(await calculationPdf(c.db, owner, row), `Berechnung ${nameOf(row)}`)
    },
    'GET /taxes/:clientId/:id/return.pdf': async (c) => {
      const owner = open(c)
      const row = getReturn(c.db, owner.id, Number(c.params.id))
      return pdf(await returnPdf(c.db, owner, row), nameOf(row))
    },
    'GET /taxes/:clientId/:id/entry-aid.pdf': async (c) => {
      const owner = open(c)
      const row = getReturn(c.db, owner.id, Number(c.params.id))
      return pdf(await entryAidPdf(c.db, owner, row), `Eingabehilfe ${nameOf(row)}`)
    },
    'GET /taxes/:clientId/:id/entry-aid.csv': (c) => {
      const owner = open(c)
      const row = getReturn(c.db, owner.id, Number(c.params.id))
      const figures = figuresOf(c.db, owner, row)
      return fileResponse(isSheetKind(row.kind) ? sheetCsv(officialSheet(c.db, owner, row, figures)) : entriesCsv(annexes(figures.reader, row.year)), `Eingabehilfe ${nameOf(row)}.csv`, 'text/csv; charset=utf-8')
    },
  },
  jobs: [{ name: 'taxes.totals', every: 1440, run: refreshOpen }, { name: 'taxes.returns', every: 1440, run: takeAllReturns }],
  demo: taxDemo,
})
