import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import { calendarYearEnds, type PlanOptions, type PlannedDeadline, planDefaults, planYear } from '../../../core/practice/plan.ts'
import { annualReturn, type Delivery, nextWorkday, objectionDeadline } from '../../../core/tax/deadlines.ts'
import { getClient, visibleClients } from '../../access.ts'
import type { Db } from '../../db.ts'
import { type Client, firm, zDate, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { clientSetting, fiscalYears, saveClientSetting } from '../clients/index.ts'
import { publicityDuty } from '../closing/publicity.ts'
import { farmDeadline, paysTradeTax } from '../taxes/incomeKind.ts'
import { placeOf } from './place.ts'
import { mustSee } from './rights.ts'
import { addDeadline, type DeadlineRow } from './service.ts'

export { placeOf }

export function planOptions(db: Db, c: Client, year: number): PlanOptions {
  const payroll = db.value("SELECT id FROM engagements WHERE clientId = ? AND kind = 'payroll' AND year BETWEEN ? AND ? LIMIT 1", [c.id, year - 1, year]) !== null
  // Farms, free professions and property managers have no trade tax, whatever rate the municipality has.
  const own = { ...planDefaults(paysTradeTax(db, c) ? c : { ...c, tradeTaxRate: null }, payroll), farming: farmDeadline(db, c) }
  return { ...clientSetting<PlanOptions>(c, 'practice.plan', own), ...(underPublicityAct(db, c, year) ? { accounts: 'publicity' as const } : {}) }
}
/** Very large merchants, clubs and foundations: the test of the closing decides, not a setting (§§ 1, 5, 9 PublG). */
function underPublicityAct(db: Db, c: Client, year: number): boolean {
  const last = fiscalYears(db, c.id).find((y) => y.end <= `${year}-09-30`)
  return last !== undefined && publicityDuty(db, c, last) !== null
}

export function plannedFor(db: Db, c: Client, year: number): PlannedDeadline[] {
  const ends = db.all<{ end: string }>('SELECT "end" FROM fiscalYears WHERE clientId = ? AND "end" >= ? AND "end" <= ?', [c.id, `${year - 2}-12-01`, `${year}-12-31`]).map((r) => r.end)
  return planYear(c, year, planOptions(db, c, year), [...new Set([...ends, ...(c.fiscalYearStart.endsWith('-01-01') ? calendarYearEnds(year) : [])])])
}

const known = (db: Db, ref: string) => db.value('SELECT id FROM deadlines WHERE ref = ?', [ref]) !== null

/** Enters the year's standard deadlines; what is already in the book stays untouched. Days gone by are left out, or a new firm would start with a red book. */
export function planClient(db: Db, c: Client, year: number, userId: number | null, from = today()): number {
  const fresh = plannedFor(db, c, year).filter((d) => d.due >= from && !known(db, d.ref))
  for (const d of fresh) addDeadline(db, { clientId: c.id, kind: d.kind, title: d.title, due: d.due, ref: d.ref, source: 'plan', note: d.law, createdBy: userId })
  return fresh.length
}

const taxYearOf = (row: Pick<DeadlineRow, 'ref'>): number | null => Number(/^return:\d+:(?:est|kst|gewst|ust|fest):(\d{4})$/.exec(row.ref ?? '')?.[1]) || null

/** Last day an extension can be had without showing that nobody is at fault (§ 109 Abs. 2 AO). */
export function easyUntil(db: Db, row: Pick<DeadlineRow, 'ref' | 'clientId'>): string | null {
  const year = taxYearOf(row)
  if (!year || !row.clientId) return null
  const demand = db.value<string>('SELECT due FROM returnDemands WHERE clientId = ? AND taxYear = ? AND removedAt IS NULL', [row.clientId, year])
  return demand ?? annualReturn(year, { advised: true, farming: planOptions(db, getClient(db, row.clientId), year).farming }, placeOf(db, row.clientId)).due
}
/** Beyond that day the application has to say why (§ 109 Abs. 2 AO). */
export const extensionTemplate = (db: Db, row: Pick<DeadlineRow, 'ref' | 'clientId'>, until: string): string => {
  const limit = easyUntil(db, row)
  return limit && until > limit ? 'fristverlaengerung-ausnahme' : 'fristverlaengerung'
}

const deliveries = ['post', 'electronic', 'abroad', 'served'] as const satisfies Delivery[]
export const zDelivery = z.enum(deliveries)

const zOptions = z.object({
  wageTax: z.enum(['month', 'quarter', 'year', 'none']), ecSales: z.enum(['month', 'quarter', 'none']), incomeTax: z.boolean(), corporateTax: z.boolean(), tradeTax: z.boolean(),
  returns: z.array(z.enum(['est', 'kst', 'gewst', 'ust', 'fest'])), accounts: z.enum(['small', 'large', 'publicity', 'none']), farming: z.boolean(), local: z.array(z.enum(['assumption', 'corpusChristi', 'augsburg'])),
})

export const planApi = {
  /** What a year would bring per client, before anything is entered. */
  planPreview: firm('kanzlei:read', { year: z.number().int().min(2020).max(2100) }, (c, i) =>
    readRows('Mandant', visibleClients(c.db, c.user, 'kanzlei:read').map((id) => getClient(c.db, id)).filter((row) => !row.archived), (row) => {
      const list = plannedFor(c.db, row, i.year)
      return { id: row.id, number: row.number, name: row.name, total: list.length, fresh: list.filter((d) => d.due >= today() && !known(c.db, d.ref)).length, kinds: [...new Set(list.map((d) => d.kind))] }
    }),
  ),
  planOf: firm('kanzlei:read', { clientId: zId, year: z.number().int().min(2020).max(2100) }, (c, i) => {
    mustSee(c, i.clientId, 'read')
    const row = getClient(c.db, i.clientId)
    return { options: planOptions(c.db, row, i.year), publicity: underPublicityAct(c.db, row, i.year), deadlines: plannedFor(c.db, row, i.year).map((d) => ({ ...d, known: known(c.db, d.ref) })) }
  }),
  savePlan: firm('kanzlei:write', { clientId: zId, options: zOptions }, (c, i) => {
    mustSee(c, i.clientId)
    const row = getClient(c.db, i.clientId)
    // Found by the test of the closing, it ends with that test and is no setting of its own.
    const found = i.options.accounts === 'publicity' && fiscalYears(c.db, row.id).some((y) => publicityDuty(c.db, row, y) !== null)
    const before = clientSetting<Partial<PlanOptions>>(row, 'practice.plan', {}).accounts ?? planDefaults(row, false).accounts
    saveClientSetting(c.db, i.clientId, 'practice.plan', found ? { ...i.options, accounts: before } : i.options)
    c.audit('plan', 'client', i.clientId, i.options)
    return true
  }),
  planYear: firm('kanzlei:write', { year: z.number().int().min(2020).max(2100), clientIds: z.array(zId).min(1, 'Bitte Mandanten wählen').max(5000) }, (c, i) => {
    let created = 0
    for (const clientId of i.clientIds) {
      mustSee(c, clientId)
      created += planClient(c.db, getClient(c.db, clientId), i.year, c.user.id)
    }
    c.audit('plan', 'deadline', null, { year: i.year, clients: i.clientIds.length, created })
    return { created }
  }),

  /** When an objection against a notice must be there. */
  objection: firm('kanzlei:read', { clientId: zId.nullable(), date: zDate, received: zDate.nullable().optional(), delivery: zDelivery.default('post'), missingInstruction: z.boolean().default(false) }, (c, i) => {
    mustSee(c, i.clientId, 'read')
    return objectionDeadline(i.date, placeOf(c.db, i.clientId), { delivery: i.delivery, received: i.received ?? undefined, missingInstruction: i.missingInstruction })
  }),
  /** Moves a day off a weekend or holiday (§ 108 Abs. 3 AO, § 193 BGB). */
  workday: firm('kanzlei:read', { clientId: zId.nullable(), date: zDate }, (c, i) => {
    mustSee(c, i.clientId, 'read')
    return { due: nextWorkday(i.date, placeOf(c.db, i.clientId)) }
  }),
}
