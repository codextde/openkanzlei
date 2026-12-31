import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { associationReport, type AssociationResult } from '../../../core/audit/association.ts'
import { isAudit, type Position, positions } from '../../../core/audit/programme.ts'
import { type CooperativeFacts, cooperativeScope, type FoundationRule, foundationRule, programmeOf, specialPositions } from '../../../core/audit/special.ts'
import { formatDate } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, fileResponse, type RouteCtx, zDate } from '../../module.ts'
import { reportPdf } from '../../pdf.ts'
import { readRows } from '../../rows.ts'
import { type FiscalYear, fiscalYear } from '../clients/index.ts'
import { noteAnswers } from '../closing/facts.ts'
import { entityAt } from '../closing/publicity.ts'
import { sizeOf } from '../closing/workbench.ts'
import { previousYear } from '../reports/data.ts'
import { type AuditFile, type FileView, getFile, openPoints, type Plan, type Step, viewFile } from './file.ts'

/** Audits beyond the accounts: the association audit of a cooperative, foundations under state law, merchants under the PublG. */

export const zCooperative = z.object({ further: z.boolean(), loans: z.boolean(), last: z.enum(['none', 'full', 'simple']), complete: z.boolean().default(false), withAccounts: z.boolean(), noBoard: z.boolean().default(false) })
export type CooperativePlan = z.infer<typeof zCooperative>
const zFinding = z.enum(['good', 'remarks'])
const zText = z.string().trim().max(6000)
export const zAssociation = z.object({
  association: z.string().trim().max(200), from: zDate, until: zDate, purpose: z.enum(['met', 'not']), how: zText, management: zFinding, managementText: zText, facilities: zFinding, facilitiesText: zText,
  assets: zFinding, assetsText: zText, accounts: zFinding, accountsText: zText, doubts: z.boolean(), doubtsText: zText, place: z.string().trim().max(80),
}).refine((r) => r.from <= r.until, { message: 'Der Zeitraum endet vor seinem Beginn.', path: ['until'] }) satisfies z.ZodType<AssociationResult>

/** The latest audit by law before this year, as its steps show it. */
function lastAudit(db: Db, fy: FiscalYear): { kind: CooperativeFacts['last']; result: AssociationResult | null } {
  const file = readRows('Prüfungsakte', db.all<{ id: number; plan: string }>('SELECT f.id, f.plan FROM auditFiles f JOIN fiscalYears y ON y.id = f.fiscalYearId WHERE f.clientId = ? AND y.end < ? AND f.finishedAt IS NOT NULL ORDER BY y.end DESC', [fy.clientId, fy.start]), (f) => ({ id: f.id, plan: JSON.parse(f.plan) as Plan })).find((f) => f.plan.purpose === 'statutory')
  if (!file) return { kind: 'none', result: null }
  return { kind: db.value("SELECT 1 FROM auditSteps WHERE fileId = ? AND position = 'coopManagement' LIMIT 1", [file.id]) ? 'full' : 'simple', result: file.plan.association ?? null }
}
function cooperativeOf(db: Db, client: Client, fy: FiscalYear, plan: Plan) {
  const view = sizeOf(db, client, fy)!
  const { total, revenue } = view.years.at(-1)!.figures
  const last = lastAudit(db, fy)
  const { flags } = noteAnswers(db, fy)
  const own: CooperativePlan = plan.cooperative ?? { further: flags.nachschusspflicht === true, loans: false, last: last.kind, complete: false, withAccounts: false, noBoard: flags.aufsichtsrat === false }
  const scope = cooperativeScope({ total, revenue, size: view.size, ...own, complete: own.complete || own.withAccounts })
  const from = scope.yearly ? fy.start : previousYear(db, fy)?.start ?? fy.start
  const good = 'good' as const
  const blank: AssociationResult = { association: last.result?.association ?? '', from, until: fy.end, purpose: 'met', how: '', management: good, managementText: '', facilities: good, facilitiesText: '', assets: good, assetsText: '', accounts: good, accountsText: '', doubts: false, doubtsText: '', place: last.result?.place ?? '' }
  return { facts: own, total, revenue, size: view.size, scope: { ...scope, withAccounts: scope.accounts || own.withAccounts }, result: plan.association ?? blank, saved: Boolean(plan.association) }
}
export interface Special {
  cooperative: ReturnType<typeof cooperativeOf> | null
  /** What the act of the state asks for; null where the state is unknown or it is no foundation. */
  foundation: FoundationRule | null
  /** The areas this audit needs. */
  areas: Position[]
}
export function specialOf(db: Db, client: Client, fy: FiscalYear, plan: Plan): Special {
  const statutory = plan.purpose === 'statutory'
  const cooperative = client.legalForm === 'eg' && statutory ? cooperativeOf(db, client, fy, plan) : null
  const audited = client.legalForm === 'stiftung' && isAudit(plan.purpose)
  const foundation = audited ? foundationRule(client.state) : null
  const e = statutory && !cooperative ? entityAt(db, client, fy) : null
  return { cooperative, foundation, areas: programmeOf(positions, { cooperative: cooperative?.scope ?? null, foundation: audited ? { rule: foundation } : null, privateAssets: e?.law === 'merchant' && e.publicity === true }, fy.end) }
}

type Amounts = Map<string, { now: number; before: number }>
type FiledStep = Pick<Step, 'id' | 'position' | 'text' | 'own' | 'state' | 'note'>
/** The way from the steps on file to the areas wanted now. What somebody worked on, added or signed stays. */
function difference(db: Db, fileId: number, areas: Position[], amounts: Amounts, steps: FiledStep[]) {
  const kept = new Set([...db.all<{ position: string }>('SELECT position FROM auditSigns WHERE fileId = ?', [fileId]), ...db.all<{ position: string }>('SELECT position FROM auditPapers WHERE fileId = ?', [fileId])].map((r) => r.position))
  const wanted = areas.filter((p) => { const a = amounts.get(p.key); return !p.match || a?.now || a?.before })
  const add = wanted.filter((p) => !kept.has(p.key)).flatMap((p) => p.steps.filter((text) => !steps.some((s) => s.position === p.key && s.text === text)).map((text) => ({ position: p.key, text })))
  const remove = steps.filter((s) => !s.own && s.state === 'open' && !s.note && !kept.has(s.position) && !areas.some((p) => p.key === s.position && p.steps.includes(s.text)))
  return { wanted, add, remove }
}
const stepsOf = (db: Db, fileId: number) => db.all<FiledStep>('SELECT id, position, text, own, state, note FROM auditSteps WHERE fileId = ? ORDER BY id', [fileId])

/** Brings steps and risks in line with purpose and scope; a second run changes nothing. */
export function syncProgramme(db: Db, fileId: number, areas: Position[], amounts: Amounts): void {
  const before = new Set(stepsOf(db, fileId).map((s) => s.position))
  const { wanted, add, remove } = difference(db, fileId, areas, amounts, stepsOf(db, fileId))
  for (const s of remove) db.remove('auditSteps', s.id)
  for (const s of add) db.insert('auditSteps', { fileId, ...s })
  const now = new Set(stepsOf(db, fileId).map((s) => s.position))
  for (const p of wanted) if (p.risk && !before.has(p.key) && now.has(p.key)) db.insert('auditRisks', { fileId, position: p.key, ...p.risk })
  for (const p of [...positions, ...specialPositions]) if (p.risk && before.has(p.key) && !now.has(p.key)) db.run('DELETE FROM auditRisks WHERE fileId = ? AND position = ? AND title = ?', [fileId, p.key, p.risk.title])
}
/** Books, facts or the law on file moved the scope since the steps were laid out. */
export function programmeStale(db: Db, fileId: number, special: Special, amounts: Amounts): boolean {
  const steps = stepsOf(db, fileId)
  const { add, remove } = difference(db, fileId, special.areas, amounts, steps)
  const own = new Set(specialPositions.map((p) => p.key))
  // A step in other words is no other scope, except what the authority wants and until when.
  const moved = [...add.filter((s) => !steps.some((x) => x.position === s.position)), ...remove.filter((s) => !special.areas.some((p) => p.key === s.position))]
  return moved.some((s) => special.cooperative !== null || own.has(s.position)) || [...add, ...remove].some((s) => s.position === 'stiftReport')
}

export const reportOf = (client: Client, fy: FiscalYear, c: NonNullable<Special['cooperative']>, management: boolean) =>
  associationReport({ result: c.result, scope: c.scope, client: client.name, city: client.city ?? '', end: fy.end, management, noBoard: c.facts.noBoard })

export function associationPdf(db: Db, client: Client, fy: FiscalYear, view: FileView): Promise<Uint8Array> {
  const c = view.cooperative
  if (!c?.saved) throw new AppError('Für diese Prüfung ist noch kein Bericht nach § 58 GenG geschrieben.', undefined, 404)
  if (c.report.missing.length) throw new AppError(`Es fehlt noch: ${c.report.missing.join(', ')}.`)
  const open = view.finishedAt ? [] : openPoints(view)
  const words = (text: string): Content => ({ text, margin: [0, 0, 0, 5], lineHeight: 1.15 })
  const signature: Content = { unbreakable: true, margin: [0, 24, 0, 0], stack: [
    { text: `${c.result.place || '____________________'}, den ____________________` },
    { text: '______________________________________', margin: [0, 40, 0, 0] },
    { text: `Unterschrift für den Prüfungsverband${c.result.association ? ` (${c.result.association})` : ''}`, style: 'muted' },
    { text: 'Der Prüfungsverband unterzeichnet den Bericht und legt ihn vor (§ 58 Abs. 3 GenG).', style: 'muted', fontSize: 8, margin: [0, 10, 0, 0] },
  ] }
  const content: Content[] = [
    ...(open.length ? [{ margin: [0, 0, 0, 12], table: { widths: ['*'], body: [[{ stack: [{ text: 'Entwurf. Vor der Unterschrift ist noch offen:', bold: true }, { ul: open }] }]] }, layout: { hLineColor: '#b08020', vLineColor: '#b08020' } } satisfies Content] : []),
    { text: c.report.to, margin: [0, 0, 0, 8] },
    ...c.report.sections.flatMap((s): Content[] => [{ text: s.title, style: 'h2' }, ...s.text.map(words)]),
    signature,
    { text: 'Zusammengefasstes Ergebnis', style: 'h2', pageBreak: 'before' },
    { text: 'Für die Mitglieder, die es einsehen können (§ 59 Abs. 1 GenG).', style: 'muted', margin: [0, 0, 0, 6] },
    ...c.report.summary.map(words),
  ]
  return reportPdf(db, client, { title: c.report.title, subtitle: `Prüfungszeitraum ${formatDate(c.result.from)} bis ${formatDate(c.result.until)}`, content, draft: open.length > 0 })
}
export const associationFile = (client: Client, fy: FiscalYear): string => `Bericht nach § 58 GenG ${client.name} ${fy.name.replace('/', '-')}.pdf`

export const specialRoutes = {
  'GET /audit/:clientId/association/:id': async (c: RouteCtx) => {
    const mandant = c.requireClient(Number(c.params.clientId), 'beratung:read')
    c.requireClient(mandant.id, 'rewe:read')
    const file: AuditFile = getFile(c.db, mandant.id, Number(c.params.id), false)
    const fy = fiscalYear(c.db, mandant.id, file.fiscalYearId)
    return fileResponse(await associationPdf(c.db, mandant, fy, viewFile(c.db, mandant, fy, file)), associationFile(mandant, fy), 'application/pdf', true)
  },
}
