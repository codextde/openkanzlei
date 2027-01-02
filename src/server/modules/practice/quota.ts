import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { demandDue, type DemandReason, demandReasons, type Milestone, quotaProgress } from '../../../core/practice/quota.ts'
import { annualReturn } from '../../../core/tax/deadlines.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import { AppError, type Ctx, firm, zDate, zId } from '../../module.ts'
import { berlinDay } from '../../rows.ts'
import { grantExtension, rejectExtension } from './deadlines.ts'
import { extensionTemplate, planOptions, zDelivery } from './plan.ts'
import { placeOf } from './place.ts'
import { createLetter } from './post.ts'
import { inSight, mustSee, rowOf, seen } from './rights.ts'
import { type DeadlineRow, logDeadline, noticeFor } from './service.ts'

export const quotaSchema = `
  CREATE TABLE returnDemands (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), taxYear INTEGER NOT NULL, notice TEXT NOT NULL, delivery TEXT NOT NULL, served TEXT NOT NULL, due TEXT NOT NULL, reason TEXT NOT NULL, note TEXT,
    removedAt TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX returnDemandsByYear ON returnDemands(taxYear, clientId);
  CREATE TABLE returnQuotas (taxYear INTEGER PRIMARY KEY, milestones TEXT NOT NULL, note TEXT, changedAt TEXT NOT NULL, changedBy INTEGER);`

interface DemandRow {
  id: number
  clientId: number
  taxYear: number
  notice: string
  served: string
  due: string
  reason: DemandReason
  note: string | null
}
/** Annual returns with an adviser: the refs the yearly plan and the taxes give them. */
const returnRefs = "d.kind = 'return' AND d.ref IN ('return:' || d.clientId || ':est:' || $year, 'return:' || d.clientId || ':kst:' || $year, 'return:' || d.clientId || ':gewst:' || $year, 'return:' || d.clientId || ':ust:' || $year, 'return:' || d.clientId || ':fest:' || $year)"
const zYear = z.number().int().min(2018).max(2100)

const milestonesOf = (db: Db, taxYear: number): Milestone[] => json<Milestone[]>(db.value<string>('SELECT milestones FROM returnQuotas WHERE taxYear = ?', [taxYear]), [])

function move(c: Ctx, row: DeadlineRow, due: string, reason: string): void {
  if (row.due === due) return
  c.db.update('deadlines', row.id, { due, notice: noticeFor(row.kind, due, placeOf(c.db, row.clientId)) })
  logDeadline(c.db, row.id, 'moved', c.user.id, reason, { from: row.due, to: due })
}
const openReturns = (db: Db, clientId: number, year: number) => db.all<DeadlineRow>(`SELECT d.* FROM deadlines d WHERE d.clientId = $clientId AND ${returnRefs} AND d.status = 'open'`, { clientId, year: String(year) })

export const quotaApi = {
  returnsBoard: firm('kanzlei:read', { taxYear: zYear }, (c, i) => {
    const demands = new Map(c.db.all<DemandRow>('SELECT * FROM returnDemands WHERE taxYear = ? AND removedAt IS NULL', [i.taxYear]).map((d) => [d.clientId, d]))
    const returns = c.db
      .all<{ id: number; clientId: number; title: string; due: string; status: DeadlineRow['status']; filed: string | null; extensionState: DeadlineRow['extensionState']; extensionUntil: string | null; clientName: string; clientNumber: number; userName: string | null }>(
        `SELECT d.id, d.clientId, d.title, d.due, d.status, CASE WHEN d.status IN ('done','check') THEN ${berlinDay('d.doneAt')} END AS filed, d.extensionState, d.extensionUntil, c.name AS clientName, c.number AS clientNumber, u.name AS userName
         FROM deadlines d JOIN clients c ON c.id = d.clientId LEFT JOIN users u ON u.id = d.userId WHERE ${inSight('d.clientId')} AND d.status <> 'void' AND ${returnRefs} ORDER BY d.status IN ('done','check'), d.due, c.number, d.id`,
        { seen: seen(c), year: String(i.taxYear) },
      )
      .map((r) => ({ ...r, demandId: demands.get(r.clientId)?.id ?? null }))
    const names = new Map(returns.map((r) => [r.clientId, { clientName: r.clientName, clientNumber: r.clientNumber }]))
    return {
      due: annualReturn(i.taxYear, { advised: true }, placeOf(c.db, null)).due,
      returns,
      milestones: quotaProgress(returns.map((r) => r.filed), milestonesOf(c.db, i.taxYear), today()),
      note: c.db.value<string>('SELECT note FROM returnQuotas WHERE taxYear = ?', [i.taxYear]),
      demands: [...demands.values()].filter((d) => c.can('kanzlei:read', d.clientId)).map((d) => ({ ...d, clientName: getClient(c.db, d.clientId).name, reasonText: demandReasons[d.reason], open: returns.filter((r) => r.clientId === d.clientId && r.status === 'open').length, known: names.has(d.clientId) })),
    }
  }),
  /** Dates and shares agreed with the tax administration of the state; empty takes the quota away. */
  saveQuota: firm('kanzlei:write', { taxYear: zYear, milestones: z.array(z.object({ date: zDate, percent: z.number().min(1).max(100) })).max(12), note: z.string().trim().max(500).nullable().optional() }, (c, i) => {
    const list = [...i.milestones].sort((a, b) => a.date.localeCompare(b.date))
    if (new Set(list.map((m) => m.date)).size !== list.length) throw new AppError('Ein Stichtag steht zweimal in der Liste.', 'milestones')
    if (list.some((m, n) => n > 0 && m.percent <= list[n - 1]!.percent)) throw new AppError('Die Anteile müssen von Stichtag zu Stichtag steigen.', 'milestones')
    if (list.length === 0) c.db.run('DELETE FROM returnQuotas WHERE taxYear = ?', [i.taxYear])
    else {
      c.db.run('INSERT INTO returnQuotas (taxYear, milestones, note, changedAt, changedBy) VALUES ($taxYear, $milestones, $note, $at, $by) ON CONFLICT(taxYear) DO UPDATE SET milestones = $milestones, note = $note, changedAt = $at, changedBy = $by',
        { taxYear: i.taxYear, milestones: JSON.stringify(list), note: i.note ?? null, at: new Date().toISOString(), by: c.user.id })
    }
    c.audit('save', 'returnQuota', i.taxYear, i)
    return true
  }),

  demandPreview: firm('kanzlei:read', { clientId: zId, taxYear: zYear, notice: zDate, delivery: zDelivery }, (c, i) => {
    mustSee(c, i.clientId, 'read')
    return { ...demandDue(i.taxYear, i.notice, placeOf(c.db, i.clientId), { delivery: i.delivery, farming: planOptions(c.db, getClient(c.db, i.clientId), i.taxYear).farming }), returns: openReturns(c.db, i.clientId, i.taxYear).length }
  }),
  /** An order counts for all returns of the client for that year (§ 149 Abs. 4 Satz 7 AO). */
  saveDemand: firm('kanzlei:write', { clientId: zId, taxYear: zYear, notice: zDate, delivery: zDelivery.default('post'), due: zDate.optional(), reason: z.enum(Object.keys(demandReasons) as [DemandReason]), note: z.string().trim().max(500).nullable().optional() }, (c, { due: given, ...i }) => {
    mustSee(c, i.clientId)
    if (i.notice > today()) throw new AppError('Das Schreiben trägt ein Datum in der Zukunft.', 'notice')
    if (i.reason === 'random' && milestonesOf(c.db, i.taxYear).length) throw new AppError('Erklärungen im Kontingentverfahren dürfen nicht per Zufallsauswahl angefordert werden (§ 149 Abs. 6 Satz 2 AO). Bitte beim Finanzamt widersprechen.', 'reason')
    if (c.db.value('SELECT id FROM returnDemands WHERE clientId = ? AND taxYear = ? AND removedAt IS NULL', [i.clientId, i.taxYear])) throw new AppError('Für dieses Jahr ist schon eine Anforderung eingetragen.', 'clientId')
    const rows = openReturns(c.db, i.clientId, i.taxYear)
    if (rows.length === 0) throw new AppError(`Für ${i.taxYear} steht keine offene Erklärung dieses Mandanten im Fristenbuch. Bitte zuerst das Jahr anlegen.`, 'clientId')
    const { served, due: computed } = demandDue(i.taxYear, i.notice, placeOf(c.db, i.clientId), { delivery: i.delivery, farming: planOptions(c.db, getClient(c.db, i.clientId), i.taxYear).farming })
    const due = given ?? computed
    const id = c.db.insert('returnDemands', { ...i, served, due, createdAt: new Date().toISOString(), createdBy: c.user.id })
    for (const row of rows) move(c, row, due, `Vorab angefordert mit Schreiben vom ${formatDate(i.notice)} (§ 149 Abs. 4 AO)`)
    c.audit('create', 'returnDemand', id, { ...i, due })
    return { id, due, moved: rows.length }
  }),
  removeDemand: firm('kanzlei:write', { id: zId, reason: z.string().trim().min(3, 'Bitte einen Grund nennen').max(300) }, (c, i) => {
    const demand = rowOf<DemandRow>(c, 'returnDemands', i.id, 'Diese Anforderung')
    c.db.update('returnDemands', demand.id, { removedAt: new Date().toISOString() })
    for (const row of openReturns(c.db, demand.clientId, demand.taxYear)) if (row.due === demand.due && row.sourceDue) move(c, row, row.sourceDue, i.reason)
    c.audit('delete', 'returnDemand', i.id, { reason: i.reason })
    return true
  }),

  /** One letter per client, whatever number of returns it covers. */
  extendReturns: firm('kanzlei:write', { ids: z.array(zId).min(1, 'Bitte Erklärungen wählen').max(500), until: zDate, reason: z.string().trim().min(5, 'Bitte kurz begründen').max(2000) }, (c, i) => {
    const rows = i.ids.map((id) => rowOf<DeadlineRow>(c, 'deadlines', id, 'Diese Frist'))
    for (const row of rows) {
      if (row.status !== 'open' || row.kind !== 'return' || !row.clientId) throw new AppError(`${row.title}: nur offene Steuererklärungen lassen sich verlängern.`)
      if (row.extensionState === 'requested') throw new AppError(`${row.title}: Eine Verlängerung ist schon beantragt.`)
      if (i.until <= row.due) throw new AppError(`Der neue Termin muss nach dem ${formatDate(row.due)} liegen.`, 'until')
    }
    const letters = [...Map.groupBy(rows, (r) => `${r.clientId}:${r.due}`).values()].map((list) => {
      const first = list[0]!
      const postId = createLetter(c.db, { clientId: first.clientId, templateKey: extensionTemplate(c.db, first, i.until), deadlineId: first.id, values: { fristsache: list.map((r) => r.title).join('\n'), neueFrist: formatDate(i.until), grund: i.reason }, userId: c.user.id, userName: c.user.name })
      for (const row of list) {
        c.db.update('deadlines', row.id, { extensionState: 'requested', extensionUntil: i.until, extensionPostId: postId })
        logDeadline(c.db, row.id, 'extensionRequested', c.user.id, i.reason, { until: i.until })
      }
      return postId
    })
    return { letters }
  }),
  answerExtensions: firm('kanzlei:write', { ids: z.array(zId).min(1).max(500), granted: z.boolean(), until: zDate.optional(), reason: z.string().trim().max(300).optional() }, (c, i) => {
    for (const id of i.ids) {
      const row = rowOf<DeadlineRow>(c, 'deadlines', id, 'Diese Frist')
      if (i.granted) grantExtension(c, row, i.until, i.reason)
      else rejectExtension(c, row, i.reason)
    }
    return true
  }),
}
