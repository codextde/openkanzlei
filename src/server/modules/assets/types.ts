import { z } from 'zod'
import type { BookPlan, DepreciationBook, Method } from '../../../core/assets/depreciation.ts'
import type { Cents } from '../../../core/money.ts'
import { type Client, zCents, zDate, zId } from '../../module.ts'

export type AssetBook = DepreciationBook
export const bookNames: Record<AssetBook, string> = { hgb: 'Handelsrecht', tax: 'Steuerrecht', calc: 'Kalkulatorisch', ifrs: 'IFRS', own1: 'Eigene Bewertung 1', own2: 'Eigene Bewertung 2' }
export const zBook = z.enum(Object.keys(bookNames) as [AssetBook])

/** The book every asset of the client has; the others follow it until they get a plan of their own. */
export const mainBook = (client: Pick<Client, 'profitMethod'>): 'hgb' | 'tax' => (client.profitMethod === 'bilanz' ? 'hgb' : 'tax')

export const assetTypes = {
  movable: 'Bewegliches Wirtschaftsgut',
  intangible: 'Immateriell',
  goodwill: 'Geschäfts- oder Firmenwert',
  building: 'Gebäude',
  land: 'Grund und Boden',
  financial: 'Finanzanlage',
} as const
export type AssetType = keyof typeof assetTypes

export const methodNames: Record<Method['kind'], string> = {
  linear: 'Linear',
  declining: 'Degressiv',
  units: 'Nach Leistung',
  immediate: 'GWG, sofort',
  digital: 'Digital, ein Jahr',
  pool: 'Sammelposten',
  electricCar: 'E-Fahrzeug 75 %',
  building: 'Gebäude linear',
  buildingDeclining: 'Gebäude degressiv 5 %',
  monument: 'Erhöhte Absetzung § 7h, § 7i',
  none: 'Keine Abschreibung',
}

export const disposalKinds = {
  sale: 'Verkauf',
  scrap: 'Verschrottung',
  loss: 'Diebstahl oder Schaden',
  withdrawal: 'Entnahme ins Privatvermögen',
} as const
export type DisposalKind = keyof typeof disposalKinds

/** A plan of the engine, plus the book value another firm handed over. */
export interface Plan extends Omit<BookPlan, 'takeover'> {
  /** The day is the takeoverDate of the asset, the same for all books. */
  takeover?: { value: Cents; monthsLeft?: number }
  /** IFRS: carried at fair value (IAS 16.31) instead of cost. */
  model?: 'revaluation'
}
export type Plans = Partial<Record<AssetBook, Plan>>

export const eventNames = {
  cost: 'Nachträgliche Anschaffungskosten',
  life: 'Neue Nutzungsdauer',
  value: 'Teilwert',
  transfer: 'Umbuchung',
  place: 'Standort oder Kostenstelle',
  complete: 'Fertigstellung',
  disposal: 'Abgang',
  split: 'Teilung',
} as const
export type EventType = keyof typeof eventNames

export interface Place {
  cost1?: string | null
  cost2?: string | null
  location?: string | null
}
export interface EventData {
  /** transfer, complete */
  from?: string
  to?: string
  /** value: lower or recovered value, only for these books. */
  value?: Cents
  books?: AssetBook[]
  /** value: fair value of the revaluation model. */
  free?: boolean
  /** life: months left from the start of the fiscal year, for the whole asset or one component of its IFRS plan. */
  monthsLeft?: number
  component?: string
  /** place */
  before?: Place
  after?: Place
  /** split: the asset that was cut off. */
  childId?: number
  /** disposal: proceeds without VAT. */
  net?: Cents
  /** cost: hidden reserves moved onto the asset (§ 6b EStG, R 6.6 EStR), id of the reserve. */
  reserveId?: number
  /** Event of the whole asset this one is the share of. */
  copyOf?: number
}
export interface AssetEventRow {
  id: number
  assetId: number
  type: EventType
  date: string
  amount: Cents
  data: EventData
  entryIds: number[]
  note: string | null
  createdAt: string
}

export interface AssetFields {
  number: string
  name: string
  account: string
  type: AssetType
  acquired: string
  cost: Cents
  takeoverDate: string | null
  cost1: string | null
  cost2: string | null
  location: string | null
  serial: string | null
  supplier: string | null
  documentNo: string | null
  documentId: number | null
  pictureId: number | null
  afaNo: string | null
  quantity: number
  insured: Cents | null
  condition: string | null
  notes: string | null
}
export interface Asset extends AssetFields {
  id: number
  clientId: number
  state: 'active' | 'construction' | 'disposed'
  plans: Plans
  /** Plans that follow from the valuations of the firm, for assets without a plan of their own there. */
  defaults: Plans
  /** Share of each cost centre in percent; empty when cost1 carries everything. */
  costSplit: { cost1: string; share: number }[]
  lastSeen: string | null
  parentId: number | null
  splitDate: string | null
  disposalDate: string | null
  disposalKind: DisposalKind | null
  proceeds: Cents | null
  disposalMonth: 'completed' | 'full' | null
  events: AssetEventRow[]
  /** Parts that were cut off this asset. Its own cost still contains them. */
  parts: Asset[]
}

const months = z.number().int().min(1).max(1200)
export const zMethod = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('linear'), months }),
  z.object({ kind: z.literal('declining'), months, rate: z.number().int().min(1).max(10_000).optional(), switch: z.boolean().optional() }),
  z.object({ kind: z.literal('units'), total: z.number().positive(), used: z.record(z.string(), z.number().nonnegative()) }),
  z.object({ kind: z.literal('immediate') }),
  z.object({ kind: z.literal('digital') }),
  z.object({ kind: z.literal('pool') }),
  z.object({ kind: z.literal('electricCar') }),
  z.object({ kind: z.literal('building'), rate: z.number().int().min(1).max(10_000) }),
  z.object({ kind: z.literal('buildingDeclining'), switch: z.boolean().optional(), begun: zDate.optional() }),
  z.object({ kind: z.literal('monument'), law: z.enum(['7h', '7i']), rate: z.number().int().min(1).max(10_000), shares: z.record(z.string(), z.number().int().min(0).max(10_000)).optional() }),
  z.object({ kind: z.literal('none') }),
])
export const zPlan = z.object({
  method: zMethod,
  cost: zCents.positive().optional(),
  residual: zCents.nonnegative().optional(),
  special: z.object({ kind: z.enum(['sme', 'rentalHousing', 'other']), shares: z.record(z.string(), z.number().int().min(0).max(10_000)), base: zCents.positive().optional(), housing: z.object({ area: z.number().positive('Die Wohnfläche fehlt').max(1_000_000), application: zDate, efficient: z.boolean() }).optional(), years: z.number().int().positive().optional(), max: z.number().int().positive().optional() }).optional(),
  reduction: zCents.nonnegative().optional(),
  proof: z.string().trim().max(120).optional(),
  components: z.array(z.object({ name: z.string().trim().min(1, 'Name der Komponente fehlt').max(60), cost: zCents.positive('Kosten der Komponente fehlen'), months, residual: zCents.nonnegative().optional(), from: zDate.optional(), until: zDate.optional() })).max(30).optional(),
  model: z.literal('revaluation').optional(),
  takeover: z.object({ value: zCents.nonnegative(), monthsLeft: months.optional() }).optional(),
})
export const zPlans = z.object({ hgb: zPlan.optional(), tax: zPlan.optional(), calc: zPlan.optional(), ifrs: zPlan.optional(), own1: zPlan.optional(), own2: zPlan.optional() })

const text = (max: number) => z.string().trim().max(max).nullable().default(null)
export const zAssetFields = {
  number: z.string().trim().max(30).default(''),
  name: z.string().trim().min(2, 'Bezeichnung fehlt').max(120),
  account: z.string().regex(/^\d{4,8}$/, 'Konto fehlt'),
  type: z.enum(Object.keys(assetTypes) as [AssetType]).default('movable'),
  acquired: zDate,
  cost: zCents.nonnegative(),
  takeoverDate: zDate.nullable().default(null),
  cost1: text(36), cost2: text(36), location: text(80), serial: text(60), supplier: text(120), documentNo: text(36), condition: text(40), notes: text(4000), afaNo: text(40),
  documentId: zId.nullable().default(null), pictureId: zId.nullable().default(null),
  quantity: z.number().int().min(1).max(100_000).default(1),
  insured: zCents.nonnegative().nullable().default(null),
  costSplit: z.array(z.object({ cost1: z.string().trim().min(1).max(36), share: z.number().positive().max(100) })).max(20).default([]),
  plans: zPlans,
}
export const zAsset = z.object(zAssetFields)
export type AssetInput = z.input<typeof zAsset>
