import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import type { covers, MatterArea, sides } from '../../../core/legal/labels.ts'
import type { State } from '../../../core/tax/est.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx, firm, type Level, type RouteCtx, self } from '../../module.ts'
import { feeSettings } from '../practice/feeData.ts'
import { inOffice, mustSee } from '../practice/rights.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'

export interface LegalSettings {
  /** The firm gives legal advice; off for tax advisers. */
  enabled: boolean
  /** "NNNN/YY": running number per year. */
  pattern: string
  iban: string
  bank: string
  /** Client money older than this many days is overdue. */
  moneyDays: number
  /** Bank account in the firm's own books that holds the client money. */
  trustAccountId: number | null
  /** Own SAFE-ID in the beA, for the official forms. */
  safeId: string
  /** Eight digits, given by a Mahngericht for the exchange of files. */
  courtKey: string
}
export const defaultLegal: LegalSettings = { enabled: false, pattern: 'NNNN/YY', iban: '', bank: '', moneyDays: 14, trustAccountId: null, safeId: '', courtKey: '' }
export const legalSettings = (db: Db): LegalSettings => ({ ...defaultLegal, ...getSetting<Partial<LegalSettings>>(db, 'legal', {}) })
export const firmState = (db: Db): State => (getSetting<FirmProfile>(db, 'firm', { name: '' }).state ?? 'BW') as State

export function mustBeOn(db: Db): void {
  if (!legalSettings(db).enabled) throw new AppError('Die Rechtsberatung ist ausgeschaltet. Einschalten geht unter Verwaltung, Rechtsberatung.', undefined, 403)
}
/** Procedure of this module: staff with the office right, and only when the firm gives legal advice. */
export const desk = <S extends z.ZodRawShape, O>(level: 'read' | 'write', shape: S, run: (c: Ctx, i: z.output<z.ZodObject<S>>) => O | Promise<O>) =>
  firm<S, O>(`kanzlei:${level}`, shape, (c, i) => {
    mustBeOn(c.db)
    return run(c, i)
  })

/** Statutes and decisions are public, so everybody in the firm may read them. */
export const staff = <S extends z.ZodRawShape, O>(shape: S, run: (c: Ctx, i: z.output<z.ZodObject<S>>) => O) =>
  self<S, O>(shape, (c, i) => {
    if (c.user.kind !== 'staff') throw new AppError('Diese Seite ist für die Kanzlei.', undefined, 403)
    return run(c, i)
  })

export interface MatterRow {
  id: number
  number: string
  clientId: number
  title: string
  area: MatterArea
  side: keyof typeof sides
  status: 'open' | 'waiting' | 'closed'
  value: number | null
  court: string | null
  courtRef: string | null
  /** Seat of the court, for its holidays. */
  state: State
  userId: number | null
  summary: string | null
  insurer: string | null
  insurerNumber: string | null
  cover: keyof typeof covers
  /** 1: the client deducts the VAT on the costs, 0: not, null: as `inputTaxOf` finds out. */
  inputTax: 0 | 1 | null
  conflicts: string | null
  conflictNote: string | null
  conflictBy: number | null
  opened: string
  closed: string | null
  /** § 50 BRAO: six years from the end of the year. */
  keepUntil: string | null
  createdAt: string
  createdBy: number | null
}

/** Percent of VAT that the other side has to pay back on our fees (§ 104 Abs. 2 S. 3 ZPO); none for a firm under § 19 UStG. */
export const refundableVat = (db: Db, deducts: boolean): number => (deducts ? 0 : feeSettings(db).vatRate)

/** Loads a matter and checks the right for its client. */
export function matterOf(c: Ctx, id: number, level: Exclude<Level, 'none'> = 'write'): MatterRow {
  const row = c.db.one<MatterRow>('SELECT * FROM legalMatters WHERE id = ?', [id])
  if (!row || !c.can('kanzlei:read', row.clientId)) throw new AppError('Diese Akte gibt es nicht.', undefined, 404)
  if (level !== 'read') mustSee(c, row.clientId, level)
  return row
}
export function openMatter(c: Ctx, id: number): MatterRow {
  const row = matterOf(c, id)
  if (row.status === 'closed') throw new AppError('Diese Akte ist abgelegt. Bitte zuerst wieder öffnen.')
  return row
}
/** A row that belongs to a matter, with the rights of the matter. */
export function partOf<T extends { matterId: number }>(c: Ctx, table: string, id: number, name: string, level: 'read' | 'write' = 'write'): T {
  const row = c.db.one<T>(`SELECT * FROM ${table} WHERE id = ?`, [id])
  if (!row) throw new AppError(`${name} gibt es nicht.`, undefined, 404)
  if (level === 'read') matterOf(c, row.matterId, 'read')
  else openMatter(c, row.matterId)
  return row
}
/** Matter of a raw route such as /legal/matters/:id/pdf. */
export function routeMatter(c: RouteCtx, level: 'read' | 'write' = 'read'): MatterRow {
  inOffice(c, level)
  mustBeOn(c.db)
  return matterOf(c, Number(c.params.id), level)
}

export function nextNumber(db: Db, day = today()): string {
  const { pattern } = legalSettings(db)
  const shape = pattern.replace(/YYYY/g, day.slice(0, 4)).replace(/YY/g, day.slice(2, 4))
  const digits = /N+/.exec(shape)![0]
  const [head, tail] = [shape.slice(0, shape.indexOf(digits)), shape.slice(shape.indexOf(digits) + digits.length)]
  const used = db.all<{ number: string }>('SELECT number FROM legalMatters').flatMap(({ number }) => (number.startsWith(head) && number.endsWith(tail) ? [Number(number.slice(head.length, number.length - tail.length || undefined))] : [])).filter(Number.isInteger)
  return `${head}${String(Math.max(0, ...used) + 1).padStart(digits.length, '0')}${tail}`
}
