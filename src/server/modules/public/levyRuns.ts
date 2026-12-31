import { z } from 'zod'
import { formatMonth } from '../../../core/dates.ts'
import { json } from '../../db.ts'
import { taxed } from '../../../core/public/vat.ts'
import { AppError, zDate, zId } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { post } from '../ledger/service.ts'
import { body, type Books, effectiveDay, nameOf, requireOfficer, yearOf } from './base.ts'
import { type Draft, draftNotices } from './assess.ts'
import { bySelf } from './follow.ts'
import { accrual, createItem, receivableFor } from './items.ts'
import { remedyText } from './noticePdf.ts'

interface LevyRun {
  id: number
  year: number
  date: string
  kind: 'annual' | 'change'
  status: 'draft' | 'released'
  data: string
  count: number
  total: number
  documentId: number | null
  createdBy: number
  createdAt: string
  releasedBy: number | null
  releasedAt: string | null
}
export interface Notice {
  id: number
  runId: number
  nr: string
  kind: Draft['kind']
  year: number
  reference: string
  partnerId: number
  date: string
  effective: string
  total: number
  /** Lines and the text on remedies as they were sent. */
  lines: string
  documentId: number | null
}

/** References in a run that waits for its release: they do not go into a second one. */
const waiting = (b: Books): Set<string> => new Set(readRows('Bescheidlauf', b.db.all<{ id: number; data: string }>("SELECT id, data FROM publicLevyRuns WHERE clientId = ? AND status = 'draft'", [b.clientId]), (r) => json<Draft[]>(r.data, []).map((d) => d.reference)).flat())

export function prepareLevies(b: Books, i: { kind: 'annual' | 'change'; year: number; date: string; references?: string[] }): number {
  yearOf(b, i.date)
  const taken = waiting(b)
  const drafts = draftNotices(b, i).filter((d) => !taken.has(d.reference) && (i.kind !== 'annual' || d.kind === 'annual'))
  if (!drafts.length) throw new AppError(i.kind === 'annual' ? `Für ${i.year} ist nichts neu zu veranlagen.` : 'Es hat sich nichts geändert, das einen Bescheid braucht.')
  return b.db.insert('publicLevyRuns', { clientId: b.clientId, year: i.year, date: i.date, kind: i.kind, data: JSON.stringify(drafts), count: drafts.length, total: drafts.reduce((n, d) => n + d.total, 0), createdBy: b.userId, createdAt: new Date().toISOString() })
}
export function requireLevyRun(b: Books, id: number): LevyRun {
  const run = b.db.one<LevyRun>('SELECT * FROM publicLevyRuns WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!run) throw new AppError('Diesen Lauf gibt es nicht.', undefined, 404)
  return run
}

/** The order for the whole run: numbers the notices and brings one entry per account and product into the books. */
export function releaseLevies(b: Books, id: number): void {
  const run = requireLevyRun(b, id)
  if (run.status !== 'draft') throw new AppError('Dieser Lauf ist schon freigegeben.')
  if (run.createdBy === b.userId) throw new AppError('Freigeben muss eine zweite Person.', undefined, 403)
  const drafts = json<Draft[]>(run.data, [])
  const again = draftNotices(b, { year: run.year, date: run.date, references: drafts.map((d) => d.reference) }).filter((d) => run.kind !== 'annual' || d.kind === 'annual')
  if (JSON.stringify(again) !== run.data) throw new AppError('Seit der Vorbereitung haben sich Objekte oder Sätze geändert. Bitte löschen Sie den Lauf und bereiten Sie ihn neu vor.')
  b.db.tx(() => {
    const remedy = remedyText(b)
    const entries = new Map<string, { entry: Parameters<typeof accrual>[1]; id: number }>()
    const flat = drafts.flatMap((d) => d.lines.flatMap((l) => l.dues.map((due) => ({ d, l, due }))))
    const keyOf = (x: (typeof flat)[number]) => `${x.l.account}|${x.l.product}|${x.due.amount > 0}|${x.l.vat ?? ''}`
    const taxOf = (x: (typeof flat)[number]) => (x.l.vat ? taxed(x.l.vat, x.due.amount).tax : 0)
    for (const x of flat) {
      const found = entries.get(keyOf(x))
      if (found) (found.entry.amount += x.due.amount), (found.entry.tax += taxOf(x))
      else entries.set(keyOf(x), { id: 0, entry: { direction: 'in', vat: x.l.vat ?? null, tax: taxOf(x), amount: x.due.amount, counter: receivableFor(b, x.l.levy === 'zinsen' ? b.profile.levies.gewerbesteuer! : x.l.account), account: x.l.account, date: run.date, text: `Bescheide ${run.year}, Lauf ${id}`, product: x.l.product, measure: '', reference: `B${run.year}-${id}` } })
    }
    const list = [...entries.values()]
    for (const e of list) e.id = bySelf(() => post(b.db, b.clientId, accrual(b, e.entry).map((x) => ({ ...x, origin: `public:run:${id}` })), { userId: b.userId, origin: 'invoices', batchName: `Sollstellungen ${formatMonth(run.date)}` }))[0]!
    let serial = b.db.value<number>('SELECT COUNT(*) FROM publicNotices WHERE clientId = ? AND year = ?', [b.clientId, run.year]) ?? 0
    for (const d of drafts) {
      const noticeId = b.db.insert('publicNotices', { clientId: b.clientId, runId: id, nr: `${run.year}/${String(++serial).padStart(5, '0')}`, kind: d.kind, year: run.year, reference: d.reference, partnerId: d.partnerId, date: run.date, effective: effectiveDay(b, run.date), total: d.total, lines: JSON.stringify({ lines: d.lines, remedy }) })
      for (const l of d.lines) for (const due of l.dues) {
        const { entry, id: entryId } = entries.get(keyOf({ d, l, due }))!
        createItem(b, { direction: 'in', kind: l.kind, reference: d.reference, partnerId: d.partnerId, text: l.label.slice(0, 200), amount: due.amount, date: run.date, due: due.date, account: l.account, counter: entry.counter, product: l.product, levy: l.levy, objectId: l.objectId, year: run.year, noticeId, entryId, vat: l.vat })
      }
    }
    b.db.update('publicLevyRuns', id, { status: 'released', releasedBy: b.userId, releasedAt: new Date().toISOString() })
  })
}

const zRunView = (b: Books, r: LevyRun) => ({ ...r, data: undefined, createdName: nameOf(b.db, r.createdBy), releasedName: nameOf(b.db, r.releasedBy) })
export const levyRunsApi = {
  levyRuns: body('steuern:read', {}, (c) => c.db.all<LevyRun>('SELECT * FROM publicLevyRuns WHERE clientId = ? ORDER BY id DESC LIMIT 300', [c.clientId]).map((r) => zRunView(c, r))),
  levyRun: body('steuern:read', { id: zId }, (c, i) => {
    const run = requireLevyRun(c, i.id)
    const names = new Map(c.db.all<{ id: number; name: string }>('SELECT id, name FROM partners WHERE clientId = ?', [c.clientId]).map((p) => [p.id, p.name]))
    return { ...zRunView(c, run), notices: readRow('Bescheidlauf', run, (r) => json<Draft[]>(r.data, [])).map((d) => ({ ...d, name: names.get(d.partnerId) ?? '' })) }
  }),
  /** Differences between objects and notices, so that nobody has to remember what changed. */
  pending: body('steuern:read', { year: z.number().int(), date: zDate }, (c, i) => {
    const names = new Map(c.db.all<{ id: number; name: string }>('SELECT id, name FROM partners WHERE clientId = ?', [c.clientId]).map((p) => [p.id, p.name]))
    const taken = waiting(c)
    return draftNotices(c, i).filter((d) => !taken.has(d.reference)).map((d) => ({ reference: d.reference, kind: d.kind, name: names.get(d.partnerId) ?? '', total: d.total, lines: d.lines.map((l) => ({ label: l.label, before: l.before, amount: l.amount })) }))
  }),
  prepareLevies: body('steuern:write', { kind: z.enum(['annual', 'change']), year: z.number().int().min(2000).max(2100), date: zDate, references: z.array(z.string()).max(5000).optional() }, (c, i) => {
    const id = prepareLevies(c, i)
    c.audit('create', 'publicLevyRun', id, i)
    return { id }
  }),
  releaseLevies: body('steuern:write', { id: zId }, (c, i) => {
    requireOfficer(c, 'order')
    releaseLevies(c, i.id)
    c.audit('release', 'publicLevyRun', i.id)
    return true
  }),
  removeLevyRun: body('steuern:write', { id: zId }, (c, i) => {
    if (requireLevyRun(c, i.id).status !== 'draft') throw new AppError('Ein freigegebener Lauf bleibt stehen. Korrigieren geht mit einem Änderungsbescheid.')
    c.db.remove('publicLevyRuns', i.id)
    c.audit('delete', 'publicLevyRun', i.id)
    return true
  }),
  notices: body('steuern:read', { year: z.number().int(), search: z.string().trim().default('') }, (c, i) => {
    const word = i.search.toLowerCase()
    return c.db.all<Omit<Notice, 'lines'> & { name: string }>('SELECT n.id, n.runId, n.nr, n.kind, n.year, n.reference, n.partnerId, n.date, n.effective, n.total, n.documentId, p.name FROM publicNotices n JOIN partners p ON p.id = n.partnerId WHERE n.clientId = ? AND n.year = ? ORDER BY n.id DESC', [c.clientId, i.year]).filter((n) => !word || `${n.name} ${n.reference} ${n.nr}`.toLowerCase().includes(word)).slice(0, 3000)
  }),
}
