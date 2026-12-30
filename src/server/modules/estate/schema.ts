import { z } from 'zod'
import { relations } from '../../../core/advisory/giftTax.ts'
import { farmForms, farmGroups, regions } from '../../../core/tax/estate/farm.ts'
import { jointKinds } from '../../../core/tax/estate/farmJoint.ts'
import { buildingTypes, landKinds, landMethods, landRights } from '../../../core/tax/estate/property.ts'
import { assetKinds, debtKinds, type Estate, laterKinds } from '../../../core/tax/estate/types.ts'
import { zCents, zDate } from '../../module.ts'

/** The whole case is one document: it is worked on by one person at a time and always read as a whole. */
export const estateSchema = [`
CREATE TABLE estateCases (
  id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL CHECK (kind IN ('gift', 'death')), title TEXT NOT NULL, input TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
  tracked INTEGER NOT NULL DEFAULT 0, filedOn TEXT, filedBy INTEGER REFERENCES users(id), createdAt TEXT NOT NULL, createdBy INTEGER REFERENCES users(id), updatedAt TEXT NOT NULL, updatedBy INTEGER REFERENCES users(id)
);
CREATE INDEX estateCasesByClient ON estateCases (clientId);
`, `
CREATE TABLE estateLater (
  id INTEGER PRIMARY KEY, caseId INTEGER NOT NULL REFERENCES estateCases(id) ON DELETE CASCADE, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL, who TEXT NOT NULL, asset TEXT NOT NULL DEFAULT '', date TEXT NOT NULL,
  percent REAL NOT NULL DEFAULT 100, amount INTEGER NOT NULL DEFAULT 0, reinvested INTEGER NOT NULL DEFAULT 0, notified TEXT, createdAt TEXT NOT NULL, createdBy INTEGER REFERENCES users(id)
);
CREATE INDEX estateLaterByCase ON estateLater (caseId);
`]

const keys = <K extends string>(record: Record<K, unknown>) => Object.keys(record) as [K, ...K[]]
const id = z.string().max(40)
const text = z.string().max(300)
const cents = zCents.min(0, 'darf nicht negativ sein').max(1e13)
const day = zDate.nullable()
const number = z.number().min(0, 'darf nicht negativ sein').max(1e9)
const percent = z.number().min(0).max(100, 'höchstens 100 %')
const year = z.number().int().min(1000).max(2200)
const parts = z.array(z.object({ who: id, num: number, den: number })).max(30)

const right = z.object({ yearly: cents, until: z.enum(['life', 'years', 'forever']), years: z.number().min(0).max(200).optional(), birthDate: zDate.optional(), sex: z.enum(['m', 'f']).optional(), secondBirthDate: zDate.optional(), secondSex: z.enum(['m', 'f']).optional() })
const business = z.object({
  option: z.enum(['regular', 'full', 'none']), sharePercent: percent.nullable().optional(), adminAssets: cents, youngAdmin: cents, cash: cents, youngCash: cents, debts: cents, familyPercent: z.number().min(0).max(30, 'höchstens 30 %'),
  deductionUsed: z.boolean(), employees: number, payroll: cents, soldAfter: number.nullable(),
})
const person = { name: text, birthDate: day, street: text, city: text, taxId: text, taxOffice: text, taxNumber: text }
const acquirer = z.object({
  ...person, id, relation: z.enum(keys(relations)), num: number, den: number, gains: z.object({ claim: cents, market: cents, taxValue: cents }), pensionValue: cents, care: cents, otherExempt: cents, otherReason: text, deductionUsed: z.boolean(),
  prior: z.array(z.object({ id, date: day, label: text, value: cents, allowance: cents, tax: cents, favoured: cents, office: text, outside: cents.optional(), bound: z.boolean().optional() })).max(50), repeat: z.object({ date: day, then: cents, now: cents, tax: cents }),
  foreignTax: cents, taxPaidByGiver: z.boolean(), knownOn: day, noticeSent: day, assessedOn: day, deferralYears: z.number().min(0).max(10),
  after: z.object({ on: z.boolean(), relation: z.enum(keys(relations)), paid: cents, kept: cents }), foundation: z.enum(['none', 'family', 'later']), dissolved: z.object({ date: day, tax: cents }), need: z.object({ on: z.boolean(), own: cents }),
})
const asset = z.object({
  id, kind: z.enum(keys(assetKinds)), name: text, detail: text, value: cents, property: id, farm: id, num: number, den: number, place: z.enum(['domestic', 'eea', 'third']), to: parts, via: z.enum(['estate', 'legacy', 'contract', 'other']), takenBy: id,
  heritage: z.union([z.literal(0), z.literal(60), z.literal(85), z.literal(100)]), home: z.object({ area: number, by: z.array(id).max(30) }), rented: number, total: number, housing: percent, business: business.nullable(), inland: z.boolean(), bound: z.boolean(),
})
const stage = z.number().int('ist eine ganze Zahl').min(1).max(5)
const building = z.object({ id, label: text, code: z.string().refine((c) => buildingTypes.has(c), 'Gebäudeart unbekannt'), area: number, living: z.boolean(), year, stage, stages: z.partialRecord(z.string(), stage), points: z.number().min(0).max(20), removalYear: year.nullable() })
const property = z.object({
  id, name: text, place: text, register: text, taxOffice: text, kind: z.enum(keys(landKinds)), area: number, shareNum: number, shareDen: number, landValue: cents, landValueDate: day, landFactor: number, extraArea: number, method: z.enum(keys(landMethods)),
  comparison: z.object({ price: cents, area: number, withLand: z.boolean(), adjust: z.number().min(-100).max(1000) }), buildings: z.array(building).max(30),
  outside: z.array(z.object({ id, label: text, price: cents, amount: number, life: number, year })).max(30),
  rents: z.array(z.object({ id, label: text, use: z.enum(['home', 'homeRooms', 'business']), area: number, flats: number, garages: number, let: z.boolean(), monthly: cents, usual: cents, code: z.string().max(10), building: id })).max(200),
  commercialPercent: percent, interest: z.number().min(0).max(100).nullable(), costFactor: number.nullable(), regionFactor: number.nullable(), right: z.enum(keys(landRights)),
  lease: z.object({ ends: day, forever: z.boolean(), rent: cents, compensation: percent, removal: z.boolean(), coefficient: number.nullable(), factor: number.nullable(), interest: z.number().min(0).max(100).nullable() }),
  construction: cents, lower: z.object({ proof: z.enum(['none', 'report', 'price']), value: cents, date: day, burdened: z.boolean() }),
})
const farm = z.object({
  id, name: text, place: text, register: text, taxOffice: text, region: z.string().refine((r) => regions.includes(r), 'Region unbekannt'), form: z.enum(['auto', ...keys(farmForms)]), size: z.union([z.literal('auto'), z.literal(0), z.literal(1), z.literal(2)]),
  margins: z.array(z.object({ code: z.string().max(20), amount: number })).max(80), uses: z.array(z.object({ id, group: z.enum(keys(farmGroups)), code: text, age: z.number().int().min(0).max(10), owned: number, worked: number, profit: cents, stock: cents, results: z.array(z.number().int().min(-1e13).max(1e13).nullable()).max(5).optional(), wage: cents.optional(), owner: id.optional() })).max(60),
  animals: z.array(z.object({ unit: text, count: number })).max(60), debts: cents, leasedOut: z.boolean(), homes: z.array(z.object({ id, property: id, use: z.enum(['owner', 'staff']), built: number, near: z.boolean(), debts: cents, owner: id.optional() })).max(20), lower: cents,
  liquidation: z.object({ landValue: cents, other: cents }),
  joint: z.object({ kind: z.enum(keys(jointKinds)), goods: cents, mine: id, given: percent, givenOwn: percent, partners: z.array(z.object({ id, name: text, share: percent, goods: cents, debts: cents, area: number, units: number })).max(50) }).nullable().optional(),
})
export const zEstate = z.object({
  kind: z.enum(['gift', 'death']), date: zDate, giver: z.object(person), place: text, will: z.enum(['none', 'will', 'contract']), official: z.boolean(), executor: text, regime: z.enum(['gains', 'separate', 'community', 'single']), liability: z.enum(['full', 'limited']), assistance: z.boolean(), periodic: z.boolean(),
  acquirers: z.array(acquirer).max(30), assets: z.array(asset).max(300), debts: z.array(z.object({ id, kind: z.enum(keys(debtKinds)), name: text, creditor: text, value: cents, right: right.nullable(), asset: id, to: parts, receiver: id })).max(200),
  properties: z.array(property).max(50), farms: z.array(farm).max(10), filing: z.object({ asked: day, due: day, filed: day }),
}) satisfies z.ZodType<Estate>
/** An event after the acquisition; it can be added to a case that is already filed. */
export const zLater = z.object({ kind: z.enum(keys(laterKinds)), who: id, asset: id, date: zDate, percent: z.number().gt(0, 'fehlt').max(100, 'höchstens 100 %'), amount: cents, reinvested: z.boolean(), notified: day })
