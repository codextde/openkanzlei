import { z } from 'zod'
import { addMonths, formatDate, makeDate, today, year as yearOf } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import { assessmentInterest, nextWorkday, objectionDeadline } from '../../../core/tax/deadlines.ts'
import { tariffTax } from '../../../core/tax/est.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, client, type ClientCtx, zCents, zDate, zId } from '../../module.ts'
import { extract } from '../documents/read/extract.ts'
import { layout } from '../documents/read/layout.ts'
import { type DocumentRow, getDocument, readDocument } from '../files/service.ts'
import { requireStaff } from '../portal/service.ts'
import { placeOf, zDelivery } from '../practice/plan.ts'
import { finishDeadline, setDeadline } from '../practice/service.ts'
import { differences, type Line, linesFor } from './compare.ts'
import { isEstYear } from './est.ts'
import { figuresOf, type Outcome } from './figures.ts'
import { sendToOffice } from './letters.ts'
import { objectionDraft, suspensionDraft } from './letterTexts.ts'
import { matchAmounts, readAssessmentText } from './readAssessment.ts'
import { type AssessmentKind, assessmentKinds, type AssessmentStatus } from './states.ts'
import { findReturn, logReturn, type ReturnRow } from './store.ts'

export interface AssessmentRow {
  id: number
  clientId: number
  returnId: number | null
  kind: AssessmentKind
  year: number
  date: string
  delivery: 'post' | 'electronic' | 'abroad' | 'served'
  received: string | null
  missingInstruction: number
  /** Day it counts as delivered (§ 122 AO). */
  delivered: string
  objectionEnd: string
  status: AssessmentStatus
  lines: string
  main: number
  soli: number
  church: number
  credited: number
  interest: number
  /** What the office left open under § 165 AO. */
  provisional: string | null
  /** § 164 AO. */
  reserved: number
  /** Legal basis of an amendment. */
  basis: string | null
  amends: number | null
  documentId: number | null
  note: string | null
  objectionAt: string | null
  suspended: number
  decidedAt: string | null
  outcome: string | null
  createdAt: string
  createdBy: number | null
}
const zAssessmentKind = z.enum(Object.keys(assessmentKinds) as [AssessmentKind])
const returnKind: Record<AssessmentKind, ReturnRow['kind']> = { est: 'est', kst: 'kst', gewstm: 'gewst', gewst: 'gewst', fest: 'fest', vest: 'est', vkst: 'kst', vgewst: 'gewst' }
const lossKind: Partial<Record<AssessmentKind, 'est' | 'kst' | 'gewst'>> = { vest: 'est', vkst: 'kst', vgewst: 'gewst' }
/** Assessments that ask for money. */
const taxOf: Partial<Record<AssessmentKind, 'est' | 'kst' | 'gewst'>> = { est: 'est', kst: 'kst', gewst: 'gewst' }
const objectionRef = (row: Pick<AssessmentRow, 'id' | 'clientId'>) => `assessment:${row.clientId}:${row.id}`

export function getAssessment(db: Db, clientId: number, id: number): AssessmentRow {
  const row = db.one<AssessmentRow>('SELECT * FROM taxAssessments WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diesen Bescheid gibt es nicht.', undefined, 404)
  return row
}
export const marginalRateOf = (outcome: Outcome | null, kind: AssessmentKind): number => (outcome?.est ? outcome.est.marginalRate : kind === 'kst' ? 0.15825 : kind === 'gewstm' ? 0.035 : 0)

/** Figures of our return for the kind of assessment, as a table to fill. */
function template(db: Db, owner: Client, kind: AssessmentKind, year: number): { row: ReturnRow | null; outcome: Outcome | null; lines: Line[] } {
  const row = findReturn(db, owner.id, year, returnKind[kind])
  const outcome = row && figuresOf(db, owner, row).outcome
  if (lossKind[kind]) return { row, outcome, lines: [{ key: 'Verlustvortrag', label: 'Verbleibender Verlustvortrag', law: '§ 10d Abs. 4 EStG', ours: outcome?.lossForward ?? null, theirs: outcome?.lossForward ?? 0 }] }
  return { row, outcome, lines: outcome ? linesFor(kind, outcome.steps) : [] }
}

export interface AssessmentInput {
  kind: AssessmentKind
  year: number
  date: string
  delivery: AssessmentRow['delivery']
  received: string | null
  missingInstruction: boolean
  lines: Line[]
  main: number
  soli: number
  church: number
  credited: number
  interest: number
  provisional: string | null
  reserved: boolean
  basis: string | null
  amends: number | null
  documentId: number | null
  note: string | null
}

export function saveAssessment(db: Db, owner: Client, i: AssessmentInput, id: number | undefined, userId: number | null): number {
  const place = placeOf(db, owner.id)
  const period = objectionDeadline(i.date, place, { delivery: i.delivery, received: i.received ?? undefined, missingInstruction: i.missingInstruction })
  if (i.documentId) getDocument(db, owner.id, i.documentId)
  if (i.amends && getAssessment(db, owner.id, i.amends).kind !== i.kind) throw new AppError('Der geänderte Bescheid gehört zu einer anderen Steuer.', 'amends')
  const { row: owned } = template(db, owner, i.kind, i.year)
  const values = { ...i, lines: JSON.stringify(i.lines), delivered: period.delivered, objectionEnd: period.end, returnId: owned?.id ?? null }
  if (id) {
    if (getAssessment(db, owner.id, id).status === 'decided') throw new AppError('Über diesen Bescheid ist schon entschieden.')
    db.update('taxAssessments', id, values)
  } else id = db.insert('taxAssessments', { ...values, clientId: owner.id, createdAt: new Date().toISOString(), createdBy: userId })

  const name = `${assessmentKinds[i.kind]} ${i.year}`
  setDeadline(db, { clientId: owner.id, kind: 'objection', title: `Einspruch gegen Bescheid ${name}`, due: period.end, strict: true, ref: objectionRef({ id, clientId: owner.id }) })
  // An amended assessment takes the place of the one before.
  if (i.amends) {
    db.run("UPDATE taxAssessments SET status = 'decided', decidedAt = ?, outcome = ? WHERE id = ? AND status IN ('objection','open')", [i.date, `Geändert durch Bescheid vom ${formatDate(i.date)}`, i.amends])
    finishDeadline(db, objectionRef({ id: i.amends, clientId: owner.id }), userId)
  }
  enterDues(db, owner, id, i, period.delivered)
  const loss = lossKind[i.kind]
  if (loss) db.run('INSERT INTO taxLosses (clientId, kind, year, amount, assessed) VALUES (?, ?, ?, ?, 1) ON CONFLICT DO UPDATE SET amount = excluded.amount, assessed = 1', [owner.id, loss, i.year, i.lines[0]?.theirs ?? 0])
  if (owned?.status === 'filed') {
    db.update('taxReturns', owned.id, { status: 'assessed' })
    logReturn(db, owned.id, 'assessed', userId, `Bescheid vom ${formatDate(i.date)}`)
  }
  return id
}

/** What the assessment asks for goes to the tax account: one month to pay (§ 36 Abs. 4 EStG, § 20 Abs. 2 GewStG). */
function enterDues(db: Db, owner: Client, id: number, i: AssessmentInput, delivered: string): void {
  const tax = taxOf[i.kind]
  if (!tax) return
  const before = i.amends ? getAssessment(db, owner.id, i.amends) : null
  // An amendment only asks for the difference to what was assessed before.
  const amount = i.main + i.soli + i.church - (before ? before.main + before.soli + before.church : i.credited)
  const due = nextWorkday(addMonths(delivered, 1), placeOf(db, owner.id))
  for (const [kind, value] of [['assessment', amount], ['interest', i.interest]] as const) {
    const known = db.one<{ id: number }>('SELECT id FROM taxDues WHERE assessmentId = ? AND kind = ?', [id, kind])
    if (known) db.update('taxDues', known.id, { main: value, due, year: i.year, tax })
    else if (value) db.insert('taxDues', { clientId: owner.id, tax, year: i.year, kind, due, main: value, assessmentId: id, createdAt: new Date().toISOString() })
  }
}

async function textOf(db: Db, doc: DocumentRow): Promise<string> {
  if (doc.text) return doc.text
  const { pages } = await extract(readDocument(db, doc), doc.mime)
  return layout(pages).rows.map((r) => r.text).join('\n')
}

function view(c: ClientCtx, row: AssessmentRow) {
  const { outcome } = template(c.db, c.client, row.kind, row.year)
  const lines = json<Line[]>(row.lines, [])
  const found = differences(lines, marginalRateOf(outcome, row.kind))
  const ours = row.returnId ? (outcome?.total ?? null) : null
  const total = row.main + row.soli + row.church
  const tax = taxOf[row.kind]
  // § 233a AO: interest runs on the tax itself, not on surcharge and church tax; a changed assessment only on the change (Abs. 5).
  const before = row.amends ? getAssessment(c.db, c.clientId, row.amends) : null
  const beside = outcome?.paidBeside ?? (total ? Math.round((row.credited * (row.soli + row.church)) / total) : 0)
  const expected = tax ? assessmentInterest({ taxYear: row.year, difference: row.main - (before ? before.main : row.credited - beside), effective: row.delivered }) : null
  const taxable = lines.find((l) => l.key === 'Zu versteuerndes Einkommen')?.theirs
  const tariff = lines.find((l) => l.key === 'Tarifliche Einkommensteuer')?.theirs
  const special = lines.some((l) => l.key === 'Einkommensteuer nach besonderen Tarifvorschriften')
  /** The office's own arithmetic. */
  const arithmetic = row.kind === 'est' && isEstYear(row.year) && taxable !== undefined && tariff !== undefined && !special ? tariff - tariffTax(taxable, row.year, { splitting: outcome?.est?.joint }) : null
  const filedAt = c.db.value<string>('SELECT filedAt FROM taxReturns WHERE id = ?', [row.returnId])
  return {
    ...row, lines, missingInstruction: Boolean(row.missingInstruction), reserved: Boolean(row.reserved), suspended: Boolean(row.suspended), name: `${assessmentKinds[row.kind]} ${row.year}`,
    total, payable: total - row.credited, ours, differences: found, difference: ours === null || lossKind[row.kind] || row.kind === 'gewstm' || row.kind === 'fest' ? null : total - ours,
    expectedInterest: expected && { amount: expected.interest, months: expected.months, start: expected.start }, arithmetic,
    /** §§ 169, 170 AO: four years after the year of filing, at most three years after the year in which the tax arose. */
    changeableUntil: makeDate((filedAt ? yearOf(filedAt.slice(0, 10)) : row.year + 3) + 4, 12, 31),
    document: row.documentId ? c.db.one<{ id: number; name: string; mime: string }>('SELECT id, name, mime FROM documents WHERE id = ? AND clientId = ?', [row.documentId, c.clientId]) : null,
  }
}

const zLine = z.object({ key: z.string().max(200), label: z.string().max(300), law: z.string().max(200), ours: zCents.nullable(), theirs: zCents })
const nullable = (max: number) => z.string().trim().max(max).nullable()

export const assessmentApi = {
  assessments: client('steuern:read', {}, (c) =>
    c.db.all<AssessmentRow>('SELECT * FROM taxAssessments WHERE clientId = ? ORDER BY year DESC, date DESC, id DESC', [c.clientId]).map((row) => {
      const { lines: _, ...v } = view(c, row)
      return v
    }),
  ),
  assessment: client('steuern:read', { id: zId }, (c, i) => {
    const row = getAssessment(c.db, c.clientId, i.id)
    return { ...view(c, row), history: c.db.all<Pick<AssessmentRow, 'id' | 'date' | 'main' | 'soli' | 'church' | 'basis' | 'status'>>('SELECT id, date, main, soli, church, basis, status FROM taxAssessments WHERE clientId = ? AND kind = ? AND year = ? ORDER BY date, id', [c.clientId, row.kind, row.year]) }
  }),
  /** The table to fill for a new assessment: everything as declared, only what differs has to be typed. */
  assessmentTemplate: client('steuern:read', { kind: zAssessmentKind, year: z.number().int().min(2015).max(2100) }, (c, i) => {
    const { row, outcome, lines } = template(c.db, c.client, i.kind, i.year)
    const est = outcome?.headline
    const amount = (label: string) => est?.find((h) => h.label === label)?.amount ?? 0
    const last = c.db.one<{ id: number; date: string }>("SELECT id, date FROM taxAssessments WHERE clientId = ? AND kind = ? AND year = ? ORDER BY date DESC, id DESC LIMIT 1", [c.clientId, i.kind, i.year])
    return {
      returnId: row?.id ?? null, status: row?.status ?? null, lines, last,
      main: i.kind === 'est' ? amount('Einkommensteuer') : i.kind === 'kst' ? amount('Körperschaftsteuer') : i.kind === 'gewst' ? amount('Gewerbesteuer') : i.kind === 'gewstm' ? amount('Steuermessbetrag') : 0,
      soli: i.kind === 'est' || i.kind === 'kst' ? amount('Solidaritätszuschlag') : 0, church: i.kind === 'est' ? amount('Kirchensteuer') : 0, credited: taxOf[i.kind] ? amount('Schon gezahlt') : 0,
    }
  }),
  /** Reads a stored assessment and puts what it finds into the comparison. */
  readAssessment: client('steuern:write', { documentId: zId }, async (c, i) => {
    const doc = getDocument(c.db, c.clientId, i.documentId)
    const text = await textOf(c.db, doc)
    if (text.trim().length < 40) throw new AppError('In diesem Dokument ist kein lesbarer Text. Bitte die Werte von Hand eintragen.')
    const read = readAssessmentText(text)
    if (!read.kind || !read.year) return { read, lines: [] as Line[], found: 0 }
    return { read, ...matchAmounts(template(c.db, c.client, read.kind, read.year).lines, read.amounts) }
  }),
  saveAssessment: client(
    'steuern:write',
    {
      id: zId.optional(), kind: zAssessmentKind, year: z.number().int().min(2015).max(2100), date: zDate, delivery: zDelivery.default('post'), received: zDate.nullable().default(null), missingInstruction: z.boolean().default(false), lines: z.array(zLine).max(200),
      main: zCents.default(0), soli: zCents.default(0), church: zCents.default(0), credited: zCents.default(0), interest: zCents.default(0), provisional: nullable(2000).default(null), reserved: z.boolean().default(false), basis: nullable(200).default(null), amends: zId.nullable().default(null), documentId: zId.nullable().default(null), note: nullable(4000).default(null),
    },
    (c, { id, ...i }) => {
      requireStaff(c.user)
      if (i.date > today()) throw new AppError('Das Datum des Bescheids liegt in der Zukunft.', 'date')
      const saved = saveAssessment(c.db, c.client, i, id, c.user.id)
      c.audit(id ? 'update' : 'create', 'taxAssessment', saved, i)
      return { id: saved }
    },
  ),
  /** Checked and in order: the deadline is ticked off, the client can be told. */
  acceptAssessment: client('steuern:write', { id: zId, note: nullable(1000) }, (c, i) => {
    requireStaff(c.user)
    const row = getAssessment(c.db, c.clientId, i.id)
    if (row.status !== 'open') throw new AppError('Dieser Bescheid ist schon bearbeitet.')
    c.db.update('taxAssessments', row.id, { status: 'accepted', note: i.note ?? row.note })
    finishDeadline(c.db, objectionRef(row), c.user.id)
    c.audit('accept', 'taxAssessment', row.id)
    return true
  }),
  reopenAssessment: client('steuern:write', { id: zId }, (c, i) => {
    requireStaff(c.user)
    const row = getAssessment(c.db, c.clientId, i.id)
    if (row.status !== 'accepted') throw new AppError('Nur ein geprüfter Bescheid lässt sich wieder öffnen.')
    c.db.update('taxAssessments', row.id, { status: 'open' })
    c.audit('reopen', 'taxAssessment', row.id)
    return true
  }),
  letterDraft: client('steuern:read', { id: zId, kind: z.enum(['objection', 'suspension']) }, (c, i) => {
    const row = view(c, getAssessment(c.db, c.clientId, i.id))
    const points = row.differences.filter((d) => !d.favour)
    const disputed = Math.max(0, sum(points.map((d) => d.effect)))
    const facts = { client: c.client, name: row.name, date: row.date, points, amount: row.difference !== null && row.difference > 0 ? row.difference : disputed }
    return i.kind === 'objection' ? objectionDraft(facts) : suspensionDraft(facts)
  }),
  /** Sends the letter to the post book as a PDF; an objection stops the deadline. */
  createLetter: client('steuern:write', { id: zId, kind: z.enum(['objection', 'suspension']), subject: z.string().trim().min(3).max(300), body: z.string().trim().min(20, 'Der Brief ist leer.').max(12_000), channel: z.enum(['post', 'fax', 'besst', 'elster', 'hand']) }, async (c, i) => {
    requireStaff(c.user)
    const row = getAssessment(c.db, c.clientId, i.id)
    if (i.kind === 'objection' && today() > row.objectionEnd) throw new AppError(`Die Einspruchsfrist ist am ${formatDate(row.objectionEnd)} abgelaufen. Möglich ist nur noch ein Antrag auf Wiedereinsetzung oder auf Änderung.`)
    const documentId = await sendToOffice(c.db, c.client, i, c.user)
    c.db.tx(() => {
      if (i.kind === 'objection') {
        c.db.update('taxAssessments', row.id, { status: 'objection', objectionAt: today() })
        finishDeadline(c.db, objectionRef(row), c.user.id)
      } else {
        c.db.update('taxAssessments', row.id, { suspended: 1 })
        c.db.run('UPDATE taxDues SET suspended = 1 WHERE assessmentId = ?', [row.id])
      }
      if (row.returnId) logReturn(c.db, row.returnId, i.kind, c.user.id, i.subject.split('\n')[0]!)
      c.audit(i.kind, 'taxAssessment', row.id, { documentId, channel: i.channel })
    })
    return { documentId }
  }),
  decideObjection: client('steuern:write', { id: zId, date: zDate, outcome: z.string().trim().min(3, 'Bitte das Ergebnis nennen').max(500) }, (c, i) => {
    requireStaff(c.user)
    const row = getAssessment(c.db, c.clientId, i.id)
    if (row.status !== 'objection') throw new AppError('Zu diesem Bescheid läuft kein Einspruch.')
    c.db.update('taxAssessments', row.id, { status: 'decided', decidedAt: i.date, outcome: i.outcome })
    c.db.run('UPDATE taxDues SET suspended = 0 WHERE assessmentId = ?', [row.id])
    // One month to sue after the decision (§ 47 Abs. 1 FGO).
    const period = objectionDeadline(i.date, placeOf(c.db, c.clientId))
    setDeadline(c.db, { clientId: c.clientId, kind: 'court', title: `Klage gegen Einspruchsentscheidung ${assessmentKinds[row.kind]} ${row.year}`, due: period.end, strict: true, ref: `${objectionRef(row)}:court` })
    c.audit('decide', 'taxAssessment', row.id, i)
    return true
  }),
}
