import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import { sendable } from '../../../core/elster/envelope.ts'
import { readable } from '../../../core/elster/readable.ts'
import { allowed, getClient, visibleClients } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { admin, AppError, client, type Ctx, defineModule, fileResponse, firm, type Level, type RouteCtx, self, zCents, zDate, zId } from '../../module.ts'
import { berlinDay, readRow, readRows } from '../../rows.ts'
import { saveClientSetting } from '../clients/index.ts'
import { requireLink } from '../documents/access.ts'
import { getDocument, readDocument } from '../files/service.ts'
import { onApprovalAnswered, requireStaff } from '../portal/service.ts'
import { zDelivery } from '../practice/plan.ts'
import { acceptAssessment, assessable, assessmentsOf, declaredAmount, objectToAssessment, saveAssessment, storeAssessmentFile } from './assessed.ts'
import { elsterSettings, missing } from './eric/run.ts'
import { ownProblems, type Problem } from './problems.ts'
import { elsterSchema } from './schema.ts'
import { approvalAnswered, approvalState, approveFiling, areaOf, askForApproval, checkFiling, elsterOptions, figuresPdf, fileByHand, fullMessage, sendFiling, settleFiling } from './sending.ts'
import { type Filing, type FilingType, getFiling, isFiled, removeFiling } from './service.ts'
import { links, saveCertificate, saveSettings, setupState, testLibrary, testTransmission } from './setup.ts'

onApprovalAnswered(approvalAnswered)

const area = `CASE WHEN f.type IN ('LStA','LStB') THEN 'lohn' WHEN f.type = 'EBilanz' THEN 'abschluss' ELSE 'steuern' END`

/** The right depends on the kind of filing: payroll tax belongs to payroll. */
function openFiling(c: Ctx, clientId: number, id: number, level: Exclude<Level, 'none'>): Filing {
  const type = c.db.value<FilingType>('SELECT type FROM filings WHERE id = ? AND clientId = ?', [id, clientId])
  if (!type || !allowed(c.db, c.user, `${areaOf(type)}:read`, clientId)) throw new AppError('Diese Übermittlung gibt es nicht.', undefined, 404)
  if (level !== 'read') {
    requireStaff(c.user)
    if (!allowed(c.db, c.user, `${areaOf(type)}:${level}`, clientId)) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
  }
  return getFiling(c.db, clientId, id)
}
const target = { clientId: zId, id: zId }

export interface FilingLine extends Omit<Filing, 'xml'> {
  clientName: string
  clientNumber: number
  area: string
  hints: Problem[]
  approval: 'open' | 'approved' | 'rejected' | null
  sendable: boolean
  /** Assessment not looked at yet: what the office fixed less what was declared. */
  assessed: number | null
}

function outbox(db: Db, clients: number[], areas: (clientId: number) => string[], i: { status?: 'open' | 'done'; type?: string; from?: string }): FilingLine[] {
  if (clients.length === 0) return []
  const rows = db.all<Omit<FilingLine, 'summary' | 'hints' | 'corrected'> & { summary: string; hints: string; corrected: number }>(
    `SELECT f.id, f.clientId, f.type, f.period, f.version, f.title, f.summary, f.amount, f.corrected, f.status, f.ticket, f.error, f.hints, f.createdAt, f.sentAt, f.documentId, c.name AS clientName, c.number AS clientNumber, ${area} AS area,
       (SELECT status FROM approvals WHERE ref = 'filing:' || f.id AND status <> 'withdrawn' ORDER BY id DESC LIMIT 1) AS approval,
       (SELECT CASE WHEN status = 'open' THEN amount - declared END FROM filingAssessments WHERE filingId = f.id ORDER BY date DESC, id DESC LIMIT 1) AS assessed
     FROM filings f JOIN clients c ON c.id = f.clientId
     WHERE f.clientId IN (${clients.map(Number).join(',')}) AND ($type IS NULL OR f.type = $type) AND ($from IS NULL OR ${berlinDay('f.createdAt')} >= $from OR ${berlinDay('f.sentAt')} >= $from)
       AND ($status IS NULL OR ($status = 'done') = (f.status IN ('accepted','manual')))
     ORDER BY f.status IN ('accepted','manual'), COALESCE(f.sentAt, f.createdAt) DESC, f.id DESC LIMIT 2000`,
    { type: i.type, from: i.from, status: i.status },
  )
  const seen = new Map<number, string[]>()
  return readRows('Meldung', rows.filter((r) => (seen.get(r.clientId) ?? seen.set(r.clientId, areas(r.clientId)).get(r.clientId)!).includes(r.area)), (r) => ({ ...r, summary: json(r.summary, []), hints: json(r.hints, []), corrected: Boolean(r.corrected), sendable: sendable(r.type) }))
}
const areasOf = (c: Ctx) => (clientId: number) => (['steuern', 'lohn', 'abschluss'] as const).filter((a) => allowed(c.db, c.user, `${a}:read`, clientId))

async function manual(c: RouteCtx): Promise<Response> {
  const clientId = Number(c.params.clientId)
  const filing = openFiling(c, clientId, Number(c.params.id), 'commit')
  const form = await c.req.formData()
  const date = zDate.safeParse(form.get('date'))
  if (!date.success) throw new AppError('Das Datum fehlt.', 'date')
  const file = form.get('file')
  const protocol = file instanceof File && file.size ? { name: file.name, mime: file.type || 'application/pdf', bytes: new Uint8Array(await file.arrayBuffer()) } : null
  fileByHand(c.db, clientId, filing.id, { date: date.data, ticket: String(form.get('ticket') ?? '').trim().slice(0, 60) || null, protocol }, c.user.id)
  c.audit('fileByHand', 'filing', filing.id, { clientId, date: date.data })
  return Response.json(true)
}

/** POST /elster/:clientId/:id/assessment: the assessment as downloaded from Mein ELSTER or scanned. */
async function assessmentFile(c: RouteCtx): Promise<Response> {
  const filing = openFiling(c, Number(c.params.clientId), Number(c.params.id), 'write')
  if (!assessable(filing.type)) throw new AppError('Zu dieser Meldung gibt es keinen Bescheid.')
  const file = (await c.req.formData()).get('file')
  if (!(file instanceof File) || !file.size) throw new AppError('Es ist keine Datei angekommen.')
  const result = await storeAssessmentFile(c.db, filing, { name: file.name || 'Bescheid.pdf', mime: file.type, bytes: new Uint8Array(await file.arrayBuffer()) }, c.user.id)
  c.audit('upload', 'filingAssessment', filing.id, { documentId: result.documentId })
  return Response.json(result)
}

async function certificate(c: RouteCtx): Promise<Response> {
  if (c.user.role !== 'admin') throw new AppError('Das darf nur die Administration.', undefined, 403)
  const form = await c.req.formData()
  const file = form.get('file')
  if (!(file instanceof File)) throw new AppError('Bitte die Zertifikatsdatei (.pfx) auswählen.')
  if (file.size > 100_000) throw new AppError('Das ist keine Zertifikatsdatei: Sie ist zu groß.')
  await saveCertificate(c.db, { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), pin: String(form.get('pin') ?? ''), keepPin: form.get('keepPin') === '1' })
  c.audit('certificate', 'elster', null, { name: file.name })
  return Response.json(true)
}

export default defineModule({
  migrations: elsterSchema,
  api: {
    /** What is set up and what is missing. */
    setup: firm('stammdaten:read', {}, (c) => setupState(c.db, c.user.role === 'admin')),
    saveSetup: admin({ path: z.string().trim().max(500).optional(), manufacturerId: z.string().trim().regex(/^(\d{5})?$/, 'fünf Ziffern').optional(), test: z.boolean().optional() }, (c, i) => {
      saveSettings(c.db, { ...i, ...(i.path !== undefined && i.path !== elsterSettings(c.db).path ? { version: null } : {}) })
      c.audit('save', 'elster', null, i)
      return true
    }),
    testLibrary: admin({}, (c) => testLibrary(c.db)),
    certificatePath: admin({ path: z.string().trim().min(1).max(500), pin: z.string().max(100), keepPin: z.boolean() }, async (c, i) => {
      await saveCertificate(c.db, { name: i.path.split(/[\\/]/).at(-1)!, path: i.path, pin: i.pin, keepPin: i.keepPin })
      c.audit('certificate', 'elster', null, { path: i.path })
      return true
    }),
    removeCertificate: admin({}, (c) => {
      saveSettings(c.db, { certificate: null })
      c.audit('removeCertificate', 'elster', null)
      return true
    }),
    acceptPrivacy: admin({}, (c) => {
      saveSettings(c.db, { privacy: { at: today(), by: c.user.name } })
      c.audit('acceptPrivacy', 'elster', null)
      return true
    }),
    testSend: admin({ pin: z.string().max(100).optional() }, (c, i) => testTransmission(c.db, i.pin)),

    /** Filings of all clients the person looks after. */
    outbox: firm('stammdaten:read', { status: z.enum(['open', 'done']).optional(), type: z.string().max(20).optional(), from: zDate.optional() }, (c, i) => outbox(c.db, visibleClients(c.db, c.user, 'stammdaten:read'), areasOf(c), i)),
    list: { ...self({ clientId: zId, status: z.enum(['open', 'done']).optional() }, (c, i) => outbox(c.db, [i.clientId], areasOf(c), i)), reads: true },
    get: self(target, (c, i) => {
      const filing = openFiling(c, i.clientId, i.id, 'read')
      const row = c.db.one<{ hints: string; checked: number }>("SELECT hints, EXISTS (SELECT 1 FROM filingLog WHERE filingId = f.id AND action = 'checked') AS checked FROM filings f WHERE id = ?", [i.id])!
      const hints = readRow('Übermittlung', { ...filing, hints: row.hints }, (r) => json<Problem[]>(r.hints, []))
      const { xml, ...rest } = filing
      const settings = elsterSettings(c.db)
      const { name, number } = getClient(c.db, i.clientId)
      return {
        ...rest,
        clientName: name,
        clientNumber: number,
        sending: { missing: missing(settings), test: settings.test, pinStored: Boolean(settings.certificate?.pin) },
        area: areaOf(filing.type),
        sendable: sendable(filing.type),
        lines: readable(filing.type, filing.version, xml),
        problems: hints.length || row.checked || isFiled(filing.status) ? hints : ownProblems(filing),
        approval: approvalState(c.db, i.id),
        needsApproval: elsterOptions(c.db, i.clientId).approval,
        log: c.db.all<{ at: string; action: string; detail: string | null; userName: string | null }>('SELECT l.at, l.action, l.detail, u.name AS userName FROM filingLog l LEFT JOIN users u ON u.id = l.userId WHERE l.filingId = ? ORDER BY l.id DESC', [i.id]),
        portal: filing.type === 'ZM' ? links.bop : links.portal,
        assessable: assessable(filing.type),
        declared: declaredAmount(filing),
        assessments: assessmentsOf(c.db, filing),
      }
    }),
    check: self(target, async (c, i) => {
      openFiling(c, i.clientId, i.id, 'write')
      return checkFiling(c.db, i.clientId, i.id, c.user.id)
    }),
    askApproval: self({ ...target, message: z.string().trim().max(2000).optional(), due: zDate.nullable().optional() }, async (c, i) => {
      openFiling(c, i.clientId, i.id, 'write')
      return { approvalId: await askForApproval(c.db, i.clientId, i.id, i, c.user.id) }
    }),
    approve: self({ ...target, note: z.string().trim().min(3, 'Bitte notieren, wer freigegeben hat').max(300) }, (c, i) => {
      openFiling(c, i.clientId, i.id, 'commit')
      approveFiling(c.db, i.clientId, i.id, i.note, c.user.id)
      return true
    }),
    send: self({ ...target, pin: z.string().max(100).optional(), test: z.boolean().optional() }, async (c, i) => {
      openFiling(c, i.clientId, i.id, 'commit')
      const result = await sendFiling(c.db, i.clientId, i.id, i, c.user)
      c.audit(i.test ? 'testSend' : 'send', 'filing', i.id, { clientId: i.clientId, status: result.status, ticket: result.ticket })
      return result
    }),
    settle: self({ ...target, arrived: z.boolean(), ticket: z.string().trim().max(60).nullable().optional() }, (c, i) => {
      openFiling(c, i.clientId, i.id, 'commit')
      settleFiling(c.db, i.clientId, i.id, i.arrived, i.ticket || null, c.user.id)
      return true
    }),
    remove: self(target, (c, i) => {
      openFiling(c, i.clientId, i.id, 'write')
      removeFiling(c.db, i.clientId, i.id)
      return true
    }),
    saveAssessment: self(
      { ...target, assessmentId: zId.optional(), date: zDate, delivery: zDelivery, received: zDate.nullable().optional(), amount: zCents, lines: z.record(z.string().max(40), zCents), documentId: zId.nullable(), note: z.string().trim().max(2000).nullable() },
      (c, { clientId, id, assessmentId, ...input }) => {
        const filing = openFiling(c, clientId, id, 'write')
        requireLink(c, clientId, input.documentId, assessmentId ? c.db.value<number>('SELECT documentId FROM filingAssessments WHERE id = ? AND filingId = ?', [assessmentId, filing.id]) : null)
        const saved = saveAssessment(c.db, filing, input, assessmentId, c.user.id)
        c.audit(assessmentId ? 'update' : 'create', 'filingAssessment', saved, { clientId, ...input })
        return { id: saved }
      },
    ),
    acceptAssessment: self({ ...target, assessmentId: zId }, (c, i) => {
      acceptAssessment(c.db, openFiling(c, i.clientId, i.id, 'write'), i.assessmentId, c.user.id)
      c.audit('accept', 'filingAssessment', i.assessmentId, { clientId: i.clientId })
      return true
    }),
    /** Writes the objection as a draft into the post book. */
    objectToAssessment: self({ ...target, assessmentId: zId }, (c, i) => {
      const filing = openFiling(c, i.clientId, i.id, 'write')
      if (!allowed(c.db, c.user, 'kanzlei:write', i.clientId)) throw new AppError('Für Briefe fehlt das Recht.', undefined, 403)
      return { postId: objectToAssessment(c.db, filing, i.assessmentId, c.user) }
    }),
    options: client('steuern:read', {}, (c) => elsterOptions(c.db, c.clientId)),
    saveOptions: client('steuern:write', { approval: z.boolean() }, (c, i) => {
      requireStaff(c.user)
      saveClientSetting(c.db, c.clientId, 'elster', i)
      c.audit('setting', 'client', c.clientId, { elster: i })
      return true
    }),
  },
  routes: {
    'POST /elster/certificate': certificate,
    'POST /elster/:clientId/:id/manual': manual,
    'POST /elster/:clientId/:id/assessment': assessmentFile,
    'GET /elster/:clientId/:id/xml': (c) => {
      const filing = openFiling(c, Number(c.params.clientId), Number(c.params.id), 'read')
      return fileResponse(fullMessage(c.db, filing), `${filing.title}.xml`, 'application/xml')
    },
    'GET /elster/:clientId/:id/pdf': async (c) => {
      const filing = openFiling(c, Number(c.params.clientId), Number(c.params.id), 'read')
      return fileResponse(await figuresPdf(c.db, filing), `${filing.title}.pdf`, 'application/pdf', true)
    },
    /** The protocol has its own way out: people with tax rights need no right on documents. */
    'GET /elster/:clientId/:id/protocol': (c) => {
      const filing = openFiling(c, Number(c.params.clientId), Number(c.params.id), 'read')
      if (!filing.documentId) throw new AppError('Zu dieser Übermittlung liegt kein Protokoll vor.', undefined, 404)
      const doc = getDocument(c.db, filing.clientId, filing.documentId)
      return fileResponse(readDocument(c.db, doc), doc.name, doc.mime, true)
    },
  },
})
