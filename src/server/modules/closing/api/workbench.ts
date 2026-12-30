import { z } from 'zod'
import { entityOf } from '../../../../core/closing/entity.ts'
import { prepareMonths, sizeClasses } from '../../../../core/closing/size.ts'
import { addMonths, endOfMonth } from '../../../../core/dates.ts'
import { sum } from '../../../../core/money.ts'
import { colleague, getClient, visibleClients } from '../../../access.ts'
import { AppError, client, type Client, firm, zCents, zDate, zId } from '../../../module.ts'
import { type FiscalYear, saveClientSetting } from '../../clients/index.ts'
import { namesFor, requireLink } from '../../documents/access.ts'
import { requireStaff } from '../../portal/service.ts'
import { previousYear } from '../../reports/data.ts'
import { ebilanzFiling } from '../ebilanz.ts'
import { approvalOf } from '../close.ts'
import { publicityDeadlines } from '../disclosure.ts'
import { eurFiling } from '../eur/filing.ts'
import { carryDifferences, carryForward, closingSettings } from '../service.ts'
import { saveShareholder, shareholders } from '../shareholders.ts'
import { publicityState, publicityView, savePublicity } from '../publicity.ts'
import { sizeInput } from '../size.ts'
import { yearNames } from '../statement.ts'
import { saveClosingData } from '../store.ts'
import { finalVersion } from '../versions.ts'
import { askPoint, changesSinceVersion, closePoint, homeless, leadSheet, papers, points, progressOf, removePaper, removePoint, removeStep, reviewPaper, savePaper, savePoint, saveStep, setStep, sizeOf, statementOf, stepAreas, steps, versions } from '../workbench.ts'
import { inYear, openYear } from './kit.ts'

const zText = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable()
const zAccount = z.string().regex(/^\d{4,8}$/, 'Konto fehlt')
const zStatus = z.enum(['open', 'progress', 'done', 'none'])

export const workbenchApi = {
  overview: inYear('abschluss:read', {}, ({ db, user, client: c, fy }) => {
    const books = c.profitMethod === 'bilanz'
    const s = statementOf(db, fy)
    const size = books ? sizeOf(db, c, fy, s) : null
    const list = steps(db, c, fy, s, size)
    const approval = approvalOf(db, fy)
    const publicity = books ? publicityState(db, c, fy) : 'none'
    return {
      year: fy, books, total: s.total.aktiva, difference: s.difference, unassigned: books ? homeless(db, c, s) : [], profit: s.profit, previousProfit: s.previousProfit, opening: s.opening, size,
      // § 5 Abs. 1 PublG: three months for the very large ones without a size class.
      due: size ? endOfMonth(addMonths(fy.end, prepareMonths(size.size, entityOf(c), size.input.listed))) : publicity === 'duty' ? endOfMonth(addMonths(fy.end, 3)) : null,
      publicity,
      /** § 243 Abs. 3 HGB: other merchants have no fixed day. */
      inTime: books && entityOf(c).law === 'merchant',
      areas: stepAreas, steps: list, progress: progressOf(list), points: points(db, fy), changes: (books && changesSinceVersion(db, fy, s)?.length) || 0, versions: versions(db, fy),
      approval: approval && { status: approval.status, answeredBy: approval.answeredBy, answeredAt: approval.answeredAt, comment: approval.comment },
      staff: db.all<{ id: number; name: string }>(`SELECT id, name FROM users WHERE kind = 'staff' AND active = 1 AND ${colleague(user)} ORDER BY name`),
    }
  }),
  setStep: inYear('abschluss:write', { id: zId, status: zStatus.optional(), note: zText(2000).optional(), reviewed: z.boolean().optional() }, (c, { id, status, note, reviewed }) => (setStep(c.db, c.fy, id, { status, note, reviewed }, c.user.id), true)),
  saveStep: inYear('abschluss:write', { id: zId.optional(), section: z.string().max(40), title: z.string().trim().min(3, 'Titel fehlt').max(200), hint: zText(1000) }, (c, { id, section, title, hint }) => {
    if (!(section in stepAreas)) throw new AppError('Bitte einen Bereich wählen.', 'section')
    return saveStep(c.db, c.fy, { section, title, hint }, id)
  }),
  removeStep: inYear('abschluss:write', { id: zId }, (c, i) => (removeStep(c.db, c.fy, i.id), true)),

  lead: inYear('abschluss:read', {}, (c) => {
    const { db, fy } = c
    const s = statementOf(db, fy)
    const named = namesFor(c, c.clientId)
    return { rows: leadSheet(db, fy, s), papers: papers(db, fy).map((p) => ({ ...p, documentName: named(p.documentId, p.documentName) })), points: points(db, fy), total: s.total, years: yearNames(db, fy) }
  }),
  changes: inYear('abschluss:read', {}, ({ db, fy }) => {
    const last = versions(db, fy).find((v) => v.kind !== 'declaration')
    return { rows: changesSinceVersion(db, fy, statementOf(db, fy)) ?? [], since: last ? { at: last.createdAt, kind: last.kind, version: last.version } : null }
  }),
  savePaper: inYear('abschluss:write', { id: zId.optional(), position: z.string().max(60), title: z.string().trim().min(2, 'Titel fehlt').max(200), text: zText(20_000), documentId: zId.nullable() }, (c, { id, position, title, text, documentId }) => {
    requireLink(c, c.clientId, documentId, id ? c.db.value<number>('SELECT documentId FROM closingPapers WHERE id = ? AND clientId = ?', [id, c.clientId]) : null)
    return savePaper(c.db, c.fy, { position, title, text, documentId }, c.user.id, id)
  }),
  reviewPaper: inYear('abschluss:write', { id: zId, reviewed: z.boolean() }, (c, i) => (reviewPaper(c.db, c.fy, i.id, i.reviewed, c.user.id), true)),
  removePaper: inYear('abschluss:write', { id: zId }, (c, i) => (removePaper(c.db, c.fy, i.id), true)),

  savePoint: inYear('abschluss:write', { id: zId.optional(), position: z.string().max(60).nullable(), title: z.string().trim().min(3, 'Bitte kurz beschreiben').max(500), userId: zId.nullable() }, (c, { id, ...i }) => savePoint(c.db, c.fy, { position: i.position, title: i.title, userId: i.userId }, c.user.id, id)),
  closePoint: inYear('abschluss:write', { id: zId, answer: zText(2000), done: z.boolean() }, (c, i) => (closePoint(c.db, c.fy, i.id, i.answer, i.done, c.user.id), true)),
  removePoint: inYear('abschluss:write', { id: zId }, (c, i) => (removePoint(c.db, c.fy, i.id), true)),
  askPoint: inYear('abschluss:write', { id: zId, kind: z.enum(['question', 'document']), text: zText(2000), due: zDate.nullable() }, (c, { id, kind, text, due }) => (askPoint(c.db, c.fy, id, { kind, text, due }, c.user.id), true)),

  size: inYear('abschluss:read', {}, ({ db, client: c, fy }) => ({ view: c.profitMethod === 'bilanz' ? sizeOf(db, c, fy) : null, input: sizeInput(db, fy) })),
  /** Null: the act leaves this legal form out. */
  publicity: inYear('abschluss:read', {}, ({ db, client: c, fy }) => publicityView(db, c, fy)),
  /** Also in a closed year: the test and the messages to the register come after the accounts. */
  savePublicity: inYear('abschluss:write', {
    employees: z.number().min(0).max(1_000_000).nullable(), excise: zCents.nonnegative(), revenueExcise: zCents.nonnegative(), takeover: z.boolean(), covered: z.boolean().nullable(), listed: z.boolean(), exempt: z.boolean(), winding: z.boolean(), shortIncome: z.boolean(), oneEquity: z.boolean(),
    declaredOn: zDate.nullable(), earlier: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  }, ({ db, client: c, fy, audit }, { employees, excise, revenueExcise, takeover, covered, listed, exempt, winding, shortIncome, oneEquity, declaredOn, earlier }) => {
    const facts = { employees, excise, revenueExcise, takeover, covered, listed, exempt, winding, shortIncome, oneEquity, declaredOn }
    savePublicity(db, fy, facts, earlier)
    publicityDeadlines(db, getClient(db, c.id), fy)
    audit('update', 'closingPublicity', fy.id, { ...facts, earlier })
    return true
  }),
  saveSize: openYear('abschluss:write', { employees: z.number().min(0).max(1_000_000).nullable(), listed: z.boolean(), holding: z.boolean(), chosen: z.enum(sizeClasses).nullable() }, ({ db, client: c, fy, audit }, { employees, listed, holding, chosen }) => {
    saveClosingData(db, fy, 'size', { employees, listed, holding, chosen })
    const view = sizeOf(db, c, fy)
    // Voluntarily more is allowed, less is not.
    if (chosen && view && sizeClasses.indexOf(chosen) < sizeClasses.indexOf(listed ? 'gross' : view.years.at(-1)!.legal)) throw new AppError('Eine kleinere Klasse als die nach dem Gesetz geht nicht.', 'chosen')
    audit('update', 'closingSize', fy.id, { employees, listed, holding, chosen })
    return true
  }),

  carry: inYear('abschluss:read', {}, ({ db, clientId, client: c, fy }) => {
    const before = previousYear(db, fy)
    return { settings: closingSettings(c), before: before && { id: before.id, name: before.name, end: before.end, differences: carryDifferences(db, clientId, before.id) }, own: { id: fy.id, name: fy.name, differences: carryDifferences(db, clientId, fy.id) } }
  }),
  carryForward: inYear('abschluss:write', {}, (c) => ({ changes: carryForward(c.db, c.clientId, c.fy.id, c.user.id) })),
  saveCarry: client('abschluss:write', { autoCarry: z.boolean(), keepVatAccounts: z.boolean() }, (c, { autoCarry, keepVatAccounts }) => {
    requireStaff(c.user)
    saveClientSetting(c.db, c.clientId, 'closing', { autoCarry, keepVatAccounts })
    c.audit('update', 'closingSettings', c.clientId, { autoCarry, keepVatAccounts })
    return true
  }),

  shareholders: client('abschluss:read', {}, (c) => {
    requireStaff(c.user)
    const list = shareholders(c.db, c.clientId)
    return { list, share: sum(list.filter((s) => !s.until).map((s) => s.numerator / s.denominator)) }
  }),
  saveShareholder: client('abschluss:write', {
    id: zId.optional(), number: z.number().int().min(1).max(9999).nullable().optional(), name: z.string().trim().min(2, 'Name fehlt').max(120), firstName: zText(80), role: z.enum(['owner', 'unlimited', 'limited', 'shareholder']), person: z.enum(['natural', 'corporation', 'partnership']), manager: z.boolean(),
    numerator: z.number().int().min(0), denominator: z.number().int().min(1), nominal: zCents.nonnegative().nullable(), advance: zCents.default(0), interest: z.number().min(0).max(30).default(0),
    capitalAccount: zAccount.nullable(), privateAccounts: z.array(zAccount).max(20).default([]), loanAccount: zAccount.nullable(), taxNumber: zText(20), taxId: zText(20), street: zText(120), zip: zText(10), city: zText(80), since: zDate.nullable(), until: zDate.nullable(),
  }, (c, i) => {
    requireStaff(c.user)
    const { id, clientId: _, ...input } = i as typeof i & { clientId: number }
    const saved = saveShareholder(c.db, c.client, input, id)
    c.audit(id ? 'update' : 'create', 'shareholder', saved, input)
    return saved
  }),
  removeShareholder: client('abschluss:write', { id: zId }, (c, i) => {
    requireStaff(c.user)
    if (c.db.value('SELECT 1 FROM partnerEntries WHERE shareholderId = $id UNION SELECT 1 FROM partnerAssets WHERE shareholderId = $id', { id: i.id })) throw new AppError('Für diese Person gibt es eine Sonder- oder Ergänzungsbilanz. Bitte stattdessen ein Austrittsdatum eintragen.')
    if (c.db.run('DELETE FROM shareholders WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes === 0) throw new AppError('Diese Person gibt es nicht.')
    c.audit('delete', 'shareholder', i.id)
    return true
  }),

  /** Where every client stands with the accounts of a year. */
  progress: firm('abschluss:read', { year: z.number().int().min(2000).max(2100) }, (c, i) => {
    const visible = visibleClients(c.db, c.user, 'abschluss:read')
    const clients = c.db.all<Client>("SELECT * FROM clients WHERE archived = 0 AND legalForm <> 'privat' ORDER BY name").filter((x) => visible.includes(x.id))
    return clients.flatMap((x) => {
      const fy = c.db.one<FiscalYear>('SELECT * FROM fiscalYears WHERE clientId = ? AND substr("end", 1, 4) = ? ORDER BY "end" DESC LIMIT 1', [x.id, String(i.year)])
      if (!fy) return []
      const list = c.db.all<{ status: 'open' | 'progress' | 'done' | 'none'; reviewedAt: string | null }>('SELECT status, reviewedAt FROM closingSteps WHERE fiscalYearId = ?', [fy.id])
      const filing = x.profitMethod === 'bilanz' ? ebilanzFiling(c.db, fy) : eurFiling(c.db, fy)
      const version = finalVersion(c.db, fy, 'accounts')
      return [{
        clientId: x.id, name: x.name, books: x.profitMethod === 'bilanz', fiscalYearId: fy.id, year: fy.name, end: fy.end, closed: fy.status === 'closed', progress: progressOf(list), points: c.db.value<number>("SELECT COUNT(*) FROM closingPoints WHERE fiscalYearId = ? AND status = 'open'", [fy.id])!,
        version: version?.version ?? null, approval: approvalOf(c.db, fy)?.status ?? null, filing: filing?.status ?? null, published: c.db.value<string>('SELECT publishedOn FROM closingPublications WHERE fiscalYearId = ?', [fy.id]),
        due: c.db.value<string>("SELECT due FROM deadlines WHERE ref = ? AND status = 'open'", [`accounts:${x.id}:${fy.end.slice(0, 4)}`]),
      }]
    })
  }),
}
