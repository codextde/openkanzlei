import { z } from 'zod'
import { localDay, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { type FirmForm, firmForms, liabilityLimits } from '../../../core/practice/offer.ts'
import { writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx, firm, zCents, zId } from '../../module.ts'
import { type Approval, approvers, notify, onApprovalAnswered, requestApproval } from '../portal/service.ts'
import { getSetting, setSetting } from '../system/settings.ts'
import type { PaperRow } from './crm.ts'
import { engagementKinds, type EngagementKind, paperKinds } from './kinds.ts'
import { letterTemplate, letterTemplates } from './letters.ts'
import { createLetter } from './post.ts'
import { mustLeadFirm, mustSee, rowOf } from './rights.ts'

/** What the firm agreed with its insurer; the limits of its contracts hang on it. */
export interface LiabilitySettings {
  form: FirmForm
  /** Cover per case. */
  insured: number | null
  /** Limit in the general terms. */
  terms: number
}
export function liabilitySettings(db: Db): LiabilitySettings {
  const own = getSetting<Partial<LiabilitySettings>>(db, 'practice.liability', {})
  const form = own.form ?? 'single'
  return { form, insured: own.insured ?? null, terms: own.terms ?? liabilityLimits(form).terms }
}

/** Drafts from the templates that become agreements in the client's file. */
export function createPapers(c: Ctx, i: { clientId: number; keys: string[]; values: Record<string, string>; limit?: number | null }): number[] {
  const s = liabilitySettings(c.db)
  const limits = liabilityLimits(s.form)
  if (i.limit && i.limit < limits.agreed) throw new AppError(`Weniger als ${formatEuro(limits.agreed)} lässt das Gesetz nicht zu (§ 67a Abs. 1 Nr. 1 StBerG, Mindestversicherungssumme).`, 'limit')
  if (i.keys.includes('auftragsbedingungen') && (!s.insured || s.insured < s.terms)) throw new AppError(`Die Auftragsbedingungen begrenzen die Haftung auf ${formatEuro(s.terms)}. Das gilt nur, wenn Ihre Versicherung so viel deckt. Bitte zuerst unter „Haftung“ eintragen, wie hoch Sie versichert sind.`, 'insured')
  const values = { ...i.values, 'haftung.bedingungen': formatEuro(s.terms), ...(i.limit ? { 'haftung.einzeln': formatEuro(i.limit) } : {}) }
  return i.keys.map((key) => {
    if (!letterTemplate(c.db, key).paper) throw new AppError('Diese Vorlage ist keine Vereinbarung.')
    return createLetter(c.db, { clientId: i.clientId, templateKey: key, values, userId: c.user.id, userName: c.user.name })
  })
}

export const paperApi = {
  paperTemplates: firm('kanzlei:read', { clientId: zId }, (c, i) => {
    mustSee(c, i.clientId, 'read')
    const year = Number(today().slice(0, 4))
    const kinds = c.db.all<{ kind: EngagementKind; title: string }>('SELECT DISTINCT kind, title FROM engagements WHERE clientId = ? AND year >= ? AND parentId IS NULL ORDER BY year, id', [i.clientId, year])
    return {
      templates: letterTemplates(c.db).filter((t) => t.paper && !t.archived).map((t) => ({ key: t.key, name: t.name, paper: t.paper!, kind: paperKinds[t.paper!] })),
      services: [...new Set(kinds.map((k) => (k.kind === 'other' || k.kind === 'advice' ? k.title.replace(/ \d{4}$/, '') : engagementKinds[k.kind])))],
      liability: { ...liabilitySettings(c.db), limits: liabilityLimits(liabilitySettings(c.db).form) },
      portal: approvers(c.db, i.clientId, 'stammdaten').length > 0,
    }
  }),
  createPapers: firm('kanzlei:write', { clientId: zId, keys: z.array(z.string().max(60)).min(1, 'Bitte mindestens ein Dokument wählen').max(10), beginn: z.string().max(20), services: z.string().trim().max(4000), limit: zCents.positive().nullable(), partners: z.string().trim().max(500).optional() }, (c, i) => {
    mustSee(c, i.clientId)
    if (i.keys.includes('haftung') && !i.limit) throw new AppError('Welcher Höchstbetrag ist besprochen?', 'limit')
    const ids = createPapers(c, { clientId: i.clientId, keys: i.keys, limit: i.limit, values: { beginn: i.beginn, leistungen: i.services.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => (l.startsWith('- ') ? l : `- ${l}`)).join('\n'), bearbeitende: i.partners ?? '' } })
    c.audit('create', 'papers', i.clientId, { keys: i.keys })
    return { ids }
  }),
  saveLiability: firm('kanzlei:write', { form: z.enum(Object.keys(firmForms) as [FirmForm]), insured: zCents.positive().nullable(), terms: zCents.positive() }, (c, i) => {
    mustLeadFirm(c)
    const { terms, agreed } = liabilityLimits(i.form)
    if (i.insured !== null && i.insured < agreed) throw new AppError(`Die Mindestversicherungssumme beträgt ${formatEuro(agreed)} (§ 52 DVStB, § 55f StBerG).`, 'insured')
    if (i.terms < terms) throw new AppError(`In vorformulierten Bedingungen sind mindestens ${formatEuro(terms)} nötig, das Vierfache der Mindestversicherungssumme (§ 67a Abs. 1 Nr. 2 StBerG).`, 'terms')
    setSetting(c.db, 'practice.liability', i)
    c.audit('save', 'liability', null, i)
    return true
  }),
  /** The client confirms in the portal: enough where the law asks for Textform (§ 126b BGB). */
  askForPaper: firm('kanzlei:write', { id: zId }, (c, i) => {
    const p = rowOf<PaperRow>(c, 'clientPapers', i.id, 'Dieses Dokument')
    if (!p.documentId) throw new AppError('Zu diesem Dokument gibt es noch keine Datei.')
    if (p.status === 'signed' || p.status === 'revoked') throw new AppError('Dieses Dokument wartet nicht auf eine Unterschrift.')
    if (approvers(c.db, p.clientId, 'stammdaten').length === 0) throw new AppError('Beim Mandanten darf noch niemand im Portal freigeben. Bitte erst einen Zugang mit Freigaberecht einrichten.')
    requestApproval(c.db, { clientId: p.clientId, ref: `paper:${p.id}`, area: 'stammdaten', title: p.title, message: 'Bitte lesen Sie das Dokument. Mit der Freigabe stimmen Sie ihm in Textform zu.', documentId: p.documentId, userId: c.user.id, needed: 1 })
    c.db.update('clientPapers', p.id, { status: 'sent' })
    c.audit('request', 'paper', p.id)
    return true
  }),
}

onApprovalAnswered((db: Db, a: Approval) => {
  const id = Number(/^paper:(\d+)$/.exec(a.ref)?.[1])
  const p = id ? db.one<PaperRow & { createdBy: number | null }>('SELECT * FROM clientPapers WHERE id = ? AND clientId = ?', [id, a.clientId]) : null
  if (!p || p.status !== 'sent' || !['approved', 'rejected'].includes(a.status)) return
  const signed = a.status === 'approved'
  const note = [p.note, `${signed ? 'Im Portal bestätigt' : 'Im Portal abgelehnt'} von ${a.answeredBy ?? 'unbekannt'}${a.comment ? `: ${a.comment}` : ''}`].filter(Boolean).join('\n')
  db.update('clientPapers', id, signed ? { status: 'signed', signedAt: localDay(a.answeredAt) ?? today(), note } : { note })
  writeAudit(db, null, a.clientId, signed ? 'sign' : 'refuse', 'paper', id, { by: a.answeredBy })
  if (p.createdBy) notify(db, { userId: p.createdBy, clientId: a.clientId, title: `${p.title}: ${signed ? 'bestätigt' : 'abgelehnt'}`, href: `/mandanten?id=${a.clientId}` })
})
