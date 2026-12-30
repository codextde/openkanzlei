import { z } from 'zod'
import { type ImputedKind, imputedInMonth, imputedKinds, imputedPerYear } from '../../../core/costing/imputed.ts'
import { addMonths, endOfMonth, formatMonth } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zCents, zId, zMonth } from '../../module.ts'
import { fiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { deleteEntry, type EntryRow, post, reverseEntry } from '../ledger/service.ts'
import { hgbStatement, position } from '../reports/service.ts'
import { requireCenter } from './centers.ts'
import { imputedAccounts } from './lines.ts'

interface Imputed {
  id: number
  kind: ImputedKind
  name: string
  base: number
  rate: number | null
  years: number | null
  cost1: string | null
  start: string
  end: string | null
  active: number
}
const list = (db: Db, clientId: number) => db.all<Imputed>('SELECT id, kind, name, base, rate, years, cost1, start, "end", active FROM imputedCosts WHERE clientId = ? ORDER BY kind, name', [clientId])
/** Entries of one month that are still in force. */
const booked = (db: Db, clientId: number, month: string) =>
  db.all<EntryRow>("SELECT * FROM entries e WHERE clientId = ? AND book = 'calc' AND origin LIKE ? AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id)", [clientId, `costing:imputed:%:${month}`])

export function postImputed(db: Db, c: Client, from: string, to: string, userId: number | null): { entries: number; amount: number } {
  const chart = getChart(db, c)
  let entries = 0
  let amount = 0
  for (let m = `${from}-01`; m.slice(0, 7) <= to; m = addMonths(m, 1)) {
    const month = m.slice(0, 7)
    const done = new Set(booked(db, c.id, month).map((e) => e.origin))
    const due = list(db, c.id).filter((x) => x.active && x.start <= month && (!x.end || x.end >= month) && !done.has(`costing:imputed:${x.id}:${month}`))
    const lines = due.map((x) => {
      const [account, contra] = imputedAccounts[c.chart][x.kind]
      return { date: endOfMonth(m), amount: imputedInMonth(x, Number(month.slice(5))), side: 'S' as const, account: chart.std(account), contra: chart.std(contra), text: `Kalk. ${imputedKinds[x.kind]} ${x.name}`.slice(0, 60), cost1: x.cost1, book: 'calc' as const, origin: `costing:imputed:${x.id}:${month}` }
    }).filter((l) => l.amount > 0)
    if (lines.length) post(db, c.id, lines, { userId, origin: 'recurring', batchName: `Kalkulatorische Kosten ${formatMonth(month)}` })
    entries += lines.length
    amount += lines.reduce((n, l) => n + l.amount, 0)
  }
  return { entries, amount }
}

export const imputedApi = {
  imputed: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    const months = c.db.all<{ month: string; amount: number }>("SELECT substr(date, 1, 7) AS month, SUM(CASE WHEN reversal THEN -amount ELSE amount END) AS amount FROM entries WHERE clientId = ? AND fiscalYearId = ? AND book = 'calc' AND (origin LIKE 'costing:imputed:%' OR reversalOf IN (SELECT id FROM entries WHERE clientId = ? AND origin LIKE 'costing:imputed:%')) GROUP BY 1 HAVING amount <> 0 ORDER BY 1", [c.clientId, fy.id, c.clientId])
    return { rows: list(c.db, c.clientId).map((x) => ({ ...x, perYear: imputedPerYear(x) })), months }
  }),
  saveImputed: client('rewe:write', { id: zId.optional(), kind: z.enum(Object.keys(imputedKinds) as [ImputedKind]), name: z.string().trim().min(1).max(40), base: zCents.positive(), rate: z.number().min(0).max(100).nullable(), years: z.number().positive().max(100).nullable(), cost1: z.string().nullable(), start: zMonth, end: zMonth.nullable(), active: z.boolean() }, (c, i) => {
    const { id, ...row } = i
    if (i.kind === 'depreciation' && !i.years) throw new AppError('Bitte die Nutzungsdauer angeben.', 'years')
    if ((i.kind === 'interest' || i.kind === 'risk') && !i.rate) throw new AppError('Bitte den Satz angeben.', 'rate')
    if (i.end && i.end < i.start) throw new AppError('Das Ende liegt vor dem Beginn.', 'end')
    if (i.cost1) requireCenter(c.db, c.clientId, 1, i.cost1)
    if (id && !c.db.value('SELECT id FROM imputedCosts WHERE id = ? AND clientId = ?', [id, c.clientId])) throw new AppError('Diesen Eintrag gibt es nicht.')
    const saved = id ?? c.db.insert('imputedCosts', { clientId: c.clientId, ...row })
    if (id) c.db.update('imputedCosts', id, row)
    c.audit('save', 'imputedCost', saved, i)
    return { id: saved }
  }),
  removeImputed: client('rewe:write', { id: zId }, (c, i) => {
    if (c.db.value('SELECT id FROM entries WHERE clientId = ? AND origin LIKE ? LIMIT 1', [c.clientId, `costing:imputed:${i.id}:%`])) throw new AppError('Dafür gibt es schon Buchungen. Bitte stattdessen beenden.')
    c.audit('delete', 'imputedCost', i.id)
    return c.db.run('DELETE FROM imputedCosts WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes > 0
  }),
  postImputed: client('rewe:write', { from: zMonth, to: zMonth }, (c, i) => {
    const result = postImputed(c.db, c.client, i.from, i.to, c.user.id)
    c.audit('post', 'imputedCost', `${i.from}:${i.to}`, result)
    return result
  }),
  /** Takes the entries of the months back: open ones are deleted, locked ones reversed. */
  undoImputed: client('rewe:write', { from: zMonth, to: zMonth }, (c, i) => {
    let entries = 0
    for (let m = `${i.from}-01`; m.slice(0, 7) <= i.to; m = addMonths(m, 1)) {
      for (const e of booked(c.db, c.clientId, m.slice(0, 7))) {
        if (e.journalNo === null) deleteEntry(c.db, c.clientId, e.id, c.user.id)
        else reverseEntry(c.db, c.clientId, e.id, { userId: c.user.id })
        entries++
      }
    }
    c.audit('undo', 'imputedCost', `${i.from}:${i.to}`, { entries })
    return { entries }
  }),
  /** Capital in use from the balance sheet: assets without financial assets, less advance payments received and trade payables. */
  capitalInUse: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    const s = hgbStatement(c.db, c.clientId, fiscalYear(c.db, c.clientId, i.fiscalYearId))
    const amount = (id: string) => position(s, id)?.amount ?? 0
    const assets = s.total.aktiva - amount('aktiva.A.III') - amount('aktiva.B.III') - amount('aktiva.F') - amount('aktiva.G')
    const free = amount('passiva.C.3') + amount('passiva.C.4')
    return { assets, free, capital: assets - free }
  }),
}
