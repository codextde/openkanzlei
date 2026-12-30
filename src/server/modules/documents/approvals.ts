import { today } from '../../../core/dates.ts'
import { type Cents, formatEuro } from '../../../core/money.ts'
import { allowed, loadUser, writeAudit } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, type User } from '../../module.ts'
import { clientSetting } from '../clients/index.ts'
import { notify, tell } from '../portal/service.ts'
import { mayRead } from './access.ts'
import { dataOf, type Doc, unsure } from './store.ts'
import { type Seat, seatOf } from './substitutes.ts'

export interface ApprovalRule {
  name: string
  /** Applies from this gross amount. */
  from: Cents
  /** 2: four eyes, two different people. */
  needed: 1 | 2
  people: number[]
}
export interface DocumentSettings {
  active: boolean
  /** No booking before the release. */
  required: boolean
  /** Starts by itself once a document was read without doubt. */
  auto: boolean
  steps: ApprovalRule[]
}
export const settingsOf = (client: Client): DocumentSettings => clientSetting<DocumentSettings>(client, 'documents', { active: false, required: true, auto: false, steps: [] })

const rulesFor = (settings: DocumentSettings, amount: Cents) => settings.steps.filter((s) => Math.abs(amount) >= s.from)
export const needsApproval = (client: Client, doc: Pick<Doc, 'kind' | 'amount'>): boolean => {
  const settings = settingsOf(client)
  return settings.active && doc.kind === 'invoice_in' && rulesFor(settings, doc.amount ?? 0).length > 0
}

/** Why a document may not be booked yet. */
export function bookingBlock(client: Client, doc: Doc): string | null {
  if (doc.status === 'approval') return 'Dieser Beleg wartet noch auf die Freigabe.'
  if (doc.status === 'rejected') return 'Die Freigabe wurde abgelehnt. Bitte klären und erneut vorlegen.'
  return settingsOf(client).required && doc.status !== 'approved' && needsApproval(client, doc) ? 'Dieser Beleg braucht erst eine Freigabe.' : null
}

export interface Step {
  id: number
  documentId: number
  round: number
  position: number
  name: string
  needed: number
  people: string
  status: 'waiting' | 'open' | 'approved' | 'rejected' | 'withdrawn'
  openedAt: string | null
  finishedAt: string | null
}
const label = (doc: Pick<Doc, 'partnerName' | 'name' | 'amount'>) => `${doc.partnerName ?? doc.name}${doc.amount ? `, ${formatEuro(doc.amount)}` : ''}`
const page = (clientId: number, id: number) => `/m/${clientId}/rechnungsfreigabe?beleg=${id}`

export function startApproval(db: Db, client: Client, doc: Doc, userId: number | null): void {
  const settings = settingsOf(client)
  if (!settings.active) throw new AppError('Für diesen Mandanten ist keine Freigabe eingerichtet.')
  if (doc.kind !== 'invoice_in') throw new AppError('Freigaben gibt es für Eingangsrechnungen.')
  if (!['new', 'checked', 'rejected'].includes(doc.status)) throw new AppError(doc.status === 'approval' ? 'Dieser Beleg ist schon in der Freigabe.' : 'Dieser Beleg ist schon freigegeben oder gebucht.')
  if (!doc.amount) throw new AppError('Der Betrag des Belegs fehlt.', 'amount')
  const rules = rulesFor(settings, doc.amount)
  if (rules.length === 0) throw new AppError(`Für ${formatEuro(doc.amount)} ist keine Freigabe nötig.`)
  const round = (db.value<number>('SELECT MAX(round) FROM approvalSteps WHERE documentId = ?', [doc.id]) ?? 0) + 1
  rules.forEach((rule, position) => {
    const people = rule.people.filter((id) => mayRead(db, id, doc))
    if (people.length < rule.needed) throw new AppError(`Für „${rule.name}“ sind zu wenige Personen hinterlegt.`)
    db.insert('approvalSteps', { clientId: client.id, documentId: doc.id, round, position, name: rule.name, needed: rule.needed, people: JSON.stringify(people) })
  })
  db.update('documents', doc.id, { status: 'approval' })
  writeAudit(db, userId, client.id, 'approvalStart', 'document', doc.id, { round, rules })
  openNext(db, client.id, doc)
}

export const mayVote = (db: Db, userId: number, clientId: number): boolean => {
  const user = loadUser(db, userId)
  return user !== null && user.kind !== 'employee' && allowed(db, user, 'belege:read', clientId)
}

function openNext(db: Db, clientId: number, doc: Doc): boolean {
  const next = db.one<Step>("SELECT * FROM approvalSteps WHERE documentId = ? AND status = 'waiting' ORDER BY round DESC, position LIMIT 1", [doc.id])
  if (!next) return false
  db.update('approvalSteps', next.id, { status: 'open', openedAt: new Date().toISOString() })
  tell(db, json<number[]>(next.people, []), { clientId, title: `Rechnung freigeben: ${label(doc)}`, href: page(clientId, doc.id) }, (id) => mayRead(db, id, doc))
  return true
}

export const openStep = (db: Db, documentId: number): Step | null => db.one<Step>("SELECT * FROM approvalSteps WHERE documentId = ? AND status = 'open'", [documentId])
const votesOf = (db: Db, stepId: number) => db.all<Seat>('SELECT userId, forUserId FROM approvalVotes WHERE stepId = ?', [stepId])
/** The seat somebody decides for: their own, or the one of a person they stand in for. */
const seatIn = (db: Db, step: Step | null, userId: number): Seat | null => step && seatOf(db, json<number[]>(step.people, []), votesOf(db, step.id), userId)
export const mayDecide = (db: Db, step: Step | null, userId: number): boolean => seatIn(db, step, userId) !== null

export function vote(db: Db, client: Client, doc: Doc, user: User, yes: boolean, comment: string | null): void {
  const step = openStep(db, doc.id)
  if (!step) throw new AppError('Dieser Beleg wartet nicht auf eine Freigabe.')
  const seat = seatIn(db, step, user.id)
  if (!seat) throw new AppError(votesOf(db, step.id).some((v) => v.userId === user.id) ? 'Sie haben schon entschieden. Hier braucht es eine zweite Person.' : 'Für diese Stufe sind andere Personen zuständig.', undefined, 403)
  if (!yes && !comment?.trim()) throw new AppError('Bitte kurz begründen, warum Sie ablehnen.', 'comment')
  const now = new Date().toISOString()
  db.insert('approvalVotes', { stepId: step.id, ...seat, vote: yes ? 'yes' : 'no', comment: comment?.trim() || null, at: now })
  writeAudit(db, user.id, client.id, yes ? 'approve' : 'reject', 'document', doc.id, { step: step.name, comment, sha: doc.sha, amount: doc.amount, for: seat.forUserId })
  if (!yes) {
    db.update('approvalSteps', step.id, { status: 'rejected', finishedAt: now })
    db.run("UPDATE approvalSteps SET status = 'withdrawn' WHERE documentId = ? AND status = 'waiting'", [doc.id])
    db.update('documents', doc.id, { status: 'rejected' })
    notify(db, { clientId: client.id, permission: 'belege:write', title: `Freigabe abgelehnt: ${label(doc)}`, text: comment ?? undefined, href: page(client.id, doc.id), except: user.id })
    return
  }
  if ((db.value<number>("SELECT COUNT(*) FROM approvalVotes WHERE stepId = ? AND vote = 'yes'", [step.id]) ?? 0) < step.needed) return
  db.update('approvalSteps', step.id, { status: 'approved', finishedAt: now })
  if (openNext(db, client.id, doc)) return
  db.update('documents', doc.id, { status: 'approved' })
  notify(db, { clientId: client.id, to: 'firm', permission: 'belege:write', title: `Freigegeben: ${label(doc)}`, href: `/m/${client.id}/belege/${doc.id}`, except: user.id })
}

export function withdraw(db: Db, clientId: number, doc: Doc, userId: number | null): void {
  if (!['approval', 'approved', 'rejected'].includes(doc.status)) throw new AppError('Dieser Beleg ist nicht in der Freigabe.')
  db.run("UPDATE approvalSteps SET status = 'withdrawn' WHERE documentId = ? AND status IN ('waiting','open')", [doc.id])
  db.update('documents', doc.id, { status: 'checked' })
  writeAudit(db, userId, clientId, 'approvalWithdraw', 'document', doc.id)
}

export function autoApproval(db: Db, client: Client, documentId: number): void {
  const doc = db.one<Doc>('SELECT * FROM documents WHERE id = ?', [documentId])!
  const { reading } = dataOf(doc)
  if (!settingsOf(client).auto || doc.status !== 'new' || doc.duplicateOf || !reading || unsure(reading).length > 0 || !needsApproval(client, doc)) return
  try {
    startApproval(db, client, doc, null)
  } catch (error) {
    // Missing people are shown in the settings; the document simply stays in the inbox.
    if (!(error instanceof AppError)) throw error
  }
}

/** Once a day: people get a line for what waits longer than three days. */
export function remind(db: Db): void {
  const limit = new Date(Date.now() - 3 * 86_400_000).toISOString()
  for (const step of db.all<Step & { clientId: number }>("SELECT s.* FROM approvalSteps s JOIN documents d ON d.id = s.documentId WHERE s.status = 'open' AND d.deletedAt IS NULL AND COALESCE(s.remindedAt, s.openedAt) < ?", [limit])) {
    const doc = db.one<Doc>('SELECT * FROM documents WHERE id = ?', [step.documentId])!
    const taken = new Set(votesOf(db, step.id).map((v) => v.forUserId ?? v.userId))
    const missing = json<number[]>(step.people, []).filter((id) => !taken.has(id))
    tell(db, missing, { clientId: step.clientId, title: `Erinnerung, Rechnung freigeben: ${label(doc)}`, text: doc.dueDate && doc.dueDate < today() ? 'Die Rechnung ist schon fällig.' : undefined, href: page(step.clientId, doc.id) }, (id) => mayRead(db, id, doc))
    db.update('approvalSteps', step.id, { remindedAt: new Date().toISOString() })
  }
}

export const mineOf = (seat: Seat | null, names: Map<number, string>): StepView['mine'] => seat && { for: seat.forUserId === null ? null : (names.get(seat.forUserId) ?? null) }
export interface StepView extends Omit<Step, 'people'> {
  people: { id: number; name: string }[]
  votes: { userId: number; name: string; forUserId: number | null; forName: string | null; vote: 'yes' | 'no'; comment: string | null; at: string }[]
  /** The person who looks may decide now; `for` names whom they stand in for. */
  mine: { for: string | null } | null
}
export function stepsOf(db: Db, documentId: number, userId: number): StepView[] {
  const names = new Map(db.all<{ id: number; name: string }>('SELECT id, name FROM users').map((u) => [u.id, u.name]))
  return db.all<Step>('SELECT * FROM approvalSteps WHERE documentId = ? ORDER BY round DESC, position', [documentId]).map(({ people, ...s }) => ({
    ...s, mine: s.status === 'open' ? mineOf(seatIn(db, { ...s, people }, userId), names) : null,
    people: json<number[]>(people, []).map((id) => ({ id, name: names.get(id) ?? 'Unbekannt' })),
    votes: db.all<StepView['votes'][number]>('SELECT v.userId, u.name, v.forUserId, f.name AS forName, v.vote, v.comment, v.at FROM approvalVotes v JOIN users u ON u.id = v.userId LEFT JOIN users f ON f.id = v.forUserId WHERE v.stepId = ? ORDER BY v.id', [s.id]),
  }))
}
