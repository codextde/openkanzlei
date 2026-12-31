import checklists from '../../../data/checklists.json' with { type: 'json' }
import { holds } from '../../../core/closing/conditions.ts'
import { entityOf, hasSizes } from '../../../core/closing/entity.ts'
import type { Cents } from '../../../core/money.ts'
import { flatten, position } from '../../../core/reports/statements.ts'
import { getClient } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { askClient, finishRequest } from '../portal/service.ts'
import { previousYear } from '../reports/data.ts'
import type { HgbStatement } from '../reports/service.ts'
import { type AutoCheck, autoCheck } from './checks.ts'
import { factsOf } from './facts.ts'
import { type SizeView, sizeView } from './size.ts'
import { closingStatement } from './statement.ts'

export type StepStatus = 'open' | 'progress' | 'done' | 'none'
interface Template {
  id: string
  area: string
  title: string
  detail: string
  who: string
  level: number
  condition: string
  positions?: string[]
  evidence?: string
  auto?: string
  law?: string
  late?: boolean
}
const templates = checklists.yearEnd as Template[]
const byKey = new Map(templates.map((t) => [t.id, t]))
export const stepAreas = checklists.areas as Record<string, string>

interface StepRow {
  id: number
  key: string | null
  section: string
  title: string
  hint: string | null
  law: string | null
  position: number
  status: StepStatus
  note: string | null
  doneBy: number | null
  doneAt: string | null
  reviewedBy: number | null
  reviewedAt: string | null
}
export interface Step extends StepRow {
  doneName: string | null
  reviewedName: string | null
  who: string
  positions: string[]
  auto: AutoCheck | null
}

export const statementOf = (db: Db, fy: FiscalYear): HgbStatement => closingStatement(db, getClient(db, fy.clientId), fy, { size: 'gross' })
/** The size class; null for a legal form that has none. */
export const sizeOf = (db: Db, client: Client, fy: FiscalYear, s?: HgbStatement): SizeView | null => (hasSizes(entityOf(client)) ? sizeView(db, client, fy, s) : null)

/** Accounts that stand in no position. The carry-forward accounts are no such case: together they are zero. */
export function homeless(db: Db, client: Client, s: HgbStatement): HgbStatement['unassigned'] {
  const chart = getChart(db, client)
  const carry = (nr: string) => chart.get(nr)?.kind === 'carry'
  const settled = s.unassigned.filter((a) => carry(a.nr)).reduce((total, a) => total + a.amount, 0) === 0
  return s.unassigned.filter((a) => a.amount && !(settled && carry(a.nr)))
}

/** Last place in a section. */
const nextIn = (db: Db, fy: FiscalYear, section: string) => ({
  section,
  position: (db.value<number>('SELECT MAX(position) FROM closingSteps WHERE fiscalYearId = ? AND section = ?', [fy.id, section]) ?? db.value<number>('SELECT MAX(position) FROM closingSteps WHERE fiscalYearId = ?', [fy.id]) ?? 0) + 1,
})

/** Fills the list of a year from the template: what fits this client, plus the client's own steps of last year. */
export function ensureSteps(db: Db, client: Client, fy: FiscalYear, s: HgbStatement, size: SizeView | null): void {
  const started = db.value('SELECT 1 FROM closingSteps WHERE fiscalYearId = ? LIMIT 1', [fy.id]) !== null
  const late = started ? templates.filter((t) => t.late && fy.status === 'open' && !db.value('SELECT 1 FROM closingSteps WHERE fiscalYearId = ? AND key = ?', [fy.id, t.id])) : []
  if (started && !late.length) return
  const { facts } = factsOf(db, client, fy, s, size?.size ?? 'klein')
  if (started) {
    for (const t of late.filter((t) => holds(t.condition, facts))) db.insert('closingSteps', { clientId: client.id, fiscalYearId: fy.id, key: t.id, law: t.law ?? null, ...nextIn(db, fy, t.area), title: t.title, hint: t.detail })
    return
  }
  db.tx(() => {
    templates.filter((t) => t.level <= (size && (size.size === 'mittel' || size.size === 'gross') ? 3 : 2) && holds(t.condition, facts)).forEach((t, i) => {
      db.insert('closingSteps', { clientId: client.id, fiscalYearId: fy.id, key: t.id, section: t.area, title: t.title, hint: t.detail, law: t.law ?? null, position: (i + 1) * 10 })
    })
    const before = previousYear(db, fy)
    if (before) db.run('INSERT INTO closingSteps (clientId, fiscalYearId, section, title, hint, law, position) SELECT clientId, ?, section, title, hint, law, position FROM closingSteps WHERE fiscalYearId = ? AND key IS NULL', [fy.id, before.id])
  })
}

export function steps(db: Db, client: Client, fy: FiscalYear, s: HgbStatement, size: SizeView | null): Step[] {
  ensureSteps(db, client, fy, s, size)
  const rows = db.all<StepRow & { doneName: string | null; reviewedName: string | null }>(
    'SELECT s.*, d.name AS doneName, r.name AS reviewedName FROM closingSteps s LEFT JOIN users d ON d.id = s.doneBy LEFT JOIN users r ON r.id = s.reviewedBy WHERE s.fiscalYearId = ? AND s.clientId = ? ORDER BY s.position, s.id', [fy.id, client.id])
  return rows.map((r) => {
    const t = r.key ? byKey.get(r.key) : undefined
    return { ...r, who: t?.who ?? 'kanzlei', positions: t?.positions ?? [], auto: r.status === 'none' ? null : autoCheck(t?.auto, { db, client, fy, statement: s, size }) }
  })
}

const owned = (db: Db, table: 'closingSteps' | 'closingPapers' | 'closingPoints', fy: FiscalYear, id: number) => {
  if (!db.value(`SELECT id FROM ${table} WHERE id = ? AND fiscalYearId = ? AND clientId = ?`, [id, fy.id, fy.clientId])) throw new AppError('Diesen Eintrag gibt es nicht.')
}

export function setStep(db: Db, fy: FiscalYear, id: number, patch: { status?: StepStatus; note?: string | null; reviewed?: boolean }, userId: number): void {
  owned(db, 'closingSteps', fy, id)
  const now = new Date().toISOString()
  const row: Record<string, string | number | null> = {}
  if (patch.status) Object.assign(row, { status: patch.status, ...(patch.status === 'done' ? { doneBy: userId, doneAt: now } : { doneBy: null, doneAt: null, reviewedBy: null, reviewedAt: null }) })
  if (patch.note !== undefined) row.note = patch.note
  if (patch.reviewed !== undefined) {
    const step = db.one<{ status: string; doneBy: number | null }>('SELECT status, doneBy FROM closingSteps WHERE id = ?', [id])!
    if (patch.reviewed && step.status !== 'done') throw new AppError('Geprüft werden kann erst, was erledigt ist.')
    Object.assign(row, patch.reviewed ? { reviewedBy: userId, reviewedAt: now } : { reviewedBy: null, reviewedAt: null })
  }
  if (Object.keys(row).length) db.update('closingSteps', id, row)
}
export function saveStep(db: Db, fy: FiscalYear, input: { section: string; title: string; hint: string | null }, id?: number): number {
  if (id) {
    owned(db, 'closingSteps', fy, id)
    db.update('closingSteps', id, input)
    return id
  }
  return db.insert('closingSteps', { ...input, clientId: fy.clientId, fiscalYearId: fy.id, ...nextIn(db, fy, input.section) })
}
export function removeStep(db: Db, fy: FiscalYear, id: number): void {
  owned(db, 'closingSteps', fy, id)
  db.remove('closingSteps', id)
}

export interface Paper {
  id: number
  position: string
  title: string
  text: string | null
  documentId: number | null
  documentName: string | null
  createdAt: string
  preparedBy: number | null
  preparedName: string | null
  preparedAt: string | null
  reviewedName: string | null
  reviewedAt: string | null
}
export const papers = (db: Db, fy: FiscalYear): Paper[] =>
  db.all('SELECT p.*, d.name AS documentName, a.name AS preparedName, b.name AS reviewedName FROM closingPapers p LEFT JOIN documents d ON d.id = p.documentId LEFT JOIN users a ON a.id = p.preparedBy LEFT JOIN users b ON b.id = p.reviewedBy WHERE p.fiscalYearId = ? AND p.clientId = ? ORDER BY p.position, p.id', [fy.id, fy.clientId])

export function savePaper(db: Db, fy: FiscalYear, input: { position: string; title: string; text: string | null; documentId: number | null }, userId: number, id?: number): number {
  if (input.documentId && !db.value('SELECT id FROM documents WHERE id = ? AND clientId = ?', [input.documentId, fy.clientId])) throw new AppError('Diesen Beleg gibt es nicht.', 'documentId')
  const now = new Date().toISOString()
  // A changed paper has to be reviewed again.
  const row = { ...input, preparedBy: userId, preparedAt: now, reviewedBy: null, reviewedAt: null }
  if (!id) return db.insert('closingPapers', { ...row, clientId: fy.clientId, fiscalYearId: fy.id, createdAt: now })
  owned(db, 'closingPapers', fy, id)
  db.update('closingPapers', id, row)
  return id
}
export function reviewPaper(db: Db, fy: FiscalYear, id: number, reviewed: boolean, userId: number): void {
  owned(db, 'closingPapers', fy, id)
  if (reviewed && db.value<number>('SELECT preparedBy FROM closingPapers WHERE id = ?', [id]) === userId && db.value<number>("SELECT COUNT(*) FROM users WHERE kind = 'staff'")! > 1) throw new AppError('Prüfen soll jemand anderes als die Person, die das Papier erstellt hat.')
  db.update('closingPapers', id, reviewed ? { reviewedBy: userId, reviewedAt: new Date().toISOString() } : { reviewedBy: null, reviewedAt: null })
}
export function removePaper(db: Db, fy: FiscalYear, id: number): void {
  owned(db, 'closingPapers', fy, id)
  db.remove('closingPapers', id)
}

export interface Point {
  id: number
  position: string | null
  title: string
  answer: string | null
  status: 'open' | 'done'
  asked: number
  userId: number | null
  userName: string | null
  createdAt: string
  doneAt: string | null
  /** State of the question in the client portal. */
  request: 'open' | 'answered' | 'done' | 'withdrawn' | null
  reply: string | null
}
const pointRef = (id: number) => `closing:point:${id}`
export const points = (db: Db, fy: FiscalYear): Point[] =>
  db.all(
    `SELECT p.*, u.name AS userName, r.status AS request, r.answer AS reply FROM closingPoints p LEFT JOIN users u ON u.id = p.userId
     LEFT JOIN portalRequests r ON r.id = (SELECT MAX(id) FROM portalRequests WHERE clientId = p.clientId AND ref = 'closing:point:' || p.id)
     WHERE p.fiscalYearId = ? AND p.clientId = ? ORDER BY p.status DESC, p.id`, [fy.id, fy.clientId])

/** Puts the point as a question into the client portal. */
export function askPoint(db: Db, fy: FiscalYear, id: number, input: { kind: 'question' | 'document'; text: string | null; due: string | null }, userId: number): void {
  owned(db, 'closingPoints', fy, id)
  const title = db.value<string>('SELECT title FROM closingPoints WHERE id = ?', [id])!
  askClient(db, { clientId: fy.clientId, area: 'abschluss', ref: pointRef(id), title, ...input, userId })
  db.update('closingPoints', id, { asked: 1 })
}

export function savePoint(db: Db, fy: FiscalYear, input: { position: string | null; title: string; userId: number | null }, by: number, id?: number): number {
  if (!id) return db.insert('closingPoints', { ...input, clientId: fy.clientId, fiscalYearId: fy.id, createdBy: by, createdAt: new Date().toISOString() })
  owned(db, 'closingPoints', fy, id)
  db.update('closingPoints', id, input)
  return id
}
export function closePoint(db: Db, fy: FiscalYear, id: number, answer: string | null, done: boolean, by: number | null): void {
  owned(db, 'closingPoints', fy, id)
  db.update('closingPoints', id, { answer, status: done ? 'done' : 'open', doneBy: done ? by : null, doneAt: done ? new Date().toISOString() : null })
  if (done) finishRequest(db, pointRef(id))
}
export function removePoint(db: Db, fy: FiscalYear, id: number): void {
  owned(db, 'closingPoints', fy, id)
  db.remove('closingPoints', id)
}

export interface LeadRow {
  id: string
  no: string
  label: string
  depth: number
  part: 'aktiva' | 'passiva' | 'guv'
  amount: Cents
  previous: Cents
  /** Amount in the last version of the accounts; null without a version. */
  version: Cents | null
  accounts: { nr: string; name: string; amount: Cents; previous: Cents }[]
  papers: number
  reviewed: number
  points: number
}

/** Balances by position, kept with every version to tell what changed since. */
export const snapshot = (s: HgbStatement): Record<string, Cents> => Object.fromEntries((['aktiva', 'passiva', 'guv'] as const).flatMap((part) => flatten(s[part], true).map((r) => [r.account ? `${r.node.id}|${r.account.nr}` : r.node.id, (r.account ?? r.node).amount])))

export interface Version {
  id: number
  version: number
  kind: string
  draft: number
  documentId: number
  note: string | null
  createdAt: string
  createdName: string | null
}
export const versions = (db: Db, fy: FiscalYear): Version[] =>
  db.all('SELECT v.id, v.version, v.kind, v.draft, v.documentId, v.note, v.createdAt, u.name AS createdName FROM closingVersions v LEFT JOIN users u ON u.id = v.createdBy WHERE v.fiscalYearId = ? AND v.clientId = ? ORDER BY v.id DESC', [fy.id, fy.clientId])
const lastBalances = (db: Db, fy: FiscalYear): Record<string, Cents> | null => {
  const text = db.value<string>("SELECT balances FROM closingVersions WHERE fiscalYearId = ? AND balances <> '{}' ORDER BY id DESC LIMIT 1", [fy.id])
  return text ? json<Record<string, Cents>>(text, {}) : null
}

export function leadSheet(db: Db, fy: FiscalYear, s: HgbStatement): LeadRow[] {
  const before = lastBalances(db, fy)
  const [paperList, pointList] = [papers(db, fy), points(db, fy)]
  return (['aktiva', 'passiva', 'guv'] as const).flatMap((part) =>
    flatten(s[part]).map(({ node, depth }) => {
      const own = paperList.filter((p) => p.position === node.id)
      return {
        id: node.id, no: node.no, label: node.label, depth, part, amount: node.amount, previous: node.previous, version: before ? (before[node.id] ?? 0) : null,
        accounts: node.accounts.map(({ nr, name, amount, previous }) => ({ nr, name, amount, previous })), papers: own.length, reviewed: own.filter((p) => p.reviewedAt).length, points: pointList.filter((p) => p.position === node.id && p.status === 'open').length,
      }
    }))
}

export interface Change {
  nr: string
  name: string
  position: string
  label: string
  before: Cents
  now: Cents
}
/** Accounts that moved since the last version of the accounts was made. */
export function changesSinceVersion(db: Db, fy: FiscalYear, s: HgbStatement): Change[] | null {
  const before = lastBalances(db, fy)
  if (!before) return null
  const now = snapshot(s)
  const names = new Map<string, string>((['aktiva', 'passiva', 'guv'] as const).flatMap((part) => flatten(s[part], true).filter((r) => r.account).map((r) => [`${r.node.id}|${r.account!.nr}`, r.account!.name] as const)))
  return [...new Set([...Object.keys(before), ...Object.keys(now)])]
    .filter((key) => key.includes('|') && (before[key] ?? 0) !== (now[key] ?? 0))
    .map((key) => {
      const [id, nr] = key.split('|') as [string, string]
      return { nr, name: names.get(key) ?? 'nicht mehr bebucht', position: id, label: position(s, id)?.label ?? id, before: before[key] ?? 0, now: now[key] ?? 0 }
    })
    .sort((a, b) => a.nr.localeCompare(b.nr))
}

/** Share of the steps that are finished, those that do not apply left out. */
export function progressOf(list: Pick<StepRow, 'status' | 'reviewedAt'>[]): { total: number; done: number; reviewed: number } {
  const counted = list.filter((s) => s.status !== 'none')
  return { total: counted.length, done: counted.filter((s) => s.status === 'done').length, reviewed: counted.filter((s) => s.reviewedAt).length }
}
