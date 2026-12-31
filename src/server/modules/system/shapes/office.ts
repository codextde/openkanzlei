import { z } from 'zod'
import { rateBases, type TemplateData } from '../../../../core/costing/babTemplate.ts'
import type { PriceInput } from '../../../../core/costing/overhead.ts'
import type { TripDay } from '../../../../core/hr/travel.ts'
import type { AssessmentBasis } from '../../../../core/legal/assessmentText.ts'
import { thirdPartyKinds } from '../../../../core/legal/forms/orderForms.ts'
import { hearingKinds, titleKinds } from '../../../../core/legal/labels.ts'
import type { Suspension } from '../../../../core/legal/periods.ts'
import { rolePairs } from '../../../../core/legal/xjustiz.ts'
import type { PlannedService } from '../../../../core/practice/fee.ts'
import { poaLimits, type PoaValues } from '../../../../core/practice/poa.ts'
import type { Holder } from '../../../../core/tax/distribution.ts'
import type { Owner, Parcel } from '../../../../core/tax/property/form.ts'
import { hardships, type RemissionInput, REMISSIONS } from '../../../../core/tax/property/procedure.ts'
import type { Certificate } from '../../../../core/tax/reliefs/certificate.ts'
import type { DutyFacts } from '../../../../core/tax/reliefs/duties.ts'
import type { BusTrip } from '../../../../core/tax/reliefs/energy.ts'
import { costKinds } from '../../../../core/tax/reliefs/research.ts'
import type { XmlNode, XmlValue } from '../../../../core/xml.ts'
import { schemas as caseInputs } from '../../advisory/schema.ts'
import { type Report, zInput as zCharge } from '../../charges/report.ts'
import { zPlanData } from '../../costing/planning.ts'
import { zEstate } from '../../estate/schema.ts'
import { zOwnChange } from '../../hr/changes.ts'
import { zAbsenceData } from '../../hr/leaveApi.ts'
import type { Pause } from '../../hr/times.ts'
import type { Expense, TripResult } from '../../hr/trips.ts'
import type { Plan } from '../../legal/claimData.ts'
import type { EnforcementInput } from '../../legal/enforcements.ts'
import { zFrame, zRisk, zRvg } from '../../legal/feeData.ts'
import type { StoredRecord } from '../../legal/messages.ts'
import type { ReceivedHearing, ReceivedPaper } from '../../legal/receivedData.ts'
import type { Address } from '../../practice/letters.ts'
import type { OrderType } from '../../practice/orderTypes.ts'
import { zFacts as zLandFacts } from '../../propertyTax/shapes.ts'
import type { Statement } from '../../propertyTax/store.ts'
import { shapes as dutyShapes } from '../../reliefs/dutyReports.ts'
import { zFacts as zEnergyFacts } from '../../reliefs/energySheets.ts'
import type { CostData, YearData } from '../../reliefs/research.ts'
import { zCbcr, zIntrastatLine, zMinimumTax, zPlatform } from '../../reliefs/shapes.ts'
import type { Line } from '../../taxes/compare.ts'
import type { Outcome } from '../../taxes/figures.ts'
import { incomeKinds } from '../../taxes/forms/fest.ts'
import type { Data } from '../../taxes/forms/types.ts'
import type { Change } from '../../taxes/variants.ts'
import type { Show } from '../../withholding/store.ts'
import { any, by, cents, day, ids, is, keysOf, num, text, words, yes, type Shapes } from './shape.ts'

const said = z.union([yes, text, num]).nullable().optional()
const refs = z.record(text, text)
const zValue: z.ZodType<XmlValue> = z.lazy(() => z.union([text, num, z.null(), z.literal(false), zNode, z.array(zValue)]))
const zNode: z.ZodType<XmlNode> = z.object({ tag: text, attrs: z.record(text, z.union([text, num]).nullish()), children: z.array(zValue) })
/** The figures of these clients are read. Anything else than a number would get past the new numbers and still mean one. */
const isClient = (value: unknown) => value === undefined || value === null || typeof value === 'number'
const zReturn = is<Data>()(z.record(text, z.array(z.object({
  id: text, values: z.record(text, z.union([yes, text, num]).nullable()).refine((v) => isClient(v.client) && isClient(v.parent), 'Die Nummer eines Mandanten muss eine Zahl sein.'),
}))))

/** The office: staff, taxes, planning, reliefs, land and legal matters. */
export const office = {
  'engagementTypes.services': is<OrderType['services']>()(z.array(z.object({ service: text, value: num.nullable(), rate: num.nullable(), quantity: num, hectares: num.nullable().optional() }))),
  'hrAbsences.data': zAbsenceData,
  'hrChanges.patch': zOwnChange,
  'hrExpenses.rates': is<Expense['rates']>()(z.array(z.object({ rate: z.literal([7, 19]), gross: num }))),
  'hrModels.week': z.array(num),
  'hrSheets.data': any,
  'hrShifts.breaks': is<Pause[]>()(z.array(z.tuple([text, text.nullable()]))),
  'hrTrips.days': is<TripDay[]>()(z.array(z.object({
    date: day, country: text, place: text.optional(), breakfast: yes.optional(), lunch: yes.optional(), dinner: yes.optional(),
    paidForMeals: z.object({ breakfast: cents.optional(), lunch: cents.optional(), dinner: cents.optional() }).optional(), night: z.enum(['flat', 'receipt', 'free']).optional(),
  }))),
  'hrTrips.result': is<TripResult>()(z.object({
    days: z.array(z.object({
      kind: z.enum(['full', 'part', 'none']), base: cents, cut: cents, amount: cents, nightAmount: cents, note: text.nullable(), date: day, country: text, place: text.optional(), breakfast: yes.optional(),
      lunch: yes.optional(), dinner: yes.optional(), paidForMeals: z.object({ breakfast: cents.optional(), lunch: cents.optional(), dinner: cents.optional() }).optional(),
      night: z.enum(['flat', 'receipt', 'free']).optional(),
    })),
    meals: num, nights: num, km: num, kmRate: num, receipts: num, companyPaid: num, total: num, notes: z.array(text),
  })),
  'hrVehicles.papers': any,
  'taxAssessments.lines': is<Line[]>()(z.array(z.object({ key: text, label: text, law: text, ours: cents.nullable(), theirs: cents }))),
  'taxDistributions.holders': is<Holder[]>()(z.array(z.object({ name: text, street: text, city: text, numerator: num, denominator: num, church: yes }))),
  'taxReturns.data': zReturn,
  'taxReturns.filedData': zReturn,
  'taxReturns.filedResult': is<Outcome>()(z.object({
    steps: z.array(z.object({ step: num, label: text, law: text, amount: cents })), warnings: z.array(text), total: cents.nullable(), payable: cents.nullable(),
    headline: z.array(z.object({ label: text, amount: cents })), paidBeside: cents.optional(), lossForward: cents,
    partners: z.array(z.object({
      id: text, name: text, numerator: num, denominator: num, advance: cents, share: cents, special: cents, costs: cents, supplement: cents, total: cents,
      incomes: z.array(z.object({ kind: keysOf(incomeKinds), amount: cents })), capital: z.object({ taxed: cents, stocks: cents, untaxed: cents, tax: cents, soli: cents }).nullable(),
      limited: z.object({
        history: z.array(z.object({ year: num, amount: cents })), closing: cents, deductible: cents, extended: cents, restricted: cents, offset: cents, attributed: cents, taxable: cents, forward: cents,
        extendedUsed: cents, deducted: cents, opening: cents, paid: cents, registered: cents,
      }).nullable(),
      tradeTaxBase: cents, tradeTaxPaid: cents, donations: cents, capitalTax: cents, soli: cents, clientId: num.nullable(), person: z.enum(['A', 'B']),
    })).optional(),
    incomes: z.array(z.object({ kind: keysOf(incomeKinds), amount: cents })).optional(), contribution: z.object({ distributable: cents, used: cents, closing: cents }).optional(),
    interest: z.object({
      net: cents, ebitda: cents, free: z.enum(['limit', 'alone', 'equity']).nullable(), deducted: cents, adjustment: cents, forward: cents, ebitdaForward: z.array(z.object({ year: num, amount: cents })),
    }).optional(),
    municipalities: z.array(z.object({ name: text, multiplier: num, base: cents, tax: cents })).optional(),
    est: z.object({
      joint: yes, riester: z.object({ deducted: cents, allowance: cents, advantage: cents }), taxableIncome: cents, totalIncome: cents, averageRate: num, marginalRate: num, capitalMode: z.enum(['flat', 'tariff']),
      childAllowance: yes,
    }).optional(),
  })),
  'taxScenarios.changes': is<Change[]>()(z.array(z.object({ path: text, value: z.union([yes, text, num]).nullable() }))),
  'clientPapers.poa': is<PoaValues>()(z.object({
    who: z.enum(['A', 'B']), person: z.enum(['legal', 'natural']), name: text, title: text, lastName: text, firstName: text, birthDate: text.nullable(), taxId: text.nullable(), without: z.array(keysOf(poaLimits)),
    sub: yes, notices: yes, reminders: yes, from: text.nullable(), only: text.nullable(), keepOthers: yes, data: z.enum(['limited', 'full', 'none']), place: text,
  })),
  'deadlineLog.data': any,
  'engagements.services': is<PlannedService[]>()(z.array(z.object({ service: text, value: num.nullable(), rate: num.nullable(), quantity: num, hectares: num.nullable().optional() }))),
  'postItems.address': is<Address>()(z.object({
    name: text, contact: text.nullable().optional(), street: text.nullable().optional(), zip: text.nullable().optional(), city: text.nullable().optional(), country: text.nullable().optional(),
  })),
  'babTemplates.data': is<TemplateData>()(z.object({
    rows: z.array(z.object({ id: text, label: text, kind: z.enum(['cost', 'sum']), bwa: z.array(text), accounts: z.array(text) })), columns: z.array(z.object({ id: text, label: text, centers: z.array(text) })),
    allocation: z.union([z.object({ source: z.literal('runs') }), z.object({ source: z.literal('own'), steps: z.array(z.object({ name: text, column: text, keyId: num, percent: num.nullable() })) })]),
    rates: z.array(z.object({ id: text, label: text, columns: z.array(text), base: keysOf(rateBases), keyId: num.nullable(), perMonth: yes, use: z.enum(['material', 'production', 'admin', 'sales']).nullable() })),
  })),
  'businessPlans.data': zPlanData,
  'costKeys.shares': z.record(text, num),
  'costPlans.months': z.array(num),
  'priceCalculations.data': is<PriceInput>()(z.object({
    material: z.array(z.object({ text: text, quantity: num, price: cents })), wages: z.array(z.object({ text: text, hours: num, rate: cents })), materialRate: num, productionRate: num, specialProduction: cents,
    adminRate: num, salesRate: num, specialSales: cents, profit: num, cashDiscount: num, commission: num, discount: num, vat: num,
  })),
  'advisoryCases.input': by('kind', caseInputs),
  'advisoryNotices.findings': words,
  'estateCases.input': zEstate,
  'charges.report': is<Report>()(z.object({
    amount: cents.nullable(), label: text, facts: z.array(z.tuple([text, text])),
    groups: z.array(z.object({ title: text, lines: z.array(z.object({ text: text, from: text.nullable(), to: text.nullable(), months: num.nullable(), base: cents.nullable(), rate: num.nullable(), cents: cents })) })),
    notes: z.array(text), law: text, waived: cents,
  })),
  'charges.input': zCharge,
  'dutyAnswers.data': is<DutyFacts>()(z.object({
    group: said, foreign: said, platform: said, packaging: said, plastic: said, foreignUnit: said, groupTurnover: said, groupTwoYears: said, minTaxFirst: said, relatedAbroad: said, relatedGoods: said,
    relatedServices: said, turnoverBefore: said, auditOrder: said, arrangement: said, hallmark: said, mainBenefit: said, arrangementOn: said, foreignShare: said, foreignCost: said,
    foreignListed: said, packGlass: said, packPaper: said, packOther: said, plasticKg: said, registered: said, ownersReported: said, arrivals: said, arrivalsBefore: said, dispatches: said,
    dispatchesBefore: said,
  })),
  'dutyFiles.sent': z.union([z.object({ report: zCbcr, refs }), zPlatform.and(z.object({ refs })), z.record(text, z.object({ ref: text, body: zNode }))]),
  'dutyReports.data': by('kind', { ...dutyShapes, mintax: zMinimumTax.partial({ globe: true }) }),
  'intrastatLines.data': zIntrastatLine,
  'energyUse.trip': is<BusTrip>()(z.object({ km: num, lineKm: num, total: num })),
  'energyYears.facts': zEnergyFacts,
  'researchCosts.data': is<CostData>()(z.union([
    z.object({
      kind: z.literal('person'), role: z.enum(['partner', 'own', 'wages']), name: text, activity: text, segment: text, pay: num, social: num, weekHours: num, weekDays: num, weeks: num, absent: num, months: num,
      hours: z.record(text, num),
    }),
    z.object({ kind: z.literal('contract'), segment: text, name: text, address: text, country: text, taxNumber: text, ordered: text, fee: num }),
    z.object({ kind: z.literal('asset'), segment: text, name: text, acquired: text, opening: num, closing: num, idle: num, percent: num }),
    z.object({ kind: z.literal('funding'), segment: text, name: text, granted: text, amount: num, covers: keysOf(costKinds), costs: num }),
  ])),
  'researchProjects.application': is<Partial<Certificate>>()(z.object({
    field: text.optional(), previous: text.optional(), reasons: text.optional(), own: yes.optional(), contract: z.enum(['all', 'part', 'none']).optional(), cooperation: yes.optional(), common: text.optional(),
    goal: text.optional(), state: text.optional(), work: text.optional(), risk: text.optional(), use: text.optional(), keywords: z.array(text).optional(),
    contractors: z.array(z.object({ unknown: yes, work: text, costs: z.record(text, cents), id: text, name: text, kind: text, legalForm: text, country: text, address: text })).optional(),
    partners: z.array(z.object({ id: text, name: text, kind: text, legalForm: text, country: text, address: text })).optional(),
    packages: z.array(z.object({ title: text, from: text, to: text, by: z.array(text), months: num, hours: num })).optional(),
    assets: z.array(z.object({ name: text, maker: text, model: text, count: num, why: text, price: cents, year: num, packages: z.array(text) })).optional(),
    years: z.array(z.object({ year: num, pay: cents, science: num, technical: num, other: num, ownHours: num, material: cents, misc: cents, aidPay: cents, aidContracts: cents })).optional(),
  })),
  'researchYears.data': is<Partial<YearData>>()(z.object({
    sme: yes.optional(), affiliated: yes.optional(), capShare: num.nullable().optional(), deMinimis: num.optional(), difficulty: yes.optional(), recovery: yes.optional(), taxYear: num.nullable().optional(),
    tax: num.nullable().optional(), prepaid: num.nullable().optional(), reduce: yes.optional(),
  })),
  'landProperties.parcels': is<Parcel[]>()(z.array(z.object({ district: text, sheet: text, field: text, parcel: text, area: num, numerator: num, denominator: num }))),
  'landProperties.owners': is<Owner[]>()(z.array(z.object({ name: text, street: text, city: text, taxNumber: text, taxId: text, numerator: num, denominator: num }))),
  'landFacts.changes': is<Statement['changes']>()(z.array(text)),
  'landFacts.facts': zLandFacts,
  'landRemissions.input': is<RemissionInput>()(z.object({ kind: keysOf(REMISSIONS), normal: cents, actual: cents, idle: num, ownShare: num, hardship: keysOf(hardships).optional() })),
  'withholdingPayments.shows': is<Show[]>()(z.array(z.object({ date: day, count: num }))),
  'withholdingReturns.lines': z.array(z.tuple([num, num], any)),
  'legalAssessments.basis': is<AssessmentBasis>()(z.object({ kind: keysOf(titleKinds), date: day, ref: text.nullable() })),
  'legalAssessments.input': z.object({
    kind: z.enum(['client', 'opponent', 'treasury']), source: z.discriminatedUnion('kind', [z.object({ kind: z.literal('rvg'), input: zRvg }), z.object({ kind: z.literal('frame'), input: zFrame })]),
    credit: yes, vat: yes, vatRate: num.optional(), court: z.array(z.object({ text, amount: cents })), quota: num, others: cents, paid: cents, consent: yes, feeId: num,
  }),
  'legalClaims.suspensions': is<Suspension[]>()(z.array(z.object({ from: day, to: day.nullable() }))),
  'legalClaims.plan': is<Plan>()(z.object({ first: text, monthly: num })),
  'legalEnforcements.input': is<EnforcementInput>()(z.union([
    z.object({
      office: z.object({ name: text, street: text, city: text }), serve: yes, settlement: z.enum(['none', 'rates', 'only']), minRate: num.nullable(), seizure: yes, disclosure: z.enum(['none', 'direct', 'after']),
      arrest: yes, notice: yes, findAddress: yes, askEmployer: yes, askBanks: yes, askVehicles: yes, claimIds: z.array(num),
      creditor: z.object({
        kind: z.enum(['company', 'mr', 'ms']).nullable(), name: text, firstName: text, street: text, houseNumber: text, zip: text, city: text, registerCourt: text, registerNo: text, representative: text, noInputTax: yes,
      }),
      debtor: z.object({
        kind: z.enum(['company', 'mr', 'ms']).nullable(), name: text, firstName: text, street: text, houseNumber: text, zip: text, city: text, registerCourt: text, registerNo: text, representative: text,
        birthDate: text.nullable(),
      }),
      signer: text, pay: z.enum(['none', 'client', 'trust']), papers: z.enum(['post', 'files', 'later']).nullable(), assurePower: yes, assureCopies: yes, note: text, kind: z.literal('bailiff'),
    }),
    z.object({
      court: z.object({ name: text, street: text, city: text }), serveByCourt: yes, askThirdParty: yes, askPapers: yes, noticed: yes, stamp: text,
      thirdParties: z.array(z.object({
        kind: z.enum(['company', 'mr', 'ms']).nullable(), name: text, firstName: text, street: text, houseNumber: text, zip: text, city: text, type: keysOf(thirdPartyKinds), ref: text, claim: text,
      })),
      claimIds: z.array(num),
      creditor: z.object({
        kind: z.enum(['company', 'mr', 'ms']).nullable(), name: text, firstName: text, street: text, houseNumber: text, zip: text, city: text, registerCourt: text, registerNo: text, representative: text, noInputTax: yes,
      }),
      debtor: z.object({
        kind: z.enum(['company', 'mr', 'ms']).nullable(), name: text, firstName: text, street: text, houseNumber: text, zip: text, city: text, registerCourt: text, registerNo: text, representative: text,
        birthDate: text.nullable(),
      }),
      signer: text, pay: z.enum(['none', 'client', 'trust']), papers: z.enum(['post', 'files', 'later']).nullable(), assurePower: yes, assureCopies: yes, note: text, kind: z.literal('attachment'),
    }),
  ])),
  'legalEnforcements.documents': ids,
  'legalFees.input': by('kind', { rvg: zRvg, frame: zFrame, risk: zRisk }),
  'legalMatters.conflicts': words,
  'legalMessages.record': is<StoredRecord>()(z.object({
    id: text, ids: z.array(text), court: text, reference: z.enum(['number', 'unknown', 'new']), area: text, roles: keysOf(rolePairs), answering: yes, urgent: yes, title: text, kinds: z.array(text),
    personIds: z.array(num), clientIsPerson: yes,
  })),
  'legalMessages.documents': ids,
  'legalReceived.hearings': is<ReceivedHearing[]>()(z.array(z.object({ at: text, kind: keysOf(hearingKinds), label: text, place: text }))),
  'legalReceived.papers': is<ReceivedPaper[]>()(z.array(z.object({ documentId: num, title: text, kind: text }))),
} satisfies Shapes
