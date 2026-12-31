import { z } from 'zod'
import { buildingRate } from '../../../core/assets/depreciation.ts'
import { type PriceSplit, priceSplitSource, type PropertyInput, splitPrice } from '../../../core/assets/priceSplit.ts'
import { formatDate } from '../../../core/dates.ts'
import { type Db, json } from '../../db.ts'
import { AppError, client, type Client, zCents, zDate, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { captureEntry } from './capture.ts'
import { saveAsset, typeForAccount } from './register.ts'
import { getChart } from '../ledger/chart.ts'
import type { Report } from './reports.ts'
import { type AssetInput, mainBook, type Plan } from './types.ts'

const factor = z.number().positive().max(1000)
const zProperty = z.object({
  method: z.enum(['comparison', 'income', 'cost']),
  price: zCents.positive('Der Kaufpreis fehlt'),
  contract: zDate,
  built: z.number().int().min(1000).max(2200),
  area: z.number().positive('Die Wohn- oder Nutzfläche fehlt').max(10_000_000),
  land: z.array(z.object({ area: z.number().nonnegative().max(100_000_000), value: zCents.nonnegative() })).min(1).max(2),
  share: z.tuple([z.number().positive(), z.number().positive()]).refine(([n, d]) => n <= d, 'Der Miteigentumsanteil ist höchstens 1'),
  totalLife: z.number().int().min(10).max(200),
  remainingLife: z.number().int().min(1).max(200).nullable().default(null),
  comparison: z.object({ perMetre: zCents.positive('Der Vergleichsfaktor fehlt'), extras: zCents.nonnegative().default(0) }).nullable().default(null),
  income: z.object({ rent: zCents.positive('Die Miete fehlt'), units: z.number().int().min(1).max(10_000), condominium: z.boolean().default(false), business: z.boolean().default(false), garages: z.number().int().nonnegative().max(10_000).default(0), interest: z.number().min(0).max(20) }).nullable().default(null),
  cost: z.object({ perMetre: zCents.positive('Die Normalherstellungskosten fehlen'), conversion: factor, outdoor: z.number().min(0).max(100), index: factor, regional: factor, market: factor, extras: zCents.nonnegative().default(0) }).nullable().default(null),
}).refine((i) => i[i.method] !== null, 'Die Angaben zum Verfahren fehlen')

function compute(input: PropertyInput): PriceSplit {
  try {
    return splitPrice(input)
  } catch (error) {
    if (error instanceof RangeError) throw new AppError(`${error.message}.`, 'land')
    throw error
  }
}

interface SplitRow {
  id: number
  name: string
  input: PropertyInput
  landId: number | null
  buildingId: number | null
  createdAt: string
}
const loadSplits = (db: Db, clientId: number): SplitRow[] =>
  readRows('Kaufpreisaufteilung', db.all<Omit<SplitRow, 'input'> & { input: string }>('SELECT id, name, input, landId, buildingId, createdAt FROM assetPriceSplits WHERE clientId = ? ORDER BY id DESC', [clientId]), (r) => ({ ...r, input: json(r.input, {} as PropertyInput) }))
function getSplit(db: Db, clientId: number, id: number): SplitRow {
  const found = loadSplits(db, clientId).find((s) => s.id === id)
  if (!found) throw new AppError('Diese Kaufpreisaufteilung gibt es nicht.', undefined, 404)
  return found
}
export const savePriceSplit = (db: Db, clientId: number, name: string, input: PropertyInput, userId: number | null): number => {
  compute(input)
  return db.insert('assetPriceSplits', { clientId, name, input: JSON.stringify(input), createdAt: new Date().toISOString(), createdBy: userId })
}

interface ApplyInput {
  acquired: string
  landAccount: string
  buildingAccount: string
  /** Housing gets another rate than business premises (§ 7 Abs. 4 EStG). */
  residential: boolean
  /** Posting of the purchase, when it is in the ledger already. */
  entryId?: number
  entryAccount?: string
}
/** Two cards from a split: land without depreciation, the building with its legal rate or the life that is proven. */
export function applyPriceSplit(db: Db, client: Client, id: number, i: ApplyInput, userId: number | null): { landId: number; buildingId: number } {
  const split = getSplit(db, client.id, id)
  if (split.landId) throw new AppError('Aus dieser Aufteilung sind schon Anlagen entstanden.')
  const chart = getChart(db, client)
  if (typeForAccount(chart, i.landAccount) !== 'land') throw new AppError('Bitte ein Konto für Grund und Boden wählen.', 'landAccount')
  if (typeForAccount(chart, i.buildingAccount) !== 'building') throw new AppError('Bitte ein Konto für Gebäude wählen.', 'buildingAccount')
  const { landPrice, buildingPrice } = compute(split.input)
  const main = mainBook(client)
  const { built, remainingLife } = split.input
  const { rate } = buildingRate({ business: !i.residential, residential: i.residential, completed: `${built}-12-31` })
  const plan: Plan = { method: remainingLife ? { kind: 'linear', months: remainingLife * 12 } : { kind: 'building', rate } }
  const shared = { acquired: i.acquired, notes: `Kaufpreis aufgeteilt nach der ${priceSplitSource}.` }
  const cards: AssetInput[] = [
    { ...shared, name: `Grund und Boden ${split.name}`, account: i.landAccount, type: 'land', cost: landPrice, plans: { [main]: { method: { kind: 'none' } } } },
    { ...shared, name: `Gebäude ${split.name}`, account: i.buildingAccount, type: 'building', cost: buildingPrice, plans: { [main]: plan } },
  ]
  const [landId, buildingId] = i.entryId && i.entryAccount ? captureEntry(db, client, { entryId: i.entryId, account: i.entryAccount, assets: cards }, userId).assetIds : cards.map((card) => saveAsset(db, client.id, card, { userId }))
  db.update('assetPriceSplits', id, { landId: landId!, buildingId: buildingId! })
  return { landId: landId!, buildingId: buildingId! }
}

export function priceSplitReport(db: Db, clientId: number, id: number): Report {
  const { name, input } = getSplit(db, clientId, id)
  const r = compute(input)
  const method = { comparison: 'Vergleichswertverfahren', income: 'Ertragswertverfahren', cost: 'Sachwertverfahren' }[input.method]
  return {
    title: 'Kaufpreisaufteilung', subtitle: `${name} · Kaufvertrag vom ${formatDate(input.contract)} · ${method}`,
    columns: [{ label: 'Schritt', wide: true }, { label: 'Rechnung', wide: true }, { label: 'Betrag', type: 'money' }, { label: 'Anteil' }, { label: 'Kaufpreisanteil', type: 'money' }],
    rows: [
      ...r.steps.map((s) => ({ cells: [s.label, s.formula, s.amount, null, null] })),
      { level: 'head', cells: ['Aufteilung'] },
      ...([['Grund und Boden', r.land, r.landShare, r.landPrice], ['Gebäude', r.building, r.buildingShare, r.buildingPrice]] as const).map(([label, value, share, price]) => ({ cells: [label, null, value, `${share.toLocaleString('de-DE', { minimumFractionDigits: 2 })} %`, price] })),
      { level: 'total', cells: ['Summe', null, r.total, '100,00 %', input.price] },
    ],
    notes: [
      `Baujahr ${input.built}, Restnutzungsdauer ${r.remainingLife} von ${input.totalLife} Jahren, Fläche ${input.area.toLocaleString('de-DE')} m².`,
      `Gerechnet nach der ${priceSplitSource}. Es ist eine Schätzung nach der ImmoWertV vom 14.07.2021 und lässt sich mit Marktdaten oder einem Gutachten widerlegen (BFH vom 10.10.2000, IX R 86/97). Eine Aufteilung im Kaufvertrag geht vor, solange sie die wirklichen Wertverhältnisse trifft (BFH vom 16.09.2015, IX R 12/14).`,
    ],
  }
}

export const priceSplitsApi = {
  priceSplits: client('rewe:read', {}, (c) => loadSplits(c.db, c.clientId).map((s) => ({ ...s, result: compute(s.input) }))),
  /** The result while the form is filled in. */
  previewPriceSplit: client('rewe:read', { input: zProperty }, (_, i) => compute(i.input)),
  savePriceSplit: client('rewe:write', { id: zId.optional(), name: z.string().trim().min(2, 'Bezeichnung oder Adresse fehlt').max(80), input: zProperty }, (c, i) => {
    if (!i.id) return { id: savePriceSplit(c.db, c.clientId, i.name, i.input, c.user.id) }
    if (getSplit(c.db, c.clientId, i.id).landId) throw new AppError('Aus dieser Aufteilung sind schon Anlagen entstanden.')
    compute(i.input)
    c.db.update('assetPriceSplits', i.id, { name: i.name, input: JSON.stringify(i.input) })
    c.audit('update', 'assetPriceSplit', i.id, { name: i.name })
    return { id: i.id }
  }),
  applyPriceSplit: client('rewe:write', { id: zId, acquired: zDate, landAccount: z.string().regex(/^\d{4,8}$/, 'Konto fehlt'), buildingAccount: z.string().regex(/^\d{4,8}$/, 'Konto fehlt'), residential: z.boolean(), entryId: zId.optional(), entryAccount: z.string().regex(/^\d{4,8}$/).optional() }, (c, { id, ...i }) => {
    const result = applyPriceSplit(c.db, c.client, id, i, c.user.id)
    c.audit('apply', 'assetPriceSplit', id, result)
    return result
  }),
  removePriceSplit: client('rewe:write', { id: zId }, (c, i) => {
    const split = getSplit(c.db, c.clientId, i.id)
    c.db.remove('assetPriceSplits', split.id)
    c.audit('delete', 'assetPriceSplit', split.id, { name: split.name })
    return true
  }),
}
