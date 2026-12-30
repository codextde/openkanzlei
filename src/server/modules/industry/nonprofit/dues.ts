import { z } from 'zod'
import { addDays } from '../../../../core/dates.ts'
import { at, nonprofitNr } from '../../../../core/industry/nonprofit/accounts.ts'
import { dueFor, periodOf } from '../../../../core/industry/nonprofit/dues.ts'
import { sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client, zDate, zId } from '../../../module.ts'
import { addPayments } from '../../bank/service.ts'
import { getChart } from '../../ledger/chart.ts'
import { post } from '../../ledger/service.ts'
import { takeBack } from '../church/books.ts'
import { feesOf, membersOf, type PayingMember } from './members.ts'
import { need } from './settings.ts'

export interface DueLine { memberId: number; nr: number; name: string; feeId: number; fee: string; start: string; end: string; label: string; amount: number; payerId: number }
export interface DuePayer { payer: PayingMember; lines: DueLine[]; amount: number; debit: boolean }
export interface DueProposal { payers: DuePayer[]; total: number; debits: number; missing: { name: string; reason: string }[] }

/** What the members owe for the periods a day lies in; what an earlier run has covered is left out. */
export function proposeDues(db: Db, c: Client, day: string): DueProposal {
  const members = membersOf(db, c.id)
  const byId = new Map(members.map((m) => [m.id, m]))
  const fees = new Map(feesOf(db, c.id).filter((f) => f.active).map((f) => [f.id, f]))
  const done = new Set(db.all<{ key: string }>("SELECT memberId || ':' || start AS key FROM npDues WHERE clientId = ?", [c.id]).map((r) => r.key))
  const payers = new Map<number, DuePayer>()
  const missing: DueProposal['missing'] = []
  for (const m of members) {
    const fee = m.feeId ? fees.get(m.feeId) : null
    if (!fee) {
      if (m.joined <= day && (!m.left || m.left >= day)) missing.push({ name: m.name, reason: 'Kein Beitrag zugeordnet' })
      continue
    }
    const period = periodOf(fee.interval, day)
    const amount = dueFor({ ...fee, prorated: Boolean(fee.prorated) }, m, period.from, period.to)
    if (!amount || done.has(`${m.id}:${period.from}`)) continue
    const payer = byId.get(m.payerId ?? m.id)!
    if (!payer.account) {
      missing.push({ name: m.name, reason: 'Kein Konto für offene Posten' })
      continue
    }
    const entry = payers.get(payer.id) ?? payers.set(payer.id, { payer, lines: [], amount: 0, debit: Boolean(payer.iban && payer.mandateRef && payer.mandateDate) }).get(payer.id)!
    entry.lines.push({ memberId: m.id, nr: m.nr, name: m.name, feeId: fee.id, fee: fee.name, start: period.from, end: period.to, label: period.label, amount, payerId: payer.id })
    entry.amount += amount
  }
  const list = [...payers.values()].sort((a, b) => a.payer.name.localeCompare(b.payer.name, 'de'))
  return { payers: list, total: sum(list.map((p) => p.amount)), debits: sum(list.filter((p) => p.debit).map((p) => p.amount)), missing }
}

const originOf = (runId: number) => `np:dues:${runId}`
/** Books the dues as receivables and puts the direct debits into the payment list, where they are approved and sent. */
export function runDues(db: Db, c: Client, i: { name: string; day: string; dueDate: string; collect: boolean }, userId: number | null): { id: number; count: number; total: number; debits: number } {
  const { payers, total } = proposeDues(db, c, i.day)
  if (!payers.length) throw new AppError('Für diesen Zeitraum sind keine Beiträge offen.')
  if (i.collect && payers.some((p) => p.debit) && !c.creditorId) throw new AppError('Für den Lastschrifteinzug fehlt die Gläubiger-Identifikationsnummer in den Stammdaten des Mandanten.', 'collect')
  const chart = getChart(db, c)
  const usual = chart.std(nonprofitNr(c.chart, at.dues))
  const fees = new Map(feesOf(db, c.id).map((f) => [f.id, f]))
  return db.tx(() => {
    const starts = payers.flatMap((p) => p.lines)
    const id = db.insert('npRuns', { clientId: c.id, name: i.name, start: starts.map((l) => l.start).sort()[0]!, end: starts.map((l) => l.end).sort().at(-1)!, dueDate: i.dueDate, createdAt: new Date().toISOString(), createdBy: userId })
    let debits = 0
    for (const p of payers) {
      // One receivable per account, so that a fee with its own account keeps it.
      const accounts = Map.groupBy(p.lines, (l) => fees.get(l.feeId)!.account ?? usual)
      for (const [account, lines] of accounts) {
        const amount = sum(lines.map((l) => l.amount))
        const text = `${i.name} ${p.payer.name}`.slice(0, 60)
        // Due after the period is over: the income still belongs to the period.
        const last = addDays(lines.map((l) => l.end).sort()[0]!, -1)
        const [entryId] = post(db, c.id, [{ date: i.dueDate > last ? last : i.dueDate, amount, side: 'S', account: p.payer.account!, contra: account, doc1: `B${id}-${p.payer.nr}`, dueDate: i.dueDate, text, origin: originOf(id) }], { userId, origin: 'recurring', batchName: i.name })
        for (const l of lines) db.insert('npDues', { runId: id, clientId: c.id, memberId: l.memberId, feeId: l.feeId, start: l.start, amount: l.amount, entryId })
        if (i.collect && p.debit) {
          addPayments(db, c.id, [{ kind: 'debit', purpose: 'customer', name: p.payer.name, iban: p.payer.iban!, amount, text: `${i.name}, Mitglied ${p.payer.nr}`, date: i.dueDate, partnerId: p.payer.partnerId, entryId, ref: `${originOf(id)}:${p.payer.id}:${account}` }], userId)
          debits++
        }
      }
    }
    return { id, count: payers.length, total, debits }
  })
}
export function undoRun(db: Db, c: Client, runId: number, userId: number | null): void {
  if (!db.value('SELECT id FROM npRuns WHERE id = ? AND clientId = ?', [runId, c.id])) throw new AppError('Diesen Beitragslauf gibt es nicht.')
  const refs = `${originOf(runId)}:%`
  if (db.value("SELECT 1 FROM bankPayments WHERE clientId = ? AND ref LIKE ? AND status = 'exported' LIMIT 1", [c.id, refs])) throw new AppError('Die Lastschriften dieses Laufs sind schon an die Bank gegangen. Korrigieren Sie einzelne Mitglieder in den offenen Posten.')
  db.tx(() => {
    db.run('DELETE FROM bankPayments WHERE clientId = ? AND ref LIKE ?', [c.id, refs])
    db.run('DELETE FROM npRuns WHERE id = ?', [runId])
    takeBack(db, c.id, originOf(runId), userId)
  })
}
export const runList = (db: Db, clientId: number) =>
  db.all<{ id: number; name: string; start: string; dueDate: string; members: number; amount: number; payments: number }>(
    `SELECT r.id, r.name, r.start, r.dueDate, count(d.id) AS members, coalesce(sum(d.amount), 0) AS amount,
       (SELECT count(*) FROM bankPayments b WHERE b.clientId = r.clientId AND b.ref LIKE 'np:dues:' || r.id || ':%') AS payments
     FROM npRuns r LEFT JOIN npDues d ON d.runId = r.id WHERE r.clientId = ? GROUP BY r.id ORDER BY r.id DESC`, [clientId])

export const duesApi = {
  npRuns: client('rewe:read', {}, (c) => {
    need(c.db, c.clientId)
    return runList(c.db, c.clientId)
  }),
  npProposeDues: client('rewe:read', { day: zDate }, (c, i) => {
    need(c.db, c.clientId)
    const { payers, ...rest } = proposeDues(c.db, c.client, i.day)
    return { ...rest, creditorId: c.client.creditorId, payers: payers.map((p) => ({ id: p.payer.id, name: p.payer.name, nr: p.payer.nr, amount: p.amount, debit: p.debit, lines: p.lines.map((l) => ({ name: l.name, fee: l.fee, label: l.label, amount: l.amount })) })) }
  }),
  npRunDues: client('rewe:write', { name: z.string().trim().min(3).max(60), day: zDate, dueDate: zDate, collect: z.boolean() }, (c, i) => {
    need(c.db, c.clientId)
    const r = runDues(c.db, c.client, i, c.user.id)
    c.audit('create', 'npRun', r.id, { ...i, ...r })
    return r
  }),
  npUndoRun: client('rewe:write', { id: zId }, (c, i) => {
    undoRun(c.db, c.client, i.id, c.user.id)
    c.audit('undo', 'npRun', i.id)
    return true
  }),
}
