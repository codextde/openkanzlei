import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import { mulDiv } from '../../../core/tax/est.ts'
import { objectionDeadline } from '../../../core/tax/deadlines.ts'
import { type Db, json } from '../../db.ts'
import { AppError, client, defineModule, fileResponse, zCents, zDate, zId } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { requireStaff } from '../portal/service.ts'
import { officeAddress } from '../practice/letters.ts'
import { placeOf } from '../practice/place.ts'
import { sendToOffice } from '../taxes/letters.ts'
import { chargesDemo } from './demo.ts'
import { grounds, type LetterKind, letterKinds, mayWrite } from './kinds.ts'
import { draftLetter } from './letters.ts'
import { chargePdf } from './pdf.ts'
import { calculate, type ChargeInput, type Report, zInput } from './report.ts'
import { chargeSchema } from './schema.ts'
import { type ChargeRow, getCharge, saveCharge } from './store.ts'

const taxNames: Record<string, string> = { est: 'Einkommensteuer', kst: 'Körperschaftsteuer', gewst: 'Gewerbesteuer' }

/** Until when an objection is possible if the notice came by post. */
const objectionEnd = (db: Db, clientId: number, on: string | null) => (on ? objectionDeadline(on, placeOf(db, clientId)).end : null)

/** What an assessment in the program already tells: tax, prepayments and the payments on them. */
function sourcesOf(db: Db, clientId: number) {
  const rows = db.all<{ id: number; kind: string; year: number; date: string; delivered: string; main: Cents; credited: Cents; interest: Cents; amends: number | null }>("SELECT id, kind, year, date, delivered, main, credited, interest, amends FROM taxAssessments WHERE clientId = ? AND kind IN ('est','kst','gewst') ORDER BY date DESC", [clientId])
  return rows.map((r) => {
    const paid = db.all<{ date: string; amount: Cents; main: Cents; total: Cents }>("SELECT p.date, p.amount, d.main, d.main + d.soli + d.church AS total FROM taxPayments p JOIN taxDues d ON d.id = p.dueId WHERE d.clientId = ? AND d.tax = ? AND d.year = ? AND d.kind = 'prepayment' AND d.main > 0 ORDER BY p.date", [clientId, r.kind, r.year])
    return { ...r, name: `${taxNames[r.kind]} ${r.year}`, payments: paid.map((p) => ({ date: p.date, amount: mulDiv(p.amount, p.main, p.total) })) }
  })
}

const zLetter = z.enum(Object.keys(letterKinds) as [LetterKind, ...LetterKind[]])
/** null: the tax office of the client. Trade tax belongs to the municipality. */
const zTo = z.object({ name: z.string().trim().min(2, 'Empfänger fehlt').max(120), street: z.string().trim().max(120), zip: z.string().trim().max(10), city: z.string().trim().min(2, 'Ort fehlt').max(80) }).nullable()
const zGround = z.string().refine((g) => g in grounds, 'Diesen Grund gibt es nicht.')
function allowed(row: ChargeRow, letter: LetterKind) {
  if (!mayWrite(row.kind, letter)) throw new AppError(row.kind === 'latePayment' ? 'Gegen Säumniszuschläge hilft kein Einspruch. Bitte beantragen Sie einen Abrechnungsbescheid oder den Erlass.' : 'Dieses Schreiben passt nicht zu dieser Berechnung.')
}

export default defineModule({
  migrations: chargeSchema,
  api: {
    list: client('steuern:read', {}, (c) =>
      readRows('Berechnung', c.db.all<ChargeRow & { letters: number }>('SELECT c.*, (SELECT count(*) FROM chargeLetters l WHERE l.chargeId = c.id) AS letters FROM charges c WHERE c.clientId = ? ORDER BY c.updatedAt DESC, c.id DESC', [c.clientId]), ({ input: _, report, clientId: __, ...r }) => ({ ...r, label: json<Report>(report, {} as Report).label, difference: r.assessed !== null && r.amount !== null ? r.assessed - r.amount : null }))),
    get: client('steuern:read', { id: zId }, (c, i) => {
      const { clientId: _, input, report, ...row } = getCharge(c.db, c.clientId, i.id)
      return {
        ...readRow('Berechnung', { ...row, input, report }, (r) => ({ ...r, input: json<ChargeInput | null>(r.input, null)!, report: json<Report | null>(r.report, null)! })),
        letters: c.db.all<{ id: number; kind: LetterKind; documentId: number; date: string }>('SELECT id, kind, documentId, date FROM chargeLetters WHERE chargeId = ? ORDER BY id DESC', [row.id]),
      }
    }),
    sources: client('steuern:read', {}, (c) => ({ office: officeAddress(c.client).name, assessments: sourcesOf(c.db, c.clientId) })),
    calculate: client('steuern:read', { input: zInput, assessedOn: zDate.nullable().default(null) }, (c, i) => ({ ...calculate(i.input, placeOf(c.db, c.clientId)), objectionEnd: objectionEnd(c.db, c.clientId, i.assessedOn) })),
    save: client('steuern:write', { id: zId.optional(), title: z.string().trim().max(120), input: zInput, assessed: zCents.nullable(), assessedOn: zDate.nullable(), note: z.string().trim().max(2_000).nullable() }, (c, i) => {
      requireStaff(c.user)
      return c.db.tx(() => {
        const id = saveCharge(c.db, c.client, i, c.user.id)
        c.audit(i.id ? 'update' : 'create', 'charge', id, i)
        return { id }
      })
    }),
    remove: client('steuern:write', { id: zId }, (c, i) => {
      requireStaff(c.user)
      const row = getCharge(c.db, c.clientId, i.id)
      c.audit('delete', 'charge', row.id, row)
      c.db.remove('charges', row.id)
      return true
    }),
    draft: client('steuern:read', { id: zId, letter: zLetter, ground: zGround.default('other') }, (c, i) => {
      const row = getCharge(c.db, c.clientId, i.id)
      allowed(row, i.letter)
      return draftLetter(i.letter, { client: c.client, kind: row.kind, title: row.title, report: json<Report | null>(row.report, null)!, assessed: row.assessed, assessedOn: row.assessedOn }, i.ground)
    }),
    send: client('steuern:write', { id: zId, letter: zLetter, subject: z.string().trim().min(3, 'Betreff fehlt').max(300), body: z.string().trim().min(10, 'Text fehlt').max(20_000), channel: z.enum(['post', 'fax', 'besst', 'elster', 'hand']), to: zTo }, async (c, i) => {
      requireStaff(c.user)
      const row = getCharge(c.db, c.clientId, i.id)
      allowed(row, i.letter)
      if (i.body.includes('…')) throw new AppError('Bitte ergänzen Sie die Begründung.', 'body')
      const documentId = await sendToOffice(c.db, c.client, i, c.user, i.to ?? undefined)
      c.db.insert('chargeLetters', { chargeId: row.id, kind: i.letter, documentId, date: today(), createdBy: c.user.id })
      c.audit('letter', 'charge', row.id, { letter: i.letter, documentId, to: i.to?.name })
      return { documentId }
    }),
  },
  routes: {
    'GET /charges/:clientId/:id/report.pdf': async (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'steuern:read')
      const row = getCharge(c.db, owner.id, Number(c.params.id))
      return fileResponse(await chargePdf(c.db, owner, row, json<Report | null>(row.report, null)!), `${row.title}.pdf`, 'application/pdf', true)
    },
  },
  demo: chargesDemo,
})
