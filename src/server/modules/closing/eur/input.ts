import { z } from 'zod'
import type { Db } from '../../../db.ts'
import { AppError, type Client, zCents } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { saveWorkInput, workInput } from '../helpers/frame.ts'
import { shareholders } from '../shareholders.ts'
import { inputLines } from './form.ts'

const helper = 'eur'
/** The only person of a sole trader. */
export const ownerKey = 'owner'

const zMoney = zCents.nonnegative()
/** null: as the books show it. */
const zPerson = z.object({
  withdrawals: zMoney.nullable().default(null),
  deposits: zMoney.nullable().default(null),
  profit: zCents.nullable().default(null),
  /** Interest among the partner's special expenses. */
  interest: zMoney.nullable().default(null),
  /** From earlier years; null: from last year's calculation. */
  carried: z.object({ overdrawing: zCents, withdrawals: zMoney, deposits: zMoney }).nullable().default(null),
})
const zInterest = z.object({
  /** Part of an interest account that financed fixed assets; what is missing goes by the account. */
  fixed: z.record(z.string().max(12), z.union([z.literal('all'), zMoney])).default({}),
  /** Lines 27, 7, 8, 9 and 10 of the annex SZ. */
  correction: zCents.default(0),
  taxFree: zMoney.default(0),
  refused: zCents.nullable().default(null),
  shares: zCents.default(0),
  sale: zCents.default(0),
})
const zHead = z.object({ owner: z.enum(['a', 'b', 'both']).default('a'), ended: z.enum(['no', 'sold', 'given']).default('no'), land: z.boolean().default(false), electric: z.boolean().nullable().default(null) })
const zEurInput = z.object({ head: zHead.prefault({}), amounts: z.record(z.string().max(20), zCents).default({}), interest: zInterest.prefault({}), people: z.record(z.string().max(12), zPerson).default({}) })
export type EurInput = z.output<typeof zEurInput>
export type PersonInput = z.output<typeof zPerson>

/** What one save may change; the rest stays. */
export const zEurPatch = { head: zHead.partial().optional(), amounts: z.record(z.string().max(20), zCents.nullable()).optional(), interest: zInterest.partial().optional(), people: z.record(z.string().max(12), zPerson.partial()).optional() }
type EurPatch = z.input<z.ZodObject<typeof zEurPatch>>

export const eurInput = (db: Db, fy: FiscalYear): EurInput => workInput(db, fy, helper, zEurInput)
export const personInput = (input: EurInput, id: string): PersonInput => input.people[id] ?? zPerson.parse({})
export const isSaved = (db: Db, fy: FiscalYear): boolean => db.value('SELECT 1 FROM closingWork WHERE fiscalYearId = ? AND helper = ?', [fy.id, helper]) !== null

export function saveEurInput(db: Db, client: Client, fy: FiscalYear, patch: EurPatch, userId: number | null): void {
  const old = eurInput(db, fy)
  const line = Object.keys(patch.amounts ?? {}).find((id) => !inputLines.has(id))
  if (line) throw new AppError('Diese Zeile ergibt sich aus der Buchführung und lässt sich nicht eintragen.')
  const known = new Set([ownerKey, ...shareholders(db, client.id).map((s) => String(s.id))])
  if (Object.keys(patch.people ?? {}).some((id) => !known.has(id))) throw new AppError('Diese Person gibt es bei dem Mandanten nicht.')
  const people = Object.fromEntries(Object.entries(patch.people ?? {}).map(([id, p]) => [id, { ...personInput(old, id), ...p }]))
  const next = {
    head: { ...old.head, ...patch.head },
    amounts: Object.fromEntries(Object.entries({ ...old.amounts, ...patch.amounts }).filter(([, amount]) => amount)),
    interest: { ...old.interest, ...patch.interest },
    people: { ...old.people, ...people },
  }
  saveWorkInput(db, fy, helper, zEurInput.parse(next), userId)
}
