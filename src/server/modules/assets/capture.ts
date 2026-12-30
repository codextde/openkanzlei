import { formatDate } from '../../../core/dates.ts'
import { allocate, type Cents, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { type FiscalYear, fiscalYearAt, fiscalYears } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { getEntry, post } from '../ledger/service.ts'
import { underConstruction } from './accounts.ts'
import { suggestPlan } from './compare.ts'
import { depreciationDue, rememberBookings } from './due.ts'
import { isDigital, type Life, lifeForAccount, searchLives } from './lives.ts'
import { type OpenPosting, openOpenings, openPostings } from './open.ts'
import { checkDay, checkPlans, saveAsset, trackOptions, typeForAccount } from './register.ts'
import { addEvent, getAsset, loadAssets } from './store.ts'
import { type AssetInput, mainBook, type Plan } from './types.ts'
import { accountAt, trackOf, valueAt } from './valuation.ts'

export interface Proposal {
  name: string
  type: ReturnType<typeof typeForAccount>
  supplier: string | null
  life: Life | null
  plan: Plan
  digital: boolean
}
/** First idea for the card of a purchase: name from the booking text, life from the client's own or the official table. */
export function propose(chart: Chart, posting: Pick<OpenPosting, 'account' | 'text' | 'amount' | 'partner'>, own: Life[] = []): Proposal {
  const name = posting.text?.trim() || chart.get(posting.account)?.name || 'Anlage'
  const type = typeForAccount(chart, posting.account)
  const life = searchLives(name, own)[0] ?? lifeForAccount(chart, posting.account)
  const digital = isDigital(name, life)
  const months = (life?.years ?? (type === 'intangible' ? 3 : 10)) * 12
  const plan: Plan = type === 'land' || type === 'financial' || underConstruction(chart, posting.account) ? { method: { kind: 'none' } }
    : type === 'building' && !(life && own.includes(life)) ? { method: { kind: 'building', rate: 300 } }
    : type === 'goodwill' ? { method: { kind: 'linear', months: 180 } }
    : suggestPlan({ cost: posting.amount, months, movable: type === 'movable', digital })
  return { name, type, supplier: posting.partner, life, plan, digital }
}

function findOpen(db: Db, client: Client, entryId: number, account: string): OpenPosting {
  const found = openPostings(db, client).find((p) => p.entryId === entryId && p.account === account)
  if (!found) throw new AppError('Diese Buchung ist schon erfasst oder gelöscht.')
  return found
}

/** Makes assets from a posting. Parts on another account are transferred there. */
export function captureEntry(db: Db, client: Client, i: { entryId: number; account: string; assets: AssetInput[] }, userId: number | null): { assetIds: number[]; entryIds: number[] } {
  const posting = findOpen(db, client, i.entryId, i.account)
  if (posting.amount <= 0) throw new AppError('Diese Buchung mindert das Konto. Bitte einer Anlage zuordnen.')
  const total = sum(i.assets.map((a) => a.cost))
  if (total > posting.amount) throw new AppError('Die Teile ergeben mehr als die Buchung.', 'cost')
  const chart = getChart(db, client)
  const entryIds: number[] = []
  const assetIds = i.assets.map((input) => {
    if (input.cost <= 0) throw new AppError('Jede Anlage braucht einen Betrag.', 'cost')
    const id = saveAsset(db, client.id, { documentNo: posting.document, documentId: posting.documentId, cost1: posting.cost1, ...input }, { userId })
    db.insert('assetSources', { clientId: client.id, assetId: id, entryId: i.entryId, account: i.account, amount: input.cost })
    const asset = getAsset(db, client.id, id)
    if (asset.account !== chart.pad(i.account)) {
      if (fiscalYearAt(db, client.id, posting.date)?.status === 'closed') throw new AppError(`Das Jahr der Buchung ist abgeschlossen. Die Anlage muss auf Konto ${i.account} bleiben.`, 'account')
      const ids = post(db, client.id, [{ date: posting.date, amount: input.cost, side: 'S', account: asset.account, contra: i.account, taxKey: null, text: `Umbuchung ${asset.number} ${asset.name}`.slice(0, 60), cost1: asset.cost1, origin: `asset:capture:${id}` }], { origin: 'assets', batchName: 'Anlagenumbuchungen', userId })
      entryIds.push(...ids)
    }
    return id
  })
  return { assetIds, entryIds }
}

/** Assigns a posting to an asset that is already there: later cost, or a credit note that lowers it. */
export function attachEntry(db: Db, client: Client, i: { entryId: number; account: string; assetId: number; amount?: Cents; monthsLeft?: number | null; note?: string | null }, userId: number | null): { eventId: number } {
  const posting = findOpen(db, client, i.entryId, i.account)
  const asset = getAsset(db, client.id, i.assetId)
  const amount = i.amount ?? posting.amount
  if (Math.sign(amount) !== Math.sign(posting.amount) || Math.abs(amount) > Math.abs(posting.amount)) throw new AppError('Der Betrag passt nicht zur Buchung.', 'amount')
  if (asset.account !== posting.account) throw new AppError(`Die Anlage steht auf Konto ${asset.account}, die Buchung auf ${posting.account}.`)
  const date = asset.state === 'construction' && posting.date < asset.acquired ? asset.acquired : posting.date
  checkDay(asset, date)
  const eventId = addEvent(db, client.id, asset.id, { type: 'cost', date, amount, note: i.note ?? posting.text }, userId)
  db.insert('assetSources', { clientId: client.id, assetId: asset.id, eventId, entryId: posting.entryId, account: posting.account, amount })
  if (i.monthsLeft) addEvent(db, client.id, asset.id, { type: 'life', date, data: { monthsLeft: i.monthsLeft }, note: 'mit nachträglichen Anschaffungskosten' }, userId)
  checkPlans(db, client, getAsset(db, client.id, asset.id))
  return { eventId }
}

/** A lump-sum depreciation booked by hand is spread over the assets of the account and counts as booked. */
export function adoptDepreciation(db: Db, client: Client, i: { entryId: number; account: string }, userId: number | null): { runId: number; difference: Cents } {
  const posting = findOpen(db, client, i.entryId, i.account)
  if (posting.kind !== 'depreciation') throw new AppError('Das ist keine Abschreibung.')
  const entry = getEntry(db, client.id, i.entryId)
  if (entry.book !== 'all') throw new AppError('Nur Buchungen, die für alle Bilanzen gelten, lassen sich zuordnen.')
  const items = depreciationDue(db, client.id, entry.fiscalYearId, { to: posting.date }).filter((d) => d.source === 'asset' && d.book === 'all' && d.credit === posting.account && d.amount > 0)
  if (!items.length) throw new AppError(`Auf Konto ${posting.account} ist bis zum ${formatDate(posting.date)} keine Abschreibung offen.`)
  const amount = -posting.amount
  const open = sum(items.map((d) => d.amount))
  const parts = amount >= open ? items.map((d) => d.amount) : allocate(amount, items.map((d) => d.amount))
  if (amount > open) parts[parts.length - 1]! += amount - open
  const runId = db.insert('assetRuns', { clientId: client.id, fiscalYearId: entry.fiscalYearId, to: posting.date, mode: 'adopted', total: amount, createdAt: new Date().toISOString(), createdBy: userId })
  rememberBookings(db, client.id, entry.fiscalYearId, [{ entry: { date: posting.date, amount, side: 'S', account: entry.account, contra: entry.contra }, items: items.map((d, n) => ({ ...d, amount: parts[n]! })) }], [i.entryId], { runId })
  return { runId, difference: open - amount }
}

export interface ReconcileRow {
  account: string
  name: string
  ledger: Cents
  register: Cents
  /** Ledger minus register, and what explains it. */
  difference: Cents
  /** Depreciation of the plan that is not booked. */
  due: Cents
  dueBefore: Cents
  /** Postings without an asset. */
  uncaptured: Cents
  opening: Cents
  /** Assets in the register without a posting. */
  unposted: Cents
  rest: Cents
}

/** Book values of the register against the balances of the ledger, account by account, with the reasons for a difference. */
export function reconcile(db: Db, client: Client, fy: FiscalYear, to: string): ReconcileRow[] {
  const book = mainBook(client)
  const chart = getChart(db, client)
  const rows = new Map<string, ReconcileRow>()
  const row = (account: string) => rows.get(account) ?? rows.set(account, { account, name: chart.get(account)?.name ?? '', ledger: 0, register: 0, difference: 0, due: 0, dueBefore: 0, uncaptured: 0, opening: 0, unposted: 0, rest: 0 }).get(account)!
  const first = fiscalYears(db, client.id).at(-1)!
  for (const l of db.all<{ account: string; balance: number }>(
    "SELECT account, SUM(debit - credit) AS balance FROM postings WHERE clientId = ? AND date <= ? AND book IN ('all', ?) AND (phase <> 'open' OR fiscalYearId = ?) GROUP BY account", [client.id, to, book, first.id])) if (l.balance && chart.get(l.account)?.asset) row(l.account).ledger = l.balance
  const taken = new Map(db.all<{ assetId: number; amount: number }>('SELECT assetId, SUM(amount) AS amount FROM assetSources WHERE clientId = ? AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = entryId) GROUP BY assetId', [client.id]).map((r) => [r.assetId, r.amount]))
  const options = trackOptions(db, client)
  for (const a of loadAssets(db, client.id)) {
    if (a.acquired > to) continue
    const t = trackOf(a, book, options)
    row(accountAt(a, to, true)).register += valueAt(t, to)
    if (a.parentId) continue
    // Cost that came neither from a posting, an opening balance nor an entry of the register itself
    const whole = [a, ...a.parts]
    const own = a.events.filter((e) => e.type === 'cost' && e.date <= to && (!a.takeoverDate || e.date >= a.takeoverDate) && !e.entryIds.length && !db.value('SELECT 1 FROM assetSources WHERE eventId = ? LIMIT 1', [e.id]) && !db.value("SELECT 1 FROM assetGrants WHERE eventId = ? AND entryIds <> '[]' LIMIT 1", [e.id]))
    const cost = a.takeoverDate ? 0 : a.cost
    const linked = sum(whole.map((x) => (x === a ? taken.get(a.id) ?? 0 : 0))) - sum(a.events.filter((e) => e.type === 'cost').map((e) => db.value<number>('SELECT SUM(amount) FROM assetSources WHERE eventId = ?', [e.id]) ?? 0))
    row(accountAt(a, a.acquired, false)).unposted += cost - Math.min(cost, linked) + sum(own.map((e) => e.amount))
  }
  const dueOf = (year: FiscalYear, day: string, field: 'due' | 'dueBefore') => {
    for (const d of depreciationDue(db, client.id, year.id, { to: day })) if (d.source === 'asset' && d.book === 'all') row(d.kind === 'up' ? d.debit : d.credit)[field] += d.kind === 'up' ? -d.amount : d.amount
  }
  for (const y of fiscalYears(db, client.id)) if (y.start <= to) dueOf(y, y.id === fy.id ? to : y.end, y.id === fy.id ? 'due' : 'dueBefore')
  for (const p of openPostings(db, client, to)) row(p.account).uncaptured += p.amount
  for (const o of openOpenings(db, client)) row(o.account).opening += o.amount
  for (const r of rows.values()) {
    r.difference = r.ledger - r.register
    r.rest = r.difference - r.due - r.dueBefore - r.uncaptured - r.opening + r.unposted
  }
  return [...rows.values()].filter((r) => r.ledger || r.register || r.difference || r.rest).sort((x, y) => x.account.localeCompare(y.account))
}
