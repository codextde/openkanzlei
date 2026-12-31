import { z } from 'zod'
import { isDate } from '../../../core/dates.ts'
import { noticeReasons } from '../../../core/payroll/deuev.ts'
import type { Measure } from '../../../core/payroll/payProof.ts'
import type { ShortTimeList } from '../../../core/payroll/shortTimeRecord.ts'
import type { TransferConditions } from '../../../core/payroll/transfer.ts'
import type { AnswerData } from '../../../core/payroll/svAnswers.ts'
import type { ClaimNote } from '../../../core/payroll/aag.ts'
import type { XmlFields, XmlInput } from '../../../core/payroll/xmlSchema.ts'
import { zMonth } from '../../module.ts'
import type { StoredAnswer } from './answers.ts'
import type { LevyClaim } from './levies.ts'
import type { Review } from './notices.ts'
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
const zAmount = z.object({ days: z.number(), pay: cents })
const errors = z.array(z.object({ code: word, text: zText }))
const zAnswerData = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('error'), record: zText, file: z.number().nullable(), errors }),
  z.object({ kind: z.literal('number'), result: z.enum(['none', 'unique', 'several']) }),
  z.object({ kind: z.literal('firm'), reason: zText, branch: word, errors }),
  z.object({
    kind: z.literal('insurer'), reason: zText, withdrawn: yes, from: day, to: day, member: yes.nullable(), year: word, shortTerm: yes.nullable(),
    pay: z.object({ kv: cents, rv: cents, alv: cents, onceKv: cents, onceRv: cents, onceAlv: cents, days: z.number().optional() }).nullable(),
  }),
  z.object({ kind: z.literal('refund'), reason: zText, withdrawn: yes, parts: z.array(z.object({ from: day, to: day, asked: cents, granted: cents, result: z.enum(['full', 'part', 'none']), why: word, rightFrom: day, rightTo: day })) }),
  z.object({
    kind: z.literal('benefit'), reason: zText, wrongReason: word, of: word,
    earlier: z.object({ current: word, list: z.array(z.object({ from: zDay, to: zDay, proof: word, counts: word, partFrom: day, partTo: day })) }).nullable(),
    end: z.object({ from: day, told: day, to: day, why: word }).nullable(), amount: z.object({ from: zDay, gross: cents, net: cents }).nullable(),
  }),
  z.object({ kind: z.literal('sickNote'), mark: word, of: word, asked: day, from: day, to: day, expected: yes, found: day, workAccident: yes, otherAccident: yes }),
  z.object({ kind: z.literal('a1'), granted: yes, withdrawn: yes, text: zText, papers: z.array(zText), sva: z.literal(true).optional() }),
  z.object({ kind: z.literal('office'), values: z.array(z.tuple([zText, zText])), payData: z.literal(true).optional() }),
  z.object({ kind: z.literal('payData'), use: zText, version: zText, company: zText, values: z.array(zText), months: z.array(zMonth).min(1), refused: zText.optional() }),
  z.object({ kind: z.literal('clearance'), result: z.enum(['paper', 'denied', 'ended']), reason: word, withdrawn: yes, papers: z.array(zText) }),
  z.object({ kind: z.literal('membership'), member: yes, insurer: word }),
  z.discriminatedUnion('result', [
    z.object({ kind: z.literal('fund'), number: word, result: z.literal('changed'), changes: z.array(z.object({ field: zText, value: zText })) }),
    z.object({ kind: z.literal('fund'), number: word, result: z.literal('refused'), errors, all: yes }),
    z.object({ kind: z.literal('fund'), number: word, result: z.literal('account'), account: z.object({ month: zMonth, days: z.number(), gross: cents, earned: zAmount, minimum: cents, taken: zAmount, open: zAmount, last: zAmount, older: zAmount, left: day }) }),
  ]),
  z.object({ kind: z.literal('children'), ended: yes, codes: z.array(zText), asked: day, parentFrom: day, counts: z.array(z.object({ from: zDay, count: z.number().int() })) }),
  z.object({
    kind: z.literal('pension'), reason: zText, withdrawn: yes, pension: zText, ref: word, from: day, to: day, changed: day,
    duty: word, multiple: word, max: cents.nullable(), allowance: word, allowanceAmount: cents, changes: yes, nextInsurer: word,
  }),
  z.object({
    kind: z.literal('accident'), process: zText, year: z.number().int(), office: zText, firm: zText, from: day, until: day, ended: yes, number: z.number().int(), measure: z.union([1, 2, 3, 4, 5, 6].map((n) => z.literal(n as Measure)) as [z.ZodLiteral<Measure>, z.ZodLiteral<Measure>]),
    classes: z.array(z.object({ office: zText, nr: zText, name: zText, from: day, until: day })),
  }),
  z.object({
    kind: z.literal('audit'), books: yes, result: z.enum(['accepted', 'rejected', 'status', 'paper']), file: z.number().nullable(), code: word, text: zText, errors,
    changes: z.array(z.object({
      who: zText, from: day, to: day, amount: cents, group: zText.optional(), insurer: zText.optional(),
      old: z.object({ from: day, to: day, pay: cents, reason: zText, group: zText, insurer: zText }).optional(),
    })), paper: word,
  }),
]) satisfies z.ZodType<AnswerData>
const zPerson = z.object({ number: word, svNumber: word, firstName: word, lastName: word, birthDate: day })
export const zAnswer: z.ZodType<StoredAnswer> = zAnswerData.and(z.object({ created: zDay, sender: zText, person: zPerson }))

/** What later steps look up again. */
const needed: Partial<Record<About['what'], (keyof About)[]>> = { notice: ['key', 'createdAt'], pension: ['key', 'createdAt'], request: ['key', 'start', 'createdAt'], statement: ['key', 'month'], account: ['key'], employerAccount: ['key'], sickNote: ['number', 'start'], children: ['number', 'key'], payData: ['key'], clearance: ['key', 'createdAt'] }
export const zAbout = z.object({
  what: z.enum(['notice', 'number', 'statement', 'claim', 'request', 'pension', 'account', 'sickNote', 'shortTime', 'accident', 'firm', 'employerAccount', 'audit', 'clearance', 'children', 'scheme', 'fund', 'payData']),
  number: z.number().int().optional(), key: zText.optional(), month: zMonth.or(z.string().regex(/^\d{4}$/)).optional(), start: zDay.optional(), createdAt: zText.optional(), of: zText.optional(), cancels: yes.optional(),
}).refine((a) => (needed[a.what] ?? []).every((k) => a[k] !== undefined) && (!a.cancels || a.of !== undefined)) as z.ZodType<About>
export type FileContent = (Pick<SentRecord, 'id' | 'who' | 'title'> & { about?: About | undefined })[]
export const zFileContent: z.ZodType<FileContent> = z.array(z.object({ id: zText, who: zText, title: zText, about: zAbout.optional() }))

export const zNote = z.object({ workedFirstDay: yes, cause: z.enum(['illness', 'thirdParty', 'workAccident']), ban: z.enum(['doctor', 'general', 'partDoctor', 'partGeneral']), offHours: z.record(zMonth, z.number().min(0).max(400)).optional() }) satisfies z.ZodType<ClaimNote>

const zInput: z.ZodType<XmlInput> = z.lazy(() => z.union([z.string(), z.number(), yes, z.null(), z.array(zInput), zFields]))
const zFields: z.ZodType<XmlFields> = z.record(z.string(), zInput)
export const zTransferConditions = z.object({ agreed: day, advised: day, reported: day, licensedUntil: day, quality: z.boolean(), finished: day.default(null) }) satisfies z.ZodType<TransferConditions>
export const zShortTimeList: z.ZodType<ShortTimeList> = z.object({ employed: z.number().int(), entries: z.array(zFields) })

const zReviewShape = z.object({
  drafts: z.array(z.object({ reason: zText.refine((r) => Object.hasOwn(noticeReasons, r)), start: zDay, end: day, pay: z.number().nullable(), accident: z.array(z.object({ nr: zText, pay: z.number() })).optional(), undivided: z.array(zMonth).optional() })),
  kept: yes,
})
/** Kept as it was written: a comparison goes by the order of the keys. */
export const zReview = z.custom<Review>((v) => zReviewShape.safeParse(v).success)

/** A refund claim as it was handed in; the person stands beside it. */
export const zClaim = z.object({
  name: zText, insurer: zText, insurerId: zText, month: zMonth, kind: z.enum(['U1', 'U2']), reason: zText, type: z.enum(['sick', 'ban', 'maternity']), start: zDay, from: zDay, to: zDay,
  days: z.number(), unit: z.enum(['workdays', 'calendar', 'hours']), lastWorked: zText, pay: cents, shares: cents, charged: cents, pension: cents.optional(), percent: z.number(), refund: cents, note: zNote.nullable(),
}) satisfies z.ZodType<Omit<LevyClaim, 'noPeriod' | 'employeeId'>>

/** What the registers said about a record when it went out (table svSent). */
const zGroups = z.record(z.string(), cents)
const zClaimRow = z.object({ state: z.enum(['submitted', 'paid']), amount: cents, list: word, corrected: z.number().int(), submittedAt: zText, ticket: word })
export const zSent = {
  notice: z.object({ reason: zText, start: zDay, due: zDay, data: zText, record: word.optional(), source: word.optional() }),
  pension: z.object({ reason: zText, day: zDay, data: zText }),
  request: z.object({ end: zDay, data: zText, sheet: zText }),
  claim: zClaim,
  statement: z.object({ estimated: yes, groups: z.object({ own: zGroups, carry: zGroups }), total: cents, carried: cents }),
  shortTime: z.object({ department: word, amount: cents, list: zText, earlier: zClaimRow.nullable() }),
}
export type Kept<K extends keyof typeof zSent> = z.output<(typeof zSent)[K]>
