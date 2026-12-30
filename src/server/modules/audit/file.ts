import { type Base, bases, materiality, type MaterialityInput, suggestBase } from '../../../core/audit/materiality.ts'
import type { AssociationResult } from '../../../core/audit/association.ts'
import { checklistOf, positionFor, positionOf, positions, type Purpose } from '../../../core/audit/programme.ts'
import { foundationLaw, specialPositions } from '../../../core/audit/special.ts'
import { expand } from '../../../core/ledger/expand.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { getEntry, ledgerContext, onPosted, onRemoved, post } from '../ledger/service.ts'
import { balancesAt, previousYear } from '../reports/data.ts'
import { auditedAccounts, opinionOf } from './opinion.ts'
import { papersOf, signsOf } from './papers.ts'
import { requestsOf } from './requests.ts'
import { listSamples } from './samples.ts'
import { type CooperativePlan, programmeStale, reportOf, specialOf, syncProgramme } from './special.ts'

export interface Plan extends MaterialityInput {
  purpose: Purpose
  lead: string
  reviewer: string
  start: string | null
  until: string | null
  /** What the business does, how it earns money, who decides. */
  business: string
  baseReason: string
  conclusion: string
  /** Facts that decide how far the audit of a cooperative goes, and what it found. */
  cooperative?: CooperativePlan
  association?: AssociationResult
}
export interface AuditFile {
  id: number
  clientId: number
  fiscalYearId: number
  plan: string
  checklist: string
  opinion: string | null
  finishedAt: string | null
  finishedBy: number | null
  documentId: number | null
  createdAt: string
}
export interface Step {
  id: number
  position: string
  text: string
  own: number
  state: 'open' | 'done' | 'skipped'
  note: string | null
  at: string | null
  by: string | null
}
export interface Risk {
  id: number
  position: string
  title: string
  likelihood: number
  impact: number
  response: string
}
export interface Correction {
  id: number
  text: string
  debit: string
  credit: string
  taxKey: string | null
  amount: number
  state: 'proposed' | 'booked' | 'waived'
  reason: string | null
  entryId: number | null
}
export type Ticks = Record<string, { done: boolean; note?: string; by?: string; at?: string }>

/** The figures an error is measured against, and the balance per position. */
export function figuresOf(db: Db, client: Client, fy: FiscalYear) {
  const before = previousYear(db, fy)
  const now = balancesAt(db, client, fy, fy.end).list
  const old = before ? balancesAt(db, client, before, before.end).list : []
  const figures = (list: typeof now): Record<Base, number> => {
    const profit = -list.filter((r) => ['revenue', 'expense'].includes(r.account.kind) && r.account.bwa !== 'steuern_ee').reduce((n, r) => n + r.amount, 0)
    const result = -list.filter((r) => ['revenue', 'expense'].includes(r.account.kind)).reduce((n, r) => n + r.amount, 0)
    // An account shows on the side of its balance, as in the balance sheet.
    const assets = list.filter((r) => !['revenue', 'expense', 'equity', 'carry', 'stat'].includes(r.account.kind) && r.amount > 0).reduce((n, r) => n + r.amount, 0)
    const equity = -list.filter((r) => r.account.kind === 'equity' || r.account.hgb?.startsWith('passiva.A')).reduce((n, r) => n + r.amount, 0) + result
    return { profit, revenue: -list.filter((r) => r.account.bwa === 'umsatz').reduce((n, r) => n + r.amount, 0), assets, equity }
  }
  const sums = (list: typeof now) => {
    const map = new Map<string, number>()
    for (const r of list) {
      const key = positionFor(r.account)?.key
      if (key) map.set(key, (map.get(key) ?? 0) + r.amount)
    }
    return map
  }
  const [a, b] = [sums(now), sums(old)]
  return { figures: figures(now), before: before ? figures(old) : null, amounts: new Map(positions.map((p) => [p.key, { now: a.get(p.key) ?? 0, before: b.get(p.key) ?? 0 }])) }
}

export const findFile = (db: Db, fy: FiscalYear): AuditFile | null => db.one<AuditFile>('SELECT * FROM auditFiles WHERE fiscalYearId = ? AND clientId = ?', [fy.id, fy.clientId])
/** The file of a client by its id; `open` for changes. */
export function getFile(db: Db, clientId: number, id: number, open = true): AuditFile {
  const file = db.one<AuditFile>('SELECT * FROM auditFiles WHERE id = ? AND clientId = ?', [id, clientId])
  if (!file) throw new AppError('Diese Prüfung gibt es nicht.', undefined, 404)
  if (open && file.finishedAt) throw new AppError('Die Prüfung ist abgeschlossen. Zum Ändern bitte wieder öffnen.')
  return file
}

export function startFile(db: Db, client: Client, fy: FiscalYear, purpose: Purpose, user: { id: number; name: string }): number {
  if (findFile(db, fy)) throw new AppError('Für dieses Jahr gibt es schon eine Prüfung.')
  const { figures, amounts } = figuresOf(db, client, fy)
  const base = suggestBase(figures)
  const plan: Plan = { purpose, lead: user.name, reviewer: '', start: null, until: null, business: client.industry ?? '', base, percent: bases[base].typical, performancePercent: 70, trivialPercent: 5, baseReason: bases[base].when, conclusion: '' }
  const id = db.insert('auditFiles', { clientId: client.id, fiscalYearId: fy.id, plan: JSON.stringify(plan), createdAt: new Date().toISOString(), createdBy: user.id })
  syncProgramme(db, id, specialOf(db, client, fy, plan).areas, amounts)
  return id
}
export function savePlan(db: Db, client: Client, fy: FiscalYear, file: AuditFile, change: Partial<Plan>): void {
  const plan = { ...json<Plan>(file.plan, null as never), ...change }
  db.update('auditFiles', file.id, { plan: JSON.stringify(plan) })
  if (change.purpose || change.cooperative) syncProgramme(db, file.id, specialOf(db, client, fy, plan).areas, figuresOf(db, client, fy).amounts)
}

/** What a correction does to the profit, tax included, by the rules of the ledger. */
export function effectOf(db: Db, client: Client, c: Pick<Correction, 'debit' | 'credit' | 'taxKey' | 'amount'>, date: string): number {
  const chart = getChart(db, client)
  const lines = expand(entryOf(c, date), ledgerContext(chart, client))
  return lines.filter((l) => ['revenue', 'expense'].includes(chart.get(l.account)?.kind ?? '')).reduce((n, l) => n + l.credit - l.debit, 0)
}
const entryOf = (c: Pick<Correction, 'debit' | 'credit' | 'taxKey' | 'amount'> & { id?: number; text?: string }, date: string): EntryInput => ({
  date, amount: c.amount, side: 'S', account: c.debit, contra: c.credit, taxKey: c.taxKey ?? '40', text: c.text ?? null, phase: 'close', origin: c.id ? `audit:${c.id}` : null,
})
export function bookCorrection(db: Db, client: Client, fy: FiscalYear, c: Correction, userId: number): number {
  const [id] = post(db, client.id, [entryOf(c, fy.end)], { origin: 'closing', userId })
  return id!
}
// The ledger tells when the booking changes, is deleted or reversed: then the correction is open again.
const correctionId = (origin: string | null) => (origin?.startsWith('audit:') ? Number(origin.slice(6)) : null)
onPosted((db, { client, entry }) => {
  const id = correctionId(entry.origin)
  if (id !== null && !entry.reversal) db.run("UPDATE auditCorrections SET state = 'booked', entryId = ? WHERE id = ? AND clientId = ?", [entry.id, id, client.id])
  if (entry.origin?.startsWith('reversal:')) db.run("UPDATE auditCorrections SET state = 'proposed', entryId = NULL WHERE entryId = ? AND clientId = ?", [Number(entry.origin.slice(9)), client.id])
})
onRemoved((db, { client, entry }) => {
  if (correctionId(entry.origin) !== null) db.run("UPDATE auditCorrections SET state = 'proposed', entryId = NULL WHERE entryId = ? AND clientId = ?", [entry.id, client.id])
})

export function viewFile(db: Db, client: Client, fy: FiscalYear, file: AuditFile) {
  const plan = json<Plan>(file.plan, null as never)
  const { figures, before, amounts } = figuresOf(db, client, fy)
  const measure = materiality(figures[plan.base], plan)
  const steps = db.all<Step>('SELECT s.id, s.position, s.text, s.own, s.state, s.note, s.at, u.name AS "by" FROM auditSteps s LEFT JOIN users u ON u.id = s.userId WHERE s.fileId = ? ORDER BY s.id', [file.id])
  const corrections = db.all<Correction>('SELECT id, text, debit, credit, taxKey, amount, state, reason, entryId FROM auditCorrections WHERE fileId = ? ORDER BY id', [file.id]).map((c) => ({ ...c, effect: c.entryId ? entryEffect(db, client, c.entryId) : effectOf(db, client, c, fy.end) }))
  const chart = getChart(db, client)
  const ticks = json<Ticks>(file.checklist, {})
  const papers = papersOf(db, file.id)
  const signs = signsOf(db, file.id)
  const passed = corrections.filter((c) => c.state === 'waived')
  const samples = listSamples(db, file.id)
  const special = specialOf(db, client, fy, plan)
  const { cooperative, foundation } = special
  const audited = !cooperative || cooperative.scope.withAccounts
  const accounts = audited ? auditedAccounts(db, client, fy, plan.purpose, { samples: samples.length > 0, goingConcern: steps.some((s) => s.position === 'concern' && s.state === 'done'), foundation: steps.some((s) => s.position === 'stiftCapital') ? { law: foundationLaw(foundation) } : null }) : null
  return {
    id: file.id, finishedAt: file.finishedAt, documentId: file.documentId, plan, figures, before, measure,
    risks: db.all<Risk>('SELECT id, position, title, likelihood, impact, response FROM auditRisks WHERE fileId = ? ORDER BY likelihood * impact DESC, id', [file.id]),
    positions: [...positions, ...specialPositions].filter((p) => steps.some((s) => s.position === p.key)).map((p) => ({ key: p.key, title: p.title, aim: p.aim, whole: !p.match, now: 0, before: 0, ...amounts.get(p.key), steps: steps.filter((s) => s.position === p.key), papers: papers.filter((x) => x.position === p.key), signs: signs.get(p.key) ?? { preparer: null, reviewer: null } })),
    corrections: corrections.map((c) => ({ ...c, debitName: chart.get(c.debit)?.name ?? '', creditName: chart.get(c.credit)?.name ?? '' })),
    /** Corrections nobody booked, added up: does the total still stay below the limit? */
    passed: { sum: passed.reduce((n, c) => n + c.effect, 0), gross: passed.reduce((n, c) => n + Math.abs(c.effect), 0) },
    checklist: checklistOf(plan.purpose, cooperative?.scope ?? null).map((c) => ({ ...c, done: false, note: '', by: '', at: '', ...ticks[c.key] })),
    samples,
    requests: requestsOf(db, client, fy, file.id),
    /** What the opinion may be about; null where there is none. */
    accounts, cooperative: cooperative && { ...cooperative, report: reportOf(client, fy, cooperative, accounts?.management ?? false) }, foundation, stale: !file.finishedAt && programmeStale(db, file.id, special, amounts), opinion: opinionOf(client, fy, file, accounts),
    errors: db.all<{ id: number; title: string; reason: string; note: string | null; amount: number }>("SELECT id, title, reason, note, amount FROM auditFindings WHERE fiscalYearId = ? AND clientId = ? AND status = 'error' AND kind <> 'employeeBank' ORDER BY amount DESC", [fy.id, client.id]),
    openFindings: !audited ? 0 : db.value<number>("SELECT COUNT(*) FROM auditFindings WHERE fiscalYearId = ? AND clientId = ? AND status = 'open' AND gone = 0 AND severity <> 'low'", [fy.id, client.id]) ?? 0,
  }
}
export type FileView = ReturnType<typeof viewFile>

function entryEffect(db: Db, client: Client, id: number): number {
  const chart = getChart(db, client)
  getEntry(db, client.id, id)
  return db.all<{ account: string; amount: number }>('SELECT account, credit - debit AS amount FROM postings WHERE entryId = ?', [id]).filter((l) => ['revenue', 'expense'].includes(chart.get(l.account)?.kind ?? '')).reduce((n, l) => n + l.amount, 0)
}

/** What still keeps the file from being closed, in words. */
export function openPoints(v: FileView): string[] {
  const steps = v.positions.flatMap((p) => p.steps).filter((s) => s.state === 'open').length
  const samples = v.samples.filter((s) => s.checked < s.count)
  const unsigned = v.positions.filter((p) => !p.signs.preparer).length
  const unread = v.plan.reviewer.trim() ? v.positions.filter((p) => !p.signs.reviewer).length : 0
  const waiting = v.requests.filter((r) => !r.result).map((r) => r.name)
  return [
    !v.plan.conclusion.trim() && 'Ergebnis der Prüfung fehlt',
    steps && `${steps} ${steps === 1 ? 'Prüfungsschritt ist' : 'Prüfungsschritte sind'} offen`,
    unsigned && `${unsigned} ${unsigned === 1 ? 'Bereich ist' : 'Bereiche sind'} nicht abgezeichnet`,
    unread && `${unread} ${unread === 1 ? 'Bereich ist' : 'Bereiche sind'} ohne Durchsicht`,
    waiting.length && `Bestätigung von ${waiting.join(', ')} fehlt`,
    v.openFindings && `${v.openFindings} ${v.openFindings === 1 ? 'Auffälligkeit' : 'Auffälligkeiten'} aus der Datenanalyse ohne Vermerk`,
    samples.length && `Stichprobe ${samples.map((s) => `„${s.name}“`).join(', ')} nicht fertig`,
    v.stale && 'Programm passt nicht mehr zum Umfang der Prüfung',
    v.cooperative && (v.cooperative.saved ? v.cooperative.report.missing.length > 0 && `Bericht nach § 58 GenG: ${v.cooperative.report.missing.join(', ')} fehlt` : 'Bericht nach § 58 GenG ist nicht geschrieben'),
    v.plan.purpose === 'statutory' && !v.opinion && (!v.cooperative || (v.cooperative.scope.withAccounts && !v.accounts?.optional)) && 'Prüfungsurteil ist nicht gewählt',
    v.opinion?.text.missing.length && `Prüfungsurteil: ${v.opinion.text.missing.join(', ')} fehlt`,
    v.opinion?.kind === 'unqualified' && Math.abs(v.passed.sum) > v.measure.total && 'Nicht gebuchte Korrekturen liegen über der Wesentlichkeit, das Urteil lautet aber uneingeschränkt',
    v.corrections.some((c) => c.state === 'proposed') && 'Korrekturen sind weder gebucht noch zurückgestellt',
    ...v.checklist.filter((c) => !c.done).map((c) => c.text),
  ].filter((x): x is string => Boolean(x))
}

export const positionTitle = (key: string): string => positionOf(key)?.title ?? key
