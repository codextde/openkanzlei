import { z } from 'zod'
import { groupRows, positionInfo } from '../../../core/costing/consolidation.ts'
import { type Influence, influences, type Method, methodFor, methodProblem, methods, reasonFor, suggestInfluence } from '../../../core/costing/methods.ts'
import { isSummed, moveProblem, type ShareView, shareViews } from '../../../core/costing/stake.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx, firm, zCents, zDate, zId } from '../../module.ts'
import { fiscalYears } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import type { StockRow } from './associates.ts'
import type { Link } from './companyBooks.ts'
import { type AdjustmentRow, groupSheet } from './consolidation.ts'
import { type Group, type Member, memberList, memberOn, requireGroup, type Step } from './members.ts'

const requireMember = (c: Ctx, groupId: number, clientId: number) => {
  const group = requireGroup(c, groupId, 'write')
  if (clientId !== group.parentId && !c.db.value('SELECT id FROM groupMembers WHERE groupId = ? AND clientId = ?', [groupId, clientId])) throw new AppError('Dieses Unternehmen gehört nicht zum Konzern.')
}
const requireStepOf = (c: Ctx, i: { groupId: number; clientId: number; id?: number }): Member => {
  requireGroup(c, i.groupId, 'write')
  const member = memberList(c.db, i.groupId).find((m) => m.clientId === i.clientId)
  if (!member || (i.id && !member.steps.some((s) => s.id === i.id))) throw new AppError('Diesen Eintrag gibt es nicht.')
  return member
}
type Held = Pick<Step, 'day' | 'share' | 'method'>
/** Purchases and sales have to follow from each other, day by day. */
const requireOrder = (first: Held, steps: Held[]) => {
  let held = first
  for (const step of steps.toSorted((a, b) => a.day.localeCompare(b.day))) {
    if (step.day <= held.day) throw new AppError(step.day === held.day ? 'An diesem Tag gibt es schon einen Kauf oder Verkauf.' : 'Der erste Kauf muss vor den späteren liegen.', 'day')
    const problem = moveProblem(held, step)
    if (problem) throw new AppError(problem, 'share')
    held = step
  }
}
const phasesOf = (m: Member) => [m, ...m.steps.filter((s) => s.share > 0)]
const zPosition = z.string().max(60).refine((whole) => {
  // Behind the marker stands the row of a municipality.
  const id = whole.replace(/\.k:a:[\w.]+$/, '')
  const info = positionInfo(id)
  return Boolean(info && !info.sum && info.children.length === 0 && id !== 'passiva.A.V')
}, 'Diese Position gibt es nicht')
const zEnd = zDate

export const consolidationApi = {
  groups: firm('abschluss:read', {}, (c) =>
    c.db.all<Group & { parent: string }>('SELECT g.id, g.name, g.parentId, g.taxRate, g.shareView, c.name AS parent FROM consolidationGroups g JOIN clients c ON c.id = g.parentId WHERE g.municipal = 0 ORDER BY g.name').flatMap((g) => {
      const members = memberList(c.db, g.id)
      return [g.parentId, ...members.map((m) => m.clientId)].every((id) => c.can('abschluss:read', id)) ? [{ ...g, members: members.map((m) => m.name) }] : []
    }),
  ),
  group: firm('abschluss:read', { id: zId }, (c, i) => {
    const group = requireGroup(c, i.id, 'read')
    const members = memberList(c.db, i.id)
    const companies = [group.parentId, ...members.map((m) => m.clientId)].map((id) => ({ id, name: getClient(c.db, id).name }))
    const here = (id: number) => companies.some((x) => x.id === id)
    return {
      ...group, members: members.map((m) => ({ ...m, problem: phasesOf(m).map(methodProblem).find(Boolean) ?? null })), companies,
      figures: c.db.all<{ memberId: number; year: string; equity: number; result: number; paid: number }>('SELECT f.* FROM groupFigures f JOIN groupMembers m ON m.id = f.memberId WHERE m.groupId = ? ORDER BY f.year', [i.id]),
      years: fiscalYears(c.db, group.parentId).map((y) => ({ name: y.name, start: y.start, end: y.end })),
      rates: c.db.all<{ memberId: number; year: string; closing: number; average: number }>('SELECT r.* FROM groupRates r JOIN groupMembers m ON m.id = r.memberId WHERE m.groupId = ?', [i.id]),
      links: c.db.all<Link & { id: number }>('SELECT id, clientId, account, otherId FROM groupLinks WHERE groupId = ? ORDER BY clientId, account', [i.id]).filter((l) => here(l.clientId) && here(l.otherId)).map((l) => ({ ...l, accountName: getChart(c.db, getClient(c.db, l.clientId)).get(l.account)?.name ?? '' })),
      stocks: c.db.all<StockRow>('SELECT id, year, sellerId, buyerId, position, amount, margin FROM groupStocks WHERE groupId = ? ORDER BY year DESC, id', [i.id]).filter((s) => here(s.sellerId) && here(s.buyerId)),
      adjustments: c.db.all<AdjustmentRow>('SELECT id, year, text, debit, credit, amount FROM groupAdjustments WHERE groupId = ? ORDER BY year DESC, id', [i.id]),
    }
  }),
  saveGroup: firm('abschluss:write', { id: zId.optional(), name: z.string().trim().min(2).max(80), parentId: zId, taxRate: z.number().min(0).max(60), shareView: z.enum(Object.keys(shareViews) as [ShareView]).default('purchase') }, (c, i) => {
    if (!c.can('abschluss:write', i.parentId)) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
    if (i.id) {
      requireGroup(c, i.id, 'write')
      if (c.db.value('SELECT id FROM groupMembers WHERE groupId = ? AND clientId = ?', [i.id, i.parentId])) throw new AppError('Das Mutterunternehmen ist schon als Tochter eingetragen.', 'parentId')
    }
    if (getClient(c.db, i.parentId).legalForm === 'kommune' && !c.db.value('SELECT 1 FROM consolidationGroups WHERE id = ? AND parentId = ?', [i.id ?? 0, i.parentId])) throw new AppError('Den Gesamtabschluss einer Kommune finden Sie bei ihr unter Kommunal, Gesamtabschluss.', 'parentId')
    const values = { name: i.name, parentId: i.parentId, taxRate: i.taxRate, shareView: i.shareView }
    const id = i.id ?? c.db.insert('consolidationGroups', { ...values, createdAt: new Date().toISOString(), createdBy: c.user.id })
    if (i.id) c.db.update('consolidationGroups', i.id, values)
    c.audit('save', 'consolidationGroup', id, i)
    return { id }
  }),
  removeGroup: firm('abschluss:write', { id: zId }, (c, i) => {
    requireGroup(c, i.id, 'write')
    c.audit('delete', 'consolidationGroup', i.id)
    return c.db.remove('consolidationGroups', i.id) > 0
  }),
  saveMember: firm('abschluss:write', {
    groupId: zId, clientId: zId, share: z.number().gt(0).max(100), acquired: zDate, price: zCents.nonnegative(), equity: zCents, reserves: zCents.nonnegative(), reserveYears: z.number().min(0.5).max(60), goodwillYears: z.number().min(0.5).max(60),
    currency: z.string().regex(/^[A-Z]{3}$/), equityRate: z.number().positive(), rates: z.array(z.object({ year: zEnd, closing: z.number().positive(), average: z.number().positive() })).max(30),
    influence: z.enum(Object.keys(influences) as [Influence]).optional(), method: z.enum(Object.keys(methods) as [Method]).optional(), reason: z.string().trim().max(400).default(''),
    figures: z.array(z.object({ year: zEnd, equity: zCents, result: zCents, paid: zCents.nonnegative() })).max(30).default([]),
  }, (c, i) => {
    const group = requireGroup(c, i.groupId, 'write')
    if (!c.can('abschluss:write', i.clientId)) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
    if (i.clientId === group.parentId) throw new AppError('Das Mutterunternehmen kann nicht seine eigene Tochter sein.', 'clientId')
    const { groupId, clientId, rates, figures, influence = suggestInfluence(i.share), method = methodFor(influence), ...rest } = i
    const row = { ...rest, influence, method }
    if (reasonFor(row) && !row.reason) throw new AppError(reasonFor(row)!, 'reason')
    // Only equity and result count, and those are entered in euro.
    const existing = c.db.value<number>('SELECT id FROM groupMembers WHERE groupId = ? AND clientId = ?', [groupId, clientId])
    const steps = memberList(c.db, groupId).find((m) => m.id === existing)?.steps ?? []
    if (![method, ...steps.filter((s) => s.share > 0).map((s) => s.method)].some(isSummed)) Object.assign(row, { currency: 'EUR', equityRate: 1 })
    requireOrder({ day: row.acquired, share: row.share, method }, steps)
    const id = existing ?? c.db.insert('groupMembers', { groupId, clientId, ...row })
    if (existing) c.db.update('groupMembers', id, row)
    c.db.run('DELETE FROM groupRates WHERE memberId = ?', [id])
    for (const r of rates) c.db.insert('groupRates', { memberId: id, ...r })
    c.db.run('DELETE FROM groupFigures WHERE memberId = ?', [id])
    for (const f of figures) c.db.insert('groupFigures', { memberId: id, ...f })
    if (!existing) suggestLinks(c.db, groupId)
    c.audit('save', 'groupMember', id, i)
    return { id }
  }),
  saveStep: firm('abschluss:write', {
    groupId: zId, clientId: zId, id: zId.optional(), day: zDate, share: z.number().min(0).max(100), price: zCents.nonnegative(), influence: z.enum(Object.keys(influences) as [Influence]), method: z.enum(Object.keys(methods) as [Method]), reason: z.string().trim().max(400).default(''),
    equity: zCents.nullable().default(null), paid: zCents.nonnegative().default(0), reserves: zCents.nonnegative().default(0), reserveYears: z.number().min(0.5).max(60).default(10), goodwillYears: z.number().min(0.5).max(60).default(10), rate: z.number().positive().nullable().default(null),
  }, (c, i) => {
    const member = requireStepOf(c, i)
    const { groupId: _, clientId: __, id, ...rest } = i
    const row = { ...rest, ...(rest.share === 0 && { influence: 'none' as const, method: 'cost' as const, reason: '' }) }
    if (row.share > 0 && reasonFor(row) && !row.reason) throw new AppError(reasonFor(row)!, 'reason')
    requireOrder({ day: member.acquired, share: member.share, method: member.method }, [...member.steps.filter((s) => s.id !== id), row])
    const saved = id ?? c.db.insert('groupSteps', { memberId: member.id, ...row })
    if (id) c.db.update('groupSteps', id, row)
    c.audit('save', 'groupStep', saved, i)
    return { id: saved }
  }),
  removeStep: firm('abschluss:write', { groupId: zId, clientId: zId, id: zId }, (c, i) => {
    const member = requireStepOf(c, i)
    requireOrder({ day: member.acquired, share: member.share, method: member.method }, member.steps.filter((s) => s.id !== i.id))
    c.audit('delete', 'groupStep', i.id, i)
    return c.db.remove('groupSteps', i.id) > 0
  }),
  removeMember: firm('abschluss:write', { groupId: zId, clientId: zId }, (c, i) => {
    requireGroup(c, i.groupId, 'write')
    c.db.run('DELETE FROM groupLinks WHERE groupId = $groupId AND (clientId = $clientId OR otherId = $clientId)', i)
    c.db.run('DELETE FROM groupStocks WHERE groupId = $groupId AND (sellerId = $clientId OR buyerId = $clientId)', i)
    c.audit('delete', 'groupMember', i.clientId, i)
    return c.db.run('DELETE FROM groupMembers WHERE groupId = $groupId AND clientId = $clientId', i).changes > 0
  }),
  saveLink: firm('abschluss:write', { groupId: zId, clientId: zId, account: z.string().regex(/^\d{4,9}$/), otherId: zId }, (c, i) => {
    requireMember(c, i.groupId, i.clientId)
    requireMember(c, i.groupId, i.otherId)
    if (i.clientId === i.otherId) throw new AppError('Bitte zwei verschiedene Unternehmen wählen.', 'otherId')
    const account = getChart(c.db, getClient(c.db, i.clientId)).get(i.account)
    if (!account) throw new AppError(`Konto ${i.account} gibt es dort nicht.`, 'account')
    c.db.run('INSERT INTO groupLinks (groupId, clientId, account, otherId) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET otherId = excluded.otherId', [i.groupId, i.clientId, account.nr, i.otherId])
    c.audit('save', 'groupLink', i.groupId, i)
    return true
  }),
  removeLink: firm('abschluss:write', { groupId: zId, id: zId }, (c, i) => {
    requireGroup(c, i.groupId, 'write')
    c.audit('delete', 'groupLink', i.id)
    return c.db.run('DELETE FROM groupLinks WHERE id = ? AND groupId = ?', [i.id, i.groupId]).changes > 0
  }),
  suggestLinks: firm('abschluss:write', { groupId: zId }, (c, i) => {
    requireGroup(c, i.groupId, 'write')
    return { links: suggestLinks(c.db, i.groupId) }
  }),
  linkAccounts: firm('abschluss:read', { groupId: zId, clientId: zId }, (c, i) => {
    requireGroup(c, i.groupId, 'read')
    if (!c.can('abschluss:read', i.clientId)) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
    return getChart(c.db, getClient(c.db, i.clientId)).all().filter((a) => a.kind === 'customer' || a.kind === 'supplier' || /verbundene|Beteiligung|Sondervermögen|Eigenbetrieb|Zweckverb/.test(a.name)).map((a) => ({ nr: a.nr, name: a.name }))
  }),
  saveStock: firm('abschluss:write', { groupId: zId, id: zId.optional(), year: zEnd, sellerId: zId, buyerId: zId, position: zPosition, amount: zCents.positive(), margin: z.number().gt(0).max(100) }, (c, i) => {
    requireMember(c, i.groupId, i.sellerId)
    requireMember(c, i.groupId, i.buyerId)
    if (i.sellerId === i.buyerId) throw new AppError('Bitte zwei verschiedene Unternehmen wählen.', 'buyerId')
    const trading = memberList(c.db, i.groupId).filter((m) => [i.sellerId, i.buyerId].includes(m.clientId)).map((m) => memberOn(m, i.year))
    if (trading.some((m) => m.share === 0 || m.method === 'cost') || trading.filter((m) => m.method === 'equity').length > 1) throw new AppError('Zwischengewinne fallen nur weg, wenn beide Unternehmen zusammengefasst sind oder eines davon at equity einbezogen ist (§§ 304, 312 Abs. 5 HGB).')
    const { id, ...row } = i
    if (id && !c.db.value('SELECT id FROM groupStocks WHERE id = ? AND groupId = ?', [id, i.groupId])) throw new AppError('Diesen Eintrag gibt es nicht.')
    const saved = id ?? c.db.insert('groupStocks', row)
    if (id) c.db.update('groupStocks', id, row)
    c.audit('save', 'groupStock', saved, i)
    return { id: saved }
  }),
  removeStock: firm('abschluss:write', { groupId: zId, id: zId }, (c, i) => {
    requireGroup(c, i.groupId, 'write')
    c.audit('delete', 'groupStock', i.id)
    return c.db.run('DELETE FROM groupStocks WHERE id = ? AND groupId = ?', [i.id, i.groupId]).changes > 0
  }),
  saveAdjustment: firm('abschluss:write', { groupId: zId, year: zEnd, text: z.string().trim().min(2).max(120), debit: zPosition, credit: zPosition, amount: zCents.positive() }, (c, i) => {
    requireGroup(c, i.groupId, 'write')
    if (i.debit === i.credit) throw new AppError('Soll und Haben sind gleich.', 'credit')
    const id = c.db.insert('groupAdjustments', i)
    c.audit('create', 'groupAdjustment', id, i)
    return { id }
  }),
  removeAdjustment: firm('abschluss:write', { groupId: zId, id: zId }, (c, i) => {
    requireGroup(c, i.groupId, 'write')
    c.audit('delete', 'groupAdjustment', i.id)
    return c.db.run('DELETE FROM groupAdjustments WHERE id = ? AND groupId = ?', [i.id, i.groupId]).changes > 0
  }),
  consolidation: firm('abschluss:read', { id: zId, end: zEnd }, (c, i) => groupSheet(c.db, requireGroup(c, i.id, 'read'), i.end)),
  positionList: firm('abschluss:read', {}, () => groupRows.filter((r) => !r.sum && r.children.length === 0 && r.id !== 'passiva.A.V').map((r) => ({ id: r.id, part: r.part, label: [...parents(r.id), r.label].slice(-2).join(', ') }))),
}
const parents = (id: string): string[] => {
  const parent = positionInfo(id)?.parent
  return parent ? [...parents(parent), positionInfo(parent)!.label] : []
}

/** Finds the customers and suppliers of each company that are other companies of the group: same VAT number, or same name. */
export function suggestLinks(db: Db, groupId: number): number {
  const group = db.one<Pick<Group, 'parentId'>>('SELECT parentId FROM consolidationGroups WHERE id = ?', [groupId])!
  const companies = [group.parentId, ...memberList(db, groupId).map((m) => m.clientId)].map((id) => getClient(db, id))
  const plain = (name: string) => name.toLowerCase().replace(/[^a-zäöüß0-9]/g, '')
  let links = 0
  for (const company of companies) {
    for (const p of db.all<{ account: string; name: string; vatId: string | null }>('SELECT account, name, vatId FROM partners WHERE clientId = ?', [company.id])) {
      const other = companies.find((x) => x.id !== company.id && ((x.vatId && x.vatId === p.vatId) || plain(x.name) === plain(p.name)))
      if (other) links += db.run('INSERT INTO groupLinks (groupId, clientId, account, otherId) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING', [groupId, company.id, p.account, other.id]).changes
    }
  }
  return links
}
