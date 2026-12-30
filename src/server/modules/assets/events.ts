import { endOfMonth, formatDate } from '../../../core/dates.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { type Cents, formatEuro, splitGross } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, corporations } from '../../module.ts'
import { type FiscalYear, fiscalYearAt, fiscalYears } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { getEntry, post } from '../ledger/service.ts'
import { disposalAccounts, familyOf, standardAccount, underConstruction } from './accounts.ts'
import { bookedAmounts, bookedKey, depreciationDue, entriesFor, rememberBookings } from './due.ts'
import { dropEntries } from './entries.ts'
import { checkDay, checkPlans, trackOptions, typeForAccount } from './register.ts'
import { joinPart, splitAsset } from './split.ts'
import { addEvent, getAsset } from './store.ts'
import { type Asset, type AssetBook, disposalKinds, type DisposalKind, mainBook, type Place, type Plans } from './types.ts'
import { costAt, planOf, trackOf, valueAt, valueBefore, valueOut } from './valuation.ts'

export interface Scope {
  db: Db
  client: Client
  userId: number | null
}
export interface EventResult {
  assetId: number
  eventId: number
  entryIds: number[]
  /** Disposals: book value and result by commercial (or, without a balance sheet, tax) law. */
  bookValue?: Cents
  gain?: Cents
}

export const openYear = (s: Scope, date: string): FiscalYear => {
  const fy = fiscalYearAt(s.db, s.client.id, date)
  if (!fy) throw new AppError(`Für den ${formatDate(date)} ist kein Wirtschaftsjahr angelegt.`, 'date')
  if (fy.status === 'closed') throw new AppError(`Das Wirtschaftsjahr ${fy.name} ist abgeschlossen.`, 'date')
  return fy
}
/** The book value in the ledger is right only when the years before are booked. */
function checkYearsBefore(s: Scope, asset: Asset, fy: FiscalYear): void {
  for (const y of fiscalYears(s.db, s.client.id).filter((x) => x.end < fy.start && x.status === 'open'))
    if (depreciationDue(s.db, s.client.id, y.id).some((d) => d.source === 'asset' && d.refId === asset.id && d.book !== 'calc')) throw new AppError(`Für ${y.name} ist die Abschreibung dieser Anlage noch nicht gebucht. Bitte zuerst den Lauf für ${y.name} buchen.`)
}
const booksOf = (client: Client): AssetBook[] => (mainBook(client) === 'hgb' ? ['hgb', 'tax'] : ['tax'])

/** Entries for a commercial amount and, where tax law differs, the difference in the tax book. */
function bothBooks(amounts: Cents[], line: Omit<EntryInput, 'amount' | 'side' | 'book'>): EntryInput[] {
  const [base, tax] = amounts as [Cents, Cents | undefined]
  const entries: EntryInput[] = base ? [{ ...line, amount: Math.abs(base), side: base > 0 ? 'S' : 'H' }] : []
  const difference = tax === undefined ? 0 : tax - base
  if (difference) entries.push({ ...line, amount: Math.abs(difference), side: difference > 0 ? 'S' : 'H', book: 'tax' })
  return entries
}

/** Depreciation of this asset up to the day, so that the book value in the ledger is the one of the plan. */
function bookOwnDue(s: Scope, asset: Asset, fy: FiscalYear, date: string, eventId: number, kinds?: string[]): number[] {
  const items = depreciationDue(s.db, s.client.id, fy.id, { to: date }).filter((d) => ((d.source === 'asset' && d.refId === asset.id) || (d.source === 'grant' && d.number === asset.number)) && (!kinds || kinds.includes(d.kind)))
  if (!items.length) return []
  const drafts = entriesFor(items, date, { perAsset: true, phase: 'run', origin: `asset:event:${eventId}` })
  const ids = post(s.db, s.client.id, drafts.map((d) => d.entry), { origin: 'assets', userId: s.userId })
  rememberBookings(s.db, s.client.id, fy.id, drafts, ids, { eventId })
  return ids
}
const setEntries = (db: Db, eventId: number, ids: number[]) => void db.update('assetEvents', eventId, { entryIds: JSON.stringify(ids) })

export interface DisposalInput {
  date: string
  kind: DisposalKind
  /** Cost of the part that leaves; the whole asset when missing. */
  part?: Cents | null
  partName?: string | null
  /** Gross price, insurance payment, or value of a withdrawal. */
  proceeds?: Cents
  vat?: 'vat' | 'free' | 'export' | 'eu'
  /** Debtor, bank or other account that gets the money. Missing: the proceeds are booked elsewhere. */
  contra?: string | null
  vatId?: string | null
  document?: string | null
  disposalMonth?: 'completed' | 'full'
  note?: string | null
}

export function disposeAsset(s: Scope, id: number, i: DisposalInput): EventResult {
  const { db, client } = s
  let asset = getAsset(db, client.id, id)
  checkDay(asset, i.date)
  const fy = openYear(s, i.date)
  checkYearsBefore(s, asset, fy)
  if (i.kind === 'withdrawal' && corporations.includes(client.legalForm)) throw new AppError('Eine Kapitalgesellschaft hat kein Privatvermögen. Geht die Anlage an einen Gesellschafter, ist das ein Verkauf zum üblichen Preis.', 'kind')
  if (i.part) asset = splitAsset(db, client, asset, { date: i.date, cost: i.part, name: i.partName?.trim() || `${asset.name} (Teil)` }, s.userId)

  db.update('assets', asset.id, { state: 'disposed', disposalDate: i.date, disposalKind: i.kind, proceeds: i.proceeds ?? 0, disposalMonth: i.disposalMonth ?? 'completed' })
  const eventId = addEvent(db, client.id, asset.id, { type: 'disposal', date: i.date, amount: i.proceeds ?? 0, note: i.note ?? disposalKinds[i.kind] }, s.userId)
  const gone = getAsset(db, client.id, asset.id)
  const entryIds = bookOwnDue(s, gone, fy, i.date, eventId)

  const chart = getChart(db, client)
  // A pool goes on as if the asset were still there (§ 6 Abs. 2a Satz 3 EStG)
  const pooled = gone.plans[mainBook(client)]?.method.kind === 'pool'
  const values = booksOf(client).map((book) => (pooled ? 0 : valueOut(trackOf(gone, book, trackOptions(db, client)))))
  const bookValue = values[0]!
  const proceeds = i.proceeds ?? 0
  // Shares, securities and loans are exempt (§ 4 Nr. 8 UStG)
  const taxed = client.vatMethod !== 'none' && familyOf(chart, gone.account) !== 'financial' && (i.kind === 'sale' || i.kind === 'withdrawal') && (i.vat ?? 'vat') === 'vat'
  const net = taxed ? splitGross(proceeds, 19).net : proceeds
  const gain = net - bookValue
  db.update('assetEvents', eventId, { data: JSON.stringify({ net }) })
  const accounts = disposalAccounts(chart, gone.account, gain >= 0, taxed ? 'vat' : i.vat === 'vat' || !i.vat ? 'free' : i.vat)
  const line = { date: i.date, taxKey: null, doc1: i.document ?? null, cost1: gone.cost1, cost2: gone.cost2, origin: `asset:event:${eventId}` }
  const entries = bothBooks(values, { ...line, account: i.kind === 'scrap' || (i.kind === 'loss' && !proceeds) ? disposalAccounts(chart, gone.account, false, 'free').out : accounts.out, contra: gone.account, text: `Abgang ${gone.number} ${gone.name}`.slice(0, 60) })
  if (proceeds && i.contra) {
    const income = i.kind === 'loss' ? standardAccount(chart, 'insurance') : i.kind === 'withdrawal' ? standardAccount(chart, taxed ? 'withdrawal' : 'withdrawalFree') : accounts.sale
    entries.push({ ...line, amount: proceeds, side: 'S', account: i.contra, contra: income, vatId: i.vatId ?? null, text: `${disposalKinds[i.kind]} ${gone.name}`.slice(0, 60) })
  }
  entryIds.push(...post(db, client.id, entries, { origin: 'assets', batchName: 'Anlagenabgänge', userId: s.userId }))
  setEntries(db, eventId, entryIds)
  return { assetId: asset.id, eventId, entryIds, bookValue, gain }
}

/** Book value in the ledger right now: cost less what is booked, by book. */
function ledgerValues(s: Scope, asset: Asset, fy: FiscalYear, date: string): Cents[] {
  const booked = bookedAmounts(s.db, s.client.id, fy.id)
  const sums = (book: 'all' | 'tax') => (['plan', 'special', 'down', 'reduction', 'up'] as const).reduce((n, kind) => n + (kind === 'up' ? -1 : 1) * (booked.get(bookedKey('asset', asset.id, kind, book)) ?? 0), 0)
  return booksOf(s.client).map((book) => {
    const t = trackOf(asset, book, trackOptions(s.db, s.client))
    const added = t.moves.filter((m) => !m.reduction && m.date >= fy.start && m.date <= date).reduce((n, m) => n + m.amount, 0)
    return valueBefore(t, fy.start) + added - sums('all') - (book === 'tax' && mainBook(s.client) === 'hgb' ? sums('tax') : 0)
  })
}

export function transferAsset(s: Scope, id: number, i: { date: string; account?: string; place?: Place; note?: string | null }): EventResult {
  const { db, client } = s
  const asset = getAsset(db, client.id, id)
  checkDay(asset, i.date)
  const chart = getChart(db, client)
  const result: EventResult = { assetId: id, eventId: 0, entryIds: [] }
  const before: Place = { cost1: asset.cost1, cost2: asset.cost2, location: asset.location }
  const after: Place = { ...before, ...i.place }
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    result.eventId = addEvent(db, client.id, id, { type: 'place', date: i.date, data: { before, after }, note: i.note ?? null }, s.userId)
    db.update('assets', id, { cost1: after.cost1, cost2: after.cost2, location: after.location })
  }
  const account = i.account && chart.get(i.account)
  if (account && account.nr !== asset.account) {
    if (!account.asset) throw new AppError(`Konto ${account.nr} ist kein Konto des Anlagevermögens.`, 'account')
    if (underConstruction(chart, asset.account)) throw new AppError('Anlagen im Bau werden mit „Fertigstellen“ umgebucht.', 'account')
    if (underConstruction(chart, account.nr)) throw new AppError('Eine fertige Anlage gehört nicht zu den Anlagen im Bau.', 'account')
    const fy = openYear(s, i.date)
    checkYearsBefore(s, asset, fy)
    result.eventId = addEvent(db, client.id, id, { type: 'transfer', date: i.date, data: { from: asset.account, to: account.nr }, note: i.note ?? null }, s.userId)
    result.entryIds = post(db, client.id, bothBooks(ledgerValues(s, asset, fy, i.date), { date: i.date, account: account.nr, contra: asset.account, taxKey: null, text: `Umbuchung ${asset.number} ${asset.name}`.slice(0, 60), cost1: asset.cost1, origin: `asset:event:${result.eventId}` }), { origin: 'assets', batchName: 'Anlagenumbuchungen', userId: s.userId })
    setEntries(db, result.eventId, result.entryIds)
    db.update('assets', id, { account: account.nr })
  }
  if (!result.eventId) throw new AppError('Es ändert sich nichts.')
  return result
}

/** An asset under construction is finished: its cost moves to the final account and depreciation starts. */
export function completeAsset(s: Scope, id: number, i: { date: string; account: string; plans: Plans; name?: string; afaNo?: string | null }): EventResult {
  const { db, client } = s
  const asset = getAsset(db, client.id, id)
  if (asset.state !== 'construction') throw new AppError('Diese Anlage ist nicht im Bau.')
  checkDay(asset, i.date)
  openYear(s, i.date)
  const chart = getChart(db, client)
  const account = chart.get(i.account)
  if (!account?.asset || underConstruction(chart, account.nr)) throw new AppError('Bitte das endgültige Konto des Anlagevermögens wählen.', 'account')
  const amount = costAt(trackOf(asset, mainBook(client), trackOptions(db, client)), i.date)
  if (amount <= 0) throw new AppError('Bis zu diesem Tag sind keine Kosten erfasst.', 'date')
  const eventId = addEvent(db, client.id, id, { type: 'complete', date: i.date, amount, data: { from: asset.account, to: account.nr } }, s.userId)
  db.update('assets', id, { state: 'active', account: account.nr, plans: JSON.stringify(i.plans), type: typeForAccount(chart, account.nr), ...(i.name ? { name: i.name } : {}), ...(i.afaNo ? { afaNo: i.afaNo } : {}) })
  checkPlans(db, client, getAsset(db, client.id, id))
  const entryIds = post(db, client.id, [{ date: i.date, amount, side: 'S', account: account.nr, contra: asset.account, taxKey: null, text: `Fertigstellung ${asset.number} ${asset.name}`.slice(0, 60), cost1: asset.cost1, origin: `asset:event:${eventId}` }], { origin: 'assets', batchName: 'Anlagenumbuchungen', userId: s.userId })
  setEntries(db, eventId, entryIds)
  return { assetId: id, eventId, entryIds }
}

/** Lower value at the end of the year, or its recovery (§ 253 Abs. 3, 5 HGB, § 6 Abs. 1 Nr. 1 EStG). */
export function valueAsset(s: Scope, id: number, i: { date: string; value: Cents; books?: AssetBook[]; note: string }): EventResult {
  const { db, client } = s
  const asset = getAsset(db, client.id, id)
  const fy = openYear(s, i.date)
  const date = fy.end
  checkDay(asset, date)
  const track = (a: Asset) => (i.books ?? booksOf(client)).map((b) => trackOf(a, b, trackOptions(db, client)))
  // A fair value is no limit up or down, a recoverable amount is (IAS 16.31, 36.117)
  const free = i.books?.includes('ifrs') && asset.plans.ifrs?.model === 'revaluation'
  if (i.books?.includes('ifrs') && i.books.length > 1) throw new AppError('Ein Wert nach IFRS wird für sich erfasst.', 'books')
  const before = track(asset).map((t) => valueAt(t, date))
  if (before.every((v) => v === i.value)) throw new AppError('Der Wert entspricht schon dem Buchwert.', 'value')
  const eventId = addEvent(db, client.id, id, { type: 'value', date, data: { value: i.value, ...(i.books ? { books: i.books } : {}), ...(free ? { free } : {}) }, note: i.note }, s.userId)
  const now = getAsset(db, client.id, id)
  if (track(now).every((t, n) => valueAt(t, date) === before[n])) throw new AppError(`Eine Zuschreibung geht nur nach einer außerplanmäßigen Abschreibung und höchstens bis zum fortgeführten Wert. Buchwert zum ${formatDate(date)}: ${formatEuro(before[0]!)}.`, 'value')
  const entryIds = bookOwnDue(s, now, fy, date, eventId, ['down', 'up'])
  setEntries(db, eventId, entryIds)
  return { assetId: id, eventId, entryIds }
}

/** New estimate of the remaining life, from the start of the fiscal year on. */
export function lifeAsset(s: Scope, id: number, i: { date: string; monthsLeft: number; books?: AssetBook[]; component?: string; note: string }): EventResult {
  const { db, client } = s
  const asset = getAsset(db, client.id, id)
  checkDay(asset, i.date)
  openYear(s, i.date)
  const { plan } = planOf(asset, i.books?.[0] ?? mainBook(client))
  if (i.component && !plan.components?.some((c) => c.name === i.component)) throw new AppError('Diese Komponente gibt es nicht.', 'component')
  if (!i.component && plan.method.kind !== 'linear' && plan.method.kind !== 'declining') throw new AppError('Eine neue Nutzungsdauer gibt es nur bei linearer oder degressiver Abschreibung.')
  const eventId = addEvent(db, client.id, id, { type: 'life', date: i.date, data: { monthsLeft: i.monthsLeft, ...(i.books ? { books: i.books } : {}), ...(i.component ? { component: i.component } : {}) }, note: i.note }, s.userId)
  checkPlans(db, client, getAsset(db, client.id, id))
  return { assetId: id, eventId, entryIds: [] }
}

/** Later cost or a credit note without an entry of its own; captured postings come from the ledger instead. */
export function addCost(s: Scope, id: number, i: { date: string; amount: Cents; contra?: string | null; monthsLeft?: number | null; note?: string | null }): EventResult {
  const { db, client } = s
  const asset = getAsset(db, client.id, id)
  checkDay(asset, i.date)
  openYear(s, i.date)
  const cost = costAt(trackOf(asset, mainBook(client), trackOptions(db, client)), i.date)
  if (cost + i.amount < 0) throw new AppError('Die Minderung ist höher als die Anschaffungskosten.', 'amount')
  const eventId = addEvent(db, client.id, id, { type: 'cost', date: i.date, amount: i.amount, note: i.note ?? null }, s.userId)
  if (i.monthsLeft) addEvent(db, client.id, id, { type: 'life', date: i.date, data: { monthsLeft: i.monthsLeft }, note: 'mit nachträglichen Anschaffungskosten' }, s.userId)
  checkPlans(db, client, getAsset(db, client.id, id))
  const entryIds = i.contra ? post(db, client.id, [{ date: i.date, amount: Math.abs(i.amount), side: i.amount > 0 ? 'S' : 'H', account: asset.account, contra: i.contra, taxKey: null, text: `${i.note || 'Nachträgliche Kosten'} ${asset.name}`.slice(0, 60), cost1: asset.cost1, origin: `asset:event:${eventId}` }], { origin: 'assets', batchName: 'Anlagenumbuchungen', userId: s.userId }) : []
  setEntries(db, eventId, entryIds)
  return { assetId: id, eventId, entryIds }
}

/** Takes the last event of an asset back, with its entries while they are not locked. */
export function undoEvent(s: Scope, eventId: number): void {
  const { db, client } = s
  const row = db.one<{ assetId: number }>('SELECT assetId FROM assetEvents WHERE id = ? AND clientId = ?', [eventId, client.id])
  if (!row) throw new AppError('Diesen Vorgang gibt es nicht.')
  const asset = getAsset(db, client.id, row.assetId)
  const event = asset.events.find((e) => e.id === eventId)!
  if (event.type === 'split') return undoEvent(s, getAsset(db, client.id, event.data.childId!).events.findLast((e) => e.type === 'disposal')!.id)
  if (event.data.copyOf) throw new AppError('Dieser Vorgang gehört zur ganzen Anlage. Bitte dort zurücknehmen.')
  if (event.data.reserveId) throw new AppError('Diese Minderung kommt aus einer Rücklage. Bitte unter „Rücklagen“ zurücknehmen.')
  if (event.type === 'disposal' && db.value('SELECT 1 FROM assetReserves WHERE assetId = ? LIMIT 1', [asset.id])) throw new AppError('Aus diesem Abgang ist eine Rücklage gebildet. Bitte zuerst dort löschen.')
  const latest = asset.events.reduce((a, b) => (b.id > a.id ? b : a))
  if (latest.id !== eventId) throw new AppError('Danach gab es weitere Vorgänge. Bitte zuerst den letzten zurücknehmen.')
  if (event.entryIds.some((id) => db.value('SELECT id FROM entries WHERE id = ?', [id]) && getEntry(db, client.id, id).journalNo !== null)) throw new AppError('Die Buchungen sind festgeschrieben. Eine Korrektur geht nur noch mit Stornobuchungen im Journal.')
  if (event.type === 'disposal' && asset.parentId && depreciatedAfter(db, client.id, asset, event.date)) throw new AppError('Nach dem Teilabgang ist schon Abschreibung gebucht. Bitte zuerst diese Läufe zurücknehmen.')
  if (asset.parentId && event.type === 'disposal' && getAsset(db, client.id, asset.parentId).events.reduce((a, b) => (b.id > a.id ? b : a)).data.childId !== asset.id) throw new AppError('Die übrige Anlage hat danach weitere Vorgänge. Bitte zuerst dort zurücknehmen.')
  dropEntries(db, client.id, event.entryIds, s.userId)
  db.run('DELETE FROM assetSources WHERE clientId = ? AND eventId = ?', [client.id, eventId])
  db.run('DELETE FROM assetEvents WHERE id = ? AND clientId = ?', [eventId, client.id])
  if (event.type === 'disposal') {
    if (asset.parentId) return joinPart(db, client.id, getAsset(db, client.id, asset.id))
    const building = underConstruction(getChart(db, client), asset.account)
    db.run('UPDATE assets SET state = ?, disposalDate = NULL, disposalKind = NULL, proceeds = NULL, disposalMonth = NULL WHERE id = ? AND clientId = ?', [building ? 'construction' : 'active', asset.id, client.id])
  }
  if (event.type === 'transfer') db.update('assets', asset.id, { account: event.data.from })
  if (event.type === 'complete') db.update('assets', asset.id, { account: event.data.from, state: 'construction', plans: JSON.stringify({ [mainBook(client)]: { method: { kind: 'none' } } }) })
  if (event.type === 'place') db.run('UPDATE assets SET cost1 = ?, cost2 = ?, location = ? WHERE id = ? AND clientId = ?', [event.data.before?.cost1, event.data.before?.cost2, event.data.before?.location, asset.id, client.id])
}
const depreciatedAfter = (db: Db, clientId: number, part: Asset, date: string): boolean =>
  db.value('SELECT 1 FROM assetBookings b JOIN assetRuns r ON r.id = b.runId WHERE b.clientId = ? AND b.source = ? AND b.refId = ? AND r."to" > ? LIMIT 1', [clientId, 'asset', part.parentId, endOfMonth(date)]) !== null
