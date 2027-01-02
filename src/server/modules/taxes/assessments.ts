import { z } from 'zod'
import { addMonths, formatDate, localDay, makeDate, today, year as yearOf } from '../../../core/dates.ts'
import { formatEuro, sum } from '../../../core/money.ts'
import { assessmentInterest, nextWorkday, objectionDeadline } from '../../../core/tax/deadlines.ts'
import { tariffTax } from '../../../core/tax/est.ts'
import { paperOf } from '../../../core/tax/notices/paper.ts'
import { readTradeData } from '../../../core/tax/notices/tradeData.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, client, type ClientCtx, zCents, zDate, zId } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { namesFor, readDoc, requireLink } from '../documents/access.ts'
import { getDocument } from '../files/service.ts'
import { requireStaff } from '../portal/service.ts'
import { placeOf, zDelivery } from '../practice/plan.ts'
import { finishDeadline, setDeadline } from '../practice/service.ts'
import { differences, type Line, linesFor } from './compare.ts'
import { estReader, isEstYear } from './est.ts'
import { figuresOf, type Outcome } from './figures.ts'
import { eventEffects } from './laterHints.ts'
import { backToSale } from './laterPrice.ts'
import { sendToOffice } from './letters.ts'
import { objectionDraft, suspensionDraft } from './letterTexts.ts'
import { contentOf } from './papersIn.ts'
import { matchAmounts, type ReadAssessment, readAssessmentText } from './readAssessment.ts'
import { giveTown, whichTown, zTown, zUnnamed } from './account.ts'
import { enterLines, zAccountLine } from './statement.ts'
import { type AssessmentKind, assessmentKinds, type AssessmentStatus } from './states.ts'
import { findReturn, logReturn, type ReturnRow } from './store.ts'
import { findTown, isTown, townOf } from './towns.ts'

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
  /** Trade tax: the town that sent it. Empty for the other taxes, and where nobody has said which town it is. */
  town: string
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
  town?: string
  townSure?: boolean
  /** Whether the assessment of the year without a town came from this one. */
  unnamed?: 'same' | 'other'
}

const nameOf = (row: Pick<AssessmentInput, 'kind' | 'year' | 'town'>) => [assessmentKinds[row.kind], row.town, row.year].filter(Boolean).join(' ')

/** The last assessment of a year that came from this town; '' for one nobody has named. */
const lastOf = (db: Db, clientId: number, kind: AssessmentKind, year: number, town: string) =>
  db.one<Pick<AssessmentRow, 'id' | 'date' | 'main'>>('SELECT id, date, main FROM taxAssessments WHERE clientId = ? AND kind = ? AND year = ? AND town = ? ORDER BY date DESC, id DESC LIMIT 1', [clientId, kind, year, town])

/** Who sent a trade tax notice, and which one it amends. One without a town may come from the same: with the same tax it is taken for it, otherwise somebody has to say so. */
function senderOf(db: Db, owner: Client, i: AssessmentInput, id: number | undefined): Pick<AssessmentRow, 'town' | 'amends'> {
  const { kind, year, amends } = i
  if (kind !== 'gewst') return { town: '', amends }
  const named = townOf(db, owner.id, i.town, i.townSure)
  const before = amends ? getAssessment(db, owner.id, amends) : null
  if (id || before || lastOf(db, owner.id, kind, year, named)) return { town: named || (before?.town ?? ''), amends }
  if (!named) {
    const others = db.all<{ town: string }>('SELECT DISTINCT town FROM taxAssessments WHERE clientId = ? AND kind = ? AND year = ?', [owner.id, kind, year]).map((a) => a.town)
    if (others.length) throw new AppError(whichTown(`Bescheid ${nameOf(i)}`, others), 'town')
  }
  const unnamed = named && i.unnamed !== 'other' ? lastOf(db, owner.id, kind, year, '') : null
  if (unnamed && !i.unnamed && unnamed.main !== i.main) throw new AppError(`Zu ${year} gibt es einen Gewerbesteuerbescheid ohne Gemeinde (vom ${formatDate(unnamed.date)} über ${formatEuro(unnamed.main)}). Bitte geben Sie an, ob er auch von ${named} kommt.`, 'unnamed')
  return { town: named, amends: unnamed?.id ?? null }
}

export function saveAssessment(db: Db, owner: Client, input: AssessmentInput, id: number | undefined, userId: number | null): number {
  const { townSure: _, unnamed: _u, ...i } = { ...input, ...senderOf(db, owner, input, id) }
  const place = placeOf(db, owner.id)
  const period = objectionDeadline(i.date, place, { delivery: i.delivery, received: i.received ?? undefined, missingInstruction: i.missingInstruction })
  if (i.documentId) getDocument(db, owner.id, i.documentId)
  const changed = i.amends ? getAssessment(db, owner.id, i.amends) : null
  if (changed && changed.kind !== i.kind) throw new AppError('Der geänderte Bescheid gehört zu einer anderen Steuer.', 'amends')
  if (changed && changed.town && changed.town !== i.town) throw new AppError('Der geänderte Bescheid kommt von einer anderen Gemeinde.', 'amends')
  // The ones before it that had no town are those of the same one.
  for (let a = changed; i.town && a && !a.town; a = a.amends ? getAssessment(db, owner.id, a.amends) : null) {
    db.update('taxAssessments', a.id, { town: i.town })
    giveTown(db, owner.id, db.all<{ id: number }>('SELECT id FROM taxDues WHERE assessmentId = ?', [a.id]).map((d) => d.id), i.town)
  }
  const { row: owned } = template(db, owner, i.kind, i.year)
  const values = { ...i, lines: JSON.stringify(i.lines), delivered: period.delivered, objectionEnd: period.end, returnId: owned?.id ?? null }
  if (id) {
    if (getAssessment(db, owner.id, id).status === 'decided') throw new AppError('Über diesen Bescheid ist schon entschieden.')
    db.update('taxAssessments', id, values)
  } else id = db.insert('taxAssessments', { ...values, clientId: owner.id, createdAt: new Date().toISOString(), createdBy: userId })

  const name = nameOf(i)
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
function enterDues(db: Db, owner: Client, id: number, i: AssessmentInput & { town: string }, delivered: string): void {
  const tax = taxOf[i.kind]
  if (!tax) return
  const before = i.amends ? getAssessment(db, owner.id, i.amends) : null
  // An amendment only asks for the difference to what was assessed before.
  const amount = i.main + i.soli + i.church - (before ? before.main + before.soli + before.church : i.credited)
  const due = nextWorkday(addMonths(delivered, 1), placeOf(db, owner.id))
  for (const [kind, value] of [['assessment', amount], ['interest', i.interest]] as const) {
    const known = db.one<{ id: number }>('SELECT id FROM taxDues WHERE assessmentId = ? AND kind = ?', [id, kind])
    if (known) db.update('taxDues', known.id, { main: value, due, year: i.year, tax, town: i.town })
    else if (value) db.insert('taxDues', { clientId: owner.id, tax, year: i.year, kind, due, main: value, town: i.town, assessmentId: id, createdAt: new Date().toISOString() })
  }
}

const townLine = (l: Line) => l.label.match(/^Gewerbesteuer (.+?) \(Hebesatz/)?.[1]
/** Our lines name the town, the notice does not have to. */
function withTown(lines: Line[], amounts: ReadAssessment['amounts'], text: string): ReadAssessment['amounts'] {
  const towns = lines.flatMap((l) => townLine(l) ?? [])
  const town = towns.length === 1 ? towns[0] : towns.find((t) => text.includes(t))
  const share = `Zerlegungsanteil ${town}`
  return amounts.map((a) => (a.label === 'Gewerbesteuer' ? { ...a, label: `Gewerbesteuer ${town}` } : a.label === 'Steuermessbetrag' && lines.some((l) => l.label === share) ? { ...a, label: share } : a))
}

function view(c: ClientCtx, row: AssessmentRow) {
  const { row: owned, outcome } = template(c.db, c.client, row.kind, row.year)
  const lines = readRow('Steuerbescheid', row, (r) => json<Line[]>(r.lines, []))
  const found = differences(lines, marginalRateOf(outcome, row.kind))
  // The return adds up all towns, a notice is about one.
  const towns = row.kind === 'gewst' ? lines.filter(townLine) : []
  const ours = !row.returnId ? null : towns.length > 1 ? (towns.find((l) => isTown(townLine(l)!, row.town || (c.client.city ?? '')))?.ours ?? null) : (outcome?.total ?? null)
  const total = row.main + row.soli + row.church
  const tax = taxOf[row.kind]
  // § 233a AO: interest runs on the tax itself, not on surcharge and church tax; a changed assessment only on the change (Abs. 5).
  const before = row.amends ? getAssessment(c.db, c.clientId, row.amends) : null
  const beside = outcome?.paidBeside ?? (total ? Math.round((row.credited * (row.soli + row.church)) / total) : 0)
  // What came of an event after the year has its own start (Abs. 2a); such years begin like a tax of that year.
  const events = row.kind === 'est' && owned && row.year >= backToSale ? eventEffects(estReader(c.db, c.client, row.year, owned), c.client, row.year, before, row) : []
  const difference = row.main - (before ? before.main : row.credited - beside)
  const runs = tax ? [{ arose: row.year, amount: difference - sum(events.map((x) => x.amount)) }, ...events].filter((x) => x.amount || !events.length).map((x) => assessmentInterest({ taxYear: x.arose, difference: x.amount, effective: row.delivered })) : []
  const expected = runs.length ? { amount: sum(runs.map((x) => x.interest)), months: runs[0]!.months, start: runs[0]!.start, split: runs.length > 1 } : null
  const taxable = lines.find((l) => l.key === 'Zu versteuerndes Einkommen')?.theirs
  const tariff = lines.find((l) => l.key === 'Tarifliche Einkommensteuer')?.theirs
  const special = lines.some((l) => l.key === 'Einkommensteuer nach besonderen Tarifvorschriften')
  /** The office's own arithmetic. */
  const arithmetic = row.kind === 'est' && isEstYear(row.year) && taxable !== undefined && tariff !== undefined && !special ? tariff - tariffTax(taxable, row.year, { splitting: outcome?.est?.joint }) : null
  const filedAt = c.db.value<string>('SELECT filedAt FROM taxReturns WHERE id = ?', [row.returnId])
  const document = row.documentId ? c.db.one<{ id: number; name: string; mime: string }>('SELECT id, name, mime FROM documents WHERE id = ? AND clientId = ?', [row.documentId, c.clientId]) : null
  return {
    ...row, lines, missingInstruction: Boolean(row.missingInstruction), reserved: Boolean(row.reserved), suspended: Boolean(row.suspended), name: nameOf(row),
    total, payable: total - row.credited, ours, differences: found, difference: ours === null || lossKind[row.kind] || row.kind === 'gewstm' || row.kind === 'fest' ? null : total - ours,
    expectedInterest: expected, arithmetic,
    /** §§ 169, 170 AO: four years after the year of filing, at most three years after the year in which the tax arose. */
    changeableUntil: makeDate((filedAt ? yearOf(localDay(filedAt)) : row.year + 3) + 4, 12, 31),
    document: document && { ...document, name: namesFor(c, c.clientId)(document.id, document.name) },
  }
}

const zLine = z.object({ key: z.string().max(200), label: z.string().max(300), law: z.string().max(200), ours: zCents.nullable(), theirs: zCents })
const nullable = (max: number) => z.string().trim().max(max).nullable()

export const assessmentApi = {
  assessments: client('steuern:read', {}, (c) =>
    readRows('Bescheid', c.db.all<AssessmentRow>('SELECT * FROM taxAssessments WHERE clientId = ? ORDER BY year DESC, date DESC, id DESC', [c.clientId]), (row) => {
      const { lines: _, ...v } = view(c, row)
      return v
    }),
  ),
  assessment: client('steuern:read', { id: zId }, (c, i) => {
    const row = getAssessment(c.db, c.clientId, i.id)
    return { ...view(c, row), history: c.db.all<Pick<AssessmentRow, 'id' | 'date' | 'main' | 'soli' | 'church' | 'basis' | 'status'>>('SELECT id, date, main, soli, church, basis, status FROM taxAssessments WHERE clientId = ? AND kind = ? AND year = ? AND town = ? ORDER BY date, id', [c.clientId, row.kind, row.year, row.town]) }
  }),
  /** The table to fill for a new assessment: everything as declared, only what differs has to be typed. */
  assessmentTemplate: client('steuern:read', { kind: zAssessmentKind, year: z.number().int().min(2015).max(2100), town: zTown.town }, (c, i) => {
    const { row, outcome, lines } = template(c.db, c.client, i.kind, i.year)
    const est = outcome?.headline
    const amount = (label: string) => est?.find((h) => h.label === label)?.amount ?? 0
    const town = i.kind === 'gewst' ? findTown(c.db, c.clientId, i.town).town : ''
    const last = lastOf(c.db, c.clientId, i.kind, i.year, town)
    return {
      returnId: row?.id ?? null, status: row?.status ?? null, lines, last,
      /** One without a town that may have come from this one. */
      unnamed: town && !last ? lastOf(c.db, c.clientId, i.kind, i.year, '') : null,
      main: i.kind === 'est' ? amount('Einkommensteuer') : i.kind === 'kst' ? amount('Körperschaftsteuer') : i.kind === 'gewst' ? amount('Gewerbesteuer') : i.kind === 'gewstm' ? amount('Steuermessbetrag') : 0,
      soli: i.kind === 'est' || i.kind === 'kst' ? amount('Solidaritätszuschlag') : 0, church: i.kind === 'est' ? amount('Kirchensteuer') : 0, credited: taxOf[i.kind] ? amount('Schon gezahlt') : 0,
    }
  }),
  /** Reads a stored assessment and puts what it finds into the comparison. `year`: another year of the same notice. */
  readAssessment: client('steuern:write', { documentId: zId, year: z.number().int().optional() }, async (c, i) => {
    requireStaff(c.user)
    const { text, data, ags } = await contentOf(c.db, readDoc(c, i.documentId))
    const paper = paperOf(text)
    const found = readAssessmentText(text, { trade: data ? readTradeData(data) : undefined, year: i.year })
    const { town } = findTown(c.db, c.clientId, found.town, found.kind === 'gewst' ? ags : null)
    const read = { ...found, town, account: found.account.map((l) => ({ ...l, town })) }
    const nothing = { read, paper, lines: [] as Line[], found: 0, mismatch: null }
    if (!read.kind || !read.year || (paper !== null && paper !== 'assessment')) return nothing
    const { lines } = template(c.db, c.client, read.kind, read.year)
    // What counts is the paper itself, so the figures inside a digital notice are checked against it.
    const printed = data && readAssessmentText(text, { year: read.year })
    const mismatch = printed && printed.year === read.year && printed.main !== null && read.main !== null && printed.main !== read.main ? { printed: printed.main, data: read.main } : null
    return { read, paper, mismatch, ...matchAmounts(lines, read.kind === 'gewst' ? withTown(lines, read.amounts, text) : read.amounts) }
  }),
  saveAssessment: client(
    'steuern:write',
    {
      id: zId.optional(), kind: zAssessmentKind, year: z.number().int().min(2015).max(2100), date: zDate, delivery: zDelivery.default('post'), received: zDate.nullable().default(null), missingInstruction: z.boolean().default(false), lines: z.array(zLine).max(200),
      main: zCents.default(0), soli: zCents.default(0), church: zCents.default(0), credited: zCents.default(0), interest: zCents.default(0), provisional: nullable(2000).default(null), reserved: z.boolean().default(false), basis: nullable(200).default(null), amends: zId.nullable().default(null), documentId: zId.nullable().default(null), note: nullable(4000).default(null), ...zTown, unnamed: zUnnamed,
      /** Prepayments and surcharges the notice fixes as well. */
      account: z.array(zAccountLine).max(40).default([]),
    },
    (c, { id, account, ...i }) => {
      requireStaff(c.user)
      if (i.date > today()) throw new AppError('Das Datum des Bescheids liegt in der Zukunft.', 'date')
      requireLink(c, c.clientId, i.documentId, id ? getAssessment(c.db, c.clientId, id).documentId : null)
      const saved = c.db.tx(() => {
        enterLines(c.db, c.client, account, { source: `Bescheid vom ${formatDate(i.date)}`, userId: c.user.id })
        return saveAssessment(c.db, c.client, i, id, c.user.id)
      })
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
    setDeadline(c.db, { clientId: c.clientId, kind: 'court', title: `Klage gegen Einspruchsentscheidung ${nameOf(row)}`, due: period.end, strict: true, ref: `${objectionRef(row)}:court` })
    c.audit('decide', 'taxAssessment', row.id, i)
    return true
  }),
}
