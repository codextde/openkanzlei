import { z } from 'zod'
import { addMonths, formatDate, localDay, today } from '../../../core/dates.ts'
import { euCountries } from '../../../core/einvoice/ids.ts'
import { holdUntil, keepUntil, overallRisk, riskAreas, type RiskFact, type RiskFactor, riskFactors, riskFacts, type RiskLevel, riskLevel, safeguards } from '../../../core/practice/gwg.ts'
import { atSite, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx, firm, fileResponse, partnerships, type RouteCtx, zDate, zId } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { seal, unseal } from '../../secrets.ts'
import { notify } from '../portal/service.ts'
import { type FirmProfile, getSetting, setSetting } from '../system/settings.ts'
import { risks } from './kinds.ts'
import { firmReport } from './pdf.ts'
import { placeOf } from './place.ts'
import { inOffice, mustBeStaff, mustLeadFirm, mustSee } from './rights.ts'
import { finishDeadline, setDeadline } from './service.ts'

/** Suspicious cases carry no client id on purpose: no list, export or search of the client may give one away (§ 47 GwG). */
export const gwgSchema = `
  CREATE TABLE amlAnalyses (
    id INTEGER PRIMARY KEY, version INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','replaced')), factors TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', national INTEGER NOT NULL DEFAULT 0, reason TEXT,
    approvedAt TEXT, approvedBy INTEGER, reviewAt TEXT, createdAt TEXT NOT NULL, createdBy INTEGER, changedAt TEXT NOT NULL);
  CREATE TRIGGER amlAnalysesNoChange BEFORE UPDATE OF factors, summary, version, approvedAt, approvedBy ON amlAnalyses WHEN OLD.status <> 'draft' BEGIN SELECT RAISE(ABORT, 'Eine freigegebene Risikoanalyse bleibt, wie sie ist. Bitte eine neue Fassung anlegen.'); END;
  CREATE TRIGGER amlAnalysesNoDelete BEFORE DELETE ON amlAnalyses WHEN OLD.status <> 'draft' BEGIN SELECT RAISE(ABORT, 'Eine freigegebene Risikoanalyse bleibt erhalten.'); END;
  CREATE TABLE amlSafeguards (id INTEGER PRIMARY KEY, key TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('ok','gap','na')), note TEXT, date TEXT NOT NULL, nextAt TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX amlSafeguardsByKey ON amlSafeguards(key, id);
  CREATE TABLE amlCases (id INTEGER PRIMARY KEY, number TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','reported','closed')), sealed TEXT NOT NULL, keepUntil TEXT NOT NULL, createdAt TEXT NOT NULL, createdBy INTEGER);`

export interface GwgSettings {
  /** Member of the management who answers for all this (§ 4 Abs. 3 GwG). */
  leadId: number | null
  /** Officer, if the chamber ordered one (§ 7 Abs. 3 GwG). */
  officerId: number | null
  deputyId: number | null
  /** Months between two trainings of a person. */
  trainingMonths: number
}
export const gwgSettings = (db: Db): GwgSettings => ({ leadId: null, officerId: null, deputyId: null, trainingMonths: 12, ...getSetting<Partial<GwgSettings>>(db, 'practice.gwg', {}) })
/** Only these people see the register of suspicious cases, whatever else somebody may do. */
export const inCharge = (db: Db): number[] => {
  const s = gwgSettings(db)
  return [s.officerId ?? s.leadId, s.deputyId].filter((id): id is number => id !== null)
}
function mustBeInCharge(c: Ctx): void {
  if (!inCharge(c.db).includes(c.user.id)) throw new AppError('Dieses Register sieht nur, wer für Geldwäsche zuständig ist.', undefined, 403)
}

interface AnalysisRow {
  id: number
  version: number
  status: 'draft' | 'approved' | 'replaced'
  factors: string
  summary: string
  /** The national risk analysis was taken into account (§ 5 Abs. 1 Satz 2 GwG). */
  national: number
  reason: string | null
  approvedAt: string | null
  approvedBy: number | null
  reviewAt: string | null
  changedAt: string
}
const view = (r: AnalysisRow) => {
  const factors = readRow('Risikoanalyse', r, (r) => JSON.parse(r.factors) as RiskFactor[])
  return { ...r, factors, risk: overallRisk(factors) }
}

/** What the records of the firm say about the factors, for people who rate them. */
export function riskFigures(db: Db): Record<RiskFact, number> & { clients: number; high: number; unchecked: number } {
  const clients = db.all<{ id: number; legalForm: string; country: string; pep: number | null; method: string | null; risk: RiskLevel | null; renewAt: string | null; cash: number }>(
    `SELECT c.id, c.legalForm, c.country, a.pep, a.method, a.risk, a.renewAt, EXISTS (SELECT 1 FROM cashBooks WHERE clientId = c.id) AS cash FROM clients c
     LEFT JOIN amlChecks a ON a.id = (SELECT MAX(id) FROM amlChecks WHERE clientId = c.id) WHERE c.archived = 0`)
  const count = (test: (r: (typeof clients)[number]) => boolean) => clients.filter(test).length
  return {
    clients: clients.length, high: count((r) => r.risk === 'high'), unchecked: count((r) => !r.renewAt || r.renewAt <= today()),
    companies: count((r) => ['gmbh', 'ug', 'ag', 'eg', 'verein', 'stiftung', ...partnerships].includes(r.legalForm)), cash: count((r) => r.cash === 1), pep: count((r) => r.pep === 1), abroad: count((r) => r.country !== 'DE' && !euCountries.includes(r.country)), remote: count((r) => r.method === 'eid' || r.method === 'video'),
  }
}

const zFactor = z.object({ key: z.string().max(40), area: z.enum(Object.keys(riskAreas) as [keyof typeof riskAreas]), title: z.string().trim().min(3, 'Risiko benennen').max(200), source: z.string().trim().max(80), likelihood: z.number().int().min(1).max(3), impact: z.number().int().min(1).max(3), note: z.string().trim().max(1000), measures: z.string().trim().max(1000), fact: z.enum(Object.keys(riskFacts) as [RiskFact]).optional() })

export type CaseDecision = 'reported' | 'closed'
interface CaseContent {
  clientId: number | null
  facts: string
  /** goAML number of the report. */
  reference?: string
  reportedAt?: string
  /** Last day the transaction has to wait (§ 46 Abs. 1 GwG). */
  holdUntil?: string
  reason?: string
  log: { at: string; by: string; text: string }[]
}
interface CaseRow {
  id: number
  number: string
  status: 'open' | 'reported' | 'closed'
  sealed: string
  keepUntil: string
  createdAt: string
  createdBy: number | null
}
const load = (db: Db, id: number): CaseRow & CaseContent => {
  const row = db.one<CaseRow>('SELECT * FROM amlCases WHERE id = ?', [id])
  if (!row) throw new AppError('Diesen Fall gibt es nicht.', undefined, 404)
  return { ...row, ...(JSON.parse(unseal(db, row.sealed)) as CaseContent) }
}
const write = (db: Db, id: number, content: CaseContent, status?: CaseRow['status']) => db.update('amlCases', id, { status, sealed: seal(db, JSON.stringify({ clientId: content.clientId, facts: content.facts, reference: content.reference, reportedAt: content.reportedAt, holdUntil: content.holdUntil, reason: content.reason, log: content.log } satisfies CaseContent)) })

export function addCase(db: Db, i: { clientId: number | null; facts: string; by: { id: number; name: string } | null }): number {
  const at = new Date().toISOString()
  const year = localDay(at).slice(0, 4)
  const number = `${year}-${(db.value<number>('SELECT COUNT(*) FROM amlCases WHERE number LIKE ?', [`${year}-%`]) ?? 0) + 1}`
  const content: CaseContent = { clientId: i.clientId, facts: i.facts, log: [{ at, by: i.by?.name ?? 'Ohne Namen', text: 'Hinweis eingegangen' }] }
  const id = db.insert('amlCases', { number, sealed: seal(db, JSON.stringify(content)), keepUntil: keepUntil(localDay(at)), createdAt: at, createdBy: i.by?.id ?? null })
  writeAudit(db, i.by?.id ?? null, null, 'create', 'amlCase', id)
  const people = inCharge(db)
  if (people.length) for (const userId of people) notify(db, { userId, title: 'Neuer Hinweis im Geldwäsche-Register', href: '/mandanten?ansicht=geldwaesche', except: i.by?.id })
  else for (const { id: userId } of db.all<{ id: number }>("SELECT id FROM users WHERE kind = 'staff' AND active = 1 AND role IN ('admin','partner')")) notify(db, { userId, title: 'Für Geldwäsche ist niemand als zuständig eingetragen', href: '/mandanten?ansicht=geldwaesche' })
  return id
}

export const gwgApi = {
  gwgBoard: firm('kanzlei:read', {}, (c) => {
    const settings = gwgSettings(c.db)
    const rows = c.db.all<AnalysisRow & { by: string | null }>('SELECT a.*, u.name AS by FROM amlAnalyses a LEFT JOIN users u ON u.id = a.approvedBy ORDER BY a.version DESC').map((r) => ({ ...view(r), by: r.by }))
    const last = new Map(c.db.all<{ key: string; state: 'ok' | 'gap' | 'na'; note: string | null; date: string; nextAt: string | null; by: string | null }>('SELECT s.*, u.name AS by FROM amlSafeguards s LEFT JOIN users u ON u.id = s.createdBy WHERE s.id IN (SELECT MAX(id) FROM amlSafeguards GROUP BY key)').map((r) => [r.key, r]))
    const now = today()
    return {
      settings, inCharge: inCharge(c.db).includes(c.user.id), mayApprove: settings.leadId === c.user.id,
      current: rows.find((r) => r.status === 'approved') ?? null, draft: rows.find((r) => r.status === 'draft') ?? null, older: rows.filter((r) => r.status === 'replaced').map(({ id, version, approvedAt, by }) => ({ id, version, approvedAt, by })),
      figures: riskFigures(c.db),
      safeguards: safeguards.map((s) => ({ ...s, last: last.get(s.key) ?? null })),
      trained: c.db.all<{ id: number; name: string; date: string | null; title: string | null }>(
        `SELECT u.id, u.name, t.date, t.title FROM users u LEFT JOIN staffTrainings t ON t.id = (SELECT id FROM staffTrainings WHERE userId = u.id AND aml = 1 AND date <= $now ORDER BY date DESC, id DESC LIMIT 1) WHERE u.kind = 'staff' AND u.active = 1 AND ${atSite(c.user, 'u')} ORDER BY u.name`, { now },
      ).map((r) => ({ ...r, next: r.date && addMonths(r.date, settings.trainingMonths) })),
    }
  }),
  saveGwgSettings: firm('kanzlei:write', { leadId: zId.nullable(), officerId: zId.nullable(), deputyId: zId.nullable(), trainingMonths: z.number().int().min(6).max(36) }, (c, i) => {
    mustLeadFirm(c)
    for (const id of [i.leadId, i.officerId, i.deputyId]) mustBeStaff(c, id)
    if (i.leadId && !c.db.value("SELECT id FROM users WHERE id = ? AND role IN ('admin','partner')", [i.leadId])) throw new AppError('Verantwortlich kann nur sein, wer zur Leitung der Kanzlei gehört (§ 4 Abs. 3 GwG).', 'leadId')
    if (i.deputyId && i.deputyId === (i.officerId ?? i.leadId)) throw new AppError('Die Vertretung muss eine andere Person sein.', 'deputyId')
    const before = inCharge(c.db)
    setSetting(c.db, 'practice.gwg', i)
    c.audit('save', 'gwgSettings', null, i)
    // Nobody gets into the register, or out of it, unnoticed.
    if (before.join() !== inCharge(c.db).join()) for (const userId of new Set([...before, ...inCharge(c.db)])) notify(c.db, { userId, title: 'Die Zuständigkeit für Geldwäsche hat sich geändert', href: '/mandanten?ansicht=geldwaesche', except: c.user.id })
    return true
  }),

  /** A new version starts from the one in force, the first from our list. */
  startAnalysis: firm('kanzlei:write', { reason: z.string().trim().max(300).optional() }, (c, i) => {
    mustLeadFirm(c)
    if (c.db.value("SELECT id FROM amlAnalyses WHERE status = 'draft'")) throw new AppError('Es gibt schon einen Entwurf.')
    const last = c.db.one<AnalysisRow>('SELECT * FROM amlAnalyses ORDER BY version DESC LIMIT 1')
    const now = new Date().toISOString()
    const id = c.db.insert('amlAnalyses', { version: (last?.version ?? 0) + 1, factors: last?.factors ?? JSON.stringify(riskFactors), summary: last?.summary ?? '', reason: i.reason, createdAt: now, createdBy: c.user.id, changedAt: now })
    c.audit('create', 'amlAnalysis', id)
    return { id }
  }),
  saveAnalysis: firm('kanzlei:write', { id: zId, factors: z.array(zFactor).min(1).max(60), summary: z.string().trim().max(6000), national: z.boolean() }, (c, { id, factors, ...i }) => {
    mustLeadFirm(c)
    if (c.db.value<string>('SELECT status FROM amlAnalyses WHERE id = ?', [id]) !== 'draft') throw new AppError('Diese Fassung ist freigegeben. Bitte eine neue anlegen.')
    c.db.update('amlAnalyses', id, { ...i, factors: JSON.stringify(factors), changedAt: new Date().toISOString() })
    c.audit('update', 'amlAnalysis', id)
    return true
  }),
  removeAnalysis: firm('kanzlei:write', { id: zId }, (c, i) => {
    mustLeadFirm(c)
    c.audit('delete', 'amlAnalysis', i.id)
    return c.db.remove('amlAnalyses', i.id) > 0
  }),
  /** § 4 Abs. 3 Satz 2, § 5 Abs. 1 GwG: approved by the management, reviewed at regular intervals. */
  approveAnalysis: firm('kanzlei:write', { id: zId, reviewAt: zDate.optional() }, (c, i) => {
    if (gwgSettings(c.db).leadId !== c.user.id) throw new AppError('Die Risikoanalyse gibt das verantwortliche Mitglied der Leitung frei (§ 4 Abs. 3 GwG).', undefined, 403)
    const row = c.db.one<AnalysisRow>("SELECT * FROM amlAnalyses WHERE id = ? AND status = 'draft'", [i.id])
    if (!row) throw new AppError('Diesen Entwurf gibt es nicht mehr.', undefined, 404)
    const { factors } = view(row)
    const bare = factors.find((f) => riskLevel(f) !== 'low' && !f.measures)
    if (bare) throw new AppError(`Zu „${bare.title}“ fehlt eine Maßnahme.`)
    if (row.summary.length < 20) throw new AppError('Bitte das Ergebnis der Analyse in ein paar Sätzen festhalten.', 'summary')
    if (!row.national) throw new AppError('Bitte bestätigen, dass die Nationale Risikoanalyse berücksichtigt ist (§ 5 Abs. 1 Satz 2 GwG).', 'national')
    const now = today()
    const reviewAt = i.reviewAt ?? addMonths(now, 12)
    if (reviewAt <= now || reviewAt > addMonths(now, 24)) throw new AppError('Die nächste Überprüfung sollte in den nächsten zwei Jahren liegen.', 'reviewAt')
    for (const old of c.db.all<{ id: number }>("SELECT id FROM amlAnalyses WHERE status = 'approved'")) {
      c.db.update('amlAnalyses', old.id, { status: 'replaced' })
      finishDeadline(c.db, `gwg:analysis:${old.id}`, c.user.id)
    }
    c.db.update('amlAnalyses', row.id, { status: 'approved', approvedAt: new Date().toISOString(), approvedBy: c.user.id, reviewAt })
    setDeadline(c.db, { clientId: null, kind: 'other', title: 'Risikoanalyse nach dem Geldwäschegesetz überprüfen', due: reviewAt, ref: `gwg:analysis:${row.id}`, userId: c.user.id })
    c.audit('approve', 'amlAnalysis', row.id, { reviewAt })
    return { reviewAt }
  }),

  /** Every look is a new line, so that the course over the years stays visible. */
  checkSafeguard: firm('kanzlei:write', { key: z.enum(safeguards.map((s) => s.key) as [string]), state: z.enum(['ok', 'gap', 'na']), note: z.string().trim().max(1000), date: zDate }, (c, i) => {
    mustLeadFirm(c)
    if (i.date > today()) throw new AppError('Das Datum liegt in der Zukunft.', 'date')
    if (i.state !== 'ok' && i.note.length < 5) throw new AppError(i.state === 'gap' ? 'Was fehlt, und wer kümmert sich?' : 'Bitte begründen, warum das für Ihre Kanzlei nicht gilt.', 'note')
    const s = safeguards.find((x) => x.key === i.key)!
    // A gap comes back after a month, whatever the rhythm.
    const nextAt = addMonths(i.date, i.state === 'gap' ? 1 : s.every)
    const before = c.db.value<number>('SELECT MAX(id) FROM amlSafeguards WHERE key = ?', [i.key])
    const id = c.db.insert('amlSafeguards', { ...i, nextAt, createdAt: new Date().toISOString(), createdBy: c.user.id })
    if (before) finishDeadline(c.db, `gwg:safeguard:${before}`, c.user.id)
    setDeadline(c.db, { clientId: null, kind: 'other', title: `GwG: ${s.title}`, due: nextAt, ref: `gwg:safeguard:${id}`, userId: gwgSettings(c.db).officerId ?? gwgSettings(c.db).leadId })
    c.audit('check', 'amlSafeguard', id, i)
    return { nextAt }
  }),

  /** Anybody in the firm may report, without a name if they like (§ 6 Abs. 5 GwG). */
  reportSuspicion: firm('kanzlei:read', { clientId: zId.nullable(), facts: z.string().trim().min(20, 'Bitte beschreiben, was Ihnen aufgefallen ist').max(10_000), anonymous: z.boolean() }, (c, i) => {
    mustSee(c, i.clientId, 'read')
    addCase(c.db, { clientId: i.clientId, facts: i.facts, by: i.anonymous ? null : c.user })
    return true
  }),
  suspicions: firm('kanzlei:read', {}, (c) => {
    mustBeInCharge(c)
    return c.db.all<{ id: number }>('SELECT id FROM amlCases ORDER BY id DESC').map(({ id }) => {
      const { sealed: _, createdBy, ...row } = load(c.db, id)
      return { ...row, clientName: row.clientId ? c.db.value<string>('SELECT name FROM clients WHERE id = ?', [row.clientId]) : null, by: createdBy ? c.db.value<string>('SELECT name FROM users WHERE id = ?', [createdBy]) : null }
    })
  }),
  /** § 43 Abs. 1, § 8 Abs. 1 Nr. 5 GwG: report without delay, and write down why or why not. */
  decideSuspicion: firm('kanzlei:read', { id: zId, decision: z.enum(['reported', 'closed']), reason: z.string().trim().min(20, 'Bitte die Entscheidung nachvollziehbar begründen (§ 8 Abs. 1 Nr. 5 GwG)').max(10_000), reportedAt: zDate.optional(), reference: z.string().trim().max(60).optional() }, (c, i) => {
    mustBeInCharge(c)
    const row = load(c.db, i.id)
    if (i.decision === 'reported' && !i.reportedAt) throw new AppError('Wann ging die Meldung an die FIU?', 'reportedAt')
    if (i.reportedAt && (i.reportedAt > today() || i.reportedAt < localDay(row.createdAt))) throw new AppError('Die Meldung muss zwischen dem Hinweis und heute liegen.', 'reportedAt')
    const hold = i.decision === 'reported' ? holdUntil(i.reportedAt!, placeOf(c.db, null)) : undefined
    const text = i.decision === 'reported' ? `An die FIU gemeldet am ${formatDate(i.reportedAt!)}` : 'Keine Meldung'
    write(c.db, i.id, { ...row, reason: i.reason, reportedAt: i.decision === 'reported' ? i.reportedAt : row.reportedAt, reference: i.reference || row.reference, holdUntil: hold ?? row.holdUntil, log: [...row.log, { at: new Date().toISOString(), by: c.user.name, text: `${text}. ${i.reason}` }] }, i.decision)
    writeAudit(c.db, c.user.id, null, 'decide', 'amlCase', i.id)
    return { holdUntil: hold ?? null }
  }),
  noteSuspicion: firm('kanzlei:read', { id: zId, text: z.string().trim().min(2).max(10_000) }, (c, i) => {
    mustBeInCharge(c)
    const row = load(c.db, i.id)
    write(c.db, i.id, { ...row, log: [...row.log, { at: new Date().toISOString(), by: c.user.name, text: i.text }] })
    return true
  }),
}

/** § 8 Abs. 4 GwG: five years, then they go. */
export const clearCases = (db: Db): void => void db.run("DELETE FROM amlCases WHERE status <> 'open' AND keepUntil < ?", [today()])

/** The version the authority asks for (§ 5 Abs. 2 Nr. 3 GwG). */
async function analysisPdf(c: RouteCtx): Promise<Response> {
  inOffice(c)
  const row = c.db.one<AnalysisRow>('SELECT * FROM amlAnalyses WHERE id = ?', [Number(c.params.id)])
  if (!row) throw new AppError('Diese Risikoanalyse gibt es nicht.', undefined, 404)
  const a = view(row)
  const own = getSetting<FirmProfile>(c.db, 'firm', { name: '' })
  const f = riskFigures(c.db)
  const by = a.approvedBy ? c.db.value<string>('SELECT name FROM users WHERE id = ?', [a.approvedBy]) : null
  const words = ['', 'gering', 'mittel', 'hoch']
  const pdf = await firmReport(c.db, {
    title: 'Risikoanalyse nach § 5 GwG', landscape: true, subtitle: `${own.name}  ·  Fassung ${a.version}  ·  ${by ? `freigegeben am ${formatDate(a.approvedAt!)} von ${by}, zu überprüfen bis ${formatDate(a.reviewAt)}` : 'Entwurf, nicht freigegeben'}`,
    before: [
      { text: a.summary || 'Das Ergebnis ist noch nicht festgehalten.', margin: [0, 0, 0, 8] },
      { text: `Gesamtrisiko der Kanzlei: ${risks[a.risk].toLowerCase()}. ${row.status === 'approved' ? 'Heutiger Bestand' : 'Bestand'}: ${f.clients} Mandanten, davon ${f.high} mit erhöhtem Risiko, ${f.companies} Gesellschaften, ${f.cash} mit Kassenbuch, ${f.pep} politisch exponierte Personen, ${f.abroad} außerhalb der EU.${a.national ? ' Die Nationale Risikoanalyse ist berücksichtigt.' : ''}`, style: 'muted', margin: [0, 0, 0, 10] },
    ],
    head: ['Bereich', 'Risiko', 'Eintritt', 'Folgen', 'Stufe', 'Lage der Kanzlei', 'Maßnahmen'], widths: [80, 150, 45, 45, 45, '*', '*'],
    rows: a.factors.map((x) => [riskAreas[x.area], { stack: [x.title, { text: x.source, style: 'muted', fontSize: 7.5 }] }, words[x.likelihood]!, words[x.impact]!, risks[riskLevel(x)], x.note, x.measures]),
  })
  return fileResponse(pdf, `Risikoanalyse GwG Fassung ${a.version}.pdf`, 'application/pdf', true)
}
export const gwgRoutes = { 'GET /practice/gwg/:id': analysisPdf }
