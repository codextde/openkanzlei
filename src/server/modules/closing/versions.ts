import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { saveDocument } from '../files/service.ts'
import { fileName } from '../reports/package.ts'
import { accountsDocument, declarationPdf, renderAccounts } from './document.ts'
import { disclosed, publicationPdf } from './disclosure.ts'
import { gapName } from './notes.ts'
import { partsOf, reportSettings } from './reportParts.ts'
import { logClosing } from './store.ts'
import { points, sizeOf, snapshot, statementOf, steps } from './workbench.ts'

export const versionKinds = { accounts: 'Jahresabschluss', bank: 'Jahresabschluss für Kreditinstitute', declaration: 'Vollständigkeitserklärung', publication: 'Abschluss zur Offenlegung' } as const
export type VersionKind = keyof typeof versionKinds
export const versionName = (kind: string, client: Pick<Client, 'profitMethod'>) => (client.profitMethod === 'euer' && kind === 'accounts' ? 'Gewinnermittlung' : (versionKinds[kind as VersionKind] ?? kind))

const pdfOf = (db: Db, client: Client, fy: FiscalYear, kind: VersionKind, draft: boolean): Promise<Uint8Array> => {
  if (kind === 'declaration') return declarationPdf(db, client, fy)
  if (kind === 'publication') return publicationPdf(db, client, fy, draft)
  return renderAccounts(accountsDocument(db, client, fy, { draft, bank: kind === 'bank' }), client, fy, draft)
}
export { pdfOf as closingPdf }

/** A final version must not show gaps; a draft may. */
export function gapsOf(db: Db, client: Client, fy: FiscalYear, kind: VersionKind): string[] {
  if (kind === 'declaration') return []
  if (kind !== 'publication') return accountsDocument(db, client, fy, { draft: true, bank: kind === 'bank' }).missing.map((m) => gapName(client, m))
  const { annex, notes, management } = disclosed(db, client, fy)
  return [...new Set([...(annex?.missing ?? []), ...(notes?.missing ?? []), ...(management?.missing ?? [])])].map((m) => gapName(client, m))
}

/** Steps that come after the certificate. */
const afterwards = ['ja.besprechung', 'ja.feststellung', 'ja.ebilanz', 'ja.offenlegung', 'ja.archiv']
/** What the certificate states about the work and nobody has recorded yet. */
export function certificateProblems(db: Db, client: Client, fy: FiscalYear): string[] {
  const settings = reportSettings(db, fy)
  if (client.profitMethod !== 'bilanz' || settings.assurance === 'none') return []
  const s = statementOf(db, fy)
  const size = sizeOf(db, client, fy, s)
  if (!partsOf(client, size?.size ?? null, settings).bescheinigung.on) return []
  const list = steps(db, client, fy, s, size).filter((x) => x.key && !afterwards.includes(x.key))
  const open = (...keys: string[]) => keys.filter((key) => list.some((x) => x.key === key && x.status !== 'done' && x.status !== 'none')).map((key) => `Schritt „${list.find((x) => x.key === key)!.title}“`)
  const waiting = points(db, fy).filter((p) => p.status === 'open').length
  const asked = waiting ? [`${waiting} ${waiting === 1 ? 'offener Punkt' : 'offene Punkte'}`] : []
  if (settings.assurance === 'without') return open('ja.auftrag')
  if (settings.assurance === 'plausibility') return [...open('ja.auftrag', 'ja.guv_vergleich', 'ja.rohgewinn'), ...asked]
  const rest = list.filter((x) => x.status !== 'done' && x.status !== 'none').length
  return [...(rest ? [`${rest} ${rest === 1 ? 'Arbeitsschritt ist' : 'Arbeitsschritte sind'} offen`] : []), ...asked]
}

/** Sets the PDF, files it and remembers the balances, so that later changes can be told apart. */
export async function createVersion(db: Db, client: Client, fy: FiscalYear, input: { kind: VersionKind; draft: boolean; note: string | null }, userId: number | null): Promise<{ id: number; documentId: number }> {
  const { kind, draft, note } = input
  if (!draft) {
    const gaps = gapsOf(db, client, fy, kind)
    if (gaps.length) throw new AppError(`In den Texten fehlen noch Angaben: ${gaps.slice(0, 6).join(', ')}${gaps.length > 6 ? ' und weitere' : ''}. Als Entwurf geht es trotzdem.`)
    const problems = kind === 'accounts' ? certificateProblems(db, client, fy) : []
    if (problems.length) throw new AppError(`Die Bescheinigung sagt mehr, als festgehalten ist: ${problems.join(', ')}. Erledigen Sie das im Jahresabschluss oder erstellen Sie einen Entwurf.`)
  }
  const bytes = await pdfOf(db, client, fy, kind, draft)
  const balances = client.profitMethod === 'bilanz' && kind !== 'declaration' ? snapshot(statementOf(db, fy)) : {}
  return db.tx(() => {
    const version = (db.value<number>('SELECT MAX(version) FROM closingVersions WHERE fiscalYearId = ? AND kind = ?', [fy.id, kind]) ?? 0) + 1
    const title = `${versionName(kind, client)} ${fy.name}${draft ? ' Entwurf' : ''}${version > 1 ? ` (${version})` : ''}`
    const documentId = saveDocument(db, { clientId: client.id, name: fileName([title, client.name], 'pdf'), mime: 'application/pdf', bytes, kind: 'report', status: 'filed', title, date: fy.end, source: 'closing', userId, data: { fiscalYearId: fy.id, kind, version, draft } })
    const id = db.insert('closingVersions', { clientId: client.id, fiscalYearId: fy.id, version, kind, draft: draft ? 1 : 0, documentId, balances: JSON.stringify(balances), note, createdAt: new Date().toISOString(), createdBy: userId })
    logClosing(db, fy, userId, `version:${kind}`, title)
    return { id, documentId }
  })
}

export interface VersionRow {
  id: number
  kind: VersionKind
  version: number
  draft: number
  documentId: number
}
/** Newest finished version of a kind. */
export const finalVersion = (db: Db, fy: FiscalYear, kind: VersionKind): VersionRow | null =>
  db.one<VersionRow>('SELECT id, kind, version, draft, documentId FROM closingVersions WHERE fiscalYearId = ? AND clientId = ? AND kind = ? AND draft = 0 ORDER BY id DESC LIMIT 1', [fy.id, fy.clientId, kind])
