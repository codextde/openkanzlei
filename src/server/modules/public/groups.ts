import { z } from 'zod'
import { groupRulesAsOf, minorTest } from '../../../core/public/groupDuty.ts'
import { homeOf, layoutOf } from '../../../core/public/groupRows.ts'
import { positionInfo } from '../../../core/costing/consolidation.ts'
import { AppError, type Ctx, zCents, zDate, zId } from '../../module.ts'
import { fiscalYears } from '../clients/index.ts'
import { getClient } from '../../access.ts'
import { memberList } from '../costing/members.ts'
import { bodyViews, dutyOf, groupIdOf, groupSetting, groupYear, requireBodies, ruleOf, saveGroupSetting, saveGroupYear, townFigures } from './bodies.ts'
import { body, type Books } from './base.ts'
import { groupAccounts, type GroupAccounts, isTax, townGroup } from './groupAccounts.ts'
import { bodyKinds, equityBefore, rowPosition, valuationsOf } from './groupBooks.ts'
import { notesOf, openPoints, reportOf } from './groupTexts.ts'
import { holdingsReport } from './holdings.ts'
import { requireYear } from './statements.ts'

const zYear = z.number().int()
const zRow = z.string().regex(/^[apr]:.{1,30}$/)
/** The group accounts after checking the right for every company in them; null while no body belongs in them. */
function accountsOf(c: Books & Pick<Ctx, 'can'>, year: number): GroupAccounts | null {
  requireBodies(c, 'read')
  const group = townGroup(c)
  return group && groupAccounts(group, year)
}
export function requireAccounts(c: Books & Pick<Ctx, 'can'>, year: number): GroupAccounts {
  const r = accountsOf(c, year)
  if (!r) throw new AppError('Es gibt noch keinen Aufgabenträger, der in den Gesamtabschluss gehört.')
  return r
}
const layout = (b: Books) => layoutOf(b.profile, groupSetting(b).rows)
const openRow = (b: Books, key: string, field: string) => {
  if (!layout(b).lines.some((l) => l.key === key && l.open)) throw new AppError('Diese Zeile nimmt keine Beträge auf.', field)
}
function requireBody(c: Books & Pick<Ctx, 'can'>, clientId: number): void {
  if (!requireBodies(c, 'write').some((x) => x.bodyId === clientId) && clientId !== c.clientId) throw new AppError('Dieser Mandant ist kein Aufgabenträger.', 'bodyId')
}

export const groupsApi = {
  groupBodies: body('abschluss:read', { year: zYear }, (c, i) => {
    const { end } = requireYear(c, i.year)
    const bodies = requireBodies(c, 'read')
    const views = bodyViews(c, bodies, end)
    const rule = ruleOf(c)
    const town = townFigures(c, end)
    const all = views.flatMap((v) => (v.figures && !v.outside ? [v.figures] : []))
    const groupId = groupIdOf(c)
    const taken = new Set([c.clientId, ...bodies.map((x) => x.bodyId)])
    return {
      rule, asOf: groupRulesAsOf, own: Boolean(c.profile.own), end, groupId, bodies: views.map((v) => ({ ...v, minor: v.figures && town && v.influence !== 'none' ? minorTest(rule, v.figures, town, all) : null })), duty: views.length ? dutyOf(c, end, views) : null, year: groupYear(c, i.year), kinds: bodyKinds,
      years: fiscalYears(c.db, c.clientId).map((y) => Number(y.start.slice(0, 4))),
      figures: groupId ? c.db.all<{ clientId: number; year: string; equity: number; result: number; paid: number }>('SELECT m.clientId, f.year, f.equity, f.result, f.paid FROM groupFigures f JOIN groupMembers m ON m.id = f.memberId WHERE m.groupId = ? ORDER BY f.year', [groupId]) : [],
      clients: c.db.all<{ id: number; number: number; name: string; legalForm: string }>('SELECT id, number, name, legalForm FROM clients WHERE archived = 0 ORDER BY number').filter((x) => !taken.has(x.id) && c.can('abschluss:write', x.id)),
    }
  }),
  /** Everything the pages of the group accounts show. */
  groupAccounts: body('abschluss:read', { year: zYear }, (c, i) => {
    const r = accountsOf(c, i.year)
    return r && {
      year: r.year, end: r.end, previousEnd: r.previousEnd, groupId: r.group.id, companies: r.now.companies.map((x) => ({ id: x.id, name: x.name, quota: x.member?.method === 'proportional' ? x.member.share : null })),
      columns: r.now.columns.map((x) => ({ id: x.id, label: x.label })), rows: r.rows, cash: r.cash, equity: r.equity, reserves: r.reserves, debts: r.debts, claims: r.claims, assets: r.assets, checks: r.checks,
      mutual: r.now.checks.map((x) => ({ ...x, tax: isTax(c, x) })), capital: r.now.capital, associates: r.now.associates, others: r.now.others.map((m) => ({ name: m.name, share: m.share, reason: m.reason })),
    }
  }),
  /** Texts of the group accounts with what keeps them from being final. */
  groupTexts: body('abschluss:read', { year: zYear }, (c, i) => {
    const r = accountsOf(c, i.year)
    if (!r) return null
    const views = bodyViews(c, r.bodies, r.end)
    const papers = { notes: notesOf(r, views), report: reportOf(r, views) }
    return { ...papers, open: openPoints(r, [...papers.notes, ...papers.report]) }
  }),
  /** Null brings back the text of the program. */
  saveGroupText: body('abschluss:write', { year: zYear, id: z.string().regex(/^(notes|report|holdings)\.\w{1,20}$/), text: z.string().trim().max(30_000).nullable() }, (c, i) => {
    requireYear(c, i.year)
    const { [i.id]: _, ...rest } = groupYear(c, i.year).texts
    saveGroupYear(c, i.year, { texts: i.text === null ? rest : { ...rest, [i.id]: i.text } })
    c.audit('save', 'publicGroupText', i.year, { id: i.id })
    return true
  }),
  holdings: body('abschluss:read', { year: zYear }, (c, i) => holdingsReport(c, requireBodies(c, 'read'), i.year)),
  /** Adjustments of the books, and the row each position of a company goes to. */
  groupLinks: body('abschluss:read', { year: zYear }, (c, i) => {
    const { end } = requireYear(c, i.year)
    const bodies = requireBodies(c, 'read')
    const group = townGroup(c)
    if (!group) return null
    const { id: groupId } = group.group
    const inside = memberList(c.db, groupId).map((m) => m.clientId)
    const { lines, homes } = layout(c)
    const used = new Map<string, { clientId: number; id: string; amount: number }>()
    for (const x of bodies) if (x.bodyId && inside.includes(x.bodyId)) {
      const books = group.group.books!.at(c.db, getClient(c.db, x.bodyId), end)
      for (const [id, amount] of Object.entries(books?.positions ?? {})) if (!id.includes('.k:') || x.rows[id.slice(0, id.indexOf('.k:'))]) {
        const plain = id.includes('.k:') ? id.slice(0, id.indexOf('.k:')) : id
        used.set(`${x.id}:${plain}`, { clientId: x.bodyId, id: plain, amount })
      }
    }
    return {
      groupId, companies: [c.clientId, ...inside].map((id) => ({ id, name: getClient(c.db, id).name })),
      valuations: valuationsOf(c.db, c.clientId).filter((v) => inside.includes(v.bodyId)).map((v) => ({ ...v, name: getClient(c.db, v.bodyId).name })),
      rows: lines.filter((l) => l.open).map((l) => ({ key: l.key, label: `${l.nr ? `${l.nr} ` : ''}${l.label}`, side: l.side, position: l.key.includes(':x.') ? '' : rowPosition(c.profile, l.key) })),
      map: [...used.values()].map((x) => { const own = bodies.find((y) => y.bodyId === x.clientId)!.rows[x.id]; return { ...x, row: own ?? homeOf({ homes }, x.id), own: Boolean(own) } }).filter((x) => !x.id.startsWith('passiva.A.') && !x.id.startsWith('aktiva.B.IV')).map((x) => ({ ...x, label: positionInfo(x.id)?.label ?? x.id })),
    }
  }),
  saveGroupRow: body('abschluss:write', { clientId: zId, bodyId: zId, position: z.string().regex(/^(aktiva|passiva|guv)\.[\w.]{1,20}$/), row: zRow.nullable() }, (c, i) => {
    const row = requireBodies(c, 'write').find((x) => x.bodyId === i.bodyId)
    if (!row) throw new AppError('Dieser Mandant ist kein Aufgabenträger.')
    if (i.row) {
      openRow(c, i.row, 'row')
      if ({ aktiva: 'a', passiva: 'p', guv: 'r' }[i.position.split('.')[0] as 'aktiva'] !== i.row[0]) throw new AppError('Die Position gehört auf die andere Seite.', 'row')
    }
    const { [i.position]: _, ...rows } = row.rows
    c.db.update('publicBodies', row.id, { rows: JSON.stringify(i.row ? { ...rows, [i.position]: i.row } : rows) })
    c.audit('save', 'publicBody', row.id, i)
    return true
  }),
  saveValuation: body('abschluss:write', {
    id: zId.optional(), bodyId: zId, day: zDate, text: z.string().trim().min(2).max(160), debit: zRow, credit: zRow, amount: zCents.positive(), lasting: z.boolean().default(true), years: z.number().min(0.5).max(100).nullable().default(null), wear: zRow.nullable().default(null),
  }, (c, i) => {
    requireBody(c, i.bodyId)
    openRow(c, i.debit, 'debit')
    openRow(c, i.credit, 'credit')
    if (i.debit === i.credit) throw new AppError('Soll und Haben sind gleich.', 'credit')
    if (i.years && !i.wear) throw new AppError('In welche Zeile gehen die jährlichen Beträge?', 'wear')
    if (i.wear) openRow(c, i.wear, 'wear')
    if (i.wear && !i.wear.startsWith('r:')) throw new AppError('Bitte eine Zeile der Ergebnisrechnung wählen.', 'wear')
    const { id, ...rest } = i
    const row = { ...rest, clientId: c.clientId, lasting: i.lasting || i.years ? 1 : 0, wear: i.years ? i.wear : null }
    if (id && !valuationsOf(c.db, c.clientId).some((v) => v.id === id)) throw new AppError('Diesen Eintrag gibt es nicht.')
    const saved = id ?? c.db.insert('publicValuations', row)
    if (id) c.db.update('publicValuations', id, row)
    c.audit('save', 'publicValuation', saved, i)
    return { id: saved }
  }),
  removeValuation: body('abschluss:write', { id: zId }, (c, i) => {
    requireBodies(c, 'write')
    c.audit('delete', 'publicValuation', i.id)
    return c.db.run('DELETE FROM publicValuations WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes > 0
  }),
  /** Equity of a body on the evening before a day, with the adjustments of that day: what the first consolidation asks for. */
  bodyEquity: body('abschluss:read', { bodyId: zId, day: zDate }, (c, i) => {
    if (!c.can('abschluss:read', i.bodyId)) throw new AppError('Für diesen Mandanten fehlt Ihnen das Recht „Abschluss“.', undefined, 403)
    return { equity: equityBefore(c, groupIdOf(c) ?? 0, i.bodyId, i.day) }
  }),
  saveGroupRule: body('abschluss:write', { name: z.string().trim().max(80), law: z.string().trim().max(200), report: z.string().trim().max(80), holdings: z.string().trim().max(200) }, (c, i) => {
    if (!c.profile.own) throw new AppError('Die Regel Ihres Landes ist im Programm.')
    saveGroupSetting(c, { rule: { name: i.name, law: i.law, report: i.report, holdings: i.holdings } })
    c.audit('save', 'publicGroupRule', c.clientId, i)
    return true
  }),
}
