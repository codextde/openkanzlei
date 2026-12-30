import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { type AuditedAccounts, type OpinionInput, type OpinionKind, opinionKinds, opinionText } from '../../../core/audit/opinion.ts'
import { isAudit, type Purpose } from '../../../core/audit/programme.ts'
import { formatDate } from '../../../core/dates.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, client, fileResponse, type RouteCtx, zId } from '../../module.ts'
import { reportPdf } from '../../pdf.ts'
import { type FiscalYear, fiscalYear } from '../clients/index.ts'
import { entityAt } from '../closing/publicity.ts'
import { partsOf, reportSettings } from '../closing/reportParts.ts'
import { sizeOf } from '../closing/workbench.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { type AuditFile, type FileView, getFile, openPoints, type Plan, viewFile } from './file.ts'

/** The result after § 322 HGB as a text to sign. The signature itself stays outside: only an auditor may give it (paragraph 7, § 319). */

export type Opinion = Pick<OpinionInput, 'kind' | 'report' | 'reason' | 'concern' | 'emphasis' | 'exhausted' | 'foundation'> & { place: string }

/** What the text may say: the parts of these accounts and the work on file. Null where there is no opinion. */
export function auditedAccounts(db: Db, client: Client, fy: FiscalYear, purpose: Purpose, work: Pick<AuditedAccounts, 'samples' | 'goingConcern' | 'foundation'>): AuditedAccounts | null {
  if (!isAudit(purpose) || client.profitMethod !== 'bilanz') return null
  const size = sizeOf(db, client, fy)?.size ?? null
  const parts = partsOf(client, size, reportSettings(db, fy))
  return {
    ...work, entity: entityAt(db, client, fy),
    notes: parts.anhang.on ? 'full' : parts.unterBilanz.on ? 'below' : 'none', management: parts.lage.on, managementDue: parts.lage.must && purpose === 'statutory', optional: client.legalForm === 'eg' && size !== 'gross',
  }
}
export function opinionOf(client: Client, fy: FiscalYear, file: AuditFile, accounts: AuditedAccounts | null) {
  const opinion = json<Opinion | null>(file.opinion, null)
  return opinion && accounts && { ...opinion, text: opinionText({ ...opinion, accounts, client: client.name, city: client.city ?? '', start: fy.start, end: fy.end }) }
}

const zPart = z.string().trim().max(6000)
export const opinionApi = {
  opinionPlace: client('beratung:read', {}, (c) => getSetting<FirmProfile>(c.db, 'firm', { name: '' }).city ?? ''),
  saveOpinion: client('beratung:write', { id: zId, opinion: z.object({ kind: z.enum(Object.keys(opinionKinds) as [OpinionKind]), report: z.boolean(), reason: zPart, concern: zPart, emphasis: zPart, exhausted: z.boolean().default(false), foundation: z.union([z.literal(false), z.object({ capital: z.enum(['kept', 'lost']), use: z.enum(['met', 'not']), reason: zPart })]).nullable().optional(), place: z.string().trim().max(80) }).nullable() }, (c, i) => {
    const file = getFile(c.db, c.clientId, i.id)
    if (i.opinion && !isAudit(json<Plan>(file.plan, null as never).purpose)) throw new AppError('Ein Bestätigungsvermerk gehört nur zu einer Prüfung. Bei einer Plausibilitätsbeurteilung oder einer internen Durchsicht gibt es ihn nicht.')
    if (i.opinion) {
      const { accounts } = viewFile(c.db, c.client, fiscalYear(c.db, c.clientId, file.fiscalYearId), file)
      if (!accounts) throw new AppError('Ein Bestätigungsvermerk gehört zu einem Jahresabschluss mit Bilanz. Dieser Mandant ermittelt den Gewinn anders.')
      if (i.opinion.report && !accounts.management) throw new AppError('Dieser Abschluss hat keinen Lagebericht. Schalten Sie ihn unter Bericht und Anhang ein, wenn er mitgeprüft wurde.')
    }
    c.db.update('auditFiles', file.id, { opinion: i.opinion && JSON.stringify(i.opinion) })
    c.audit('opinion', 'auditFile', file.id, { kind: i.opinion?.kind ?? null })
    return true
  }),
}

/** A draft with watermark and the list of open points, as long as there are any. */
export function opinionContent(view: FileView): { draft: boolean; content: Content[] } {
  const o = view.opinion
  const association = view.accounts?.entity.law === 'cooperative'
  const open = view.finishedAt ? [] : openPoints(view)
  if (!o) throw new AppError('Für diese Prüfung ist noch kein Prüfungsurteil gewählt.', undefined, 404)
  if (o.text.missing.length) throw new AppError(`Es fehlt noch: ${o.text.missing.join(', ')}.`)
  const content: Content[] = [
    ...(open.length ? [{ margin: [0, 0, 0, 12], table: { widths: ['*'], body: [[{ stack: [{ text: 'Entwurf. Vor der Unterschrift ist noch offen:', bold: true }, { ul: open }] }]] }, layout: { hLineColor: '#b08020', vLineColor: '#b08020' } } satisfies Content] : []),
    { text: o.text.title, fontSize: 14, bold: true, margin: [0, 0, 0, 6] },
    { text: o.text.to, margin: [0, 0, 0, 8] },
    ...o.text.sections.flatMap((s): Content[] => [{ text: s.title, style: 'h2' }, ...s.text.map((text): Content => ({ text, margin: [0, 0, 0, 5], lineHeight: 1.15 }))]),
    { unbreakable: true, margin: [0, 24, 0, 0], stack: [
      { text: `${o.place || '____________________'}, den ____________________` },
      { text: '______________________________________', margin: [0, 40, 0, 0] },
      { text: association ? 'Unterschrift für den Prüfungsverband' : 'Unterschrift Wirtschaftsprüfer', style: 'muted' },
      { text: association ? 'Gültig erst mit der Unterschrift des Prüfungsverbands (§ 58 Abs. 2 GenG, § 322 Abs. 7 HGB).' : 'Gültig erst mit der Unterschrift des Abschlussprüfers (§ 322 Abs. 7 HGB).', style: 'muted', fontSize: 8, margin: [0, 10, 0, 0] },
    ] },
  ]
  return { draft: open.length > 0, content }
}
export function opinionPdf(db: Db, client: Client, fy: FiscalYear, view: FileView): Promise<Uint8Array> {
  const { draft, content } = opinionContent(view)
  return reportPdf(db, client, { title: draft ? 'Entwurf: Ergebnis der Abschlussprüfung' : 'Ergebnis der Abschlussprüfung', subtitle: `Abschluss zum ${formatDate(fy.end)}`, content, draft })
}

export const opinionRoutes = {
  'GET /audit/:clientId/opinion/:id': async (c: RouteCtx) => {
    const mandant = c.requireClient(Number(c.params.clientId), 'beratung:read')
    c.requireClient(mandant.id, 'rewe:read')
    const file = getFile(c.db, mandant.id, Number(c.params.id), false)
    const fy = fiscalYear(c.db, mandant.id, file.fiscalYearId)
    return fileResponse(await opinionPdf(c.db, mandant, fy, viewFile(c.db, mandant, fy, file)), `Prüfungsurteil ${mandant.name} ${fy.name.replace('/', '-')}.pdf`, 'application/pdf', true)
  },
}
