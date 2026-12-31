import { z } from 'zod'
import { today } from '../../../../core/dates.ts'
import { type Condition, type Extra, extraOn, partNames, type Part, partKeys, planProblem, receivable, securityFor, type Stage, stagesOf, type Trade, trades, usualPlan } from '../../../../core/industry/developer/plan.ts'
import { sum } from '../../../../core/money.ts'
import type { Sale } from '../../../../core/industry/developer/vat.ts'
import { type Db, json } from '../../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../../module.ts'
import { readRows } from '../../../rows.ts'
import { getDoc, getPartner } from '../../invoicing/docs.ts'
import { getChart } from '../../ledger/chart.ts'
import { type Billed, billBook, billed } from '../construction/projects.ts'
import { requirePack } from '../store.ts'

export const pack = 'developer' as const
export interface Site {
  id: number
  nr: string
  name: string
  street: string | null
  zip: string | null
  city: string | null
  leasehold: number
  missing: Trade[]
  permitOn: string | null
  progress: Partial<Record<Part, string>>
  /** Expected cost with the land. */
  estimate: number
  /** Input tax on its invoices that was not deducted. */
  openTax: number
  /** Cost with the land from the time before the books here begin. */
  costBefore: number
  /** Separate account for money of the buyers, § 6 MaBV. */
  escrow: string | null
  note: string | null
}
export interface Unit {
  id: number
  siteId: number
  nr: string
  name: string
  /** Share of the cost, as a rule the floor space. */
  share: number
  price: number
  partnerId: number | null
  consumer: number
  contractOn: string | null
  notaryOn: string | null
  noticeOn: string | null
  releaseOn: string | null
  /** Security for all payments, § 7 MaBV. */
  guaranteed: number
  security: 'kept' | 'guarantee'
  planned: Sale
  sale: Sale
  handoverOn: string | null
  registeredOn: string | null
  finalDocId: number | null
  /** Final invoices that were cancelled and written again. */
  earlierDocIds: number[]
  taxEntryId: number | null
  /** Changes of the price after the contract, and the price with them. */
  extras: Extra[]
  total: number
}
interface StageRow { id: number; unitId: number; parts: string; docId: number | null; amount: number | null; kept: number | null }

export const sites = (db: Db, clientId: number, only?: number): Site[] =>
  readRows('Bauvorhaben', db.all<Omit<Site, 'missing' | 'progress'> & { missing: string; progress: string }>(
    `SELECT s.*, COALESCE(k.name, s.nr) AS name FROM devSites s LEFT JOIN costCenters k ON k.clientId = s.clientId AND k.dimension = 2 AND k.nr = s.nr WHERE s.clientId = $clientId AND ($id IS NULL OR s.id = $id) ORDER BY s.nr`, { clientId, id: only }), (s) => ({ ...s, missing: json<Trade[]>(s.missing, []), progress: json<Site['progress']>(s.progress, {}) }))
export function getSite(db: Db, clientId: number, id: number): Site {
  const site = sites(db, clientId, id)[0]
  if (!site) throw new AppError('Dieses Bauvorhaben gibt es nicht.', undefined, 404)
  return site
}
type UnitData = Omit<Unit, 'extras' | 'total' | 'earlierDocIds'> & { extras: string; earlierDocIds: string }
const read = (u: UnitData): Unit => {
  const extras = json<Extra[]>(u.extras, [])
  return { ...u, extras, earlierDocIds: json<number[]>(u.earlierDocIds, []), total: u.price + sum(extras.map((e) => e.amount)) }
}
export const units = (db: Db, clientId: number, siteId?: number): Unit[] => readRows('Einheit', db.all<UnitData>('SELECT * FROM devUnits WHERE clientId = $clientId AND ($siteId IS NULL OR siteId = $siteId) ORDER BY siteId, nr, id', { clientId, siteId }), read)
export function getUnit(db: Db, clientId: number, id: number): Unit {
  const unit = db.one<UnitData>('SELECT * FROM devUnits WHERE id = ? AND clientId = ?', [id, clientId])
  if (!unit) throw new AppError('Diese Einheit gibt es nicht.', undefined, 404)
  return read(unit)
}

export interface StageSheet extends Stage {
  id: number
  text: string
  bill: Billed
}
export interface UnitSheet extends Unit {
  site: string
  /** Security the buyer may ask for, § 650m Abs. 2 BGB. */
  secured: number
  buyer: string | null
  stages: StageSheet[]
  final: Billed | null
  /** Money of the buyer up to the day, what was allowed, and what is above it. */
  received: number
  allowed: number
  excess: number
  open: Condition[]
}

/** Money that came in from each customer account, by the number it names. */
function receipts(db: Db, c: Client, day: string) {
  const chart = getChart(db, c)
  const rows = db.all<{ account: string; other: string; doc1: string | null; amount: number }>(
    `SELECT p.account, CASE WHEN e.account = p.account THEN e.contra ELSE e.account END AS other, e.doc1, SUM(CASE WHEN (e.account = p.account) = (e.side = 'H') THEN e.amount ELSE -e.amount END) AS amount
     FROM entries e JOIN partners p ON p.clientId = e.clientId AND p.account IN (e.account, e.contra) WHERE e.clientId = ? AND e.date <= ? AND e.phase = 'run' AND p.id IN (SELECT partnerId FROM devUnits WHERE clientId = ?) GROUP BY 1, 2, 3`, [c.id, day, c.id])
  return rows.filter((r) => chart.get(r.other)?.bank || chart.get(r.other)?.cash)
}

export function unitSheets(db: Db, c: Client, o: { siteId?: number; day?: string } = {}): UnitSheet[] {
  const day = o.day ?? today()
  const of = new Map(sites(db, c.id).map((s) => [s.id, s]))
  const plans = Map.groupBy(db.all<StageRow>('SELECT id, unitId, parts, docId, amount, kept FROM devStages WHERE clientId = ? ORDER BY unitId, position', [c.id]), (s) => s.unitId)
  const book = billBook(db, c)
  const money = receipts(db, c, day)
  const all = units(db, c.id)
  const docs = new Map(all.flatMap((u) => [...(plans.get(u.id) ?? []).map((s) => s.docId), u.finalDocId].filter((id) => id !== null)).map((id) => [id, getDoc(db, c.id, id)]))
  const numbers = new Map(all.flatMap((u) => [...(plans.get(u.id) ?? []).map((s) => s.docId), u.finalDocId].filter((id) => id !== null).map((id) => [docs.get(id)!.number, u.id] as const)))
  return readRows('Einheit', all.filter((u) => !o.siteId || u.siteId === o.siteId), (u) => {
    const site = of.get(u.siteId)!
    const partner = u.partnerId ? getPartner(db, c.id, u.partnerId) : null
    const rows = plans.get(u.id) ?? []
    const date = u.contractOn ?? day
    const parts = rows.map((r) => json<Part[]>(r.parts, []))
    const extra = extraOn(u.extras, day)
    const contract = { price: u.price, leasehold: Boolean(site.leasehold), missing: site.missing }
    const secured = (more: number) => securityFor(u.price, Boolean(u.consumer), date, more)
    const plan = (o: Pick<Parameters<typeof stagesOf>[2], 'extra' | 'billed'>) => stagesOf(contract, parts, { security: u.security === 'kept' ? secured(o.extra ?? 0) : 0, progress: site.progress, date, ...o })
    const signed = plan({})
    const list = plan({
      extra, billed: rows.map((r, i) => (!r.docId || docs.get(r.docId)!.status === 'cancelled' ? null : r.amount === null ? { amount: signed[i]!.amount, kept: signed[i]!.kept } : { amount: r.amount, kept: r.kept ?? 0 })),
    })
    const link = { partnerId: u.partnerId, reverse: 1 }
    const stages = list.map((s, i): StageSheet => ({ ...s, id: rows[i]!.id, text: s.parts.map((p) => partNames[p]).join(', '), bill: billed(db, c, link, { docId: rows[i]!.docId, doc1: null }, s.amount - s.kept, book) }))
    // A payment without a known number belongs to the first unit of the buyer.
    const first = all.find((x) => x.partnerId !== null && x.partnerId === u.partnerId)?.id === u.id
    const received = partner ? sum(money.filter((m) => m.account === partner.account && (numbers.get(m.doc1) ?? (first ? u.id : 0)) === u.id).map((m) => m.amount)) : 0
    const { amount: allowed, missing: open } = receivable({ stages: list, price: u.price + extra, dates: { notaryOn: u.notaryOn, noticeOn: u.noticeOn, releaseOn: u.releaseOn, permitOn: site.permitOn }, guaranteed: Boolean(u.guaranteed), day })
    return { ...u, secured: secured(extra), site: `${site.nr} ${site.name}`, buyer: partner?.name ?? null, stages, final: u.finalDocId ? billed(db, c, link, { docId: u.finalDocId, doc1: null }, u.total, book) : null, received, allowed, excess: Math.max(0, received - allowed), open }
  })
}
export const isBilled = (b: Billed | null): boolean => b !== null && ['open', 'partial', 'paid'].includes(b.state)

function savePlan(db: Db, clientId: number, unitId: number, plan: { id?: number; parts: Part[] }[]): void {
  const before = new Map(db.all<StageRow>('SELECT id, unitId, parts, docId, amount, kept FROM devStages WHERE unitId = ? AND clientId = ?', [unitId, clientId]).map((s) => [s.id, s]))
  for (const s of before.values()) {
    if (!s.docId || getDoc(db, clientId, s.docId).status === 'cancelled') continue
    if (JSON.stringify(plan.find((p) => p.id === s.id)?.parts) !== s.parts) throw new AppError('Zu einer geänderten Rate gibt es schon eine Rechnung. Bitte zuerst die Rechnung stornieren.')
  }
  db.run('DELETE FROM devStages WHERE unitId = ? AND clientId = ?', [unitId, clientId])
  for (const [position, p] of plan.entries()) {
    const { docId = null, amount = null, kept = null } = before.get(p.id ?? 0) ?? {}
    db.insert('devStages', { clientId, unitId, position, parts: JSON.stringify(p.parts), docId, amount, kept })
  }
}

const zTrade = z.enum(Object.keys(trades) as [Trade])
const zPart = z.enum(partKeys as [Part])
const text = (max: number) => z.string().trim().max(max).nullable()
export const zSite = {
  nr: z.string().trim().min(1).max(36), name: z.string().trim().min(1).max(80), street: text(80), zip: text(10), city: text(60), leasehold: z.boolean(), missing: z.array(zTrade).max(11), permitOn: zDate.nullable(),
  estimate: zCents.min(0), openTax: zCents.min(0), costBefore: zCents.min(0), escrow: z.string().regex(/^\d{4,9}$/, 'Kontonummer').nullable(), note: text(2000),
}
export const zUnit = {
  siteId: zId, nr: z.string().trim().min(1).max(20), name: z.string().trim().min(1).max(80), share: z.number().positive().max(1e6), price: zCents.min(0), partnerId: zId.nullable(), consumer: z.boolean(), contractOn: zDate.nullable(),
  notaryOn: zDate.nullable(), noticeOn: zDate.nullable(), releaseOn: zDate.nullable(), guaranteed: z.boolean(), security: z.enum(['kept', 'guarantee']), planned: z.enum(['exempt', 'option']), sale: z.enum(['exempt', 'option']),
  handoverOn: zDate.nullable(), registeredOn: zDate.nullable(),
}
type SiteInput = z.output<z.ZodObject<typeof zSite>>
type UnitInput = z.output<z.ZodObject<typeof zUnit>>

export function saveSite(db: Db, c: Client, i: SiteInput, id?: number): number {
  const before = id ? getSite(db, c.id, id) : null
  if (db.value('SELECT id FROM devSites WHERE clientId = ? AND nr = ? AND id <> ?', [c.id, i.nr, id ?? 0])) throw new AppError(`Das Bauvorhaben ${i.nr} gibt es schon.`, 'nr')
  if (i.escrow && !getChart(db, c).get(i.escrow)?.bank) throw new AppError('Das Sonderkonto muss ein Bankkonto sein.', 'escrow')
  if (i.missing.length === Object.keys(trades).length) throw new AppError('Mindestens ein Gewerk muss vorkommen.', 'missing')
  if (before && String(before.missing) !== String(i.missing) && db.value('SELECT s.id FROM devStages s JOIN devUnits u ON u.id = s.unitId WHERE u.siteId = ? AND s.docId IS NOT NULL', [before.id])) throw new AppError('Es gibt schon Rechnungen für Raten. Die Gewerke lassen sich nicht mehr ändern.', 'missing')
  const { name, missing, ...rest } = i
  return db.tx(() => {
    db.run('INSERT INTO costCenters (clientId, dimension, nr, name) VALUES (?, 2, ?, ?) ON CONFLICT (clientId, dimension, nr) DO UPDATE SET name = excluded.name', [c.id, i.nr, name])
    const row = { ...rest, missing: JSON.stringify(missing) }
    const saved = id ?? db.insert('devSites', { clientId: c.id, ...row })
    if (id) db.update('devSites', id, row)
    // Without invoices the plans can follow the trades.
    if (before && String(before.missing) !== String(missing)) for (const u of units(db, c.id, saved)) savePlan(db, c.id, u.id, usualPlan(missing).map((parts) => ({ parts })))
    return saved
  })
}

/** What the final invoice or the correction of input tax was worked out from does not change any more. */
export const finalOf = (db: Db, clientId: number, u: Pick<Unit, 'finalDocId'>) => {
  const doc = u.finalDocId ? getDoc(db, clientId, u.finalDocId) : null
  return doc && doc.status !== 'cancelled' ? doc : null
}
function fixed(db: Db, c: Client, before: Unit, i: UnitInput): void {
  const changed = (keys: (keyof UnitInput & keyof Unit)[]) => keys.some((k) => (typeof i[k] === 'boolean' ? Boolean(before[k]) : before[k]) !== i[k])
  const final = finalOf(db, c.id, before)
  if (final && changed(['price', 'partnerId', 'consumer', 'sale', 'security', 'contractOn', 'handoverOn']))
    throw new AppError(`Mit der Schlussrechnung stehen Käufer, Preis, Umsatzsteuer und Übergabe fest. Bitte zuerst ${final.status === 'draft' ? 'ihren Entwurf löschen' : `die Rechnung ${final.number} stornieren`}.`, 'price')
  if (before.taxEntryId && changed(['price', 'planned', 'sale', 'handoverOn'])) throw new AppError('Die Berichtigung der Vorsteuer (§ 15a UStG) ist gebucht. Bitte sie zuerst im Reiter „Vorsteuer“ zurücknehmen.', 'sale')
}

export function saveUnit(db: Db, c: Client, i: UnitInput, id?: number): number {
  const site = getSite(db, c.id, i.siteId)
  const before = id ? getUnit(db, c.id, id) : null
  if (i.partnerId && getPartner(db, c.id, i.partnerId).kind !== 'customer') throw new AppError('Bitte einen Kunden wählen.', 'partnerId')
  if (db.value('SELECT id FROM devUnits WHERE siteId = ? AND nr = ? AND id <> ?', [i.siteId, i.nr, id ?? 0])) throw new AppError(`Die Einheit ${i.nr} gibt es schon.`, 'nr')
  if (i.contractOn && (!i.partnerId || i.price === 0)) throw new AppError('Zum Kaufvertrag gehören Käufer und Preis.', i.partnerId ? 'price' : 'partnerId')
  if (i.sale === 'option' && i.consumer) throw new AppError('Auf die Steuerbefreiung verzichten können Sie nur beim Verkauf an ein Unternehmen (§ 9 Abs. 1 UStG).', 'sale')
  if (i.handoverOn && !i.contractOn) throw new AppError('Vor der Übergabe steht der Kaufvertrag. Bitte sein Datum eintragen.', 'contractOn')
  if (i.handoverOn && i.handoverOn < i.contractOn!) throw new AppError('Die Übergabe liegt vor dem Kaufvertrag.', 'handoverOn')
  if (before) fixed(db, c, before, i)
  const billedNow = before && db.value('SELECT s.id FROM devStages s JOIN salesDocs d ON d.id = s.docId WHERE s.unitId = ? AND d.status <> ?', [before.id, 'cancelled'])
  if (billedNow && (before.price !== i.price || before.partnerId !== i.partnerId || before.sale !== i.sale || before.security !== i.security || Boolean(before.consumer) !== i.consumer)) throw new AppError('Es gibt schon Rechnungen zu dieser Einheit. Käufer, Preis, Umsatzsteuer und Sicherheit stehen damit fest. Eine spätere Änderung des Preises tragen Sie als Nachtrag ein.', 'price')
  return db.tx(() => {
    const saved = id ?? db.insert('devUnits', { clientId: c.id, ...i })
    if (id) db.update('devUnits', id, i)
    else savePlan(db, c.id, saved, usualPlan(site.missing).map((parts) => ({ parts })))
    return saved
  })
}

export const siteApi = {
  devSites: client('rewe:read', {}, (c) => {
    requirePack(c.db, c.clientId, pack)
    const list = unitSheets(c.db, c.client)
    return sites(c.db, c.clientId).map((s) => ({ ...s, units: list.filter((u) => u.siteId === s.id) }))
  }),
  devSaveSite: client('rewe:write', { id: zId.optional(), ...zSite }, (c, { id, ...i }) => {
    requirePack(c.db, c.clientId, pack)
    const saved = saveSite(c.db, c.client, i, id)
    c.audit('save', 'devSite', saved, i)
    return { id: saved }
  }),
  devRemoveSite: client('rewe:write', { id: zId }, (c, i) => {
    const site = getSite(c.db, c.clientId, i.id)
    if (c.db.value('SELECT s.id FROM devStages s JOIN devUnits u ON u.id = s.unitId WHERE u.siteId = ? AND s.docId IS NOT NULL', [site.id])) throw new AppError('Zu diesem Bauvorhaben gibt es Rechnungen. Es lässt sich nicht löschen.')
    c.db.remove('devSites', site.id)
    c.audit('delete', 'devSite', site.id, { nr: site.nr })
  }),
  /** Days on which parts of the building were finished; they decide which instalments may be asked for. */
  devSaveProgress: client('rewe:write', { id: zId, progress: z.partialRecord(zPart, zDate) }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const site = getSite(c.db, c.clientId, i.id)
    const late = Object.entries(i.progress).find(([, d]) => d > today())
    if (late) throw new AppError(`„${partNames[late[0] as Part]}“ liegt in der Zukunft. Bitte nur eintragen, was fertig ist.`)
    c.db.update('devSites', site.id, { progress: JSON.stringify(i.progress) })
    c.audit('save', 'devProgress', site.id, i.progress)
  }),
  devSaveUnit: client('rewe:write', { id: zId.optional(), ...zUnit }, (c, { id, ...i }) => {
    requirePack(c.db, c.clientId, pack)
    const saved = saveUnit(c.db, c.client, i, id)
    c.audit('save', 'devUnit', saved, i)
    return { id: saved }
  }),
  /** Changes of the price after the contract. The next instalment takes them in. */
  devSaveExtras: client('rewe:write', { unitId: zId, extras: z.array(z.object({ date: zDate, text: z.string().trim().min(1).max(120), amount: zCents })).max(50) }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const unit = getUnit(c.db, c.clientId, i.unitId)
    if (!unit.contractOn) throw new AppError('Vor dem Kaufvertrag ändern Sie den Preis bei der Einheit.', 'contractOn')
    if (finalOf(c.db, c.clientId, unit)) throw new AppError('Es gibt schon eine Schlussrechnung. Der Preis steht damit fest.')
    if (i.extras.some((e) => e.date < unit.contractOn! || e.date > today())) throw new AppError('Ein Nachtrag liegt zwischen dem Kaufvertrag und heute.', 'date')
    if (unit.price + sum(i.extras.map((e) => e.amount)) <= 0) throw new AppError('Mit den Nachträgen bleibt kein Preis übrig.', 'amount')
    c.db.update('devUnits', unit.id, { extras: JSON.stringify(i.extras.toSorted((a, b) => a.date.localeCompare(b.date))) })
    c.audit('save', 'devExtras', unit.id, i.extras)
  }),
  devRemoveUnit: client('rewe:write', { id: zId }, (c, i) => {
    const unit = getUnit(c.db, c.clientId, i.id)
    if (unit.finalDocId || c.db.value('SELECT id FROM devStages WHERE unitId = ? AND docId IS NOT NULL', [unit.id])) throw new AppError('Zu dieser Einheit gibt es Rechnungen. Sie lässt sich nicht löschen.')
    c.db.remove('devUnits', unit.id)
    c.audit('delete', 'devUnit', unit.id, { nr: unit.nr })
  }),
  devSavePlan: client('rewe:write', { unitId: zId, stages: z.array(z.object({ id: zId.optional(), parts: z.array(zPart).max(13) })).max(13) }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const unit = getUnit(c.db, c.clientId, i.unitId)
    if (finalOf(c.db, c.clientId, unit)) throw new AppError('Die Schlussrechnung enthält schon den ganzen Preis.')
    const problem = planProblem(i.stages.map((s) => s.parts), getSite(c.db, c.clientId, unit.siteId).missing, unit.contractOn ?? today())
    if (problem) throw new AppError(problem, 'stages')
    c.db.tx(() => savePlan(c.db, c.clientId, unit.id, i.stages))
    c.audit('save', 'devPlan', unit.id, i.stages)
  }),
}
