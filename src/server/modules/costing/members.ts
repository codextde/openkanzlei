import type { Influence, Method } from '../../../core/costing/methods.ts'
import type { Move, ShareView } from '../../../core/costing/stake.ts'
import { addDays, addMonths } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx } from '../../module.ts'
import type { Reader } from './companyBooks.ts'

export interface Group {
  id: number
  name: string
  parentId: number
  taxRate: number
  shareView: ShareView
  /** Missing: every company keeps its books by the HGB. */
  books?: Reader
}
/** A purchase or a sale; the first purchase has the id 0. */
export interface Step extends Move {
  id: number
  influence: Influence
  reason: string
  /** Equity of the whole company at book value on the evening before; null: from its books. */
  equity: number | null
  /** Paid out in the year before this day, for a company whose figures are entered by hand. */
  paid: number
  /** 1 EUR in the currency of its books on that day. */
  rate: number | null
}
export interface Member {
  id: number
  clientId: number
  number: number
  name: string
  share: number
  acquired: string
  price: number
  equity: number
  reserves: number
  reserveYears: number
  goodwillYears: number
  currency: string
  equityRate: number
  method: Method
  /** Null: nobody has said yet. */
  influence: Influence | null
  reason: string
  /** Later purchases and sales by day. */
  steps: Step[]
  books?: Reader
}

/** The companies that count; `resting`: also those a municipality leaves out for now. */
export const memberList = (db: Db, groupId: number, resting = false): Member[] => {
  const steps = db.all<Step & { memberId: number }>('SELECT s.* FROM groupSteps s JOIN groupMembers m ON m.id = s.memberId WHERE m.groupId = ? ORDER BY s.day', [groupId])
  return db.all<Omit<Member, 'steps'>>('SELECT m.id, m.clientId, c.number, c.name, m.share, m.acquired, m.price, m.equity, m.reserves, m.reserveYears, m.goodwillYears, m.currency, m.equityRate, m.method, m.influence, m.reason FROM groupMembers m JOIN clients c ON c.id = m.clientId WHERE m.groupId = ? AND m.resting <= ? ORDER BY c.number', [groupId, Number(resting)])
    .map((m) => ({ ...m, steps: steps.filter((s) => s.memberId === m.id).map(({ memberId: _, ...s }) => s) }))
}
/** The member as it stands on a day, after the purchases and sales up to then; share 0 once it is sold. */
export function memberOn(m: Member, day: string): Member {
  const last = m.steps.findLast((s) => s.day <= day)
  return last ? { ...m, share: last.share, method: last.method, influence: last.influence, reason: last.reason } : m
}

const groupColumns = 'id, name, parentId, taxRate, shareView'
/** Loads a group and checks the right for every company in it. */
export function requireGroup(c: Pick<Ctx, 'db' | 'can'>, id: number, level: 'read' | 'write'): Group {
  const group = c.db.one<Group>(`SELECT ${groupColumns} FROM consolidationGroups WHERE id = ?`, [id])
  const companies = group ? [group.parentId, ...memberList(c.db, id).map((m) => m.clientId)] : []
  if (!group || companies.some((clientId) => !c.can(`abschluss:${level}`, clientId))) throw new AppError('Diesen Konzern gibt es nicht.', undefined, 404)
  return group
}
export const yearEarlier = (day: string): string => addDays(addMonths(addDays(day, 1), -12), -1)
