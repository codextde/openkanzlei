import { z } from 'zod'
import { isDate } from '../../../core/dates.ts'
import type { ShortTimeList } from '../../../core/payroll/shortTimeRecord.ts'
import type { AnswerData } from '../../../core/payroll/svAnswers.ts'
import type { ClaimNote } from '../../../core/payroll/svBuild.ts'
import type { XmlFields, XmlInput } from '../../../core/payroll/xmlSchema.ts'
import { zMonth } from '../../module.ts'
import type { StoredAnswer } from './answers.ts'
import type { About, SentRecord } from './svSent.ts'

/** Content of columns that an import may have brought from elsewhere. */

/** Null when it is not what the program writes. */
export function readStored<T>(shape: z.ZodType<T>, text: string): T | null {
  try {
    return shape.safeParse(JSON.parse(text)).data ?? null
  } catch {
    return null
  }
}

const zText = z.string()
const zDay = z.string().refine(isDate)
const day = zDay.nullable()
const word = zText.nullable()
const cents = z.number().int()
const yes = z.boolean()
const errors = z.array(z.object({ code: word, text: zText }))
const zAnswerData = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('error'), record: zText, file: z.number().nullable(), errors }),
  z.object({ kind: z.literal('number'), result: z.enum(['none', 'unique', 'several']) }),
  z.object({ kind: z.literal('firm'), reason: zText, branch: word, errors }),
  z.object({
    kind: z.literal('insurer'), reason: zText, withdrawn: yes, from: day, to: day, member: yes.nullable(), year: word, shortTerm: yes.nullable(),
    pay: z.object({ kv: cents, rv: cents, alv: cents, onceKv: cents, onceRv: cents, onceAlv: cents }).nullable(),
  }),
  z.object({ kind: z.literal('refund'), reason: zText, withdrawn: yes, parts: z.array(z.object({ from: day, to: day, asked: cents, granted: cents, result: z.enum(['full', 'part', 'none']), why: word, rightFrom: day, rightTo: day })) }),
  z.object({
    kind: z.literal('benefit'), reason: zText, wrongReason: word, of: word,
    earlier: z.object({ current: word, list: z.array(z.object({ from: zDay, to: zDay, proof: word, counts: word, partFrom: day, partTo: day })) }).nullable(),
    end: z.object({ from: day, told: day, to: day, why: word }).nullable(), amount: z.object({ from: zDay, gross: cents, net: cents }).nullable(),
  }),
  z.object({ kind: z.literal('sickNote'), mark: word, of: word, asked: day, from: day, to: day, expected: yes, found: day, workAccident: yes, otherAccident: yes }),
  z.object({ kind: z.literal('a1'), granted: yes, withdrawn: yes, text: zText, papers: z.array(zText) }),
  z.object({
    kind: z.literal('pension'), reason: zText, withdrawn: yes, pension: zText, ref: word, from: day, to: day, changed: day,
    duty: word, multiple: word, max: cents.nullable(), allowance: word, allowanceAmount: cents, changes: yes, nextInsurer: word,
  }),
]) satisfies z.ZodType<AnswerData>
const zPerson = z.object({ number: word, svNumber: word, firstName: word, lastName: word, birthDate: day })
export const zAnswer: z.ZodType<StoredAnswer> = zAnswerData.and(z.object({ created: zDay, sender: zText, person: zPerson }))

/** What later steps look up again. */
const needed: Partial<Record<About['what'], (keyof About)[]>> = { notice: ['key', 'createdAt'], pension: ['key', 'createdAt'], request: ['key', 'start', 'createdAt'], statement: ['key', 'month'], account: ['key'], sickNote: ['number', 'start'] }
const zAbout = z.object({
  what: z.enum(['notice', 'number', 'statement', 'claim', 'request', 'pension', 'account', 'sickNote', 'shortTime', 'accident', 'firm']),
  number: z.number().int().optional(), key: zText.optional(), month: zMonth.or(z.string().regex(/^\d{4}$/)).optional(), start: zDay.optional(), createdAt: zText.optional(), of: zText.optional(), cancels: yes.optional(),
}).refine((a) => (needed[a.what] ?? []).every((k) => a[k] !== undefined) && (!a.cancels || a.of !== undefined))
export type FileContent = (Pick<SentRecord, 'id' | 'who' | 'title'> & { about?: About | undefined })[]
export const zFileContent: z.ZodType<FileContent> = z.array(z.object({ id: zText, who: zText, title: zText, about: zAbout.optional() }))

export const zNote = z.object({ workedFirstDay: yes, cause: z.enum(['illness', 'thirdParty', 'workAccident']), ban: z.enum(['doctor', 'general', 'partDoctor', 'partGeneral']) }) satisfies z.ZodType<ClaimNote>

const zInput: z.ZodType<XmlInput> = z.lazy(() => z.union([z.string(), z.number(), yes, z.null(), z.array(zInput), zFields]))
const zFields: z.ZodType<XmlFields> = z.record(z.string(), zInput)
export const zShortTimeList: z.ZodType<ShortTimeList> = z.object({ employed: z.number().int(), entries: z.array(zFields) })
