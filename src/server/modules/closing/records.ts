import { isAudit } from '../../../core/audit/programme.ts'
import { formatDate, today } from '../../../core/dates.ts'
import { entityOf, from } from '../../../core/closing/entity.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError } from '../../module.ts'
import { auditPurpose } from '../audit/service.ts'
import type { FiscalYear } from '../clients/index.ts'
import { type AssessmentKind, assessmentKinds } from '../taxes/states.ts'
import { closingData, logClosing, saveClosingData } from './store.ts'

/** What is on record about a year. The report and the certificate may state nothing else about the case. */

/** Declaration of completeness that came back signed. */
export interface Declaration {
  signedOn: string
  signedBy: string
  documentId: number | null
}
export function declarationOf(db: Db, fy: FiscalYear): Declaration | null {
  const d = closingData<Partial<Declaration>>(db, fy, 'declaration', {})
  return d.signedOn && d.signedBy ? { signedOn: d.signedOn, signedBy: d.signedBy, documentId: d.documentId ?? null } : null
}
export function saveDeclaration(db: Db, fy: FiscalYear, d: Declaration | null, userId: number | null): void {
  if (d) {
    if (d.signedOn < fy.end) throw new AppError(`Die Erklärung gilt für den ganzen Abschluss. Die Unterschrift muss nach dem Stichtag ${formatDate(fy.end)} liegen.`, 'signedOn')
    if (d.signedOn > today()) throw new AppError('Der Tag der Unterschrift liegt in der Zukunft.', 'signedOn')
    if (d.documentId && !db.value('SELECT id FROM documents WHERE id = ? AND clientId = ?', [d.documentId, fy.clientId])) throw new AppError('Dieses Dokument gibt es nicht.', 'documentId')
  }
  saveClosingData(db, fy, 'declaration', d ?? {})
  logClosing(db, fy, userId, d ? 'declared' : 'undeclared', d && `${d.signedBy}, ${formatDate(d.signedOn)}`)
}

const listed = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} und ${items.at(-1)}` : (items[0] ?? ''))

/** Who made the entries of the year; undefined when they came from another program or nobody is on record. */
function bookedBy(db: Db, fy: FiscalYear): string | undefined {
  const kinds = db.all<{ kind: string }>("SELECT DISTINCT CASE WHEN e.origin LIKE 'import%' THEN 'import' ELSE u.kind END AS kind FROM entries e JOIN users u ON u.id = e.createdBy WHERE e.fiscalYearId = ? AND e.phase = 'run'", [fy.id]).map((r) => r.kind)
  if (kinds.includes('import')) return undefined
  const { venture } = entityOf(getClient(db, fy.clientId))
  if (kinds.includes('staff')) return kinds.length > 1 ? `gemeinsam mit ${venture.dat} geführte Buchführung` : 'von uns geführte Buchführung'
  return kinds.length ? `${from(venture)} geführte Buchführung` : undefined
}

/** Values nobody can type over: they follow what is on record. */
export const fixedValues = ['unterlagen', 'erklaerung_von', 'erklaerung_datum', 'satz_keine_pruefung', 'bescheide_vorbehalt']
export interface Records {
  flags: Record<string, boolean>
  values: Record<string, string>
}
export function recordsOf(db: Db, fy: FiscalYear): Records {
  const done = new Set(db.all<{ key: string }>("SELECT key FROM closingSteps WHERE fiscalYearId = ? AND key IS NOT NULL AND status = 'done'", [fy.id]).map((r) => r.key))
  const declaration = declarationOf(db, fy)
  const purpose = auditPurpose(db, fy)
  const audited = purpose !== null && isAudit(purpose)
  const papers = [done.has('ja.inventur') && 'das Inventar', db.value('SELECT 1 FROM assets WHERE clientId = ? AND acquired <= ? LIMIT 1', [fy.clientId, fy.end]) && 'das Anlagenverzeichnis', done.has('ja.rechtsgrundlagen') && (entityOf(getClient(db, fy.clientId)).registered ? 'Verträge und Registerauszug' : 'Verträge und Nachweise zur Rechtsform'), done.has('ja.bank') && 'die Kontoauszüge zum Stichtag'].filter((x): x is string => Boolean(x))
  const reserved = db.all<{ kind: AssessmentKind; year: number }>("SELECT DISTINCT kind, year FROM taxAssessments WHERE clientId = ? AND reserved = 1 AND kind NOT IN ('vest', 'vkst', 'vgewst') AND date <= ? AND id NOT IN (SELECT amends FROM taxAssessments WHERE amends IS NOT NULL) ORDER BY year, kind", [fy.clientId, today()]).map((a) => `${assessmentKinds[a.kind]} ${a.year}`)
  const origin = bookedBy(db, fy)
  return {
    flags: { auftrag_liegt_vor: done.has('ja.auftrag'), erklaerung_unterschrieben: declaration !== null, bescheide_vorbehalt: reserved.length > 0 },
    values: {
      ...(origin ? { herkunft_buchfuehrung: origin } : {}), unterlagen: papers.length ? `, dazu ${listed(papers)}` : '',
      ...(declaration ? { erklaerung_von: declaration.signedBy, erklaerung_datum: formatDate(declaration.signedOn) } : {}),
      satz_keine_pruefung: audited ? '' : ' Eine Prüfung nach §§ 316 ff. HGB war nicht Gegenstand des Auftrags.', bescheide_vorbehalt: reserved.join(', '),
    },
  }
}

/** Sentences the report leaves out, because nothing is on record; with the page where that is done. */
export function unproven(db: Db, fy: FiscalYear): { key: 'order' | 'declaration'; text: string }[] {
  const { flags } = recordsOf(db, fy)
  return [
    ...(flags.auftrag_liegt_vor ? [] : [{ key: 'order' as const, text: 'Der Auftrag, bis der Schritt „Auftrag und Umfang klären“ erledigt ist' }]),
    ...(flags.erklaerung_unterschrieben ? [] : [{ key: 'declaration' as const, text: 'Die Vollständigkeitserklärung, bis Sie die Unterschrift eintragen' }]),
  ]
}
