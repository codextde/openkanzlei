import { z } from 'zod'
import { type FramePart, type OwnFrame, type Problem, profileFrom } from '../../../core/public/frame.ts'
import type { StateProfile } from '../../../core/public/state.ts'
import type { Db } from '../../db.ts'
import { AppError } from '../../module.ts'
import { stored } from './base.ts'

/** Name of a chart the town has loaded itself, in `config.state` and as the source of its accounts. */
export const ownState = 'own'
export const frameParts = ['accounts', 'products', 'forms', 'keys', 'texts'] as const satisfies FramePart[]
export const partNames: Record<FramePart, string> = { accounts: 'Konten', products: 'Produktrahmen', forms: 'Formulare', keys: 'Zuordnung', texts: 'Wortlaut, Fristen und Gebühren' }

const line = z.string().max(1000)
export const zFrame = z.object({
  state: z.string().max(2), name: z.string().max(80),
  accounts: z.array(z.object({ nr: z.string().regex(/^\d{4}$/), name: line, mark: line.optional() })).max(9000),
  products: z.array(z.object({ area: z.string().max(5), nr: z.string().max(5), name: line })).max(2000),
  forms: z.array(z.object({ form: z.enum(['result', 'notes', 'internal', 'finance', 'assets', 'liabilities']), nr: z.string().max(20), label: line, kind: z.enum(['in', 'out', 'sum', '']), accounts: z.array(z.string().regex(/^\d{1,4}$/)), of: z.array(z.string().max(20)) })).max(1000),
  values: z.record(z.string(), z.string().max(4000)),
})
/** Where a part comes from: the template of another state, a file, or somebody compared it with the official document. */
export const zParts = z.record(z.string(), z.object({ from: z.enum(['template', 'file', 'checked']), at: z.string().nullable(), by: z.string().nullable() }))
export interface FrameRow {
  id: number
  base: string
  data: string
  parts: string
  changedAt: string
}
export const noFrame: OwnFrame = { state: '', name: '', accounts: [], products: [], forms: [], values: {} }
export const frameRow = (db: Db, clientId: number) => db.one<FrameRow>('SELECT * FROM publicFrames WHERE clientId = ?', [clientId])

const built = new WeakMap<Db, Map<number, { data: string; made: { profile: StateProfile; problems: Problem[] } }>>()
/** The profile is built once per change; reading the row is cheap, building it is not. */
export function buildFrame(db: Db, clientId: number, row: FrameRow): { profile: StateProfile; problems: Problem[] } {
  const cache = built.get(db) ?? new Map<number, { data: string; made: { profile: StateProfile; problems: Problem[] } }>()
  built.set(db, cache)
  const known = cache.get(clientId)
  if (known?.data === row.data) return known.made
  const made = profileFrom(stored(zFrame, row.data, noFrame))
  cache.set(clientId, { data: row.data, made })
  return made
}
export function ownProfile(db: Db, clientId: number): StateProfile | null {
  const row = frameRow(db, clientId)
  return row && buildFrame(db, clientId, row).profile
}

export function requireFrame(db: Db, clientId: number): FrameRow {
  const row = frameRow(db, clientId)
  if (!row) throw new AppError('Es gibt noch keinen eigenen Kontenrahmen. Bitte beginnen Sie mit der Vorlage.')
  return row
}
/** What keeps the chart from being used; a part nobody compared counts, because the template belongs to another state. */
export function requireReady(db: Db, clientId: number): StateProfile {
  const row = requireFrame(db, clientId)
  const { profile, problems } = buildFrame(db, clientId, row)
  const open = frameParts.filter((p) => stored(zParts, row.parts, {})[p]?.from !== 'file' && stored(zParts, row.parts, {})[p]?.from !== 'checked')
  const stops = problems.filter((p) => p.stops)
  if (stops.length) throw new AppError(`Der Kontenrahmen ist noch nicht vollständig. ${stops[0]!.text}${stops.length > 1 ? ` Dazu ${stops.length - 1} weitere Punkte.` : ''}`)
  if (open.length) throw new AppError(`Diese Teile stammen noch aus der Vorlage und sind nicht geprüft: ${open.map((p) => partNames[p]).join(', ')}.`)
  return profile
}
