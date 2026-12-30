import { z } from 'zod'
import { entityOf } from '../../../../core/closing/entity.ts'
import { fieldLabel } from '../../../../core/closing/fieldLabels.ts'
import { noteSections } from '../../../../core/closing/notes.ts'
import { tableKeys } from '../../../../core/closing/noteTables.ts'
import { reportChapters } from '../../../../core/closing/reportText.ts'
import { AppError, zDate, zId } from '../../../module.ts'
import { namesFor, requireLink } from '../../documents/access.ts'
import { previousYear } from '../../reports/data.ts'
import { approvalOf, closeChecks, closeYear, closingEvents, releaseAccounts, reopenYear } from '../close.ts'
import { disclosureView, publicationDeadline, publicationOf, savePublication } from '../disclosure.ts'
import { noteAnswers, saveNoteAnswers } from '../facts.ts'
import { copyNotes, editNote, gapName, noteDocument, noteKinds, type NoteKind, questionText, resetNote } from '../notes.ts'
import { saveNoteTable } from '../noteTables.ts'
import { declarationOf, fixedValues, saveDeclaration, unproven } from '../records.ts'
import { assuranceNames, partNames, partsOf, reportSettings, saveReportSettings } from '../reportParts.ts'
import { certificateProblems, createVersion, gapsOf, versionKinds, versionName } from '../versions.ts'
import { sizeOf, statementOf, versions } from '../workbench.ts'
import { inYear, openYear } from './kit.ts'

const zText = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable()
const zKind = z.enum(Object.keys(versionKinds) as [keyof typeof versionKinds])
const zFlags = z.record(z.string().max(60), z.boolean())

export const reportApi = {
  report: inYear('abschluss:read', {}, ({ db, client, fy }) => {
    const settings = reportSettings(db, fy)
    const size = client.profitMethod === 'bilanz' ? (sizeOf(db, client, fy)?.size ?? null) : null
    const parts = partsOf(client, size, settings)
    return {
      settings, size, parts: Object.entries(parts).filter(([, p]) => p.possible).map(([key, p]) => ({ key: key as keyof typeof partNames, name: partNames[key as keyof typeof partNames], ...p })), assurances: assuranceNames,
      gaps: gapsOf(db, client, fy, 'accounts'), certificate: certificateProblems(db, client, fy), unproven: parts.bericht.on && client.profitMethod === 'bilanz' ? unproven(db, fy) : [], declaration: declarationOf(db, fy), versions: versions(db, fy).map((v) => ({ ...v, name: versionName(v.kind, client) })), approval: approvalOf(db, fy),
    }
  }),
  saveReport: openYear('abschluss:write', { method: z.enum(['gkv', 'ukv']), gross: z.boolean(), full: z.boolean(), assurance: z.enum(['none', 'without', 'plausibility', 'comprehensive']), parts: z.partialRecord(z.enum(Object.keys(partNames) as [keyof typeof partNames]), z.boolean()) }, ({ db, fy }, { method, gross, full, assurance, parts }) => {
    saveReportSettings(db, fy, { method, gross, full, assurance, parts })
    return true
  }),

  notes: inYear('abschluss:read', { kind: z.enum(noteKinds as [NoteKind, ...NoteKind[]]) }, ({ db, client, fy }, i) => {
    const s = statementOf(db, fy)
    const size = client.profitMethod === 'bilanz' ? sizeOf(db, client, fy, s) : null
    const { assurance } = reportSettings(db, fy)
    const extra: Record<string, boolean> = i.kind === 'bescheinigung' ? { auftrag_ohne_beurteilung: assurance === 'without', auftrag_plausibilitaet: assurance === 'plausibility', auftrag_umfassend: assurance === 'comprehensive' } : {}
    const doc = noteDocument(db, client, fy, s, size, i.kind, extra)
    const used = new Set(doc.sections.flatMap((x) => x.items.flatMap((n) => [...n.text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]!))))
    const answers = noteAnswers(db, fy)
    return {
      sections: doc.sections, tables: doc.values.tables, forms: doc.values.forms, missing: doc.missing.map((name) => ({ name, label: gapName(client, name) })),
      questions: doc.questions.map((key) => ({ key, text: questionText(client, key), value: doc.flags[key] ?? null, own: key in answers.flags })),
      values: [...used].filter((name) => !fixedValues.includes(name)).map((name) => ({ name, label: fieldLabel(name, entityOf(client)), computed: doc.values.computed[name] ?? null, own: answers.values[name] ?? null })),
      previous: previousYear(db, fy)?.name ?? null,
    }
  }),
  editNote: openYear('abschluss:write', { id: z.string().max(80), section: z.string().max(60), title: z.string().trim().max(200), text: z.string().trim().max(20_000).nullable(), included: z.boolean() }, ({ db, fy }, { id, section, title, text, included }) => {
    if (!(section in noteSections) && !(section in reportChapters)) throw new AppError('Diesen Abschnitt gibt es nicht.')
    return editNote(db, fy, { id, section, title, text, included })
  }),
  resetNote: openYear('abschluss:write', { id: z.string().max(80) }, ({ db, fy }, i) => (resetNote(db, fy, i.id), true)),
  copyNotes: openYear('abschluss:write', {}, ({ db, fy }) => {
    const before = previousYear(db, fy)
    if (!before) throw new AppError('Es gibt kein Vorjahr.')
    copyNotes(db, before, fy)
    return true
  }),
  /** null takes an answer back. */
  saveAnswers: openYear('abschluss:write', { flags: zFlags.default({}), values: z.record(z.string().max(60), z.string().trim().max(2000).nullable()).default({}) }, ({ db, fy }, i) => {
    const answers = noteAnswers(db, fy)
    const values = Object.fromEntries(Object.entries({ ...answers.values, ...i.values }).filter((e): e is [string, string] => Boolean(e[1])))
    saveNoteAnswers(db, fy, { ...answers, flags: { ...answers.flags, ...i.flags }, values })
    return true
  }),
  /** null brings the proposal of the program back. */
  saveNoteTable: openYear('abschluss:write', { table: z.enum(tableKeys), rows: z.array(z.record(z.string().max(20), z.union([z.string().max(500), z.number(), z.null()]))).max(200).nullable() }, ({ db, fy }, i) => (saveNoteTable(db, fy, i.table, i.rows), true)),

  /** null takes the signature back. */
  saveDeclaration: openYear('abschluss:write', { declaration: z.object({ signedOn: zDate, signedBy: z.string().trim().min(2, 'Bitte eintragen, wer unterschrieben hat').max(120), documentId: zId.nullable() }).nullable() }, (c, i) => {
    const { db, fy, user, audit } = c
    requireLink(c, c.clientId, i.declaration?.documentId, declarationOf(db, fy)?.documentId)
    saveDeclaration(db, fy, i.declaration, user.id)
    audit('update', 'closingDeclaration', fy.id, i.declaration)
    return true
  }),
  createVersion: inYear('abschluss:write', { kind: zKind, draft: z.boolean(), note: zText(500) }, async ({ db, client, fy, user, audit }, i) => {
    const result = await createVersion(db, client, fy, { kind: i.kind, draft: i.draft, note: i.note }, user.id)
    audit('create', 'closingVersion', result.id, { kind: i.kind, draft: i.draft })
    return result
  }),
  release: inYear('abschluss:write', { message: zText(2000) }, ({ db, client, fy, user }, i) => releaseAccounts(db, client, fy, i.message, user.id)),

  closing: inYear('abschluss:read', {}, ({ db, client, fy }) => ({ year: fy, checks: fy.status === 'open' ? closeChecks(db, client, fy) : [], events: closingEvents(db, fy), approval: approvalOf(db, fy) })),
  close: inYear('abschluss:commit', {}, ({ db, client, fy, user }) => (closeYear(db, client, fy, user.id), true)),
  reopen: inYear('abschluss:commit', { reason: z.string().trim().min(5, 'Bitte den Grund nennen').max(500) }, ({ db, client, fy, user }, i) => (reopenYear(db, client, fy, user, i.reason), true)),

  disclosure: inYear('abschluss:read', {}, (c) => {
    const view = disclosureView(c.db, c.client, c.fy)
    return view.must ? { ...view, proof: namesFor(c, c.clientId)(view.state?.proofId ?? null, view.proof) } : view
  }),
  saveDisclosure: inYear('abschluss:write', { way: z.enum(['publish', 'deposit']), approvedOn: zDate.nullable(), sentOn: zDate.nullable(), orderNumber: zText(60), publishedOn: zDate.nullable(), proofId: zId.nullable(), note: zText(1000) }, (c, { way, approvedOn, sentOn, orderNumber, publishedOn, proofId, note }) => {
    const { db, client, fy, user, audit } = c
    requireLink(c, c.clientId, proofId, publicationOf(db, fy)?.proofId)
    publicationDeadline(db, client, fy)
    savePublication(db, client, fy, { way, approvedOn, sentOn, orderNumber, publishedOn, proofId, note }, user.id)
    audit('update', 'closingPublication', fy.id, { way, approvedOn, sentOn, orderNumber, publishedOn })
    return true
  }),
}
