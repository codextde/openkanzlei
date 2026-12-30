import { z } from 'zod'
import { addDays, endOfMonth, formatDate, formatMonth, monthsBetween, startOfMonth } from '../../../core/dates.ts'
import { bookValue, type Wear, wornBy } from '../../../core/public/assets.ts'
import { under } from '../../../core/public/accounts.ts'
import { byPrefix, type Life, placeOf } from '../../../core/public/state.ts'
import { splitCsv } from '../../../core/bank/csv.ts'
import { AppError, zCents, zDate, zId, zMonth } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { post } from '../ledger/service.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { accountName, begins, body, type Books, requireAccount, requireFixed, requireProduct, yearOf } from './base.ts'
import { bySelf } from './follow.ts'
import { createItem } from './items.ts'
import { personId, zOrder } from './orders.ts'

export interface Asset {
  id: number
  nr: string
  name: string
  account: string
  product: string
  lifeKey: string | null
  acquired: string
  /** First day of use; depreciation begins in its month. */
  start: string
  cost: number
  /** null: does not wear out. */
  months: number | null
  lifeReason: string | null
  location: string | null
  note: string | null
  orderId: number | null
  /** Account while it was under construction, and the day it was finished. */
  builtAs: string | null
  movedOn: string | null
  disposedOn: string | null
  disposalNote: string | null
}
export interface Grant {
  id: number
  assetId: number
  name: string
  account: string
  amount: number
  start: string
}
export const assets = (b: Books): Asset[] => b.db.all<Asset>('SELECT * FROM publicAssets WHERE clientId = ? ORDER BY nr', [b.clientId])
export const grants = (b: Books): Grant[] => b.db.all<Grant>('SELECT * FROM publicGrants WHERE clientId = ? ORDER BY id', [b.clientId])
function requireAsset(b: Books, id: number): Asset {
  const row = b.db.one<Asset>('SELECT * FROM publicAssets WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!row) throw new AppError('Diese Anlage gibt es nicht.', undefined, 404)
  return row
}
export const wearOf = (a: Asset): Wear => ({ cost: a.cost, start: a.start, months: a.months, disposedOn: a.disposedOn })
/** Grants dissolve with the asset; one that comes later over the rest of its life. */
export const grantWear = (a: Asset, g: Grant): Wear => ({ cost: g.amount, start: g.start > a.start ? g.start : a.start, months: a.months && Math.max(1, a.months - Math.max(0, monthsBetween(startOfMonth(a.start), startOfMonth(g.start)))), disposedOn: a.disposedOn })

/** Life table of the state, and rows the municipality brought in itself; those win. */
export function lives(b: Books): (Life & { own: boolean })[] {
  const own = b.db.all<Life & { source: string }>('SELECT key, section, name, "from", "to" FROM publicLives WHERE clientId = ? ORDER BY key', [b.clientId]).map((l) => ({ ...l, group: '', account: '', own: true }))
  const taken = new Set(own.map((l) => l.key))
  return [...own, ...b.profile.lives.filter((l) => !taken.has(l.key)).map((l) => ({ ...l, own: false }))]
}
/** What the table says about a life; null when it fits. */
function lifeProblem(b: Books, lifeKey: string | null, months: number | null): string | null {
  const life = lifeKey ? lives(b).find((l) => l.key === lifeKey) : null
  if (!life || !months) return null
  return months < life.from * 12 || months > life.to * 12 ? `Die Tabelle sieht für „${life.name}“ ${life.from === life.to ? life.from : `${life.from} bis ${life.to}`} Jahre vor. Eine andere Dauer braucht eine Begründung und steht im Anhang (${b.profile.texts.livesLaw}).` : null
}

const zAsset = { name: z.string().trim().min(2, 'Die Bezeichnung fehlt').max(120), account: z.string(), product: z.string(), lifeKey: z.string().nullable().default(null), acquired: zDate, start: zDate, cost: zCents.positive('Die Kosten fehlen'), months: z.number().int().min(1).max(1800).nullable(), lifeReason: z.string().trim().max(500).nullable().default(null), location: z.string().trim().max(120).nullable().default(null), note: z.string().trim().max(1000).nullable().default(null), orderId: zId.nullable().default(null) }
export function saveAsset(b: Books, i: z.output<z.ZodObject<typeof zAsset>>, id?: number): number {
  const account = requireFixed(b, i.account)
  requireProduct(b, i.product)
  if (i.start < i.acquired) throw new AppError('Die Nutzung beginnt nicht vor dem Zugang.', 'start')
  if (under(b.profile.building, account) && i.months) throw new AppError('Anlagen im Bau werden erst nach der Fertigstellung abgeschrieben.', 'months')
  const problem = lifeProblem(b, i.lifeKey, i.months)
  if (problem && !i.lifeReason) throw new AppError(problem, 'lifeReason')
  if (i.orderId && !b.db.value("SELECT 1 FROM publicOrders WHERE id = ? AND clientId = ? AND status = 'approved'", [i.orderId, b.clientId])) throw new AppError('Diese Anordnung gibt es nicht.', 'orderId')
  const row = { ...i, account, lifeReason: problem ? i.lifeReason : null }
  if (id) {
    const before = requireAsset(b, id)
    if (before.disposedOn) throw new AppError('Diese Anlage ist abgegangen und bleibt, wie sie ist.')
    const posted = b.db.value('SELECT 1 FROM entries WHERE clientId = ? AND origin LIKE ? LIMIT 1', [b.clientId, `public:asset:${id}:%`])
    if (posted && (before.cost !== i.cost || before.account !== account || before.start !== i.start || before.months !== i.months)) throw new AppError('Für diese Anlage ist schon abgeschrieben. Kosten, Konto, Beginn und Dauer lassen sich nicht mehr ändern.')
    b.db.update('publicAssets', id, row)
    return id
  }
  const nr = String((b.db.value<number>('SELECT MAX(CAST(nr AS INTEGER)) FROM publicAssets WHERE clientId = ?', [b.clientId]) ?? 10000) + 1)
  return b.db.insert('publicAssets', { ...row, clientId: b.clientId, nr })
}

const origin = (assetId: number, grantId: number | null, month: string) => `public:asset:${assetId}:${grantId ? `g${grantId}:` : ''}${month}`
/** Posted wear in the year, by asset and by grant ("12:g3"). */
const accountsOf = (b: Books, asset: string) => byPrefix(b.profile.byAsset, asset) ?? b.profile.accounts
function postedWear(b: Books, fy: FiscalYear, to = fy.end): Map<string, number> {
  const map = new Map<string, number>()
  for (const e of b.db.all<{ origin: string; amount: number; side: string; reversal: number }>("SELECT origin, amount, side, reversal FROM entries WHERE clientId = ? AND fiscalYearId = ? AND date <= ? AND origin LIKE 'public:asset:%'", [b.clientId, fy.id, to])) {
    const key = e.origin.split(':').slice(2, -1).join(':')
    map.set(key, (map.get(key) ?? 0) + e.amount * (e.reversal ? -1 : 1))
  }
  return map
}

/** Books depreciation and the release of grants up to the end of a month: what the plan says less what is booked. */
export function depreciate(b: Books, month: string): { count: number; wear: number; released: number } {
  const date = endOfMonth(`${month}-01`)
  const fy = yearOf(b, date)
  const posted = postedWear(b, fy)
  const eve = addDays(fy.start, -1)
  const own = new Map<number, Grant[]>()
  for (const g of grants(b)) own.set(g.assetId, [...(own.get(g.assetId) ?? []), g])
  const entries: EntryInput[] = []
  let [wear, released] = [0, 0]
  for (const a of assets(b)) {
    if (a.disposedOn && a.disposedOn < fy.start) continue
    const amount = wornBy(wearOf(a), date) - wornBy(wearOf(a), eve) - (posted.get(String(a.id)) ?? 0)
    if (amount > 0) {
      wear += amount
      entries.push({ date, amount, side: 'S', account: accountsOf(b, a.account).depreciation, contra: a.account, cost1: a.product, doc1: a.nr, text: `Abschreibung ${a.name}`.slice(0, 200), origin: origin(a.id, null, month) })
    }
    for (const g of own.get(a.id) ?? []) {
      const part = wornBy(grantWear(a, g), date) - wornBy(grantWear(a, g), eve) - (posted.get(`${a.id}:g${g.id}`) ?? 0)
      if (part <= 0) continue
      released += part
      entries.push({ date, amount: part, side: 'S', account: g.account, contra: byPrefix(b.profile.grantIncome, g.account)!, cost1: a.product, doc1: a.nr, text: `Auflösung ${g.name}`.slice(0, 200), origin: origin(a.id, g.id, month) })
    }
  }
  if (entries.length) bySelf(() => post(b.db, b.clientId, entries, { userId: b.userId, origin: 'assets', batchName: `Abschreibungen ${formatMonth(date)}` }))
  return { count: entries.length, wear, released }
}

/** Cost up to a day: an asset under construction grows with every invoice. */
function costs(b: Books): (a: Asset, until: string) => number {
  const later = new Map<number, { date: string; amount: number }[]>()
  for (const x of b.db.all<{ assetId: number; date: string; amount: number }>('SELECT assetId, date, amount FROM publicAdditions WHERE clientId = ?', [b.clientId])) later.set(x.assetId, [...(later.get(x.assetId) ?? []), x])
  return (a, until) => (a.acquired > until ? 0 : a.cost - (later.get(a.id) ?? []).filter((x) => x.date > until).reduce((n, x) => n + x.amount, 0))
}
export function extend(b: Books, i: { id: number; date: string; amount: number; orderId: number | null }): void {
  const a = requireAsset(b, i.id)
  if (!under(b.profile.building, a.account)) throw new AppError('Nachträgliche Kosten nimmt nur eine Anlage im Bau auf. Legen Sie sonst eine eigene Anlage an.')
  if (i.date < a.acquired) throw new AppError('Der Zugang liegt vor dem Beginn.', 'date')
  if (i.orderId && !b.db.value("SELECT 1 FROM publicOrders WHERE id = ? AND clientId = ? AND status = 'approved' AND account = ?", [i.orderId, b.clientId, a.account])) throw new AppError('Diese Anordnung passt nicht zu der Anlage.', 'orderId')
  b.db.insert('publicAdditions', { clientId: b.clientId, assetId: a.id, date: i.date, amount: i.amount, orderId: i.orderId })
  b.db.update('publicAssets', a.id, { cost: a.cost + i.amount })
}

const zDisposal = { id: zId, date: zDate, note: z.string().trim().min(3, 'Der Grund fehlt').max(300), proceeds: zCents.min(0).default(0), partnerId: zId.nullable().default(null), person: zOrder.person }
/** Asset leaves: gains and losses go straight to the general reserve, the rest of its grants is released. */
export function dispose(b: Books, i: z.output<z.ZodObject<typeof zDisposal>>): void {
  const a = requireAsset(b, i.id)
  if (a.disposedOn) throw new AppError('Diese Anlage ist schon abgegangen.')
  if (i.date < a.acquired) throw new AppError('Der Abgang liegt vor dem Zugang.', 'date')
  const fy = yearOf(b, i.date)
  const posted = postedWear(b, fy)
  const accounts = accountsOf(b, a.account)
  b.db.tx(() => {
    b.db.update('publicAssets', a.id, { disposedOn: i.date, disposalNote: i.note })
    const gone = { ...a, disposedOn: i.date }
    const month = i.date.slice(0, 7)
    const text = `Abgang ${a.name}`.slice(0, 200)
    const entries: EntryInput[] = []
    const eve = addDays(fy.start, -1)
    const last = wornBy(wearOf(gone), i.date) - wornBy(wearOf(gone), eve) - (posted.get(String(a.id)) ?? 0)
    if (last < 0) throw new AppError(`Für diese Anlage ist schon über den ${formatDate(i.date)} hinaus abgeschrieben.`, 'date')
    if (last) entries.push({ date: i.date, amount: last, side: 'S', account: accounts.depreciation, contra: a.account, cost1: a.product, doc1: a.nr, text: `Abschreibung ${a.name}`.slice(0, 200), origin: origin(a.id, null, month) })
    const rest = a.cost - wornBy(wearOf(gone), i.date)
    if (i.proceeds) createItem(b, { direction: 'in', kind: 'main', reference: `ANL${a.nr}`, partnerId: personId(b, i.partnerId, i.person, 'customer'), text: `Verkauf ${a.name}`.slice(0, 200), amount: i.proceeds, date: i.date, due: i.date, account: a.account, product: a.product })
    const difference = i.proceeds - rest
    const direct = { date: i.date, amount: Math.abs(difference), account: a.account, cost1: a.product, doc1: a.nr, text, origin: `public:assetout:${a.id}` }
    if (difference > 0) entries.push({ ...direct, side: 'S', contra: accounts.disposalIncome })
    if (difference < 0) entries.push({ ...direct, side: 'H', contra: accounts.retirement })
    for (const g of grants(b).filter((x) => x.assetId === a.id)) {
      const done = wornBy(grantWear(a, g), eve) + (posted.get(`${a.id}:g${g.id}`) ?? 0)
      if (g.amount > done) entries.push({ date: i.date, amount: g.amount - done, side: 'S', account: g.account, contra: byPrefix(b.profile.grantIncome, g.account)!, cost1: a.product, doc1: a.nr, text: `Auflösung ${g.name}, ${text}`.slice(0, 200), origin: `public:assetout:${a.id}` })
    }
    bySelf(() => post(b.db, b.clientId, entries, { userId: b.userId, origin: 'assets', batchName: `Anlagenabgänge ${formatMonth(i.date)}` }))
  })
}
const zFinish = { id: zId, date: zDate, account: z.string(), lifeKey: z.string().nullable(), months: z.number().int().min(1).max(1800).nullable(), lifeReason: z.string().trim().max(500).nullable().default(null) }
/** Construction is finished: the asset moves to its own account and begins to wear. */
export function finish(b: Books, i: z.output<z.ZodObject<typeof zFinish>>): void {
  const a = requireAsset(b, i.id)
  if (!under(b.profile.building, a.account)) throw new AppError('Diese Anlage ist schon in Betrieb.')
  const account = requireFixed(b, i.account)
  if (under(b.profile.building, account)) throw new AppError('Bitte wählen Sie das endgültige Konto.', 'account')
  if (i.date < a.acquired) throw new AppError('Die Fertigstellung liegt vor dem Zugang.', 'date')
  const problem = lifeProblem(b, i.lifeKey, i.months)
  if (problem && !i.lifeReason) throw new AppError(problem, 'lifeReason')
  b.db.tx(() => {
    b.db.update('publicAssets', a.id, { account, builtAs: a.account, movedOn: i.date, start: i.date, lifeKey: i.lifeKey, months: i.months, lifeReason: problem ? i.lifeReason : null })
    bySelf(() => post(b.db, b.clientId, [{ date: i.date, amount: a.cost, side: 'S', account, contra: a.account, cost1: a.product, doc1: a.nr, text: `Fertigstellung ${a.name}`.slice(0, 200), origin: `public:assetmove:${a.id}` }], { userId: b.userId, origin: 'assets', batchName: `Umbuchungen ${formatMonth(i.date)}` }))
  })
}

/** Register against ledger, for assets and for grants. */
export function registerCheck(b: Books, fy: FiscalYear, to: string): { account: string; name: string; register: number; ledger: number }[] {
  const register = new Map<string, number>()
  const add = (account: string, amount: number) => register.set(account, (register.get(account) ?? 0) + amount)
  const posted = postedWear(b, fy, to)
  const eve = addDays(fy.start, -1)
  const list = new Map(assets(b).map((a) => [a.id, a]))
  const cost = costs(b)
  const live = (a: Asset) => a.acquired <= to && !(a.disposedOn && a.disposedOn <= to)
  for (const a of list.values()) if (live(a)) add(a.movedOn && a.movedOn > to ? a.builtAs! : a.account, cost(a, to) - wornBy(wearOf(a), eve) - (posted.get(String(a.id)) ?? 0))
  for (const g of grants(b)) if (live(list.get(g.assetId)!) && g.start <= to) add(g.account, g.amount - wornBy(grantWear(list.get(g.assetId)!, g), eve) - (posted.get(`${g.assetId}:g${g.id}`) ?? 0))
  const reserves = b.profile.frame.filter((f) => f.nr !== b.profile.accounts.feeReserve && byPrefix(b.profile.grantIncome, f.nr)).map((f) => f.nr)
  const ledger = new Map(b.db.all<{ account: string; amount: number }>(`SELECT account, SUM(CASE WHEN ${begins('account', b.profile.register)} THEN debit - credit ELSE credit - debit END) AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? AND date <= ? AND (${begins('account', b.profile.register)} OR account IN (SELECT value FROM json_each(?))) GROUP BY account`, [b.clientId, fy.id, to, JSON.stringify(reserves)]).map((r) => [r.account, r.amount]))
  return [...new Set([...register.keys(), ...ledger.keys()])].sort().map((account) => ({ account, name: accountName(b, account), register: register.get(account) ?? 0, ledger: ledger.get(account) ?? 0 }))
}

export interface AssetRow {
  id: string
  label: string
  /** Cost at the start, additions, disposals, transfers, cost at the end, wear at the start, of the year, of disposals, at the end, book value now and before. */
  values: number[]
}
/** Anlagenspiegel. */
export function assetMovements(b: Books, fy: FiscalYear): AssetRow[] {
  const { fixed } = b.profile.places
  const positions = b.profile.balance.assets.filter((p) => fixed.some((top) => p.id === top || p.id.startsWith(`${top}.`)))
  const sums = new Map(positions.map((p) => [p.id, Array<number>(11).fill(0)]))
  const eve = addDays(fy.start, -1)
  const add = (account: string, k: number, amount: number) => {
    const id = positions[placeOf(positions, account)]?.id.split('.')
    for (let n = id?.length ?? 0; n > 0; n--) sums.get(id!.slice(0, n).join('.'))![k]! += amount
  }
  const cost = costs(b)
  for (const a of assets(b)) {
    if (a.acquired > fy.end || (a.disposedOn && a.disposedOn < fy.start)) continue
    const now = a.movedOn && a.movedOn > fy.end ? a.builtAs! : a.account
    const then = a.movedOn && a.movedOn >= fy.start ? a.builtAs! : a.account
    const old = a.acquired < fy.start
    const gone = Boolean(a.disposedOn && a.disposedOn <= fy.end)
    const [before, after] = [old ? wornBy(wearOf(a), eve) : 0, wornBy(wearOf(a), fy.end)]
    const [first, last] = [cost(a, eve), cost(a, fy.end)]
    add(then, 0, first)
    add(then, 1, last - first)
    if (then !== now) add(then, 3, -last), add(now, 3, last)
    if (gone) add(now, 2, last), add(now, 7, after)
    else add(now, 4, last), add(now, 8, after), add(now, 9, last - after)
    add(then, 5, before)
    add(now, 6, after - before)
    add(then, 10, first - before)
  }
  const rows = positions.map((p) => ({ id: p.id, label: p.label, values: sums.get(p.id)! })).filter((r) => fixed.includes(r.id) || r.values.some(Boolean))
  return fixed.length === 1 ? rows : [...rows, { id: '', label: 'Anlagevermögen gesamt', values: sums.get(fixed[0]!)!.map((_, k) => fixed.reduce((n, top) => n + sums.get(top)![k]!, 0)) }]
}

/** "Nummer;Bereich;Bezeichnung;von;bis", years; a header line is skipped. */
export function importLives(b: Books, text: string, source: string): number {
  const rows = splitCsv(text, text.includes(';') ? ';' : ',').filter((r) => r.length >= 5 && /^\d/.test(r[3]!.trim()) && /^\d/.test(r[4]!.trim()))
  if (!rows.length) throw new AppError('Die Datei braucht fünf Spalten: Nummer, Bereich, Bezeichnung, von, bis (Jahre).')
  b.db.tx(() => {
    for (const [key, section, name, from, to] of rows as [string, string, string, string, string][]) {
      const [low, high] = [Number(from), Number(to)]
      if (!Number.isInteger(low) || !Number.isInteger(high) || low < 1 || high < low || high > 150) throw new AppError(`Zeile „${name}“: Die Jahre stimmen nicht.`)
      b.db.run('INSERT INTO publicLives (clientId, key, section, name, "from", "to", source) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET section = excluded.section, name = excluded.name, "from" = excluded."from", "to" = excluded."to", source = excluded.source', [b.clientId, key.trim(), section.trim(), name.trim().slice(0, 160), low, high, source])
    }
  })
  return rows.length
}

export const assetsApi = {
  assets: body('rewe:read', { date: zDate }, (c, i) => {
    const day = endOfMonth(i.date)
    const own = grants(c)
    const fy = yearOf(c, i.date)
    return {
      assets: assets(c).map((a) => ({ ...a, accountName: accountName(c, a.account), value: a.acquired > i.date ? 0 : bookValue(wearOf(a), day), wear: a.disposedOn && a.disposedOn < fy.start ? 0 : wornBy(wearOf(a), fy.end) - wornBy(wearOf(a), addDays(fy.start, -1)), grants: own.filter((g) => g.assetId === a.id).map((g) => ({ ...g, value: a.disposedOn && a.disposedOn <= day ? 0 : g.amount - wornBy(grantWear(a, g), day) })) })),
      check: registerCheck(c, fy, i.date).filter((r) => r.register !== r.ledger),
      /** Investments that were ordered and are not in the register yet. */
      missing: c.db.all<{ id: number; nr: number; date: string; text: string; account: string; product: string; amount: number }>(`SELECT id, nr, date, text, account, product, COALESCE(cost, amount) AS amount FROM publicOrders o WHERE clientId = ? AND direction = 'out' AND status = 'approved' AND ${begins('account', c.profile.register)} AND NOT EXISTS (SELECT 1 FROM publicAssets a WHERE a.orderId = o.id) AND NOT EXISTS (SELECT 1 FROM publicAdditions x WHERE x.orderId = o.id) ORDER BY date`, [c.clientId]),
    }
  }),
  saveAsset: body('rewe:write', { id: zId.optional(), ...zAsset }, (c, { id, ...i }) => {
    const { clientId: _, ...values } = i as typeof i & { clientId?: number }
    const saved = saveAsset(c, values, id)
    c.audit(id ? 'update' : 'create', 'publicAsset', saved, values)
    return { id: saved }
  }),
  removeAsset: body('rewe:write', { id: zId }, (c, i) => {
    requireAsset(c, i.id)
    if (c.db.value('SELECT 1 FROM entries WHERE clientId = ? AND (origin LIKE ? OR origin IN (?, ?)) LIMIT 1', [c.clientId, `public:asset:${i.id}:%`, `public:assetout:${i.id}`, `public:assetmove:${i.id}`])) throw new AppError('Zu dieser Anlage ist gebucht. Bitte tragen Sie einen Abgang ein.')
    c.db.remove('publicAssets', i.id)
    c.audit('delete', 'publicAsset', i.id)
    return true
  }),
  saveGrant: body('rewe:write', { id: zId.optional(), assetId: zId, name: z.string().trim().min(2).max(120), account: z.string(), amount: zCents.positive('Der Betrag fehlt'), start: zDate }, (c, i) => {
    const a = requireAsset(c, i.assetId)
    const account = requireAccount(c, i.account, ['liability'])
    if (!byPrefix(c.profile.grantIncome, account) || account === c.profile.accounts.feeReserve) throw new AppError('Bitte ein Konto für Sonderposten wählen.', 'account')
    if (i.amount + grants(c).filter((g) => g.assetId === a.id && g.id !== i.id).reduce((n, g) => n + g.amount, 0) > a.cost) throw new AppError('Die Sonderposten sind höher als die Kosten der Anlage.', 'amount')
    if (i.id && c.db.value('SELECT 1 FROM entries WHERE clientId = ? AND origin LIKE ? LIMIT 1', [c.clientId, `public:asset:${a.id}:g${i.id}:%`])) throw new AppError('Dieser Sonderposten ist schon teilweise aufgelöst und bleibt.')
    const row = { assetId: a.id, name: i.name, account, amount: i.amount, start: i.start }
    let id = i.id
    if (id) c.db.run('UPDATE publicGrants SET name = ?, account = ?, amount = ?, start = ? WHERE id = ? AND clientId = ?', [i.name, account, i.amount, i.start, id, c.clientId])
    else id = c.db.insert('publicGrants', { ...row, clientId: c.clientId })
    c.audit('save', 'publicGrant', id, row)
    return { id }
  }),
  removeGrant: body('rewe:write', { id: zId }, (c, i) => {
    const g = grants(c).find((x) => x.id === i.id)
    if (!g) throw new AppError('Diesen Sonderposten gibt es nicht.')
    if (c.db.value('SELECT 1 FROM entries WHERE clientId = ? AND origin LIKE ? LIMIT 1', [c.clientId, `public:asset:${g.assetId}:g${g.id}:%`])) throw new AppError('Dieser Sonderposten ist schon teilweise aufgelöst und bleibt.')
    c.db.remove('publicGrants', g.id)
    c.audit('delete', 'publicGrant', g.id, g)
    return true
  }),
  depreciate: body('rewe:write', { month: zMonth }, (c, i) => {
    const done = c.db.tx(() => depreciate(c, i.month))
    c.audit('depreciate', 'publicAsset', null, { ...i, ...done })
    return done
  }),
  dispose: body('rewe:write', zDisposal, (c, i) => {
    dispose(c, i)
    c.audit('dispose', 'publicAsset', i.id, i)
    return true
  }),
  extend: body('rewe:write', { id: zId, date: zDate, amount: zCents.positive('Der Betrag fehlt'), orderId: zId.nullable().default(null) }, (c, i) => {
    c.db.tx(() => extend(c, i))
    c.audit('extend', 'publicAsset', i.id, i)
    return true
  }),
  finish: body('rewe:write', zFinish, (c, i) => {
    finish(c, i)
    c.audit('finish', 'publicAsset', i.id, i)
    return true
  }),
  lives: body('rewe:read', {}, (c) => ({ source: c.profile.livesSource, law: c.profile.texts.livesLaw, lives: lives(c) })),
  importLives: body('rewe:write', { text: z.string().min(10).max(500_000), source: z.string().trim().min(2, 'Die Quelle fehlt').max(200) }, (c, i) => {
    const count = importLives(c, i.text, i.source)
    c.audit('import', 'publicLives', null, { count, source: i.source })
    return { count }
  }),
  clearLives: body('rewe:write', {}, (c) => {
    c.db.run('DELETE FROM publicLives WHERE clientId = ?', [c.clientId])
    c.audit('delete', 'publicLives', null)
    return true
  }),
}
