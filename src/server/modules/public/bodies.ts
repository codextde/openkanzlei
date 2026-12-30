import { z } from 'zod'
import { type Influence, influences, type Method, methodFor, methodProblem, methods, reasonFor } from '../../../core/costing/methods.ts'
import { addDays, addMonths } from '../../../core/dates.ts'
import { round } from '../../../core/money.ts'
import { type BaseFigures, complete, type Figures, figureKeys, figuresFrom, sideOf } from '../../../core/public/groupFigures.ts'
import { type GroupRule, groupRuleOf, type SizedBody, type SizeFigures, sizeTest } from '../../../core/public/groupDuty.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx, zCents, zDate, zId } from '../../module.ts'
import { clientSetting, fiscalYearAt, saveClientSetting } from '../clients/index.ts'
import { employeeAverage } from '../closing/service.ts'
import { liabilitySchedule } from '../closing/schedules.ts'
import { hgbReader, type Link } from '../costing/companyBooks.ts'
import { suggestLinks } from '../costing/groupSetup.ts'
import { type Member, memberList, memberOn } from '../costing/members.ts'
import { hgbStatement } from '../reports/service.ts'
import { body, type Books, stored } from './base.ts'
import { terms } from './annexes.ts'
import { bodiesOf, type Body, type BodyKind, bodyKinds, groupReader, shareThrough } from './groupBooks.ts'
import { resultValues } from './plan.ts'
import { booked, requireYear } from './statements.ts'

const text = z.string().trim().max(6000)
const zBase = z.object(Object.fromEntries(figureKeys.map((key) => [key, zCents])) as Record<keyof BaseFigures, typeof zCents>)
/** What the town and a body owe and charge each other, seen from the town. */
const zRelation = z.object({ claims: zCents, debts: zCents, income: zCents, expense: zCents, profit: zCents })
export type Relation = z.output<typeof zRelation>
const zBodyYear = z.object({
  staff: z.number().min(0).nullable().default(null), guarantee: zCents.nonnegative().default(0),
  /** Seats of the supervisory board, and those held by women. */
  seats: z.number().int().min(0).nullable().default(null), women: z.number().int().min(0).nullable().default(null),
  /** Only for a body without books here. */
  figures: zBase.nullable().default(null), relation: zRelation.nullable().default(null), texts: z.record(z.string(), text).default({}),
})
export type BodyYear = z.output<typeof zBodyYear>
const zSize = z.object({ assets: zCents, income: zCents, expenses: zCents, provisions: zCents, debts: zCents, loans: zCents })
const zGroupYear = z.object({
  /** What the town makes for the year; null: not decided. */
  path: z.enum(['accounts', 'holdings']).nullable().default(null),
  /** Size of the town on the balance sheet date, for a year that is not kept here. */
  town: zSize.nullable().default(null),
  decidedOn: zDate.nullable().default(null), decision: z.string().trim().max(200).default(''), adoptedOn: zDate.nullable().default(null),
  texts: z.record(z.string().regex(/^[\w.]{1,40}$/), z.string().max(30_000)).default({}),
})
export type GroupYear = z.output<typeof zGroupYear>
/** Rule of a state the program does not carry, and rows chosen for all companies. */
const zGroupSetting = z.object({ rows: z.record(z.string(), z.string()).catch({}), rule: z.object({ name: z.string(), law: z.string(), report: z.string(), holdings: z.string() }).nullable().catch(null) })

export const groupSetting = (b: Books) => zGroupSetting.parse(clientSetting(b.client, 'publicGroup', {}))
export const saveGroupSetting = (b: Books, change: Partial<z.output<typeof zGroupSetting>>) => saveClientSetting(b.db, b.clientId, 'publicGroup', { ...groupSetting(b), ...change })
export function ruleOf(b: Books): GroupRule {
  const rule = groupRuleOf(b.profile.state)
  const { rule: own } = groupSetting(b)
  return b.profile.own && own ? { ...rule, name: own.name || rule.name, law: own.law, report: own.report || rule.report, holdings: { ...rule.holdings, law: own.holdings } } : rule
}
export const bodyYear = (db: Db, rowId: number, year: number): BodyYear => stored(zBodyYear, db.value('SELECT data FROM publicBodyYears WHERE rowId = ? AND year = ?', [rowId, year]) ?? '{}', zBodyYear.parse({}))
export const groupYear = (b: Books, year: number): GroupYear => stored(zGroupYear, b.db.value('SELECT data FROM publicGroupYears WHERE clientId = ? AND year = ?', [b.clientId, year]) ?? '{}', zGroupYear.parse({}))
export function saveGroupYear(b: Books, year: number, change: Partial<GroupYear>): void {
  b.db.run('INSERT INTO publicGroupYears (clientId, year, data) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET data = excluded.data', [b.clientId, year, JSON.stringify({ ...groupYear(b, year), ...change })])
}

/** The reports read the books of the bodies, so each of them needs the right for its client. */
export function requireBodies(c: Books & Pick<Ctx, 'can'>, level: 'read' | 'write'): Body[] {
  const list = bodiesOf(c.db, c.clientId)
  const closed = list.filter((x) => x.bodyId && !c.can(`abschluss:${level}`, x.bodyId))
  if (closed.length) throw new AppError(`Der Gesamtabschluss liest die Bücher der Aufgabenträger. Für ${new Intl.ListFormat('de-DE').format(closed.map((x) => x.name))} fehlt Ihnen das Recht „Abschluss“. Die Kanzlei kann es Ihnen geben.`, undefined, 403)
  return list
}
export const groupIdOf = (b: Pick<Books, 'db' | 'clientId'>): number | null => b.db.value<number>('SELECT id FROM consolidationGroups WHERE parentId = ? AND municipal = 1 ORDER BY id LIMIT 1', [b.clientId])
function ensureGroup(b: Books): number {
  return groupIdOf(b) ?? b.db.insert('consolidationGroups', { name: ruleOf(b).name, parentId: b.clientId, taxRate: 0, shareView: 'purchase', municipal: 1, createdAt: new Date().toISOString(), createdBy: b.userId })
}
export const linksOf = (db: Db, groupId: number): Link[] => db.all<Link>('SELECT clientId, account, otherId FROM groupLinks WHERE groupId = ?', [groupId])

/** Figures of a client on a day as its own accounts show them. */
function figuresOn(b: Books, clientId: number, day: string): Figures | null {
  const client = getClient(b.db, clientId)
  const books = groupReader(b, 0).at(b.db, client, day)
  if (!books?.fy || !Object.keys(books.positions).length) return null
  const long = clientId === b.clientId ? longTown(b, day) : client.legalForm === 'kommune' ? 0 : liabilitySchedule(b.db, client, books.fy, hgbStatement(b.db, clientId, books.fy, { to: day, size: 'gross' })).reduce((n, l) => n + l.over5, 0)
  return figuresFrom(books.positions, long)
}
const longTown = (b: Books, day: string) => terms(b, fiscalYearAt(b.db, b.clientId, day)!, 'debts').find((r) => r.id === b.profile.places.debts)?.more ?? 0

export interface Pair extends Relation {
  owner: number
  other: number
}
/** What the companies with books here show towards each other. */
export function pairsOf(b: Books, bodies: Body[], day: string): Pair[] {
  const groupId = groupIdOf(b)
  const links = groupId ? linksOf(b.db, groupId) : []
  if (!links.length) return []
  const reader = groupReader(b, groupId!)
  return [b.clientId, ...bodies.flatMap((x) => (x.bodyId ? [x.bodyId] : []))].flatMap((id) => {
    const fy = fiscalYearAt(b.db, id, day)
    if (!fy) return []
    const pairs = new Map<number, Pair>()
    for (const m of reader.mutual(b.db, getClient(b.db, id), fy, day, links, fy.start)) {
      const pair = pairs.get(m.other) ?? { owner: id, other: m.other, claims: 0, debts: 0, income: 0, expense: 0, profit: 0 }
      for (const [position, amount] of Object.entries(m.positions)) {
        if (position.startsWith('guv.')) amount < 0 ? (pair.income -= amount) : (pair.expense += amount)
        else amount > 0 ? (pair.claims += amount) : (pair.debts -= amount)
      }
      pairs.set(m.other, pair)
    }
    return [...pairs.values()]
  })
}

export interface BodyView extends Body {
  /** Share of the town on the balance sheet date, through all tiers. */
  part: number
  holder: string | null
  /** What was entered for the group accounts; it stays while the body is left out. */
  member: Member | null
  method: Method | null
  problem: string | null
  year: BodyYear
  figures: Figures | null
  before: Figures | null
  source: 'books' | 'typed' | null
  staff: number | null
  staffBefore: number | null
  relation: Relation
  /** Belongs into the report on holdings by the law of the state. */
  reported: boolean
}
/** Everything about the bodies of a town on the last day of a year. */
export function bodyViews(b: Books, bodies: Body[], end: string): BodyView[] {
  const year = Number(end.slice(0, 4))
  const last = addDays(addMonths(addDays(end, 1), -12), -1)
  const groupId = groupIdOf(b)
  const members = groupId ? memberList(b.db, groupId, true) : []
  const pairs = pairsOf(b, bodies, end)
  const { holdings } = ruleOf(b)
  return bodies.map((x) => {
    const [now, earlier] = [bodyYear(b.db, x.id, year), bodyYear(b.db, x.id, year - 1)]
    const at = (day: string, typed: BodyYear) => (x.bodyId ? figuresOn(b, x.bodyId, day) : null) ?? (typed.figures && complete(typed.figures))
    const [figures, before] = [at(end, now), at(last, earlier)]
    const own = members.find((m) => m.clientId === x.bodyId) ?? null
    const member = own && !x.outside ? memberOn(own, end) : null
    const part = member ? member.share : shareThrough(bodies, x)
    const staffOf = (day: string, typed: BodyYear) => {
      const fy = x.bodyId && typed.staff === null ? fiscalYearAt(b.db, x.bodyId, day) : null
      return typed.staff ?? ((fy && employeeAverage(b.db, fy).average) || null)
    }
    const mine = pairs.find((p) => p.owner === b.clientId && p.other === x.bodyId)
    const theirs = pairs.find((p) => p.owner === x.bodyId && p.other === b.clientId)
    const fy = x.bodyId ? fiscalYearAt(b.db, x.bodyId, end) : null
    const profit = x.bodyId && fy && !x.via && getClient(b.db, x.bodyId).legalForm !== 'kommune' ? round((hgbReader.distributed(b.db, getClient(b.db, x.bodyId), fy, fy.start, end) * part) / 100) : 0
    const relation = now.relation ?? { claims: mine?.claims ?? theirs?.debts ?? 0, debts: mine?.debts ?? theirs?.claims ?? 0, income: mine?.income ?? theirs?.expense ?? 0, expense: mine?.expense ?? theirs?.income ?? 0, profit }
    return {
      ...x, part, member: own, method: member ? member.method : null, problem: member ? [own!, ...own!.steps.filter((s) => s.share > 0)].map(methodProblem).find(Boolean)?.replace('das Mutterunternehmen', 'die Kommune') ?? null : null, holder: bodies.find((h) => h.id === x.via)?.name ?? null,
      year: now, figures, before, source: figures ? (x.bodyId && !(now.figures && !figuresOn(b, x.bodyId, end)) ? 'books' : 'typed') : null, staff: staffOf(end, now), staffBefore: staffOf(last, earlier), relation,
      reported: part >= holdings.from && !(x.via && holdings.indirect !== undefined && part <= holdings.indirect),
    }
  })
}

/** Figures of the town with its ordinary income, as the size tests ask for. */
export function townFigures(b: Books, day: string): SizeFigures | null {
  const fy = fiscalYearAt(b.db, b.clientId, day)
  const f = figuresOn(b, b.clientId, day)
  return fy && f ? { ...f, income: resultValues(b, booked(b, fy))[b.profile.rows.runningIncome[0]!] ?? f.income } : groupYear(b, Number(day.slice(0, 4))).town
}
/** The size test of the state for a year and the one before. */
export function dutyOf(b: Books, end: string, views: BodyView[]) {
  const last = addDays(addMonths(addDays(end, 1), -12), -1)
  const list = (read: (v: BodyView) => Figures | null): SizedBody[] => views.filter((v) => !v.outside && v.influence !== 'none').map((v) => ({ name: v.name, share: v.part, full: v.method ? v.method === 'full' : v.influence === 'control', figures: read(v) }))
  return sizeTest(ruleOf(b), [{ end, town: townFigures(b, end), bodies: list((v) => v.figures) }, { end: last, town: townFigures(b, last), bodies: list((v) => v.before) }])
}

/** Shares and prices of indirect holdings follow from those of the holder. */
function syncMembers(b: Books): void {
  const groupId = groupIdOf(b)
  const bodies = bodiesOf(b.db, b.clientId)
  for (const x of bodies) if (x.bodyId && groupId) {
    const holder = bodies.find((h) => h.id === x.via)
    const part = holder ? shareThrough(bodies, holder) / 100 : 1
    b.db.run('UPDATE groupMembers SET share = ?, price = ? WHERE groupId = ? AND clientId = ?', [shareThrough(bodies, x), round(x.price * part), groupId, x.bodyId])
  }
}
const reasonText = (reason: string) => reason.replace('das Tochterunternehmen', 'der Aufgabenträger').replace('des Konzerns', 'der Kommune')

const zMember = z.object({
  method: z.enum(Object.keys(methods) as [Method]).optional(), reason: z.string().trim().max(400).default(''), acquired: zDate, equity: zCents, reserves: zCents.nonnegative().default(0), reserveYears: z.number().min(0.5).max(80).default(10), goodwillYears: z.number().min(0.5).max(60).default(10),
  figures: z.array(z.object({ year: zDate, equity: zCents, result: zCents, paid: zCents.nonnegative() })).max(30).default([]),
})
export const bodiesApi = {
  saveBody: body('abschluss:write', {
    id: zId.optional(), bodyId: zId.nullable(), name: z.string().trim().min(2).max(120), kind: z.enum(Object.keys(bodyKinds) as [BodyKind]), via: zId.nullable().default(null), influence: z.enum(Object.keys(influences) as [Influence]),
    share: z.number().gt(0).max(100), price: zCents.nonnegative(), nominal: zCents.nonnegative().nullable().default(null), outside: z.string().trim().max(400).nullable().default(null), texts: z.record(z.string(), text).default({}),
    /** How it comes into the group accounts; only for a body with books here that is not left out. */
    member: zMember.nullable().default(null),
  }, (c, i) => c.db.tx(() => {
    const bodies = requireBodies(c, 'write')
    const { id, member, ...rest } = i
    const old = bodies.find((x) => x.id === id)
    if (id && !old) throw new AppError('Diesen Aufgabenträger gibt es nicht.')
    if (i.bodyId === c.clientId) throw new AppError('Die Kommune kann nicht ihr eigener Aufgabenträger sein.', 'bodyId')
    if (i.bodyId && !c.can('abschluss:write', i.bodyId)) throw new AppError('Für diesen Mandanten fehlt Ihnen das Recht „Abschluss“.', 'bodyId', 403)
    if (i.bodyId) getClient(c.db, i.bodyId)
    if (i.bodyId && bodies.some((x) => x.bodyId === i.bodyId && x.id !== id)) throw new AppError('Dieser Mandant steht schon in der Liste.', 'bodyId')
    for (let via = i.via, n = 0; via; via = bodies.find((x) => x.id === via)?.via ?? null) {
      if (via === id || n++ > bodies.length) throw new AppError('Die Beteiligungen führen im Kreis.', 'via')
      if (!bodies.some((x) => x.id === via)) throw new AppError('Diesen Aufgabenträger gibt es nicht.', 'via')
    }
    const row = { ...rest, texts: JSON.stringify({ ...old?.texts, ...i.texts }) }
    const saved = id ?? c.db.insert('publicBodies', { clientId: c.clientId, rows: '{}', ...row })
    if (id) c.db.update('publicBodies', id, row)
    const inside = i.bodyId && !i.outside && member
    const groupId = inside ? ensureGroup(c) : groupIdOf(c)
    if (old?.bodyId && groupId && old.bodyId !== i.bodyId) leave(c, groupId, old.bodyId)
    if (i.bodyId && groupId && !inside) c.db.run('UPDATE groupMembers SET resting = 1 WHERE groupId = ? AND clientId = ?', [groupId, i.bodyId])
    if (inside && groupId) join(c, groupId, i.bodyId!, { ...member, influence: i.influence, share: shareThrough([...bodies.filter((x) => x.id !== saved), { id: saved, via: i.via, share: i.share }], i) })
    syncMembers(c)
    c.audit('save', 'publicBody', saved, i)
    return { id: saved }
  })),
  removeBody: body('abschluss:write', { id: zId }, (c, i) => c.db.tx(() => {
    const old = requireBodies(c, 'write').find((x) => x.id === i.id)
    if (!old) return false
    const groupId = groupIdOf(c)
    if (old.bodyId && groupId) leave(c, groupId, old.bodyId)
    c.db.run('DELETE FROM publicBodies WHERE id = ? AND clientId = ?', [i.id, c.clientId])
    syncMembers(c)
    c.audit('delete', 'publicBody', i.id, { name: old.name })
    return true
  })),
  saveBodyYear: body('abschluss:write', { id: zId, year: z.number().int(), staff: z.number().min(0).nullable().optional(), guarantee: zCents.nonnegative().optional(), seats: z.number().int().min(0).nullable().optional(), women: z.number().int().min(0).nullable().optional(), figures: zBase.nullable().optional(), relation: zRelation.nullable().optional(), texts: z.record(z.string().regex(/^\w{1,20}$/), text).optional() }, (c, { id, year, ...i }) => {
    const row = requireBodies(c, 'write').find((x) => x.id === id)
    if (!row) throw new AppError('Diesen Aufgabenträger gibt es nicht.')
    if (i.figures && sideOf(i.figures, 'a') !== sideOf(i.figures, 'p')) throw new AppError('Aktiva und Passiva ergeben nicht dieselbe Summe.', 'equity')
    const data = bodyYear(c.db, id, year)
    c.db.run('INSERT INTO publicBodyYears (clientId, rowId, year, data) VALUES (?, ?, ?, ?) ON CONFLICT (rowId, year) DO UPDATE SET data = excluded.data', [c.clientId, id, year, JSON.stringify({ ...data, ...i, texts: { ...data.texts, ...i.texts } })])
    c.audit('save', 'publicBodyYear', id, { year, ...i })
    return true
  }),
  saveGroupYear: body('abschluss:write', { year: z.number().int(), path: zGroupYear.shape.path.optional(), decidedOn: zDate.nullable().optional(), decision: z.string().trim().max(200).optional(), adoptedOn: zDate.nullable().optional(), town: zSize.nullable().optional() }, (c, { year, ...i }) => {
    if (!i.town) requireYear(c, year)
    saveGroupYear(c, year, i)
    c.audit('save', 'publicGroupYear', year, i)
    return true
  }),
}

function join(b: Books, groupId: number, clientId: number, { figures, ...m }: z.output<typeof zMember> & { influence: Influence; share: number }): void {
  const method = m.method ?? methodFor(m.influence)
  const row = { ...m, method, resting: 0, ...(!ruleOf(b).goodwill && { goodwillYears: 0 }) }
  const problem = methodProblem(row)
  if (problem) throw new AppError(problem.replace('das Mutterunternehmen', 'die Kommune'), 'method')
  const asked = reasonFor(row)
  if (asked && !row.reason) throw new AppError(reasonText(asked), 'reason')
  const existing = b.db.value<number>('SELECT id FROM groupMembers WHERE groupId = ? AND clientId = ?', [groupId, clientId])
  const id = existing ?? b.db.insert('groupMembers', { groupId, clientId, price: 0, currency: 'EUR', equityRate: 1, ...row })
  if (existing) b.db.update('groupMembers', id, row)
  b.db.run('DELETE FROM groupFigures WHERE memberId = ?', [id])
  for (const f of figures) b.db.insert('groupFigures', { memberId: id, ...f })
  if (!existing) suggestLinks(b.db, groupId)
}
function leave(b: Books, groupId: number, clientId: number): void {
  b.db.run('DELETE FROM groupLinks WHERE groupId = $groupId AND (clientId = $clientId OR otherId = $clientId)', { groupId, clientId })
  b.db.run('DELETE FROM groupStocks WHERE groupId = $groupId AND (sellerId = $clientId OR buyerId = $clientId)', { groupId, clientId })
  b.db.run('DELETE FROM publicValuations WHERE clientId = ? AND bodyId = ?', [b.clientId, clientId])
  b.db.run('DELETE FROM groupMembers WHERE groupId = ? AND clientId = ?', [groupId, clientId])
}
