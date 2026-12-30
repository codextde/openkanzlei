import { ownBooks } from '../../../core/assets/ownValuation.ts'
import { z } from 'zod'
import { smeSpecialMaximum } from '../../../core/assets/depreciation.ts'
import { endOfMonth } from '../../../core/dates.ts'
import { type Cents, sum } from '../../../core/money.ts'
import { AppError, client, type RouteCtx, zCents, zDate, zId } from '../../module.ts'
import { fiscalYear, saveClientSetting } from '../clients/index.ts'
import { requireLink, sightSql } from '../documents/access.ts'
import { saveDocument } from '../files/service.ts'
import { getChart } from '../ledger/chart.ts'
import { bookedAmounts, bookedKey } from './due.ts'
import { underConstruction } from './accounts.ts'
import { compareMethods } from './compare.ts'
import { viewEntries } from './entries.ts'
import { revaluations } from './ifrs.ts'
import { afaSource, isDigital, lifeByNumber, searchLives } from './lives.ts'
import { ownLives } from './lifeTables.ts'
import { removeAsset, saveAsset, trackOptions, typeForAccount } from './register.ts'
import { type AssetSettings, assetSettings, calendarOf, clientBooks, getAsset, loadAssets, nextNumber, plansOf } from './store.ts'
import { type Asset, type AssetBook, bookNames, mainBook, zAsset, zBook } from './types.ts'
import { accountAt, flowBetween, fullCost, methodOf, planOf, planYears, trackOf, valueAt, valueBefore, valueOut } from './valuation.ts'

export interface AssetLine {
  id: number
  number: string
  name: string
  account: string
  accountName: string
  type: Asset['type']
  state: Asset['state']
  acquired: string
  method: string
  /** Useful life in months, null for plans without one. */
  months: number | null
  cost: Cents
  opening: Cents
  depreciation: Cents
  value: Cents
  cost1: string | null
  location: string | null
  serial: string | null
  supplier: string | null
  insured: Cents | null
  disposalDate: string | null
  documentId: number | null
  pictureId: number | null
}

const zOwn = z.object({ name: z.string().trim().min(2, 'Der Name der Bewertung fehlt').max(30), method: z.enum(['main', 'linear', 'declining']), rate: z.number().int().min(1).max(10_000).nullable(), life: z.enum(['main', 'years', 'percent']), value: z.number().positive().max(1000).nullable() })
export const registerApi = {
  list: client('rewe:read', { fiscalYearId: zId, book: zBook.optional(), to: zDate.optional() }, (c, i): AssetLine[] => {
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    const book = i.book ?? mainBook(c.client)
    const to = i.to ? endOfMonth(i.to) : fy.end
    const chart = getChart(c.db, c.client)
    const options = trackOptions(c.db, c.client)
    return loadAssets(c.db, c.clientId).filter((a) => a.acquired <= fy.end).map((a) => {
      const t = trackOf(a, book, options)
      const { method } = planOf(a, book).plan
      const flow = flowBetween(t, fy.start, to)
      const value = valueAt(t, to)
      const account = accountAt(a, to, true)
      return {
        id: a.id, number: a.number, name: a.name, account, accountName: chart.get(account)?.name ?? '', type: a.type, state: a.disposalDate && a.disposalDate > to ? 'active' : a.state, acquired: a.acquired,
        method: methodOf(a, book), months: method.kind === 'linear' || method.kind === 'declining' ? method.months : null,
        cost: sum(t.moves.filter((m) => m.date <= to).map((m) => m.amount)), opening: valueBefore(t, fy.start),
        depreciation: t.gone && t.gone < fy.start ? 0 : flow.plan + flow.special + flow.down - flow.up, value,
        cost1: a.cost1, location: a.location, serial: a.serial, supplier: a.supplier, insured: a.insured, disposalDate: a.disposalDate, documentId: a.documentId, pictureId: a.pictureId,
      }
    })
  }),
  /** Accounts of fixed assets with what they hold. */
  accounts: client('rewe:read', {}, (c) => {
    const chart = getChart(c.db, c.client)
    return chart.all().filter((a) => a.asset).map((a) => ({ nr: a.nr, name: a.name, type: typeForAccount(chart, a.nr), construction: underConstruction(chart, a.nr) }))
  }),
  asset: client('rewe:read', { id: zId, fiscalYearId: zId }, (c, i) => {
    const asset = getAsset(c.db, c.clientId, i.id)
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    const chart = getChart(c.db, c.client)
    const options = trackOptions(c.db, c.client)
    const thisYear = options.calendar.at(fy.start).year
    const booked = bookedAmounts(c.db, c.clientId, fy.id)
    const books = (Object.keys(bookNames) as AssetBook[]).filter((b) => (b === 'calc' ? asset.plans.calc : clientBooks(c.client).includes(b) || (b === 'ifrs' && asset.plans.ifrs))).map((book) => {
      const t = trackOf(asset, book, options)
      const { plan, own } = planOf(asset, book)
      // Reserves and fair values touch one book only: it goes its own way even with the plan of the main book
      const apart = asset.events.some((e) => e.data.books?.includes(book) && !e.data.books.includes(mainBook(c.client)))
      return { book, own: own === book || apart, plan, years: planYears(t, thisYear), value: valueAt(t, fy.end), out: asset.disposalDate ? valueOut(t) : null, warnings: t.warnings }
    })
    const main = trackOf(asset, mainBook(c.client), options)
    const { parts, ...rest } = asset
    const sources = c.db.all<{ entryId: number; amount: number }>('SELECT entryId, amount FROM assetSources WHERE clientId = ? AND assetId = ? ORDER BY id', [c.clientId, asset.id])
    const files = c.db.all<{ id: number; name: string; mime: string; createdAt: string }>(`SELECT d.id, d.name, d.mime, d.createdAt FROM documents d WHERE ${sightSql(c)} AND d.deletedAt IS NULL AND (d.id IN (SELECT documentId FROM assetFiles WHERE assetId = $id) OR d.id = $doc) ORDER BY d.id`, { clientId: c.clientId, id: asset.id, doc: asset.documentId })
    return {
      asset: rest,
      accountName: chart.get(asset.account)?.name ?? '',
      life: lifeByNumber(asset.afaNo, ownLives(c.db, c.clientId)),
      cost: sum(main.moves.map((m) => m.amount)),
      books,
      /** Revaluation model of IFRS: what each fair value did to equity and to profit or loss. */
      revaluations: asset.plans.ifrs?.model ? revaluations(asset, options) : [],
      booked: (['plan', 'special', 'reduction', 'down'] as const).reduce((n, k) => n + (booked.get(bookedKey('asset', asset.id, k, 'all')) ?? 0), 0) - (booked.get(bookedKey('asset', asset.id, 'up', 'all')) ?? 0),
      events: asset.events.map((e) => ({ ...e, entries: viewEntries(c.db, c.client, e.entryIds) })),
      sources: viewEntries(c.db, c.client, [...new Set(sources.map((s) => s.entryId))]),
      parts: parts.map((p) => ({ id: p.id, number: p.number, name: p.name, disposalDate: p.disposalDate })),
      parent: asset.parentId ? c.db.one<{ id: number; number: string; name: string }>('SELECT id, number, name FROM assets WHERE id = ? AND clientId = ?', [asset.parentId, c.clientId]) : null,
      files,
      net: asset.disposalDate ? (asset.events.findLast((e) => e.type === 'disposal')?.data.net ?? 0) : null,
    }
  }),
  save: client('rewe:write', { id: zId.optional(), asset: zAsset }, (c, i) => {
    const before = i.id ? getAsset(c.db, c.clientId, i.id) : null
    requireLink(c, c.clientId, i.asset.documentId, before?.documentId)
    requireLink(c, c.clientId, i.asset.pictureId, before?.pictureId)
    const id = saveAsset(c.db, c.clientId, i.asset, { id: i.id, userId: c.user.id })
    c.audit(i.id ? 'update' : 'create', 'asset', id, i.asset)
    return { id }
  }),
  /** Plan by year while the form is filled in, per book. */
  previewPlan: client('rewe:read', { asset: zAsset }, (c, i) => {
    const settings = assetSettings(c.client)
    const draft: Asset = { ...i.asset, ...plansOf(settings, i.asset.type, i.asset.plans), id: 0, clientId: c.clientId, state: 'active', costSplit: [], lastSeen: null, parentId: null, splitDate: null, disposalDate: null, disposalKind: null, proceeds: null, disposalMonth: null, events: [], parts: [] }
    return (Object.keys(bookNames) as AssetBook[]).filter((b) => b === mainBook(c.client) || draft.plans[b] || draft.defaults[b]).map((book) => {
      try {
        const t = trackOf(draft, book, trackOptions(c.db, c.client))
        return { book, years: planYears(t, t.calendar.at(i.asset.acquired).year), problem: null }
      } catch (error) {
        if (error instanceof AppError) return { book, years: [], problem: error.message.replace(/^Anlage [^:]*: /, '') }
        throw error
      }
    })
  }),
  remove: client('rewe:write', { id: zId }, (c, i) => {
    const asset = removeAsset(c.db, c.clientId, i.id)
    c.audit('delete', 'asset', i.id, { number: asset.number, name: asset.name, cost: asset.cost })
    return true
  }),
  /** Same change for many assets. */
  bulk: client('rewe:write', { ids: z.array(zId).min(1).max(5000), change: z.object({ location: z.string().trim().max(80), supplier: z.string().trim().max(120), condition: z.string().trim().max(40), cost1: z.string().trim().max(36), insuredFactor: z.number().positive().max(10) }).partial() }, (c, i) => {
    const wanted = new Set(i.ids)
    const list = loadAssets(c.db, c.clientId).filter((a) => wanted.has(a.id))
    if (list.length !== wanted.size) throw new AppError('Eine der Anlagen gibt es nicht.')
    const { insuredFactor, ...fields } = i.change
    if (!insuredFactor && !Object.keys(fields).length) throw new AppError('Es ändert sich nichts.')
    for (const a of list) c.db.update('assets', a.id, { ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v || null])), ...(insuredFactor ? { insured: Math.round((a.insured ?? fullCost(a)) * insuredFactor) } : {}) })
    c.audit('bulk', 'asset', null, { ids: i.ids, change: i.change })
    return { count: list.length }
  }),
  nextNumber: client('rewe:read', {}, (c) => nextNumber(c.db, c.client)),
  /** Useful life by the client's own and the official table; understands everyday words. */
  lives: client('rewe:read', { query: z.string().max(120) }, (c, i) => ({ items: searchLives(i.query, ownLives(c.db, c.clientId)), source: afaSource })),
  /** What tax law allows for a purchase and what each choice saves. */
  compare: client('rewe:read', { name: z.string().max(120).default(''), acquired: zDate, cost: zCents.positive(), months: z.number().int().min(1).max(1200), movable: z.boolean().default(true), independent: z.boolean().default(true), electricCar: z.boolean().default(false), small: z.boolean().default(true), digital: z.boolean().optional(), taxRate: z.number().min(0).max(60).default(30), interest: z.number().min(0).max(20).default(4) }, (c, i) => ({
    choices: compareMethods({ ...i, calendar: calendarOf(c.db, c.clientId), digital: i.digital ?? isDigital(i.name, searchLives(i.name)[0] ?? null) }),
    specialMaximum: smeSpecialMaximum(i.acquired),
  })),
  settings: client('rewe:read', {}, (c) => assetSettings(c.client)),
  saveSettings: client('rewe:write', { lowValueGone: z.boolean(), firstNumber: z.number().int().min(1).max(99_999_999), ifrs: z.boolean().default(false), ifrsTaxRate: z.number().min(0).max(60).default(30), own: z.partialRecord(z.enum(ownBooks), zOwn).default({}) }, (c, i) => {
    for (const [book, v] of Object.entries(i.own)) {
      if (v.life !== 'main' && !v.value) throw new AppError(`Zu „${v.name}“ fehlt die Nutzungsdauer.`, 'own')
      if (v.method === 'declining' && !v.rate) throw new AppError(`Zu „${v.name}“ fehlt der Satz.`, 'own')
      if (Object.entries(i.own).some(([other, o]) => other !== book && o.name.toLowerCase() === v.name.toLowerCase()) || Object.values(bookNames).some((n) => n.toLowerCase() === v.name.toLowerCase())) throw new AppError(`Den Namen „${v.name}“ gibt es schon.`, 'own')
    }
    // Without the valuation its plans have no meaning any more.
    for (const book of ownBooks) if (!i.own[book]) c.db.run('UPDATE assets SET plans = json_remove(plans, $path) WHERE clientId = $client', { path: `$.${book}`, client: c.clientId })
    saveClientSetting(c.db, c.clientId, 'assets', i satisfies AssetSettings)
    c.audit('setting', 'client', c.clientId, { assets: i })
    return true
  }),
  removeFile: client('rewe:write', { id: zId, documentId: zId }, (c, i) => {
    const asset = getAsset(c.db, c.clientId, i.id)
    c.db.run('DELETE FROM assetFiles WHERE assetId = ? AND clientId = ? AND documentId = ?', [asset.id, c.clientId, i.documentId])
    c.db.run('UPDATE assets SET documentId = CASE WHEN documentId = $doc THEN NULL ELSE documentId END, pictureId = CASE WHEN pictureId = $doc THEN NULL ELSE pictureId END WHERE id = $id AND clientId = $client', { doc: i.documentId, id: asset.id, client: c.clientId })
    c.audit('detach', 'asset', asset.id, { documentId: i.documentId })
    return true
  }),
}

const allowedFiles = /^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/
/** Invoices, manuals and one picture of an asset. */
export async function uploadFiles(c: RouteCtx): Promise<Response> {
  const owner = c.requireClient(Number(c.params.clientId), 'rewe:write')
  const asset = getAsset(c.db, owner.id, Number(c.params.id))
  const form = await c.req.formData()
  const files = form.getAll('file').filter((f): f is File => f instanceof File)
  if (!files.length) throw new AppError('Es kam keine Datei an.')
  const picture = form.get('picture') === '1'
  const contents = await Promise.all(files.map(async (f) => ({ name: f.name, mime: f.type, bytes: new Uint8Array(await f.arrayBuffer()) })))
  const wrong = contents.find((f) => !allowedFiles.test(f.mime) || (picture && f.mime === 'application/pdf'))
  if (wrong) throw new AppError(picture ? 'Bitte ein Bild wählen (JPEG, PNG oder WebP).' : `${wrong.name}: Möglich sind PDF und Bilder.`)
  const ids = c.db.tx(() => contents.map((f) => {
    const id = saveDocument(c.db, { clientId: owner.id, ...f, kind: picture ? 'other' : 'contract', status: 'filed', folder: 'Anlagen', title: `${asset.number} ${asset.name}`, userId: c.user.id })
    if (picture) c.db.update('assets', asset.id, { pictureId: id })
    else c.db.insert('assetFiles', { assetId: asset.id, documentId: id, clientId: owner.id })
    return id
  }))
  c.audit('attach', 'asset', asset.id, { documents: ids })
  return Response.json({ ids })
}
