import { z } from 'zod'
import { endOfMonth, makeDate } from '../../../core/dates.ts'
import { church } from '../../../core/industry/packs/church.ts'
import { rateAt } from '../../../core/industry/rates.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { isA, under } from '../../../core/public/accounts.ts'
import { judge, lastOldYear, type VatRule, vatRules } from '../../../core/public/activities.ts'
import type { BusinessKind, LossReason } from '../../../core/public/yields.ts'
import { getClient, writeAudit } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, type Ctx, type Permission, zId } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { type FiscalYear, fiscalYearAt } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { post } from '../ledger/service.ts'
import { seesBooks } from '../vat/service.ts'
import { body, type Books, accountName, fiscalYearOf, products, saveConfig } from './base.ts'
import { booked, requireYear } from './statements.ts'
import { isSettled, movesOf, targetOf } from './businessMoves.ts'
import { takeVat } from './vatAccounts.ts'

interface Row {
  id: number
  name: string
  products: string
  accounts: string
  sovereign: number
  assets: number
  lease: number
  competition: number
  vatRule: VatRule
  note: string | null
  booksId: number | null
  settling: string | null
  mapping: string
  kind: BusinessKind
  lasting: number | null
  lossReason: LossReason | null
  lossSelf: number
  lossNote: string | null
}
export interface Activity {
  id: number
  name: string
  products: string[]
  accounts: string[]
  sovereign: boolean
  assets: boolean
  lease: boolean
  competition: boolean
  vatRule: VatRule
  note: string | null
  booksId: number | null
  /** Account in the books of the business for what it owes the municipality and gets from it. */
  settling: string | null
  /** Account of the municipality to account of the business. */
  mapping: Record<string, string>
  kind: BusinessKind
  lasting: boolean | null
  lossReason: LossReason | null
  lossSelf: boolean
  lossNote: string | null
}
const read = (r: Row): Activity => readRow('Tätigkeit', r, () => ({ ...r, products: json(r.products, []), accounts: json(r.accounts, []), mapping: json(r.mapping, {}), sovereign: Boolean(r.sovereign), assets: Boolean(r.assets), lease: Boolean(r.lease), competition: Boolean(r.competition), lasting: r.lasting === null ? null : Boolean(r.lasting), lossSelf: Boolean(r.lossSelf) }))
export const activities = (b: Books): Activity[] => readRows('Tätigkeit', b.db.all<Row>('SELECT * FROM publicActivities WHERE clientId = ? ORDER BY name', [b.clientId]), read)
export function requireActivity(b: Books, id: number): Activity {
  const row = b.db.one<Row>('SELECT * FROM publicActivities WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!row) throw new AppError('Diese Tätigkeit gibt es nicht.')
  return read(row)
}

/** Rights at the municipality end at the books of its businesses: each of them is a client of its own. */
export function requireBooks(c: Pick<Ctx, 'can'>, booksIds: (number | null)[], permission: Permission = 'rewe:write'): void {
  if (booksIds.some((id) => id !== null && !c.can(permission, id))) throw new AppError(permission === 'rewe:write' ? 'Für einen Betrieb der Gemeinde fehlt Ihnen das Recht zu buchen.' : 'Für einen Betrieb der Gemeinde fehlt Ihnen das Recht, Steuern zu bearbeiten.', undefined, 403)
}
/** An activity with what its books and returns say about it; a change takes the right at the business too. */
export function openActivity(c: Books & Pick<Ctx, 'can'>, id: number, change?: Permission): Activity {
  const a = requireActivity(c, id)
  if (change) requireBooks(c, [a.booksId], change)
  if (a.booksId !== null && !seesBooks(c)(a.booksId)) throw new AppError('Für diesen Betrieb fehlt Ihnen das Recht, Bücher und Steuern zu sehen.', undefined, 403)
  return a
}
/** What is done from the municipality also stands in the record of the business. */
export const auditBooks = (c: Books & Pick<Ctx, 'user'>, booksIds: (number | null)[], action: string, entity: string, data: object): void => {
  for (const id of new Set(booksIds)) if (id !== null) writeAudit(c.db, c.user.id, id, action, entity, null, { ...data, townId: c.clientId })
}

/** Accounts of the rows of the statement that hold what somebody pays for a service. */
export const serviceAccounts = (b: Pick<Books, 'profile'>): string[] => b.profile.result.filter((r) => /entgelt|kostener(satz|statt)/i.test(r.label)).flatMap((r) => r.accounts ?? [])

/** Every activity with its income, its result and what the tax laws make of it. */
export function activityView(b: Books, y: number) {
  const fy = requireYear(b, y)
  const before = fiscalYearOf(b, y - 1)
  const [cells, last] = [booked(b, fy), before ? booked(b, before) : []]
  const rate = (key: string) => rateAt(church.rates!, key, makeDate(y, 12, 31))
  const limits = { regular: rate('businessRegular'), unit: rate('businessUnit'), competition: rate('publicCompetition') }
  const oldLaw = b.config.oldVat && y <= lastOldYear
  const list = activities(b).map((a) => {
    const own = cells.filter((c) => a.products.includes(c.product))
    const sum = (from: typeof cells, test: (account: string) => boolean) => from.filter((c) => a.products.includes(c.product) && test(c.account)).reduce((n, c) => n + c.amount, 0)
    const turnover = sum(own, (nr) => a.accounts.includes(nr))
    const [income, expense] = [sum(own, (nr) => isA(b.profile, 'income', nr)), sum(own, (nr) => isA(b.profile, 'expense', nr))]
    return { ...a, turnover, before: sum(last, (nr) => a.accounts.includes(nr)), income, expense, profit: income - expense, ...judge({ ...a, turnover }, limits, oldLaw) }
  })
  const service = serviceAccounts(b)
  const known = new Set(list.flatMap((a) => a.products.flatMap((p) => a.accounts.map((nr) => `${p}|${nr}`))))
  const names = new Map(products(b).map((p) => [p.nr, p.name]))
  const sums = new Map<string, { product: string; productName: string; account: string; name: string; amount: number }>()
  // Released grants and contributions are no turnover.
  const released = new Set(Object.values(b.profile.grantIncome))
  for (const c of cells.filter((x) => under(service, x.account) && !released.has(x.account))) {
    const key = `${c.product}|${c.account}`
    const row = sums.get(key) ?? { product: c.product, productName: names.get(c.product) ?? '', account: c.account, name: accountName(b, c.account), amount: 0 }
    sums.set(key, { ...row, amount: row.amount + c.amount })
  }
  const income = [...sums.values()].sort((x, z2) => x.product.localeCompare(z2.product) || x.account.localeCompare(z2.account))
  return { year: y, limits, oldVat: b.config.oldVat, oldLaw, rows: list, income, open: income.filter((r) => !known.has(`${r.product}|${r.account}`)) }
}

function booksOfBusiness(b: Books, a: Activity): Client {
  if (!a.booksId) throw new AppError('Für diesen Betrieb gibt es noch keine eigenen Bücher.')
  return getClient(b.db, a.booksId)
}
/** The accounts a business needs, with their sums and where they go. */
export function mappingOf(b: Books, a: Activity, fy: FiscalYear, cash: boolean) {
  const sums = new Map<string, number>()
  for (const m of movesOf(b, a, fy, cash)) for (const [nr, amount] of [[m.account, m.amount], [m.contra, -m.amount]] as const) if (!isSettled(b, nr, cash)) sums.set(nr, (sums.get(nr) ?? 0) + amount)
  return [...sums].sort(([x], [y]) => x.localeCompare(y)).map(([nr, amount]) => ({ nr, name: accountName(b, nr), amount, target: a.mapping[nr] ?? '' }))
}

const ordered = (account: string, contra: string, amount: number) => (account < contra ? { account, contra, amount } : { account: contra, contra: account, amount: -amount })
/** Brings the books of the business up to the ones of the municipality. A second run books only what has changed since. */
export function takeOver(b: Books, a: Activity, fy: FiscalYear): number {
  const business = booksOfBusiness(b, a)
  if (!a.settling) throw new AppError('Bitte wählen Sie das Konto für die Verrechnung mit der Gemeinde.', 'settling')
  const cash = business.profitMethod === 'euer'
  const missing = mappingOf(b, a, fy, cash).filter((m) => !m.target)
  if (missing.length) throw new AppError(`Diese Konten haben noch kein Gegenstück: ${missing.slice(0, 5).map((m) => `${m.nr} ${m.name}`).join(', ')}${missing.length > 5 ? ' und weitere' : ''}.`, 'mapping')
  if (!fiscalYearAt(b.db, business.id, fy.start) || !fiscalYearAt(b.db, business.id, fy.end)) throw new AppError(`In den Büchern von ${business.name} fehlt das Jahr ${fy.name}. Neue Jahre legen Sie dort unter Stammdaten an.`)
  const change = new Map<string, { month: string; account: string; contra: string; amount: number }>()
  const add = (month: string, account: string, contra: string, amount: number) => {
    if (account === contra) return
    const pair = ordered(account, contra, amount)
    const key = `${month}|${pair.account}|${pair.contra}`
    change.set(key, { month, ...pair, amount: (change.get(key)?.amount ?? 0) + pair.amount })
  }
  for (const m of movesOf(b, a, fy, cash)) add(m.month, targetOf(b, a, m.account, cash)!, targetOf(b, a, m.contra, cash)!, m.amount)
  for (const e of b.db.all<{ month: string; account: string; contra: string; amount: number }>(
    "SELECT substr(date, 1, 7) AS month, account, contra, SUM(CASE WHEN side = 'S' THEN amount ELSE -amount END) AS amount FROM entries WHERE clientId = ? AND origin GLOB 'public:town:[0-9]*' AND date BETWEEN ? AND ? AND id NOT IN (SELECT reversalOf FROM entries WHERE clientId = ? AND reversalOf IS NOT NULL) GROUP BY 1, 2, 3", [business.id, fy.start, fy.end, business.id],
  )) add(e.month, e.account, e.contra, -e.amount)
  // Where the municipality files, the tax went its own way in its books and no account may take it out again. A business that files itself takes it out here.
  const taxKey = b.config.vat ? '40' : null
  const entries = [...change.values()].filter((c) => c.amount).sort((x, y) => x.month.localeCompare(y.month) || x.account.localeCompare(y.account)).map((c): EntryInput => ({
    date: endOfMonth(`${c.month}-01`), amount: Math.abs(c.amount), side: c.amount > 0 ? 'S' : 'H', account: c.account, contra: c.contra, taxKey, text: `Übernahme ${b.client.name}`.slice(0, 60), origin: `public:town:${c.month}`,
  }))
  post(b.db, business.id, entries, { userId: b.userId, origin: 'manual' })
  return entries.length
}

const zActivity = {
  name: z.string().trim().min(2, 'Bitte benennen Sie die Tätigkeit.').max(100), products: z.array(z.string()).min(1, 'Bitte wählen Sie mindestens ein Produkt.').max(100), accounts: z.array(z.string()).max(100),
  sovereign: z.boolean(), assets: z.boolean(), lease: z.boolean(), competition: z.boolean(), vatRule: z.enum(Object.keys(vatRules) as [VatRule]), note: z.string().trim().max(500).nullable().default(null),
}
export function saveActivity(b: Books, i: z.output<z.ZodObject<typeof zActivity>>, id?: number): number {
  if (i.sovereign && (i.assets || i.lease)) throw new AppError('Was der öffentlichen Gewalt dient, ist weder Vermögensverwaltung noch Verpachtung eines Betriebs.', 'sovereign')
  const known = new Set(products(b).map((p) => p.nr))
  const wrong = i.products.find((p) => !known.has(p))
  if (wrong) throw new AppError(`Das Produkt ${wrong} gibt es nicht.`, 'products')
  const others = activities(b).filter((a) => a.id !== id)
  if (others.some((a) => a.name === i.name)) throw new AppError('Eine Tätigkeit mit diesem Namen gibt es schon.', 'name')
  const twice = others.find((a) => a.products.some((p) => i.products.includes(p)) && a.accounts.some((nr) => i.accounts.includes(nr)))
  if (twice) throw new AppError(`Diese Erträge gehören schon zu ${twice.name}.`, 'accounts')
  if (id && requireActivity(b, id).booksId) soleOwner(b, id, i.products)
  const { name, sovereign, assets, lease, competition, vatRule, note } = i
  const row = { name, sovereign, assets, lease, competition, vatRule, note, products: JSON.stringify(i.products), accounts: JSON.stringify(i.accounts) }
  if (id) b.db.update('publicActivities', requireActivity(b, id).id, row)
  return id ?? b.db.insert('publicActivities', { ...row, clientId: b.clientId })
}
/** The result of a product can go into the books of one business only. */
function soleOwner(b: Books, id: number, list: string[]): void {
  const other = activities(b).find((a) => a.id !== id && a.booksId && a.products.some((p) => list.includes(p)))
  if (other) throw new AppError(`Ein Produkt gehört schon zu den Büchern von ${other.name}. Führen Sie bitte je Betrieb eigene Produkte.`, 'products')
}
export function linkBooks(b: Books, id: number, i: { booksId: number | null; settling: string | null; mapping: Record<string, string> }): void {
  const a = requireActivity(b, id)
  if (a.booksId && a.booksId !== i.booksId && b.db.value("SELECT 1 FROM entries WHERE clientId = ? AND origin LIKE 'public:town:%' LIMIT 1", [a.booksId])) throw new AppError('In die bisherigen Bücher ist schon übernommen worden. Sie lassen sich nicht mehr wechseln.', 'booksId')
  if (i.booksId) {
    const business = getClient(b.db, i.booksId)
    if (b.db.value('SELECT 1 FROM clients t JOIN clients x ON x.siteId IS NOT t.siteId WHERE t.id = ? AND x.id = ?', [b.clientId, business.id])) throw new AppError(`${business.name} gehört zu einem anderen Standort als die Gemeinde. Bitte ordnen Sie beide zuerst demselben Standort zu.`, 'booksId')
    if (business.legalForm !== 'bga') throw new AppError('Die Bücher führt ein eigener Mandant mit der Rechtsform „Betrieb gewerblicher Art“.', 'booksId')
    if (b.db.value('SELECT 1 FROM publicActivities WHERE booksId = ? AND id <> ?', [i.booksId, id])) throw new AppError('Dieser Mandant führt schon die Bücher eines anderen Betriebs.', 'booksId')
    soleOwner(b, id, a.products)
    const chart = getChart(b.db, business)
    for (const nr of [i.settling, ...Object.values(i.mapping)]) if (nr && !chart.get(nr)) throw new AppError(`Das Konto ${nr} gibt es bei ${business.name} nicht.`, 'mapping')
  }
  if (i.booksId && b.config.vat) takeVat(b.db, i.booksId)
  b.db.update('publicActivities', id, { booksId: i.booksId, settling: i.settling || null, mapping: JSON.stringify(Object.fromEntries(Object.entries(i.mapping).filter(([, nr]) => nr))) })
}
/** Result of the business so far in both books, to see that nothing is missing. */
function profitOfBooks(db: Db, business: Client, fy: FiscalYear): number {
  const chart = getChart(db, business)
  const rows = db.all<{ account: string; amount: number }>("SELECT account, SUM(credit - debit) AS amount FROM postings WHERE clientId = ? AND date BETWEEN ? AND ? GROUP BY account", [business.id, fy.start, fy.end])
  return rows.filter((r) => chart.get(r.account)?.hgb?.startsWith('guv.')).reduce((n, r) => n + r.amount, 0)
}

export const businessesApi = {
  activities: body('rewe:read', { year: z.number().int() }, (c, i) => {
    const view = activityView(c, i.year)
    const fy = requireYear(c, i.year)
    const businesses = c.db.all<{ id: number; name: string; number: number }>("SELECT id, name, number FROM clients WHERE legalForm = 'bga' AND archived = 0 ORDER BY number").filter((x) => c.can('rewe:read', x.id))
    return { ...view, businesses, rows: view.rows.map((r) => ({ ...r, taxes: r.booksId === null || seesBooks(c)(r.booksId), books: r.booksId && c.can('rewe:read', r.booksId) ? { id: r.booksId, name: getClient(c.db, r.booksId).name, profit: profitOfBooks(c.db, getClient(c.db, r.booksId), fy) } : null })) }
  }),
  saveActivity: body('rewe:write', { id: zId.optional(), ...zActivity }, (c, i) => {
    const saved = saveActivity(c, i, i.id)
    c.audit(i.id ? 'update' : 'create', 'publicActivity', saved, i)
    return { id: saved }
  }),
  removeActivity: body('rewe:write', { id: zId }, (c, i) => {
    if (requireActivity(c, i.id).booksId) throw new AppError('Dieser Betrieb hat eigene Bücher. Lösen Sie zuerst die Verbindung.')
    c.db.run('DELETE FROM publicActivities WHERE id = ? AND clientId = ?', [i.id, c.clientId])
    c.audit('delete', 'publicActivity', i.id)
    return true
  }),
  /** Which account of the business belongs to which one of the municipality. */
  businessBooks: body('rewe:read', { id: zId, year: z.number().int(), booksId: zId.nullable() }, (c, i) => {
    const a = requireActivity(c, i.id)
    const booksId = i.booksId ?? a.booksId
    if (booksId && !c.can('rewe:read', booksId)) throw new AppError('Diesen Mandanten gibt es nicht.', undefined, 404)
    const books = booksId ? getClient(c.db, booksId) : null
    return { settling: a.settling ?? '', cash: books?.profitMethod === 'euer', needed: mappingOf(c, a, requireYear(c, i.year), books?.profitMethod === 'euer'), accounts: books ? getChart(c.db, books).all().map((x) => ({ nr: x.nr, name: x.name })) : [] }
  }),
  linkBusiness: body('rewe:write', { id: zId, booksId: zId.nullable(), settling: z.string().nullable(), mapping: z.record(z.string(), z.string()) }, (c, { id, ...i }) => {
    if (i.booksId && !c.can('rewe:write', i.booksId)) throw new AppError('Für diesen Mandanten fehlt Ihnen das Recht zu buchen.', 'booksId', 403)
    const before = requireActivity(c, id).booksId
    requireBooks(c, [before])
    linkBooks(c, id, i)
    c.audit('link', 'publicActivity', id, i)
    auditBooks(c, [before, i.booksId], 'link', 'publicActivity', i)
    return true
  }),
  takeOverBusiness: body('rewe:write', { id: zId, year: z.number().int() }, (c, i) => {
    const a = requireActivity(c, i.id)
    requireBooks(c, [a.booksId])
    const count = c.db.tx(() => takeOver(c, a, requireYear(c, i.year)))
    c.audit('takeOver', 'publicActivity', i.id, { ...i, count })
    auditBooks(c, [a.booksId], 'takeOver', 'publicActivity', { year: i.year, count })
    return { count }
  }),
  setOldVat: body('rewe:commit', { on: z.boolean() }, (c, i) => {
    saveConfig(c.db, c.clientId, { ...c.config, oldVat: i.on })
    c.audit('update', 'publicSettings', c.clientId, { oldVat: i.on })
    return true
  }),
}
