import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { type MatterArea, matterAreas } from '../../../core/legal/labels.ts'
import { type BlockValues, fillBlock, unknownFields } from '../../../core/legal/textBlocks.ts'
import { formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, zId } from '../../module.ts'
import { desk, matterOf, type MatterRow } from './base.ts'
import { factsOf } from './files.ts'

export interface TextBlockRow {
  id: number
  title: string
  /** Legal area it belongs to; null for all. */
  area: MatterArea | null
  text: string
}

export function blockValues(db: Db, matter: MatterRow, me: string): BlockValues {
  const f = factsOf(db, matter)
  const euro = (cents: number | null) => (cents ? formatEuro(cents) : null)
  return { mandant: f.client, gegner: f.opponent, gericht: f.court, aktenzeichen: f.courtRef, akte: f.matter, sache: f.title, wert: euro(f.value), gebühren: euro(f.fees), forderung: euro(f.claim), versicherung: f.insurerNumber, heute: formatDate(today()), frist: formatDate(f.due), ich: me }
}
/** Blocks of the firm with the figures of the file filled in; those for its legal area first. */
export function ownBlocks(db: Db, matter: MatterRow | null, me: string): (TextBlockRow & { filled: string })[] {
  const values = matter && blockValues(db, matter, me)
  return db.all<TextBlockRow>('SELECT id, title, area, text FROM legalTextBlocks ORDER BY CASE WHEN area = $area THEN 0 WHEN area IS NULL THEN 1 ELSE 2 END, title COLLATE NOCASE', { area: matter?.area ?? null }).map((b) => ({ ...b, filled: values ? fillBlock(b.text, values) : b.text }))
}

export const blockApi = {
  textBlocks: desk('read', { matterId: zId.nullable() }, (c, i) => ownBlocks(c.db, i.matterId ? matterOf(c, i.matterId, 'read') : null, c.user.name)),
  saveTextBlock: desk('write', { id: zId.optional(), title: z.string().trim().min(2, 'Name fehlt').max(120), area: z.enum(Object.keys(matterAreas) as [MatterArea]).nullable(), text: z.string().trim().min(5, 'Text fehlt').max(8000) }, (c, { id, ...i }) => {
    const wrong = unknownFields(i.text)
    if (wrong.length) throw new AppError(`Diesen Platzhalter gibt es nicht: {{${wrong[0]}}}`, 'text')
    const row = { ...i, changedAt: new Date().toISOString(), changedBy: c.user.id }
    if (!id) return { id: c.db.insert('legalTextBlocks', row) }
    if (!c.db.value('SELECT id FROM legalTextBlocks WHERE id = ?', [id])) throw new AppError('Diesen Baustein gibt es nicht mehr.', undefined, 404)
    c.db.update('legalTextBlocks', id, row)
    c.audit('update', 'legalTextBlock', id, { title: i.title })
    return { id }
  }),
  removeTextBlock: desk('write', { id: zId }, (c, i) => {
    c.audit('delete', 'legalTextBlock', i.id, c.db.one('SELECT title, area, text FROM legalTextBlocks WHERE id = ?', [i.id]))
    return c.db.remove('legalTextBlocks', i.id) > 0
  }),
}
