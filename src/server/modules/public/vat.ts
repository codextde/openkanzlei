import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import { taxOffice } from '../../../core/elster/taxnumber.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { type Cents, sum } from '../../../core/money.ts'
import { duties, financeNames, ownVatAccounts } from '../../../core/public/vat.ts'
import { periodLabel, periodRange } from '../../../core/vat/periods.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { registerAccounts } from '../ledger/accounts.ts'
import { getChart } from '../ledger/chart.ts'
import { type Partner, post } from '../ledger/service.ts'
import { officeBank } from '../vat/filed.ts'
import { vatYear } from '../vat/returns.ts'
import { annualOnly, filedReturn, joinedNames, onJoinedVat, seesBooks, vatDue, vatOf, vatRows } from '../vat/service.ts'
import { body, type Books, configOf, isPublic, requireAccount, requireProduct, saveConfig } from './base.ts'
import { activities, activityView, auditBooks, requireBooks } from './businesses.ts'
import { bySelf } from './follow.ts'
import { saveOrder } from './orders.ts'
import { requireYear } from './statements.ts'
import { requireVatAccounts, takeVat, vatAccountsOf, vatPlaces } from './vatAccounts.ts'
import { keyView, longUse } from './vatKeys.ts'

/** Entries that bring monthly sums of the municipality into the books of a business. */
export const repeated = 'public:town:%'

const files = (c: Client): boolean => isPublic(c) && configOf(c).vat !== null
/** The municipality and all its businesses are one entrepreneur with one return (§ 2 Abs. 1 Satz 2 UStG). Until it files one, a business goes on filing its own. */
export function joinBusinesses(): void {
  onJoinedVat({
    books: (db, client) => (files(client) ? db.all<{ booksId: number }>('SELECT booksId FROM publicActivities WHERE clientId = ? AND booksId IS NOT NULL ORDER BY booksId', [client.id]).map((r) => ({ client: getClient(db, r.booksId), repeats: repeated })) : []),
    filer: (db, client) => {
      const town = client.legalForm === 'bga' ? db.value<number>('SELECT clientId FROM publicActivities WHERE booksId = ?', [client.id]) : null
      const c = town ? getClient(db, town) : null
      return c && files(c) ? c : null
    },
  })
}

interface Setup {
  method: 'soll' | 'ist'
  period: 'month' | 'quarter' | 'none'
  extension: boolean
  product: string
  received: string
  refunded: string
  paid: string
  remitted: string
}
/** Turns the VAT on: accounts of the state chart take over the work of the standard tax accounts, so that journal and VAT return find them. */
export function setUpVat(b: Books, i: Setup): void {
  requireProduct(b, i.product)
  for (const [place, side] of [['received', 'receipt'], ['refunded', 'receipt'], ['paid', 'payment'], ['remitted', 'payment']] as const) requireAccount(b, i[place], [side], place)
  const places = requireVatAccounts(b.profile)
  const open = () => b.db.value("SELECT 1 FROM publicItems i WHERE i.clientId = ? AND i.direction = 'in' AND i.cancelled = 0 AND i.tax <> 0 AND i.amount <> (SELECT COALESCE(SUM(s.amount), 0) FROM publicSettlements s WHERE s.itemId = i.id AND s.reversed = 0) LIMIT 1", [b.clientId])
  if (b.config.vat && b.client.vatMethod !== i.method && (balanceOf(b, places.pending) || open())) throw new AppError('Es gibt noch offene Rechnungen mit Umsatzsteuer. Die Besteuerung lässt sich erst wechseln, wenn sie bezahlt sind, sonst zählt ihre Steuer doppelt oder gar nicht (§ 20 Satz 3 UStG).', 'method')
  const chart = getChart(b.db, b.client)
  const does = duties(b.client.chart)
  const special = { input: { kind: 'tax_in' as const, ustva: '66' }, adjust: { kind: 'tax_in' as const, ustva: '64' }, output: {}, office: {}, pending: {} }
  b.db.tx(() => {
    const { kept } = registerAccounts(b.db, b.client, [
      ...ownVatAccounts.map(({ place, name, kind }) => ({ nr: places[place], name: chart.get(places[place])?.name ?? name, kind, ...special[place as keyof typeof special], does: does[place as keyof typeof does], auto: null })),
      ...[places.cost].map((nr) => ({ nr, name: chart.get(nr)!.name, kind: 'expense' as const, does: does.cost, auto: null })),
      // Claims nobody pays also show up in Kennzahl 50 of the return.
      { nr: b.profile.accounts.allowance, name: chart.get(b.profile.accounts.allowance)!.name, kind: 'expense' as const, ustvaInfo: '50', auto: null },
    ], { source: `public:${b.config.state!.toLowerCase()}` })
    const lost = kept.find((k) => [places.input, places.adjust, places.output, places.office, places.pending].includes(k.nr))
    if (lost) throw new AppError(`Konto ${lost.nr}: ${lost.reason} Die Umsatzsteuer braucht dieses Konto. Bitte buchen Sie den Bestand um oder beginnen Sie im neuen Jahr.`)
    b.db.update('clients', b.clientId, { vatMethod: i.method, vatPeriod: i.period, vatExtension: i.extension })
    saveConfig(b.db, b.clientId, { ...b.config, vat: { product: i.product, received: i.received, refunded: i.refunded, paid: i.paid, remitted: i.remitted } })
    for (const a of activities(b)) if (a.booksId) takeVat(b.db, a.booksId)
  })
}
const settled = 'public:vat:'
/** Credit positive. A balance carried into a new year is the same money, so it counts once. */
const balanceOf = (b: Books, account: string, to = '9999-12-31'): Cents =>
  b.db.value<number>("SELECT SUM(p.credit - p.debit) FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND p.account = ? AND p.date <= ? AND e.origin IS NOT 'public:carry'", [b.clientId, account, to]) ?? 0
/** Tax of a period on one account, credit positive. What only the annual return takes stays out of the periods. */
function taxOn(db: Db, clientId: number, account: string, from: string, to: string, annual: boolean, skip: string): Cents {
  return db.value<number>(
    `SELECT SUM(p.credit - p.debit) FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND p.account = ? AND p.date BETWEEN ? AND ? AND p.phase <> 'open' AND (e.origin IS NULL OR (e.origin NOT LIKE ? AND (? = 1 OR e.origin NOT LIKE ?)))`,
    [clientId, account, from, to, skip, annual ? 1 : 0, `${annualOnly}%`],
  ) ?? 0
}
const signedEntry = (date: string, account: string, contra: string, debit: Cents, text: string, origin: string, cost1: string | null = null): EntryInput => ({ date, amount: Math.abs(debit), side: debit > 0 ? 'S' : 'H', account, contra, cost1, text: text.slice(0, 60), origin })
const isYear = (period: string) => period.length === 4

interface Move {
  account: string
  contra: string
  debit: Cents
  product?: string
}
/** Entries that move the tax of a period to the account of the tax office, less what an earlier run has moved. */
function missing(db: Db, clientId: number, moves: Move[], period: string, origin: string): Move[] {
  const { from, to } = periodRange(period)
  return moves.map((m) => {
    const done = db.value<number>(
      `SELECT SUM(CASE WHEN (side = 'S') = (account = $account) THEN amount ELSE -amount END) FROM entries WHERE clientId = $clientId AND reversal = 0 AND id NOT IN (SELECT reversalOf FROM entries WHERE clientId = $clientId AND reversalOf IS NOT NULL) AND ((account = $account AND contra = $contra) OR (account = $contra AND contra = $account)) AND origin ${isYear(period) ? 'LIKE $origin AND date BETWEEN $from AND $to' : '= $origin AND $from <= $to'}`,
      { clientId, account: m.account, contra: m.contra, origin: isYear(period) ? `${origin}%` : `${origin}${period}`, from, to },
    ) ?? 0
    return { ...m, debit: m.debit - done }
  }).filter((m) => m.debit)
}

/** Once the year is settled, whatever changes in one of its months goes with the year. */
const yearSettled = (b: Books, year: string): boolean =>
  Boolean(b.db.value('SELECT 1 FROM entries WHERE (clientId = $id AND origin = $own) OR (clientId IN (SELECT booksId FROM publicActivities WHERE clientId = $id) AND origin = $theirs) LIMIT 1', { id: b.clientId, own: `${settled}${year}`, theirs: `public:town:vat:${year}` }))

/** Settles a period: output and input tax meet on the account of the tax office, businesses with own bookings owe their part. */
function plan(b: Books, period: string): { town: Move[]; books: { client: Client; settling: string; moves: Move[] }[] } {
  if (!isYear(period) && yearSettled(b, period.slice(0, 4))) return { town: [], books: [] }
  const p = vatPlaces(b)!
  const { from, to } = periodRange(period)
  const on = (account: string) => taxOn(b.db, b.clientId, account, from, to, isYear(period), `${settled}%`)
  const town: Move[] = [{ account: p.output, contra: p.office, debit: on(p.output) }, { account: p.input, contra: p.office, debit: on(p.input) }, { account: p.adjust, contra: p.office, debit: on(p.adjust) }]
  const books = activities(b).flatMap((a) => {
    if (!a.booksId || !a.settling) return []
    const client = getClient(b.db, a.booksId)
    const taxes = getChart(b.db, client).all().filter((x) => (x.kind === 'tax_in' || x.kind === 'tax_out') && x.ustva && x.ustva !== '39')
    const moves = taxes.map((x) => ({ account: x.nr, contra: a.settling!, debit: taxOn(b.db, client.id, x.nr, from, to, isYear(period), repeated) })).filter((m) => m.debit)
    return [{ client, settling: a.settling, moves }]
  })
  const owed = sum(books.flatMap((x) => x.moves.map((m) => m.debit)))
  town.push({ account: b.profile.accounts.receivablePublic, contra: p.office, debit: owed })
  // The form takes whole euros, so it differs from the accounts by cents.
  const form = isYear(period) ? filedReturn(b.db, b.clientId, 'ust', period) : null
  const rounding = !isYear(period) ? vatOf(b.db, b.client, period).rounding : form ? form.payable + (form.figures.E3011301 ?? 0) - sum(town.map((m) => m.debit)) : null
  if (rounding !== null) town.push({ account: p.cost, contra: p.office, debit: rounding, product: b.config.vat!.product })
  return { town: missing(b.db, b.clientId, town, period, settled), books: books.map((x) => ({ ...x, moves: missing(b.db, x.client.id, x.moves, period, 'public:town:vat:') })).filter((x) => x.moves.length) }
}
/** `may` gets the clients of the businesses it is about to post at. */
export function settlePeriod(b: Books, period: string, may: (booksIds: number[]) => void = () => {}): { count: number; books: number[] } {
  if (!vatPlaces(b)) throw new AppError('Die Umsatzsteuer ist noch nicht eingerichtet.')
  const { to } = periodRange(period)
  if (to >= today()) throw new AppError('Dieser Zeitraum läuft noch.')
  const { town, books } = plan(b, period)
  const ids = books.map((x) => x.client.id)
  may(ids)
  const text = `Umsatzsteuer ${periodLabel(period)}`
  return b.db.tx(() => {
    if (town.length) bySelf(() => post(b.db, b.clientId, town.map((m) => signedEntry(to, m.account, m.contra, m.debit, text, `${settled}${period}`, m.product)), { userId: b.userId, origin: 'vat' }))
    for (const x of books) post(b.db, x.client.id, x.moves.map((m) => signedEntry(to, m.account, m.contra, m.debit, text, `public:town:vat:${period}`)), { userId: b.userId, origin: 'vat' })
    return { count: town.length + sum(books.map((x) => x.moves.length)), books: ids }
  })
}

const orderOf = (b: Books, purpose: string) => b.db.one<{ id: number; nr: number; status: string }>("SELECT id, nr, status FROM publicOrders WHERE clientId = ? AND purpose = ? AND status <> 'cancelled' ORDER BY id DESC", [b.clientId, purpose])
/** An order to pay a tax, from the name of the tax office to the due day. The cash office acts on it like on any other. */
export function orderTax(b: Books, i: { purpose: string; amount: Cents; account: string; product: string; text: string; date: string; due: string }): number {
  if (!i.amount) throw new AppError('Hier ist nichts zu zahlen.')
  const before = orderOf(b, i.purpose)
  if (before) throw new AppError(`Dazu gibt es schon die Anordnung ${before.nr}.`)
  const name = `Finanzamt ${taxOffice(b.client.taxOffice)?.name ?? ''}`.trim().slice(0, 120)
  if (name === 'Finanzamt') throw new AppError('In den Stammdaten der Gemeinde fehlt das Finanzamt.')
  const direction = i.amount > 0 ? 'out' : 'in'
  const known = b.db.one<Partner>('SELECT * FROM partners WHERE clientId = ? AND kind = ? AND name = ?', [b.clientId, direction === 'out' ? 'supplier' : 'customer', name])
  const bank = officeBank(b.db, b.client.taxOffice)
  return saveOrder(b, {
    direction, date: i.date, due: i.due < i.date ? i.date : i.due, amount: Math.abs(i.amount), text: i.text, invoice: b.client.taxNumber ? `St.-Nr. ${b.client.taxNumber}` : null, product: i.product, account: i.account, measure: '', reservationId: null, documentId: null, purpose: i.purpose,
    partnerId: known?.id ?? null, person: known ? null : { name, street: null, zip: null, city: null, iban: bank?.iban ?? null, email: null },
  })
}
/** What the tax office still gets for a period: the filed amount, less what was ordered for an earlier version. */
function owedFor(b: Books, period: string): { amount: Cents; purpose: string } | null {
  const special = period.endsWith('-sva')
  const row = filedReturn(b.db, b.clientId, special ? 'sva' : isYear(period) ? 'ust' : 'ustva', special ? period.slice(0, 4) : period)
  if (!row) return null
  const before = b.db.value<number>("SELECT SUM(CASE WHEN direction = 'out' THEN amount ELSE -amount END) FROM publicOrders WHERE clientId = ? AND purpose LIKE ? AND purpose <> ? AND status <> 'cancelled'", [b.clientId, `vat:${period}:%`, `vat:${period}:${row.id}`]) ?? 0
  return { amount: row.payable - before, purpose: `vat:${period}:${row.id}` }
}
export function orderPeriod(b: Books, period: string, day = today()): number {
  const owed = owedFor(b, period)
  if (!owed) throw new AppError('Die Anmeldung für diesen Zeitraum ist noch nicht abgegeben.')
  const special = period.endsWith('-sva')
  const label = special ? `Sondervorauszahlung ${period.slice(0, 4)}` : `Umsatzsteuer ${periodLabel(period)}`
  return orderTax(b, { ...owed, account: vatPlaces(b)!.office, product: b.config.vat!.product, text: label, date: day, due: special ? `${period.slice(0, 4)}-02-10` : isYear(period) ? day : vatDue(b.client, period) })
}

/** Turnover and tax of the year by product, and by business where it keeps its own bookings. */
function partsOf(b: Books, year: number) {
  const names = new Map(b.db.all<{ nr: string; name: string }>('SELECT nr, name FROM publicProducts WHERE clientId = ?', [b.clientId]).map((p) => [p.nr, p.name]))
  const [from, to] = [`${year}-01-01`, `${year}-12-31`]
  const own = b.db.all<{ product: string | null; base: Cents; output: Cents; input: Cents }>(
    `SELECT e.cost1 AS product, SUM(CASE WHEN p.vatCode LIKE 'UST%' OR p.vatCode = 'SF' THEN p.vatBase ELSE 0 END) AS base, SUM(CASE WHEN p.vatRole = 'out' THEN p.credit - p.debit ELSE 0 END) AS output,
       SUM(CASE WHEN p.vatRole = 'in' OR (p.vatCode IS NULL AND p.account IN ($input, $adjust) AND (e.origin IS NULL OR e.origin NOT LIKE '${settled}%')) THEN p.debit - p.credit ELSE 0 END) AS input
     FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = $clientId AND p.date BETWEEN $from AND $to AND p.phase <> 'open' GROUP BY 1 HAVING base <> 0 OR output <> 0 OR input <> 0 ORDER BY 1`,
    { clientId: b.clientId, from, to, input: vatPlaces(b)!.input, adjust: vatPlaces(b)!.adjust },
  )
  const total = vatRows(b.db, b.client, from, to, true)
  const all = { base: sum(total.filter((r) => r.role === 'base' && r.code && /^(UST|SF)/.test(r.code)).map((r) => r.base)), output: sum(total.filter((r) => r.role === 'out').map((r) => r.tax)), input: -sum(total.filter((r) => r.role === 'in' || r.role === null).map((r) => r.tax)) }
  const rows = own.map((r) => ({ key: r.product ?? '', name: r.product ? `${r.product} ${names.get(r.product) ?? ''}` : 'Ohne Produkt', books: false, base: r.base, output: r.output, input: r.input }))
  const rest = { base: all.base - sum(rows.map((r) => r.base)), output: all.output - sum(rows.map((r) => r.output)), input: all.input - sum(rows.map((r) => r.input)) }
  return { rows, rest, all }
}
/** Income an activity is taxed with but no tax was booked for, and the other way round. */
function doubts(b: Books, year: number) {
  const { rows } = activityView(b, year)
  const taxedIncome = new Map(b.db.all<{ key: string; amount: Cents }>("SELECT e.cost1 || '|' || p.account AS key, SUM(p.credit - p.debit) AS amount FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND p.fiscalYearId = ? AND p.vatRole = 'base' AND p.vatCode LIKE 'UST%' GROUP BY 1", [b.clientId, requireYear(b, year).id]).map((r) => [r.key, r.amount]))
  // Under Ist-Versteuerung the base sits on the tax account, so the items say what was taxed.
  if (b.client.vatMethod === 'ist') for (const r of b.db.all<{ key: string; amount: Cents }>("SELECT product || '|' || account AS key, SUM(amount - tax) AS amount FROM publicItems WHERE clientId = ? AND direction = 'in' AND cancelled = 0 AND tax <> 0 AND substr(date, 1, 4) = ? GROUP BY 1", [b.clientId, String(year)])) taxedIncome.set(r.key, r.amount)
  return rows.flatMap((a): { name: string; kind: 'missing' | 'needless'; amount: Cents }[] => {
    const done = sum(a.products.flatMap((p) => a.accounts.map((nr) => taxedIncome.get(`${p}|${nr}`) ?? 0)))
    if (a.vat === 'taxed' && a.turnover > done) return [{ name: a.name, kind: 'missing', amount: a.turnover - done }]
    return (a.vat === 'free' || a.vat === 'exempt') && done > 0 ? [{ name: a.name, kind: 'needless', amount: done }] : []
  })
}

export const townVatApi = {
  townVat: body('rewe:read', { year: z.number().int() }, (c, i) => {
    const defaults = vatAccountsOf(c.profile)
    if (!defaults) return { ready: false as const, setup: null, financeNames }
    const chart = getChart(c.db, c.client)
    const label = (nr: string) => ({ nr, name: chart.get(nr)?.name ?? '' })
    const setup = { method: c.client.vatMethod === 'ist' ? 'ist' as const : 'soll' as const, period: c.client.vatPeriod, extension: Boolean(c.client.vatExtension), ...(c.config.vat ?? { product: '', received: defaults.received, refunded: defaults.refunded, paid: defaults.paid, remitted: defaults.remitted }) }
    if (!c.config.vat) return { ready: false as const, setup, financeNames }
    const periods = [...vatYear(c.db, c.client, i.year).filter((p) => p.state !== 'none' && p.state !== 'open').map((p) => ({ period: p.period, label: p.label, due: p.due, state: p.state as string, payable: p.payable })), ...yearRow(c, i.year)]
    return {
      ready: true as const, setup, financeNames, office: taxOffice(c.client.taxOffice)?.name ?? null, taxNumber: c.client.taxNumber,
      accounts: ownVatAccounts.map(({ place, name }) => ({ role: name, ...label(defaults[place]), balance: balanceOf(c, defaults[place], `${i.year}-12-31`) })),
      ...partsOf(c, i.year), doubts: doubts(c, i.year), keys: keyView(c, i.year), assets: longUse(c),
      businesses: joinedNames(c.db, c.client, seesBooks(c)),
      periods: periods.map((p) => {
        const todo = p.period.endsWith('-sva') ? { town: [], books: [] } : plan(c, p.period)
        const owed = owedFor(c, p.period)
        return { ...p, toSettle: todo.town.length + todo.books.length > 0, owed: owed && !orderOf(c, owed.purpose) ? owed.amount : 0, order: owed ? orderOf(c, owed.purpose) : null }
      }),
    }
  }),
  setUpVat: body('rewe:commit', { method: z.enum(['soll', 'ist']), period: z.enum(['month', 'quarter', 'none']), extension: z.boolean(), product: z.string(), received: z.string(), refunded: z.string(), paid: z.string(), remitted: z.string() }, (c, { clientId: _, ...i }: any) => {
    const books = activities(c).map((a) => a.booksId)
    requireBooks(c, books)
    setUpVat(c, i)
    c.audit('setup', 'publicVat', c.clientId, i)
    auditBooks(c, books, 'setup', 'publicVat', i)
    return true
  }),
  settleVat: body('rewe:write', { period: z.string() }, (c, i) => {
    const { count, books } = settlePeriod(c, i.period, (ids) => requireBooks(c, ids))
    c.audit('settle', 'publicVat', null, { ...i, count })
    auditBooks(c, books, 'settle', 'publicVat', i)
    return { count }
  }),
  orderVat: body('rewe:write', { period: z.string() }, (c, i) => {
    const id = c.db.tx(() => orderPeriod(c, i.period))
    c.audit('create', 'publicOrder', id, i)
    return { id }
  }),
}
/** The special prepayment at the start of the year and the annual return at its end. */
const yearRow = (b: Books, year: number) => {
  const [row, special] = [filedReturn(b.db, b.clientId, 'ust', String(year)), filedReturn(b.db, b.clientId, 'sva', String(year))]
  return [...(special ? [{ period: `${year}-sva`, label: `Sondervorauszahlung ${year}`, due: `${year}-02-10`, state: 'filed', payable: special.payable }] : []), ...(`${year}-12-31` < today() ? [{ period: String(year), label: `Jahr ${year}`, due: '', state: row ? 'filed' : 'ready', payable: row?.payable ?? 0 }] : [])]
}
