import { z } from 'zod'
import { type CaseInputs, type CaseKind, caseKinds } from '../../../core/advisory/cases.ts'
import { itemKinds, relations } from '../../../core/advisory/giftTax.ts'
import type { Relative } from '../../../core/advisory/succession.ts'
import { adjustmentKinds } from '../../../core/advisory/valuation.ts'
import { assetKinds, expenseGroups, insuranceKinds } from '../../../core/advisory/wealth.ts'
import { zCents, zDate } from '../../module.ts'

const keys = <K extends string>(record: Record<K, unknown>) => Object.keys(record) as [K, ...K[]]
export const zKind = z.enum(keys(caseKinds))
const cents = zCents.min(-1e13).max(1e13)
const amount = zCents.min(0).max(1e13)
const percent = z.number().min(-100).max(1000)
const name = z.string().trim().max(200)
const zState = z.enum(['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH'])

const legalForm = z.object({
  year: z.number().int().min(2025).max(2040), years: z.number().int().min(1).max(12), profit: cents, growth: percent, financing: amount, multiplier: z.number().int().min(200, 'mindestens 200 % (§ 16 Abs. 4 GewStG)').max(1000),
  freelance: z.boolean(), partners: z.number().int().min(1).max(20), state: zState, church: z.enum(['ev', 'rk']).nullable(), joint: z.boolean(), children: z.number().int().min(0).max(12),
  otherIncome: cents, pensionSaving: amount, health: z.enum(['gkv', 'pkv']), pkvPremium: amount, gkvExtra: z.number().min(0).max(10), privateNeed: amount,
  gmbh: z.object({ salary: amount, insured: z.boolean(), pension: amount, costs: amount }), coKgCosts: amount,
})

const resultYear = z.object({ name, profit: cents, adjustments: z.partialRecord(z.enum(keys(adjustmentKinds)), cents) })
const valuation = z.object({
  date: zDate, share: z.number().min(0).max(100),
  simplified: z.object({ years: z.array(resultYear).max(5), outside: cents, holdings: cents, young: cents }),
  discount: z.object({
    years: z.array(z.object({ name, ebit: cents, depreciation: cents, investment: cents, workingCapital: cents, interest: cents })).max(10),
    taxRate: percent, baseRate: percent, marketRisk: percent, beta: z.number().min(0).max(10), gearing: z.number().min(0).max(10_000), extra: percent, growth: percent, debtRate: percent, debt: cents, cash: cents, outside: cents,
  }),
  multiples: z.array(z.object({ label: name, basis: cents, low: z.number().min(0).max(1000), high: z.number().min(0).max(1000), entity: z.boolean(), source: name })).max(10),
  assets: z.array(z.object({ label: name, side: z.enum(['asset', 'debt']), book: cents, market: cents.nullable() })).max(60),
})

const reserved = z.object({ yearly: amount, until: z.enum(['life', 'years', 'forever']), years: z.number().min(0).max(200).optional(), birthDate: zDate.optional(), sex: z.enum(['m', 'f']).optional(), secondBirthDate: zDate.optional(), secondSex: z.enum(['m', 'f']).optional() })
const business = z.object({
  option: z.enum(['regular', 'full', 'none']), sharePercent: percent.nullable().optional(), adminAssets: amount, youngAdmin: amount, cash: amount, youngCash: amount, debts: amount, familyPercent: z.number().min(0).max(30),
  deductionUsed: z.boolean(), employees: z.number().min(0).max(100_000), payroll: amount, soldAfter: z.number().min(0).max(10).nullable(),
})
const item = z.object({ id: z.string().max(40), label: name, kind: z.enum(keys(itemKinds)), value: amount, debts: amount, reserved: reserved.nullable().optional(), home: z.object({ area: z.number().min(0).max(100_000), selfUse: z.boolean() }).optional(), business: business.optional() })
const transfer = z.object({
  id: z.string().max(40), date: zDate, kind: z.enum(['gift', 'death']), giver: name, receiver: name, relation: z.enum(keys(relations)), items: z.array(item).max(30), taxPaidByGiver: z.boolean(),
  accruedGains: amount, finalAssets: amount.optional(), estateDebts: amount, estateCosts: amount, receiverBirthDate: zDate.nullable().optional(), pensionValue: amount,
})
const gift = z.object({ scenarios: z.array(z.object({ id: z.string().max(40), name, transfers: z.array(transfer).max(40) })).min(1).max(6) })

const relative: z.ZodType<Relative> = z.lazy(() => z.object({ name, alive: z.boolean(), children: z.array(relative).max(15) }))
const succession = z.object({
  date: zDate, estate: amount, debts: amount, gainsQuarter: z.boolean(), gifts: z.array(z.object({ receiver: name, date: zDate, value: amount, toSpouse: z.boolean() })).max(40),
  family: z.object({ spouse: name.nullable(), regime: z.enum(['gains', 'separate', 'community']), children: z.array(relative).max(15), mother: relative, father: relative, grandparents: z.object({ mother: z.number().int().min(0).max(2), father: z.number().int().min(0).max(2) }) }),
})

const age = z.number().int().min(0).max(120)
const wealth = z.object({
  date: zDate, persons: z.array(z.object({ name, birthDate: zDate.nullable() })).min(1).max(6),
  assets: z.array(z.object({ label: name, kind: z.enum(keys(assetKinds)), owner: name, value: cents })).max(100),
  debts: z.array(z.object({ label: name, owner: name, rest: amount, rate: percent, monthly: amount })).max(50),
  income: z.array(z.object({ label: name, monthly: cents })).max(50), expenses: z.array(z.object({ label: name, group: z.enum(keys(expenseGroups)), monthly: cents })).max(100),
  insurance: z.array(z.object({ label: name, kind: z.enum(keys(insuranceKinds)), person: name, sum: amount, premiumYear: amount })).max(50),
  pensions: z.array(z.object({ label: name, person: name, monthly: amount, fromAge: age, deduction: z.number().min(0).max(100), rise: percent })).max(30),
  goal: z.object({ retireAge: age, untilAge: age, need: amount, inflation: percent, returnBefore: percent, returnAfter: percent, saving: amount, savingRise: percent, use: z.array(z.enum(keys(assetKinds))) }),
})

const months = z.number().int().min(1).max(600)
const loans = z.object({
  amount, offers: z.array(z.object({ id: z.string().max(40), name, amount, rate: percent, kind: z.enum(['annuity', 'linear', 'bullet']), months, grace: z.number().int().min(0).max(599), payout: z.number().min(1).max(100), fees: amount, grant: z.number().min(0).max(100), fixed: z.number().int().min(0).max(600) })).min(1).max(8),
})
const lease = z.object({
  price: amount, months, life: z.number().min(1).max(100), declining: z.number().min(0).max(100), tax: percent, rate: percent, residual: amount,
  lease: z.object({ special: amount, monthly: amount, months, buyout: amount.nullable() }), loan: z.object({ down: amount, rate: percent, months, final: amount }),
})
const investment = z.object({ amount, flows: z.array(cents).min(1).max(40), residual: cents, rate: percent, tax: percent, life: z.number().min(0).max(100) })

const lines = z.array(z.object({ label: name, amount })).max(200)
const crisis = z.object({
  date: zDate, limited: z.boolean(), form: z.enum(['gmbh', 'ug', 'ag', 'other']).default('gmbh'), funds: lines, creditFree: amount, due: lines, soonIn: lines, soonOut: lines, weeks: z.array(z.object({ in: amount, out: amount })).max(13), months: z.array(z.object({ in: amount, out: amount, financing: cents })).max(24),
  goingConcern: z.enum(['yes', 'no', 'open']), reasons: z.string().max(4000), assets: z.array(z.object({ label: name, book: cents, liquidation: cents.nullable() })).max(100), debts: z.array(z.object({ label: name, amount, subordinated: z.boolean() })).max(100), capital: amount, equity: cents,
})

export const schemas = { legalForm, valuation, gift, succession, wealth, loans, lease, investment, crisis } satisfies { [K in CaseKind]: z.ZodType<CaseInputs[K]> }

export const advisorySchema = `
CREATE TABLE advisoryCases (
  id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL, title TEXT NOT NULL, notes TEXT,
  input TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, createdAt TEXT NOT NULL, createdBy INTEGER REFERENCES users(id), updatedAt TEXT NOT NULL, updatedBy INTEGER REFERENCES users(id)
);
CREATE INDEX advisoryCasesByClient ON advisoryCases (clientId, kind);
`

/** Notices under § 102 StaRUG: what was said, when, and whether the client confirmed it. */
export const noticeSchema = `
CREATE TABLE advisoryNotices (
  id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), caseId INTEGER REFERENCES advisoryCases(id) ON DELETE SET NULL, date TEXT NOT NULL, findings TEXT NOT NULL, body TEXT NOT NULL, postId INTEGER,
  confirmedOn TEXT, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER REFERENCES users(id)
);
CREATE INDEX advisoryNoticesByClient ON advisoryNotices (clientId, date);
CREATE TRIGGER advisoryNoticesNoDelete BEFORE DELETE ON advisoryNotices BEGIN SELECT RAISE(ABORT, 'Hinweise nach § 102 StaRUG bleiben erhalten.'); END;
`

/** Funding programmes the firm notes for itself, for all clients. */
export const subsidySchema = `CREATE TABLE advisoryProgrammes (id INTEGER PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL, changedAt TEXT NOT NULL, changedBy INTEGER REFERENCES users(id));`
