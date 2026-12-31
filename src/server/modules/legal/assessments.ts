import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { type Assessment, type AssessmentInput, assessmentKinds, assessmentLaw, assess } from '../../../core/legal/assessment.ts'
import { type AssessmentBasis, type AssessmentFacts, assessmentSubject, assessmentText } from '../../../core/legal/assessmentText.ts'
import { titleKinds } from '../../../core/legal/labels.ts'
import { formatEuro } from '../../../core/money.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx, fileResponse, type RouteCtx, zCents, zDate, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { reportPdf } from '../../pdf.ts'
import { keep, small, table } from '../advisory/printKit.ts'
import { feeSettings } from '../practice/feeData.ts'
import { renderLetter } from '../practice/letters.ts'
import { desk, matterOf, type MatterRow, openMatter, partOf, routeMatter } from './base.ts'
import { addClaim } from './claims.ts'
import { type FeeRow, sourceOf } from './feeData.ts'
import { addressOf, fileInto } from './files.ts'
import { addNote, partiesOf } from './matters.ts'

type Stored = AssessmentInput & { feeId: number }
interface AssessmentRow {
  id: number
  matterId: number
  title: string
  input: string
  basis: string
  status: 'draft' | 'filed' | 'decided'
  filedOn: string | null
  decidedOn: string | null
  amount: number | null
  claimId: number | null
}
export interface AssessmentView extends Omit<AssessmentRow, 'input' | 'basis'> {
  input: Stored
  basis: AssessmentBasis | null
  result: Assessment
}
const view = (r: AssessmentRow): AssessmentView => {
  const input = JSON.parse(r.input) as Stored
  return { ...r, input, basis: JSON.parse(r.basis) as AssessmentBasis | null, result: assess(input) }
}
export function assessmentFacts(db: Db, matter: MatterRow): AssessmentFacts {
  return { client: getClient(db, matter.clientId).name, opponent: partiesOf(db, matter.id).filter((p) => p.role === 'opponent').map((p) => p.name).join(', '), court: matter.court, courtRef: matter.courtRef, area: matter.area }
}
const textOf = (db: Db, matter: MatterRow, a: AssessmentView) => assessmentText(a.input, a.result, a.basis, assessmentFacts(db, matter))

const zAssessment = {
  matterId: zId, feeId: zId, kind: z.enum(Object.keys(assessmentKinds) as [keyof typeof assessmentKinds]), credit: z.boolean(), vat: z.boolean(), court: z.array(z.object({ text: z.string().trim().min(2, 'Bitte benennen').max(120), amount: zCents.positive('Betrag fehlt') })).max(30),
  quota: z.number().min(0).max(100), others: zCents.nonnegative(), paid: zCents.nonnegative(), consent: z.boolean(), basis: z.object({ kind: z.enum(Object.keys(titleKinds) as [keyof typeof titleKinds]), date: zDate, ref: z.string().trim().max(80).nullable() }).nullable(),
}

async function calculationPdf(db: Db, matter: MatterRow, a: AssessmentView): Promise<Uint8Array> {
  const { result: r, input } = a
  const rate = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 1 })
  const rows: (string | number | null)[][] = r.lines.map((l) => [l.label, l.law, l.rate === undefined ? '' : `${rate(l.rate)} aus ${formatEuro(l.value ?? 0)}`, l.amount])
  if (r.vat) rows.push([`Umsatzsteuer ${input.vatRate ?? 19} %`, 'Nr. 7008 VV RVG', '', r.vat])
  rows.push(...input.court.map((x) => [x.text, 'verauslagt', '', x.amount]))
  const bold = [rows.length]
  rows.push(['Kosten zusammen', '', '', r.total])
  if (input.kind === 'opponent' && input.quota < 100 && input.others) rows.push(['Kosten der Gegenseite', '', '', input.others], [`Davon trägt die Gegenseite ${input.quota.toLocaleString('de-DE')} %`, '§ 106 ZPO', '', r.claim + input.others], ['Abzüglich ihrer eigenen Kosten', '', '', -input.others])
  if (r.deducted) rows.push(['Abzüglich erhaltener Zahlungen', input.kind === 'client' ? '§ 11 Abs. 1 S. 2 RVG' : '§ 58 RVG', '', r.claim - r.total])
  if (rows.length > bold[0]! + 1) bold.push(rows.push(['Festzusetzen', '', '', r.claim]) - 1)
  const content: Content[] = [table(['Kosten', 'Vorschrift', 'Berechnung', 'Betrag in €'], rows, { bold, widths: ['*', 130, 120, 'auto'] }), small(`${assessmentKinds[input.kind].label}, ${assessmentLaw(matter.area, input.kind).law}. Stand ${formatDate(today())}.`)]
  return reportPdf(db, getClient(db, matter.clientId), { title: 'Kostenberechnung', subtitle: `Akte ${matter.number}, ${matter.title}${matter.courtRef ? `, Aktenzeichen ${matter.courtRef}` : ''}`, content: keep(content) })
}
const applicationPdf = (db: Db, matter: MatterRow, a: AssessmentView, name: string) =>
  renderLetter(db, { to: addressOf(db, matter, 'court'), subject: assessmentSubject(a.input), facts: [['Unser Zeichen', matter.number], ...(matter.courtRef ? [['Aktenzeichen', matter.courtRef] as [string, string]] : [])], body: `${textOf(db, matter, a)}\n\n\n${name}` })

const rowOf = (c: Ctx, id: number, level: 'read' | 'write' = 'write') => partOf<AssessmentRow>(c, 'legalAssessments', id, 'Dieser Antrag', level)

export const assessmentApi = {
  assessments: desk('read', { matterId: zId }, (c, i) => {
    const matter = matterOf(c, i.matterId, 'read')
    return readRows('Kostenfestsetzung', c.db.all<AssessmentRow>('SELECT * FROM legalAssessments WHERE matterId = ? ORDER BY id DESC', [i.matterId]), (r) => {
      const a = view(r)
      return { ...a, text: textOf(c.db, matter, a) }
    })
  }),
  saveAssessment: desk('write', { id: zId.optional(), ...zAssessment }, (c, { id, matterId, basis, ...i }) => {
    const matter = openMatter(c, matterId)
    const fee = partOf<FeeRow>(c, 'legalFees', i.feeId, 'Diese Berechnung')
    const source = sourceOf(fee)
    if (fee.matterId !== matter.id || !source) throw new AppError('Bitte eine Gebührenberechnung dieser Akte wählen.', 'feeId')
    const input: Stored = { ...i, source, vatRate: feeSettings(c.db).vatRate }
    const result = assess(input)
    if (!result.lines.length && !i.court.length) throw new AppError('In dieser Berechnung stehen keine Gebühren des gerichtlichen Verfahrens.', 'feeId')
    if (i.kind !== 'treasury' && !basis) throw new AppError('Bitte die Entscheidung angeben, auf der die Festsetzung beruht.', 'basis')
    const values = { matterId: matter.id, title: `${assessmentKinds[i.kind].label}, ${assessmentLaw(matter.area, i.kind).law}`, input: JSON.stringify(input), basis: JSON.stringify(basis) }
    if (id) {
      const row = rowOf(c, id)
      if (row.matterId !== matter.id) throw new AppError('Dieser Antrag gehört zu einer anderen Akte.')
      if (row.status !== 'draft') throw new AppError('Dieser Antrag ist schon gestellt.')
      c.db.update('legalAssessments', id, values)
      return { id }
    }
    return { id: c.db.insert('legalAssessments', { ...values, createdAt: new Date().toISOString(), createdBy: c.user.id }) }
  }),
  removeAssessment: desk('write', { id: zId }, (c, i) => {
    const row = rowOf(c, i.id)
    if (row.status !== 'draft') throw new AppError('Dieser Antrag ist gestellt und bleibt in der Akte.')
    c.db.remove('legalAssessments', row.id)
    return true
  }),
  /** Application and calculation go into the file; interest runs from the day the court received it. */
  fileAssessment: desk('write', { id: zId, filedOn: zDate }, async (c, i) => {
    const row = rowOf(c, i.id)
    if (row.status !== 'draft') throw new AppError('Dieser Antrag ist schon gestellt.')
    if (i.filedOn > today()) throw new AppError('Der Tag liegt in der Zukunft.', 'filedOn')
    const matter = openMatter(c, row.matterId)
    const a = view(row)
    const [application, calculation] = await Promise.all([applicationPdf(c.db, matter, a, c.user.name), calculationPdf(c.db, matter, a)])
    return c.db.tx(() => {
      const subject = assessmentSubject(a.input)
      const ids = [fileInto(c.db, matter, { name: `Kostenfestsetzung ${row.id} Antrag.pdf`, bytes: application, title: subject, userId: c.user.id }), fileInto(c.db, matter, { name: `Kostenfestsetzung ${row.id} Berechnung.pdf`, bytes: calculation, title: 'Kostenberechnung', userId: c.user.id })]
      c.db.update('legalAssessments', row.id, { status: 'filed', filedOn: i.filedOn })
      addNote(c.db, matter.id, 'sent', `${subject} über ${formatEuro(a.result.claim)}, eingegangen bei Gericht am ${formatDate(i.filedOn)}`, c.user.id)
      c.audit('file', 'legalAssessment', row.id, i)
      return { documentIds: ids }
    })
  }),
  /** The order of the court; from it a claim account with its own title and interest. */
  decideAssessment: desk('write', { id: zId, decidedOn: zDate, amount: zCents.nonnegative(), ref: z.string().trim().max(60).nullable() }, (c, i) => {
    const row = rowOf(c, i.id)
    if (row.status !== 'filed' || !row.filedOn) throw new AppError('Bitte zuerst eintragen, wann der Antrag bei Gericht eingegangen ist.')
    if (i.decidedOn < row.filedOn || i.decidedOn > today()) throw new AppError('Der Beschluss liegt nach dem Antrag und nicht in der Zukunft.', 'decidedOn')
    const matter = openMatter(c, row.matterId)
    const { kind } = view(row).input
    return c.db.tx(() => {
      const debtorId = kind === 'opponent' ? c.db.value<number>("SELECT id FROM legalParties WHERE matterId = ? AND role = 'opponent' ORDER BY id", [matter.id]) : null
      const ref = i.ref ?? matter.courtRef ?? undefined
      const claimId = kind !== 'opponent' || !i.amount ? null : addClaim(c.db, matter, {
        title: `Kosten aus Beschluss vom ${formatDate(i.decidedOn)}`, debtorId, reason: 'Festgesetzte Kosten des Verfahrens', limitation: 'titled', limitationFrom: i.decidedOn, titleKind: 'costOrder', titleDate: i.decidedOn, titleRef: ref, titleCourt: matter.court ?? undefined,
        entries: [{ date: row.filedOn!, kind: 'principal', text: 'Festgesetzte Kosten', amount: i.amount, interest: 'consumer', interestFrom: row.filedOn! }],
      }, c.user.id)
      c.db.update('legalAssessments', row.id, { status: 'decided', decidedOn: i.decidedOn, amount: i.amount, claimId })
      addNote(c.db, matter.id, 'received', `Festsetzung vom ${formatDate(i.decidedOn)} über ${formatEuro(i.amount)}`, c.user.id)
      c.audit('decide', 'legalAssessment', row.id, i)
      return { claimId }
    })
  }),
}

export const assessmentRoutes = {
  'GET /legal/matters/:id/assessments/:assessment/:part': async (c: RouteCtx) => {
    const matter = routeMatter(c)
    const row = c.db.one<AssessmentRow>('SELECT * FROM legalAssessments WHERE id = ? AND matterId = ?', [Number(c.params.assessment), matter.id])
    if (!row || !['antrag', 'berechnung'].includes(c.params.part ?? '')) throw new AppError('Diesen Antrag gibt es nicht.', undefined, 404)
    const a = view(row)
    const bytes = c.params.part === 'antrag' ? await applicationPdf(c.db, matter, a, c.user.name) : await calculationPdf(c.db, matter, a)
    return fileResponse(bytes, `Kostenfestsetzung ${matter.number.replace(/\W+/g, '-')} ${c.params.part}.pdf`, 'application/pdf', true)
  },
}
