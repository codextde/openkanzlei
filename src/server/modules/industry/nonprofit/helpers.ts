import { z } from 'zod'
import { makeDate } from '../../../../core/dates.ts'
import { ownAccount } from '../../../../core/industry/nonprofit/accounts.ts'
import { sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../../module.ts'
import { need, rate } from './settings.ts'

interface Helper { id: number; name: string; kind: 'trainer' | 'office'; activity: string; note: string | null; declaredOn: string | null; elsewhere: number }

/** People with a tax-free allowance and what they got in a calendar year. */
export function helperView(db: Db, c: Client, year: number) {
  const [from, to] = [makeDate(year, 1, 1), makeDate(year, 12, 31)]
  const limit = { trainer: rate('trainer', to), office: rate('office', to) }
  const paid = db.all<{ id: number; helperId: number; date: string; amount: number; entryId: number | null }>('SELECT id, helperId, date, amount, entryId FROM npAllowances WHERE clientId = ? AND date BETWEEN ? AND ? ORDER BY date', [c.id, from, to])
  const rows = db.all<Helper>('SELECT h.id, h.name, h.kind, h.activity, h.note, y.declaredOn, coalesce(y.elsewhere, 0) AS elsewhere FROM npHelpers h LEFT JOIN npHelperYears y ON y.helperId = h.id AND y.year = ? WHERE h.clientId = ? ORDER BY h.name', [year, c.id]).map((h) => {
    const mine = paid.filter((p) => p.helperId === h.id)
    const amount = sum(mine.map((p) => p.amount))
    return { ...h, payments: mine, amount, limit: limit[h.kind], left: limit[h.kind] - h.elsewhere - amount }
  })
  // § 3 Nr. 26a Satz 2 EStG: not both allowances for the same activity.
  const both = rows.filter((r) => rows.some((o) => o.id !== r.id && o.name === r.name && o.kind !== r.kind && o.activity.toLowerCase() === r.activity.toLowerCase())).map((r) => r.id)
  return { year, limit, rows, both, unregistered: unregistered(db, c, from, to).map((u) => ({ ...u, helperId: rows.find((h) => h.kind === u.kind && u.text?.toLowerCase().includes(h.name.toLowerCase()))?.id ?? null })) }
}
/** Payments on the accounts for allowances that belong to nobody yet. */
function unregistered(db: Db, c: Client, from: string, to: string) {
  return db.all<{ id: number; date: string; text: string | null; account: string; amount: number }>(
    `SELECT e.id, e.date, e.text, p.account, sum(p.debit - p.credit) AS amount FROM postings p JOIN entries e ON e.id = p.entryId
     WHERE p.clientId = ? AND e.date BETWEEN ? AND ? AND e.reversalOf IS NULL AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id) AND NOT EXISTS (SELECT 1 FROM npAllowances a WHERE a.entryId = e.id)
     GROUP BY e.id, p.account HAVING amount > 0 ORDER BY e.date`, [c.id, from, to]).flatMap((r) => {
    const role = ownAccount(c.chart, r.account)?.role
    return role === 'trainer' || role === 'office' ? [{ ...r, kind: role }] : []
  })
}

export const helperApi = {
  npHelpers: client('rewe:read', { year: z.number().int().min(2000).max(2200) }, (c, i) => {
    need(c.db, c.clientId)
    return helperView(c.db, c.client, i.year)
  }),
  npSaveHelper: client('rewe:write', { id: zId.optional(), year: z.number().int().min(2000).max(2200), name: z.string().trim().min(2).max(120), kind: z.enum(['trainer', 'office']), activity: z.string().trim().min(2).max(120), declaredOn: zDate.nullable(), elsewhere: zCents.nonnegative(), note: z.string().trim().max(300).nullable() }, (c, i) => {
    need(c.db, c.clientId)
    const row = { name: i.name, kind: i.kind, activity: i.activity, note: i.note || null }
    if (i.id && !c.db.value('SELECT id FROM npHelpers WHERE id = ? AND clientId = ?', [i.id, c.clientId])) throw new AppError('Diese Person gibt es nicht.')
    if (i.id) c.db.update('npHelpers', i.id, row)
    const id = i.id ?? c.db.insert('npHelpers', { clientId: c.clientId, ...row })
    c.db.run('INSERT INTO npHelperYears (helperId, year, declaredOn, elsewhere) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET declaredOn = excluded.declaredOn, elsewhere = excluded.elsewhere', [id, i.year, i.declaredOn, i.elsewhere])
    c.audit('save', 'npHelper', id, i)
    return { id }
  }),
  npRemoveHelper: client('rewe:write', { id: zId }, (c, i) => {
    c.audit('delete', 'npHelper', i.id)
    return c.db.run('DELETE FROM npHelpers WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes > 0
  }),
  npAddAllowance: client('rewe:write', { helperId: zId, date: zDate, amount: zCents.positive(), entryId: zId.nullable() }, (c, i) => {
    need(c.db, c.clientId)
    if (!c.db.value('SELECT id FROM npHelpers WHERE id = ? AND clientId = ?', [i.helperId, c.clientId])) throw new AppError('Diese Person gibt es nicht.', 'helperId')
    if (i.entryId && (!c.db.value('SELECT id FROM entries WHERE id = ? AND clientId = ?', [i.entryId, c.clientId]) || c.db.value('SELECT id FROM npAllowances WHERE entryId = ?', [i.entryId]))) throw new AppError('Diese Buchung gibt es nicht, oder sie ist schon zugeordnet.')
    const id = c.db.insert('npAllowances', { clientId: c.clientId, helperId: i.helperId, date: i.date, amount: i.amount, entryId: i.entryId })
    c.audit('create', 'npAllowance', id, i)
    return { id }
  }),
  /** Gives every payment with the name of a person in its text to that person. */
  npTakeAllowances: client('rewe:write', { year: z.number().int().min(2000).max(2200) }, (c, i) => {
    need(c.db, c.clientId)
    const found = helperView(c.db, c.client, i.year).unregistered.filter((u) => u.helperId !== null)
    c.db.tx(() => {
      for (const u of found) c.db.insert('npAllowances', { clientId: c.clientId, helperId: u.helperId, date: u.date, amount: u.amount, entryId: u.id })
    })
    c.audit('create', 'npAllowances', i.year, { count: found.length })
    return { count: found.length }
  }),
  npRemoveAllowance: client('rewe:write', { id: zId }, (c, i) => {
    c.audit('delete', 'npAllowance', i.id)
    return c.db.run('DELETE FROM npAllowances WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes > 0
  }),
}
