import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { el, type XmlNode } from '../../../core/xml.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zDate, zId } from '../../module.ts'
import { approveFiling, fileByHand } from '../elster/sending.ts'
import { type Filing, type FilingType, isFiled, prepareFiling } from '../elster/service.ts'
import { saveDocument } from '../files/service.ts'
import { type Approval, approvalFor, requestApproval, requireStaff } from '../portal/service.ts'
import { finishDeadline } from '../practice/service.ts'
import { annexes, entriesXml } from './entries.ts'
import { type Figures, figuresOf } from './figures.ts'
import { requestOf } from './forms/requests.ts'
import { returnPdf } from './pdf.ts'
import { approvalRef, deadlineRef, editable, nameOf } from './returns.ts'
import { snapshot } from './snapshot.ts'
import { getReturn, isDone, logReturn, rememberLoss, type ReturnRow } from './store.ts'

const types: Record<ReturnRow['kind'], FilingType> = { est: 'ESt', kst: 'KSt', gewst: 'GewSt', fest: 'Feststellung', other: 'Sonstige' }

/** The values in plain words. They cannot be sent: the official field codes come only with ERiC, for registered makers. */
const payload = (owner: Client, row: ReturnRow, f: Figures): XmlNode => el('Erklaerung', { art: nameOf(row) }, el('Steuernummer', null, owner.taxNumber), el('Zeitraum', null, row.year), entriesXml(annexes(f.reader, row.year)))

/** Keeps what was handed in outside the program beside the other filings. Nothing here waits to be sent. */
export function record(db: Db, owner: Client, row: ReturnRow, userId: number | null): number {
  const f = figuresOf(db, owner, row)
  const id = prepareFiling(db, {
    clientId: owner.id, type: types[row.kind], period: String(row.year), title: nameOf(row), version: String(row.year), payload: payload(owner, row, f), amount: f.outcome?.payable, corrected: Boolean(row.corrected), userId,
    summary: [...(f.outcome?.headline.map((h): [string, string] => [h.label, formatEuro(h.amount)]) ?? []), ['Abgabeweg', requestOf(row.form)?.way === 'letter' ? 'Brief an das Finanzamt' : 'Mein ELSTER, mit der Eingabehilfe aus der Steuererklärung']],
  })
  db.update('taxReturns', row.id, { filingId: id })
  return id
}

/** The tax office has it: the figures are kept as they went out. */
export function filingSent(db: Db, filing: Filing): void {
  if (!isFiled(filing.status)) return
  const row = db.one<ReturnRow>('SELECT * FROM taxReturns WHERE filingId = ? AND clientId = ?', [filing.id, filing.clientId])
  if (!row || isDone(row)) return
  const owner = getClient(db, filing.clientId)
  const { reader, outcome } = figuresOf(db, owner, row)
  db.update('taxReturns', row.id, { status: 'filed', filedAt: filing.sentAt, filedData: JSON.stringify(snapshot(reader)), filedResult: JSON.stringify(outcome), total: outcome?.total ?? null, payable: outcome?.payable ?? null })
  if (outcome && (row.kind === 'est' || row.kind === 'kst' || row.kind === 'gewst')) rememberLoss(db, owner.id, row.kind, row.year, outcome.lossForward)
  finishDeadline(db, deadlineRef(row))
  logReturn(db, row.id, 'filed', null, filing.ticket ? `Transferticket ${filing.ticket}` : null)
}

/** The client answered in the portal. */
export function approvalAnswered(db: Db, a: Approval): void {
  const id = Number(a.ref.match(/^tax:(\d+)$/)?.[1])
  const row = id ? db.one<ReturnRow>('SELECT * FROM taxReturns WHERE id = ? AND clientId = ?', [id, a.clientId]) : null
  if (row?.status !== 'client') return
  const detail = [a.answeredBy, a.comment].filter(Boolean).join(': ')
  if (a.status === 'rejected') db.update('taxReturns', row.id, { status: 'working' })
  logReturn(db, row.id, a.status === 'approved' ? 'approved' : 'rejected', null, detail)
}

export const filingApi = {
  /** The whole return as a PDF to the client, who approves it in the portal. */
  sendForApproval: client('steuern:write', { id: zId, message: z.string().trim().max(2000).optional(), due: zDate.nullable() }, async (c, i) => {
    requireStaff(c.user)
    const before = editable(getReturn(c.db, c.clientId, i.id))
    if (before.kind === 'other' && !before.form) throw new AppError('Eine sonstige Erklärung schicken Sie bitte über „Dokumente“ zur Freigabe.')
    const bytes = await returnPdf(c.db, c.client, before)
    return c.db.tx(() => {
      const row = editable(getReturn(c.db, c.clientId, i.id))
      if (row.data !== before.data) throw new AppError('Die Erklärung hat sich gerade geändert. Bitte noch einmal senden.')
      const name = nameOf(row)
      const documentId = saveDocument(c.db, { clientId: c.clientId, name: `${name}.pdf`, mime: 'application/pdf', bytes, kind: 'tax', status: 'filed', title: `${name}, Entwurf zur Freigabe`, date: today(), source: 'system', data: { taxReturn: row.id, year: row.year }, userId: c.user.id })
      const { outcome } = figuresOf(c.db, c.client, row)
      const money = outcome?.payable ? `${outcome.payable > 0 ? 'Voraussichtliche Nachzahlung' : 'Voraussichtliche Erstattung'}: ${formatEuro(Math.abs(outcome.payable))}` : ''
      const approvalId = requestApproval(c.db, { clientId: c.clientId, title: name, message: [i.message, money].filter(Boolean).join('\n\n'), documentId, ref: approvalRef(row.id), due: i.due, userId: c.user.id, area: 'steuern' })
      c.db.update('taxReturns', row.id, { status: 'client' })
      logReturn(c.db, row.id, 'client', c.user.id, 'Zur Freigabe an den Mandanten')
      c.audit('requestApproval', 'taxReturn', row.id, { approvalId })
      return { approvalId }
    })
  }),
  /** Handed in through Mein ELSTER or on paper. */
  markFiled: client('steuern:commit', { id: zId, date: zDate, ticket: z.string().trim().max(60).nullable() }, (c, i) => {
    requireStaff(c.user)
    const row = editable(getReturn(c.db, c.clientId, i.id))
    const filingId = record(c.db, c.client, row, c.user.id)
    const approval = approvalFor(c.db, approvalRef(row.id))
    if (row.kind === 'other' && !row.form) approveFiling(c.db, c.clientId, filingId, 'Eigenes Dokument, Abgabe von Hand eingetragen', c.user.id)
    else if (row.status === 'client' && approval?.status === 'approved') approveFiling(c.db, c.clientId, filingId, `Freigegeben von ${approval.answeredBy}`, c.user.id)
    fileByHand(c.db, c.clientId, filingId, { date: i.date, ticket: i.ticket }, c.user.id)
    c.audit('file', 'taxReturn', row.id, { filingId, ...i })
    return { filingId }
  }),
}
