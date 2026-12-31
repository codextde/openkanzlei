import { z } from 'zod'
import type { Cents } from '../../../core/money.ts'
import { computeGewst } from '../../../core/tax/gewst.ts'
import type { TaxStep } from '../../../core/tax/est.ts'
import { getClient } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, client, type ClientCtx, zId } from '../../module.ts'
import { paysTradeTax } from './incomeKind.ts'
import { gewstFigures, kstFigures } from './corporate.ts'
import { figuresOf } from './figures.ts'
import { allGroups, type Data, only, pathOf, splitPath, type Value } from './forms/types.ts'
import { snapshot } from './snapshot.ts'
import { getReturn, isDone, type ReturnRow } from './store.ts'

export interface Change {
  path: string
  value: Value
}
interface Burden {
  headline: { label: string; amount: Cents }[]
  total: Cents
  steps: TaxStep[]
}

/** The return with some values changed; nothing is saved. */
function changed(db: Db, owner: Client, row: ReturnRow, changes: Change[]): ReturnRow {
  const { reader } = figuresOf(db, owner, row)
  const data: Data = structuredClone(isDone(row) ? snapshot(reader) : reader.data)
  for (const { path, value } of changes) {
    const at = splitPath(path)
    const group = allGroups(reader.form).find((g) => g.id === at.group)
    if (!group?.fields.some((f) => f.id === at.field && (f.type === 'money' || f.type === 'number'))) throw new AppError('Dieses Feld lässt sich hier nicht ändern.')
    const items = (data[at.key] ??= [])
    let item = items.find((x) => x.id === at.item)
    if (!item) {
      if (group.list || at.item !== only) throw new AppError('Diesen Eintrag gibt es nicht mehr.')
      items.push((item = { id: only, values: {} }))
    }
    // Zero has to win over a value from the books.
    item.values[at.field] = value ?? 0
  }
  return { ...row, data: JSON.stringify(data), status: 'working', filedData: null, filedResult: null }
}

/** Trade tax of own businesses that are kept here follows a changed profit, and with it the credit under § 35 EStG. */
function followTradeTax(db: Db, owner: Client, row: ReturnRow, changes: Change[]): { changes: Change[]; more: Cents; before: Cents } {
  const extra: Change[] = []
  let [more, before] = [0, 0]
  const { reader } = figuresOf(db, owner, row)
  for (const person of ['A', 'B'] as const) {
    for (const b of reader.list('business', person)) {
      const firm = b.item.values.client ? getClient(db, Number(b.item.values.client)) : null
      if (!firm || !paysTradeTax(db, firm)) continue
      const { input, result } = gewstFigures(db, firm, row.year)
      before += result.tax
      const profit = changes.find((c) => c.path === b.path('profit'))
      if (!profit) continue
      const then = computeGewst({ ...input, profit: input.profit + Number(profit.value ?? 0) - b.money('profit') })
      more += then.tax - result.tax
      for (const [field, value] of [['base', then.base], ['paid', then.tax]] as const) if (!changes.some((c) => c.path === b.path(field))) extra.push({ path: b.path(field), value })
    }
  }
  return { changes: [...changes, ...extra], more, before }
}

function compareVariant(db: Db, owner: Client, row: ReturnRow, wanted: Change[]): { now: Burden; then: Burden } {
  if (row.kind !== 'est' && row.kind !== 'kst') throw new AppError('Vergleichen lässt sich die Einkommensteuer oder die Körperschaftsteuer.')
  // The tax itself, whatever has been prepaid.
  const view = (r: ReturnRow, trade: Cents): Burden => {
    const { outcome } = figuresOf(db, owner, r)
    if (!outcome) throw new AppError('Zu diesem Jahr gibt es keine Berechnung.')
    return { headline: [...outcome.headline.filter((h) => h.label !== 'Schon gezahlt'), ...(trade ? [{ label: 'Gewerbesteuer', amount: trade }] : [])], total: (outcome.total ?? 0) + trade, steps: outcome.steps }
  }
  const base = changed(db, owner, row, [])
  if (row.kind === 'est') {
    const { changes, more, before } = followTradeTax(db, owner, row, wanted)
    return { now: view(base, before), then: view(changed(db, owner, row, changes), before + more) }
  }
  const next = changed(db, owner, row, wanted)
  const { input, result } = gewstFigures(db, owner, row.year)
  const income = (r: ReturnRow) => kstFigures(db, owner, row.year, r).result.incomeBeforeDonations
  return { now: view(base, result.tax), then: view(next, computeGewst({ ...input, profit: input.profit + income(next) - income(base) }).tax) }
}

const zChanges = z.array(z.object({ path: z.string().max(120), value: z.number().int().nullable() })).max(40)
const getVariant = (c: ClientCtx, id: number) => {
  const row = c.db.one<{ id: number; year: number }>('SELECT id, year FROM taxScenarios WHERE id = ? AND clientId = ?', [id, c.clientId])
  if (!row) throw new AppError('Diese Variante gibt es nicht.', undefined, 404)
  return row
}

export const variantApi = {
  /** Every amount of a return that can be changed, with its present value, and the saved variants. */
  variants: client('steuern:read', { id: zId }, (c, i) => {
    const row = getReturn(c.db, c.clientId, i.id)
    const { reader } = figuresOf(c.db, c.client, row)
    const fields = reader.form.topics.flatMap((t) =>
      t.groups.flatMap((g) =>
        (g.perPerson ? (['A', 'B'] as const) : [undefined]).flatMap((p) => {
          if (p === 'B' && !reader.one('person', 'B').has('firstName')) return []
          const who = p && reader.one('person', p).text('firstName')
          return reader.list(g.id, p).flatMap((e) => g.fields.filter((f) => f.type === 'money' && !f.info).map((f) => ({ path: pathOf(e.key, e.id, f.id), label: f.label, where: [who, g.list ? e.name || g.list : g.title].filter(Boolean).join(', '), value: e.money(f.id) })))
        }),
      ),
    )
    const saved = c.db.all<{ id: number; name: string; changes: string }>('SELECT id, name, changes FROM taxScenarios WHERE clientId = ? AND year = ? ORDER BY id', [c.clientId, row.year])
    return {
      fields,
      saved: saved.map((s) => {
        const changes = json<Change[]>(s.changes, [])
        try {
          const { now, then } = compareVariant(c.db, c.client, row, changes)
          return { id: s.id, name: s.name, changes, total: then.total, difference: then.total - now.total }
        } catch (e) {
          // An entry it was built on is gone.
          if (e instanceof AppError) return { id: s.id, name: s.name, changes, total: null, difference: null }
          throw e
        }
      }),
    }
  }),
  compare: client('steuern:read', { id: zId, changes: zChanges }, (c, i) => compareVariant(c.db, c.client, getReturn(c.db, c.clientId, i.id), i.changes)),
  saveVariant: client('steuern:write', { id: zId, variant: zId.optional(), name: z.string().trim().min(2, 'Bitte benennen').max(80), changes: zChanges.min(1, 'Es ist noch nichts geändert.') }, (c, i) => {
    const row = getReturn(c.db, c.clientId, i.id)
    compareVariant(c.db, c.client, row, i.changes)
    const values = { name: i.name, changes: JSON.stringify(i.changes) }
    if (i.variant) c.db.update('taxScenarios', getVariant(c, i.variant).id, values)
    const id = i.variant ?? c.db.insert('taxScenarios', { ...values, clientId: c.clientId, year: row.year, createdAt: new Date().toISOString(), createdBy: c.user.id })
    return { id }
  }),
  removeVariant: client('steuern:write', { id: zId }, (c, i) => {
    c.db.remove('taxScenarios', getVariant(c, i.id).id)
    return true
  }),
}
