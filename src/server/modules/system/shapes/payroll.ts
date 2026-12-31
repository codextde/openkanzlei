import { z } from 'zod'
import type { HolidayCarry } from '../../../../core/payroll/constructionHoliday.ts'
import { type NoticeDraft, noticeReasons } from '../../../../core/payroll/deuev.ts'
import { groups, type noProof, offices } from '../../../../core/payroll/disabilityNoticeKinds.ts'
import type { InsurerAnswer } from '../../../../core/payroll/jobs.ts'
import { churches, employmentKinds } from '../../../../core/payroll/kinds.ts'
import { type ProofData, proofReasons } from '../../../../core/payroll/payProof.ts'
import type { PensionNotice } from '../../../../core/payroll/pensionNotices.ts'
import { zPatch } from '../../../../core/payroll/record.ts'
import { boards } from '../../../../core/payroll/sea.ts'
import type { Slip } from '../../../../core/payroll/slip.ts'
import type { SurveyMonthFlags } from '../../../../core/payroll/survey.ts'
import { taxKinds, units, wageKinds, type WageType } from '../../../../core/payroll/wagetypes.ts'
import type { ProofContent } from '../../payroll/accidentLog.ts'
import type { Stored } from '../../payroll/authorities.ts'
import type { ReportCarry } from '../../payroll/carry.ts'
import type { Carry } from '../../payroll/compute.ts'
import type { StatementData } from '../../payroll/debtorStatement.ts'
import type { YearInput } from '../../payroll/disabilityNotice.ts'
import type { Reported } from '../../payroll/notices.ts'
import type { RequestSheet } from '../../payroll/requestParts.ts'
import { zAnswers } from '../../payroll/requestsApi.ts'
import type { WageTypeHistory } from '../../payroll/settings.ts'
import { readStored, zAbout, zAnswer, zClaim, zFileContent, zNote, zReview, zSent, zShortTimeList, zTransferConditions } from '../../payroll/stored.ts'
import type { BonusPool } from '../../payroll/tariffBonus.ts'
import type { OwnTariff } from '../../payroll/tariffTables.ts'
import { any, cents, day, ids, is, keysOf, num, text, words, yes, type Shapes } from './shape.ts'

const zByBranch = z.object({ kv: num, pv: num, rvAlv: num, alv: num.optional() })
const zSchemePay = z.object({ regular: cents, once: cents, counted: cents, due: cents, lost: cents, extra: cents })

/** Pay: people, notices, slips and what goes out to the authorities. */
export const payroll = {
  'employeeChanges.patch': zPatch,
  'payAbsences.data': z.record(text, any),
  'payCarry.data': is<Carry & ReportCarry>()(z.object({
    lines: z.record(text, num), svDays: num, counted: zByBranch, insured: z.object({ days: zByBranch, pay: zByBranch }).optional(), taxRegular: cents, taxOnce: cents, pensionTaxFree: cents, pensionSvFree: cents,
    carTrips: num.optional(), elsewhere: z.object({ kv: cents, pv: cents, rvAlv: cents }).optional(), pension: z.object({ amount: cents, months: num }).optional(), extraPension: cents.optional(), once: cents.optional(),
    open: z.object({ kv: cents, pv: cents }).optional(), shortTime: yes.optional(), oldInsurance: cents.optional(), support: cents.optional(), supported: cents.optional(),
    levy: z.object({ months: num, free: cents, funded: cents }).optional(), report: z.object({ from: text, pay: num, pension: num.nullable() }).nullable().optional(),
    accident: z.object({ pay: num, hours: num, open: yes.optional() }).nullable().optional(),
  })),
  'payNotices.data': is<NoticeDraft>()(z.object({
    reason: keysOf(noticeReasons), start: day, end: day.nullable(), due: day, moved: day.nullable().optional(), personGroup: text, contributionGroup: text, insurer: text.nullable(), pay: num.nullable(),
    pensionPay: num.nullable(), midijob: z.literal([0, 1, 2]), hours: num.optional(), accident: z.array(z.object({ nr: text, pay: num, office: text.optional(), firm: text.optional() })).optional(),
    month: z.object({ pension: cents, health: cents, unemployment: cents, days: num, once: cents }).optional(), leaveFrom: day.optional(), address: yes.optional(), without: z.array(text).optional(),
    undivided: z.array(text).optional(), corrected: z.literal(true).optional(),
  })),
  'payNotices.record': is<Reported>()(z.object({
    kind: keysOf(employmentKinds), firstName: text, lastName: text, title: text.nullable(), birthName: text.nullable(), birthDate: text.nullable(), birthPlace: text.nullable(), birthCountry: text.nullable(),
    sex: z.enum(['m', 'w', 'd', 'x']), nationality: text, street: text.nullable(), zip: text.nullable(), city: text.nullable(), country: text, site: text.nullable(),
    taxMode: z.enum(['elstam', 'flat2', 'flat20', 'flat25']), taxIdNumber: text.nullable(), svNumber: text.nullable(), insurer: text.nullable(), activityKey: text.nullable(), hazardClass: text.nullable(), family: yes,
    shareholder: yes.nullable(), seasonal: yes, otherJobs: yes,
    sea: z.object({ job: text, insurance: text, ship: text, licence: text, key: text, average: num.nullable(), board: keysOf(boards), fund: z.enum(['employer', 'none', 'both']), taxKept: yes }).nullable(),
  })),
  'payNotices.review': zReview,
  'payAccidentProofs.data': (row) => (row.kind === 'query' ? any : is<ProofContent>()(z.object({
    carrier: text, cap: cents.nullable(), persons: z.array(z.object({ number: num, svNumber: text.nullable(), name: text, parts: z.array(z.object({ nr: text, pay: cents, hours: num, full: cents })) })),
    others: z.array(z.object({ number: num, name: text, full: cents })), gaps: z.array(text), reason: keysOf(proofReasons), from: text, to: text, people: num,
    rows: z.array(z.object({ nr: text, people: num, hours: num, pay: cents, office: text.optional() })), byHeads: yes,
  }))),
  'payAccidentProofs.answer': is<ProofData>()(z.object({
    process: text, year: num, office: text, firm: text, from: day.nullable(), until: day.nullable(), ended: yes, number: num, measure: z.literal([1, 2, 5, 3, 4, 6]),
    classes: z.array(z.object({ office: text, nr: text, name: text, from: day.nullable(), until: day.nullable() })),
  })),
  'payStatements.groups': is<Stored>()(z.object({ own: z.record(text, num), carry: z.record(text, num) })),
  'payslips.data': is<Slip>()(z.object({
    month: text, grade: text.optional(),
    person: z.object({
      iban: text.nullable(), kind: keysOf(employmentKinds), bic: text.nullable(), start: text, firstName: text, lastName: text, title: text.nullable(), birthDate: text.nullable(), street: text.nullable(),
      zip: text.nullable(), city: text.nullable(), country: text, end: text.nullable(), costs: z.array(z.object({ nr: text, percent: num })), taxMode: z.enum(['elstam', 'flat2', 'flat20', 'flat25']),
      taxIdNumber: text.nullable(), taxClass: num.nullable(), factor: num.nullable(), childAllowance: num, church: keysOf(churches).nullable(), spouseChurch: keysOf(churches).nullable(), allowance: num, addition: num,
      mainJob: yes, svNumber: text.nullable(), insurer: text.nullable(), personGroup: text, contributionGroup: text, parent: yes, otherJobs: yes, accountHolder: text.nullable(), payBy: z.enum(['transfer', 'cash']),
      addressExtra: text.nullable().optional(),
    }),
    days: z.object({
      from: text, to: text, tax: num, sv: num, workdays: num, paidWorkdays: num, hours: num, paidHours: num, vacation: num, sick: num, sickCalendar: num, gapU: num, notes: z.array(text), released: num.optional(),
      releasedPart: num.optional(), strike: num.optional(),
    }),
    lines: z.array(z.object({
      nr: text, name: text, kind: keysOf(wageKinds), tax: keysOf(taxKinds), sv: z.enum(['laufend', 'einmal', 'frei', 'pauschal']), unit: keysOf(units), quantity: num.nullable(), rate: cents.nullable(), percent: num,
      amount: cents, attach: z.enum(['voll', 'halb', 'nein']), minWage: yes, lstb: text.nullable(), accounts: z.object({ skr03: text, skr04: text }), cost: text.nullable(), text: text.nullable(), how: z.array(text),
      payee: z.object({ name: text, iban: text.nullable(), bic: text.nullable(), reference: text.nullable(), pooled: yes.optional(), fund: z.object({ key: text, pay: cents, above: cents }).optional() }).optional(),
      vatValue: cents.optional(), vat7: cents.optional(), owed: cents.optional(), outside63: yes.optional(), fromOnce: z.literal(true).optional(), pension: text.optional(),
      shares: z.array(z.object({ month: text, amount: cents, days: num })).optional(), accident: yes.optional(), irregular: z.literal(true).optional(), full: cents.optional(),
      shortTime: z.object({ target: cents, actual: cents, high: cents, low: cents, rate: z.literal([1, 2]), taxClass: num, factor: num.nullable(), sickHours: num.optional(), sickLost: num.optional() }).optional(),
      unfunded: cents.optional(), funded: cents.optional(), period: z.object({ from: text, to: text }).optional(), selfPays: z.literal(true).optional(), claimId: num.optional(), loanId: num.optional(),
    })),
    gross: cents, taxable: z.object({ regular: cents, once: cents, free: cents }), late: cents.optional(),
    tax: z.object({
      regular: z.object({ wage: cents, soli: cents, church: cents }), once: z.object({ wage: cents, soli: cents, church: cents }), churches: z.array(z.object({ church: keysOf(churches), amount: cents })),
      flat: z.array(z.object({ rate: num, nr: text, base: cents, wage: cents, soli: cents, church: cents, passedOn: yes })), settled: z.object({ wage: cents, soli: cents, church: cents }),
    }),
    sv: z.object({
      insurer: text.nullable(), regular: cents, once: z.object({ kv: num, pv: num, rvAlv: num, alv: num.optional(), total: cents }), counted: zByBranch,
      elsewhere: z.object({ kv: cents, pv: cents, rvAlv: cents }).optional(), midijob: yes, lowPay: yes, marchRule: yes, childless: yes, children: num,
      lines: z.array(z.object({
        year: num, branch: z.enum(['u1', 'u2', 'kv', 'pv', 'alv', 'kvZusatz', 'rv', 'insolvenzgeld', 'pauschsteuer']), gruppe: text, basis: cents, basisArbeitnehmer: cents, arbeitnehmer: cents, arbeitgeber: cents,
        gesamt: cents, insurer: text.optional(), alone: z.literal(true).optional(), borne: z.literal(true).optional(), credit: z.union([z.literal(true), z.literal('sickPay')]).optional(), part: num.optional(),
      })),
      parts: z.array(z.object({
        from: text, to: text, insurer: text.nullable(), personGroup: text, contributionGroup: text, days: num, regular: cents, once: z.object({ kv: num, pv: num, rvAlv: num, alv: num.optional(), total: cents }),
        ceilingDays: zByBranch.optional(), counted: zByBranch, midijob: yes, lowPay: yes, marchRule: yes, scheme: zSchemePay.optional(),
      })).optional(),
      employee: cents, employer: cents, levies: cents, flatTax: cents, scheme: zSchemePay.optional(),
    }),
    net: cents, subsidy: z.object({ kv: cents, pv: cents, fund: cents }), payout: cents, cost: cents, attachable: cents.nullable(), warnings: z.array(text),
    partialRetirement: z.object({
      phase: z.enum(['continuous', 'leave', 'work']), full: cents, half: cents, regular: cents, extraBase: cents, topUp: cents, taxed: cents, netFull: cents, netHalf: cents, credit: cents, share: num, paidOut: cents,
      room: z.object({ health: cents, unemployment: cents, pension: cents }),
    }).optional(),
    timeCredit: z.object({ saved: cents, used: cents, paidOut: cents, room: z.object({ health: cents, unemployment: cents, pension: cents }), share: num, pay: cents.optional() }).optional(),
    sea: z.object({ key: text, average: cents, base: cents, pay: cents, days: num, fund: cents, own: cents, firm: cents, taxKept: cents.optional() }).optional(),
    pension: z.object({
      parts: z.array(z.object({
        ref: text, year: num.nullable(), base: cents, firstMonth: cents, extras: cents, amount: cents, once: cents, single: cents, shares: z.array(z.object({ month: text, amount: cents, days: num })).optional(),
      })),
      reported: yes,
    }).optional(),
    how: z.record(text, z.array(text)),
    construction: z.object({
      fund: z.enum(['bau', 'dach', 'maler', 'geruest', 'galabau', 'steinmetz']), region: z.enum(['west', 'ost', 'berlinWest', 'berlinOst']), staff: z.enum(['trainee', 'worker', 'clerk']), wageGroup: text.nullable(),
      number: text.nullable(), hours: num, whole: yes, levyBase: cents, severe: yes, gross: cents, days: num, rate: cents, lost: z.object({ sick: num, short: num, season: num }),
      vacation: z.object({ days: num, pay: cents, fromLast: num, payFromLast: cents }), settled: z.object({ days: num, pay: cents, fromLast: num, payFromLast: cents, paid: cents }).optional(), entitled: z.literal([30, 25, 28]).optional(), away: z.object({ sick: num, maternity: num }).optional(),
    }).optional(),
    abroad: z.object({
      treaty: z.object({ regular: cents, once: cents }), decree: z.object({ regular: cents, once: cents }), days: z.object({ abroad: num, total: num, basis: z.enum(['month', 'year', 'final']) }),
      countries: z.array(text), reason: z.enum(['commuter', 'inbound']).optional(), foreign: num,
    }).optional(),
    replacement: z.object({ days: num, paid: cents, inKind: cents, net: cents, benefit: cents.nullable(), charged: cents }).optional(), problems: z.array(text).optional(),
  })),
  'wageTypes.data': is<WageType>()(z.object({
    nr: text, name: text, kind: keysOf(wageKinds), tax: keysOf(taxKinds), sv: z.enum(['laufend', 'einmal', 'frei', 'pauschal']), mindestlohn: yes, pfaendbar: z.enum(['voll', 'halb', 'nein']), lstb: text.nullable(),
    accounts: z.object({ skr03: text, skr04: text }), unit: keysOf(units), percent: num, rate: num.nullable(), accident: yes.optional(), own: yes.optional(),
  })),
  'wageTypes.history': is<WageTypeHistory>()(z.array(z.object({ until: text, data: text }))),
  'payBonusPools.data': is<Partial<BonusPool>>()(z.object({
    percent: num.optional(), base: cents.nullable().optional(), carry: cents.nullable().optional(), mode: z.enum(['share', 'flat']).optional(), ratings: z.record(text, num).optional(), month: text.nullable().optional(),
  })),
  'payHolidayCarry.data': is<HolidayCarry>()(z.object({ lastDays: num, lastPay: cents, days: num, gross: cents, minimum: cents, takenDays: num, takenPay: cents })),
  'payShortTime.conditions': zTransferConditions,
  'payShortTimeClaims.list': zShortTimeList,
  'payTariffs.data': is<OwnTariff>()(z.object({
    name: text, groups: z.array(text), unit: z.enum(['month', 'hour']), steps: z.array(z.object({ groups: z.array(text).optional(), months: z.array(num.nullable()) })), stepFrom: z.enum(['month', 'next']),
    up: z.enum(['amount', 'first', 'same', 'keep']), timeUp: z.enum(['keep', 'restart']),
    versions: z.array(z.object({
      from: day, to: day.nullable().optional(), pending: yes.optional(), hours: num.nullable().optional(), amounts: z.record(text, z.array(cents.nullable())),
      allowances: z.array(z.object({ name: text, groups: z.array(text).optional(), amount: cents.nullable().optional(), percent: num.nullable().optional(), amountByState: z.record(text, cents).optional() })).optional(),
      guarantee: z.array(z.object({ groups: z.array(text), amount: cents })).optional(),
    })),
  })),
  'payPensionNotices.data': is<PensionNotice>()(z.object({
    reason: z.enum(['1', '2', '3', '5']), ref: text, day: day, insurer: text, start: day, amount: cents.nullable(), capital: z.object({ amount: cents, paid: day, from: day, to: day }).nullable(),
    aid: z.enum(['unknown', 'no', 'yes']), ownPart: yes, of: text.optional(), byLaw: z.literal(true).optional(), orphan: z.literal([1, 3, 4]).optional(),
  })),
  'payInsurerAnswers.data': is<InsurerAnswer>()(z.object({ totalKv: cents.nullable(), totalRv: cents.nullable(), onceKv: cents.nullable(), onceRv: cents.nullable(), otherOnce: cents, days: num.nullable().optional() })),
  'payRequests.sheet': is<RequestSheet>()(z.object({
    until: text, fields: z.array(z.tuple([text, text])), tables: z.array(z.object({ title: text, columns: z.array(text), rows: z.array(z.array(text)) })), gaps: z.array(text), warnings: z.array(text),
  })),
  'payRequests.data': zAnswers,
  'payRequests.kept': words,
  'payDebtorStatements.data': is<Partial<StatementData>>()(z.object({
    address: z.object({ name: text, contact: text.nullable(), street: text.nullable(), zip: text.nullable(), city: text.nullable() }).optional(), month: text.optional(), recognized: yes.optional(),
    reason: text.nullable().optional(), others: text.nullable().optional(), note: text.nullable().optional(),
  })),
  'payDisabilityProofs.data': is<Partial<typeof noProof>>()(z.object({
    group: keysOf(groups).nullable().optional(), office: keysOf(offices).nullable().optional(), place: text.nullable().optional(), reference: text.nullable().optional(), from: day.nullable().optional(),
    hours: z.enum(['normal', 'approved', 'applied']).optional(), trainingStart: day.nullable().optional(), trainingEnd: day.nullable().optional(),
    replaced: z.object({ from: day, to: day.nullable() }).nullable().optional(), except: z.enum(['none', 'no', 'counted']).optional(),
  })),
  'payDisabilityYears.data': is<Partial<YearInput>>()(z.object({ months: z.record(text, z.object({ all: num, training: num, except: num, filled: num })).optional(), reference: text.nullable().optional() })),
  'paySurveyMonths.data': is<Partial<SurveyMonthFlags>>()(z.object({
    merger: yes.optional(), shortTime: yes.optional(), seasonal: yes.optional(), strike: yes.optional(), other: yes.optional(), note: text.nullable().optional(),
  })),
  'payFiles.content': zFileContent,
  'payClaimNotes.data': zNote,
  'payLevyClaims.data': zClaim,
  'payAnswers.data': zAnswer,
  'payAnswers.papers': ids,
  'svSent.about': zAbout,
  'svSent.content': (row) => { const about = readStored(zAbout, String(row.about)); return about && about.what in zSent ? zSent[about.what as keyof typeof zSent] : any },
} satisfies Shapes
