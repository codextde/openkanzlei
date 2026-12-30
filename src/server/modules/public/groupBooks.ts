import { add, type Mutual, type Positions } from '../../../core/costing/consolidation.ts'
import type { FlowDetails } from '../../../core/costing/groupFlow.ts'
import { type Influence, quotaOf } from '../../../core/costing/methods.ts'
import { isSummed } from '../../../core/costing/stake.ts'
import { addDays, addMonths, monthsBetween } from '../../../core/dates.ts'
import { percentOf, round, sum } from '../../../core/money.ts'
import { under } from '../../../core/public/accounts.ts'
import { kindOf, positionOf, tagged } from '../../../core/public/groupRows.ts'
import type { StateProfile } from '../../../core/public/state.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import type { Client } from '../../module.ts'
import { type FiscalYear, fiscalYearAt } from '../clients/index.ts'
import { type CompanyBooks, hgbReader, type Link, type Reader } from '../costing/companyBooks.ts'
import type { Company, Consolidation } from '../costing/consolidation.ts'
import { getChart } from '../ledger/chart.ts'
import { type Books, booksOf, profileOf } from './base.ts'
import { isOthers, items } from './items.ts'
import { financeValues, rowSum } from './plan.ts'
import { balanceAmounts, booked, openingAmounts } from './statements.ts'

/** An adjustment of the books of the town or of a body to what the group accounts of the town ask for. */
export interface Valuation {
  id: number
  /** Client whose books it changes. */
  bodyId: number
  day: string
  text: string
  /** Rows of the municipal statements, "a:1.2.1". */
  debit: string
  credit: string
  amount: number
  /** Stands in the following years as well; its income and expense are earlier results then. */
  lasting: number
  /** Written off again in equal parts over these years, against the row `wear`. */
  years: number | null
  wear: string | null
  /** First day it is written off, when that is not the day itself. */
  from?: string
}
export interface Body {
  id: number
  clientId: number
  /** Client that keeps its books here; null: only figures typed for it. */
  bodyId: number | null
  name: string
  kind: BodyKind
  /** Held through another body. */
  via: number | null
  influence: Influence
  /** Share of the holder in percent. */
  share: number
  /** What the holder paid for it. */
  price: number
  nominal: number | null
  /** Why it is not in the group accounts. */
  outside: string | null
  /** Own row for a position of its books. */
  rows: Record<string, string>
  texts: Record<string, string>
}
export const bodyKinds = {
  company: 'Gesellschaft (GmbH, AG, KG)', enterprise: 'Eigenbetrieb', facility: 'Eigenbetriebsähnliche Einrichtung', institution: 'Anstalt des öffentlichen Rechts, Kommunalunternehmen', union: 'Zweckverband', foundation: 'Rechtsfähige Stiftung', other: 'Andere Einrichtung',
} as const
export type BodyKind = keyof typeof bodyKinds
/** Without a legal personality of their own: their value stands among the special assets of the town. */
export const isOwn = (kind: BodyKind): boolean => kind === 'enterprise' || kind === 'facility'

type Row = Omit<Body, 'rows' | 'texts'> & { rows: string; texts: string }
export const bodiesOf = (db: Db, clientId: number): Body[] => db.all<Row>('SELECT * FROM publicBodies WHERE clientId = ? ORDER BY id', [clientId]).map((r) => ({ ...r, rows: json(r.rows, {}), texts: json(r.texts, {}) }))
export const valuationsOf = (db: Db, clientId: number): Valuation[] => db.all<Valuation>('SELECT id, bodyId, day, text, debit, credit, amount, lasting, years, wear FROM publicValuations WHERE clientId = ? ORDER BY day, id', [clientId])
/** Share of the town through all tiers, in percent. */
export function shareThrough(bodies: Pick<Body, 'id' | 'via' | 'share'>[], body: Pick<Body, 'via' | 'share'>, seen: number[] = []): number {
  const holder = body.via && !seen.includes(body.via) ? bodies.find((b) => b.id === body.via) : undefined
  return holder ? (body.share * shareThrough(bodies, holder, [...seen, holder.id])) / 100 : body.share
}

const asIncome = (id: string) => id.startsWith('guv.')
/** Position behind a row somebody has chosen. */
export function rowPosition(profile: StateProfile, key: string): string {
  const nr = key.slice(2)
  if (key.startsWith('r:')) {
    const row = [...profile.result, ...profile.resultNotes].find((r) => r.nr === nr)
    if (!row) return 'guv.8'
    return tagged(row.kind === 'in' ? (/Finanzerträge|^Zins/.test(row.label) ? 'guv.11' : 'guv.4') : /^Zins/.test(row.label) ? 'guv.13' : /Abschreibungen/.test(row.label) ? 'guv.7' : 'guv.8', key)
  }
  const kind = kindOf(profile, key[0] as 'a' | 'p', nr)
  return kind === 'aktiva.B.IV' ? kind : tagged(kind, key)
}

const wornBy = (v: Valuation, day: string): number => {
  const months = Math.max(1, Math.round(v.years! * 12))
  const from = v.from ?? v.day
  return day < from ? 0 : round((v.amount * Math.min(months, monthsBetween(from, day) + 1)) / months)
}
/** What was raised goes down again: an asset by its credit side, a debt by its debit side. */
const objectOf = (debit: string, credit: string): [id: string, side: 1 | -1] => (asIncome(debit) || debit.startsWith('passiva.A.') ? [credit, 1] : [debit, -1])

/** What the adjustments of one company amount to on a day, and what of it belongs to the year. */
export function valued(profile: StateProfile, list: Valuation[], day: string, start: string | null): Positions {
  const result: Positions = {}
  for (const v of list) {
    const now = start !== null && v.day >= start
    if (v.day > day || (!v.lasting && !now)) continue
    const put = (id: string, amount: number, fresh: boolean) => add(result, asIncome(id) && !fresh ? 'passiva.A.IV' : id, amount)
    const [debit, credit] = [rowPosition(profile, v.debit), rowPosition(profile, v.credit)]
    put(debit, v.amount, now)
    put(credit, -v.amount, now)
    if (!v.years || !v.wear) continue
    const before = wornBy(v, start === null ? day : addDays(start, -1))
    const current = wornBy(v, day) - before
    const [object, side] = objectOf(debit, credit)
    put(object, side * (before + current), true)
    put(rowPosition(profile, v.wear), -side * current, true)
    put('passiva.A.IV', -side * before, true)
  }
  return result
}

/** Books of a municipality in the positions the group accounts reckon with; every amount keeps its own row. */
function townBooks(b: Books, fy: FiscalYear | null, day: string, opening?: FiscalYear): CompanyBooks {
  const chart = getChart(b.db, b.client)
  const books: CompanyBooks = { start: fy?.start ?? day, positions: {}, unassigned: 0, overdraft: 0, parts: {} }
  const put = (account: string, amount: number) => {
    const id = positionOf(b.profile, account, chart.get(account)?.name ?? '', amount)
    if (id) add(books.positions, id, amount)
    else books.unassigned += amount
    if (amount < 0 && under(b.profile.liquid, account)) books.overdraft += amount
  }
  for (const [account, amount] of opening ? openingAmounts(b, opening) : balanceAmounts(b, fy!, day)) put(account, amount)
  if (fy) {
    const results = new Map<string, number>()
    for (const c of booked(b, fy, day)) if (under([...b.profile.classes.income, ...b.profile.classes.expense], c.account)) results.set(c.account, (results.get(c.account) ?? 0) + (under(b.profile.classes.income, c.account) ? -c.amount : c.amount))
    for (const [account, amount] of results) put(account, amount)
  }
  return books
}

/** What the town and a body show towards each other: open items and orders of the person that stands for the body, and accounts kept for it. */
function townMutual(b: Books, fy: FiscalYear | null, to: string, links: Link[], from: string): Mutual[] {
  const chart = getChart(b.db, b.client)
  const place = (account: string, amount: number) => positionOf(b.profile, account, chart.get(account)?.name ?? '', amount)
  const result: Mutual[] = []
  for (const other of new Set(links.filter((l) => l.clientId === b.clientId).map((l) => l.otherId))) {
    const slots: Record<Mutual['group'], Positions> = { debts: {}, operating: {}, financial: {} }
    const accounts = links.filter((l) => l.clientId === b.clientId && l.otherId === other).map((l) => l.account)
    const people = b.db.all<{ id: number; account: string }>('SELECT id, account FROM partners WHERE clientId = ? AND account IN (SELECT value FROM json_each(?))', [b.clientId, JSON.stringify(accounts)])
    const whole = accounts.filter((nr) => !people.some((p) => p.account === nr))
    const income = (account: string, amount: number) => {
      const id = place(account, amount)
      // What the town buys as an asset is own work of the group; profits paid out are taken out with the shares.
      if (amount > 0 && id && /^aktiva\.(A\.I|B\.I)[.I]/.test(id)) add(slots.operating, id.startsWith('aktiva.A') ? 'guv.3' : 'guv.2', amount)
      else if (id?.startsWith('guv.') && id !== 'guv.9') add(slots[/^guv\.1[13]/.test(id) ? 'financial' : 'operating'], id, amount)
    }
    for (const p of people) {
      for (const i of items(b, { day: to, partnerId: p.id, all: true })) {
        if (isOthers(i)) continue
        const sign = i.direction === 'in' ? 1 : -1
        if (!whole.includes(i.counter)) { const id = i.open ? place(i.counter, sign * i.open) : null; if (id && !asIncome(id)) add(slots.debts, id, sign * i.open) }
        if (fy && i.date >= from) income(i.account, -sign * (i.amount - (i.direction === 'in' ? i.tax : i.deducted)))
      }
    }
    if (whole.length) {
      const list = JSON.stringify(whole)
      const balances = fy ? balanceAmounts(b, fy, to) : openingAmounts(b, fiscalYearAt(b.db, b.clientId, addDays(to, 1))!)
      for (const nr of whole) { const amount = balances.get(nr) ?? 0; const id = amount ? place(nr, amount) : null; if (id && !asIncome(id)) add(slots.debts, id, amount) }
      if (fy) for (const r of b.db.all<{ account: string; amount: number }>(
        `SELECT p.account, SUM(p.debit - p.credit) AS amount FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = $clientId AND p.fiscalYearId = $fy AND p.phase <> 'open' AND p.date BETWEEN $from AND $to AND ($people = 0 OR COALESCE(e.origin, '') NOT LIKE 'public:item:%')
           AND (e.account IN (SELECT value FROM json_each($list)) OR e.contra IN (SELECT value FROM json_each($list))) GROUP BY p.account`,
        { clientId: b.clientId, fy: fy.id, from, to, list, people: people.length },
      )) if (r.amount && !whole.includes(r.account)) income(r.account, r.amount)
    }
    for (const group of ['debts', 'operating', 'financial'] as const) if (Object.keys(slots[group]).length) result.push({ owner: b.clientId, other, group, positions: slots[group] })
  }
  return result
}

const classes = [['intangible', 'aktiva.A.I.'], ['tangible', 'aktiva.A.II.'], ['financial', 'aktiva.A.III.']] as const
/** Depreciation, disposals and new loans of a municipality. Gains and losses that go straight to the reserve are in `direct`. */
export function townFlows(b: Books, fy: FiscalYear, to: string) {
  const chart = getChart(b.db, b.client)
  const place = (nr: string, amount = 1) => positionOf(b.profile, nr, chart.get(nr)?.name ?? '', amount) ?? ''
  const zero = () => ({ intangible: 0, tangible: 0, financial: 0 })
  const flows = { written: zero(), disposed: zero(), gain: 0, direct: 0, loansTaken: rowSum(financeValues(b, booked(b, fy, to)), b.profile.rows.loansIn), released: 0 }
  for (const r of b.db.all<{ account: string; contra: string; amount: number }>(
    `SELECT p.account, CASE WHEN e.account = p.account THEN e.contra ELSE e.account END AS contra, SUM(p.credit - p.debit) AS amount FROM postings p JOIN entries e ON e.id = p.entryId
     WHERE p.clientId = ? AND p.fiscalYearId = ? AND p.date <= ? AND p.phase <> 'open' GROUP BY 1, 2, p.credit > p.debit HAVING amount <> 0`, [b.clientId, fy.id, to])) {
    const [own, contra] = [place(r.account), place(r.contra)]
    if (own.startsWith('passiva.SP') && r.amount < 0) flows.released -= r.amount
    const name = classes.find(([, prefix]) => `${own}.`.startsWith(prefix))?.[0]
    if (!name || contra.startsWith('aktiva.A.')) continue
    const direct = contra.startsWith('passiva.A.')
    if (contra.startsWith('guv.7')) flows.written[name] += r.amount
    else if (asIncome(contra) || direct) {
      flows.disposed[name] += r.amount
      flows.gain -= r.amount
      if (direct) flows.direct -= r.amount
    } else if (r.amount > 0) flows.disposed[name] += r.amount
  }
  return flows
}

/** The adjustments of a group. One on the day of the purchase belongs to what was bought. */
export function adjustmentsOf(town: Books, groupId: number, purchase?: { bodyId: number; day: string }): Valuation[] {
  if (!groupId) return []
  const bought = new Map(town.db.all<{ clientId: number; acquired: string }>('SELECT clientId, acquired FROM groupMembers WHERE groupId = ?', [groupId]).map((m) => [m.clientId, m.acquired]))
  if (purchase) bought.set(purchase.bodyId, purchase.day)
  return valuationsOf(town.db, town.clientId).map((v) => (v.day === bought.get(v.bodyId) ? { ...v, day: addDays(v.day, -1), from: v.day } : v))
}
/** What the adjustments add to the fixed assets of a year: value at its start, added, taken off, written off before and in the year. */
export function adjustedAssets(profile: StateProfile, list: Valuation[], start: string, to: string): { id: string; opening: number; added: number; removed: number; wornBefore: number; worn: number }[] {
  return list.filter((v) => v.day <= to).flatMap((v) => {
    const [debit, credit] = [rowPosition(profile, v.debit), rowPosition(profile, v.credit)]
    const [object, side] = objectOf(debit, credit)
    const old = v.day < start
    if (old && !v.lasting && v.day < addMonths(start, -12)) return []
    return ([[debit, v.amount], [credit, -v.amount]] as const).filter(([id]) => id.startsWith('aktiva.A.')).map(([id, amount]) => {
      const wears = id === object && v.lasting && v.years && v.wear
      const wornBefore = wears ? -side * wornBy(v, addDays(start, -1)) : 0
      return { id, opening: old ? amount : 0, added: old ? 0 : amount, removed: old && !v.lasting ? amount : 0, wornBefore, worn: wears ? -side * wornBy(v, to) - wornBefore : 0 }
    })
  })
}

/** Reads every company of the group: a municipality by the rows of its state, the others by the HGB, with their own rows and the adjustments of the town. Group 0 is the books as they are, without adjustments. */
export function groupReader(town: Books, groupId: number, purchase?: { bodyId: number; day: string }): Reader {
  const { db, profile } = town
  const bodies = bodiesOf(db, town.clientId)
  const valuations = adjustmentsOf(town, groupId, purchase)
  const kept = new Map<number, Books | null>([[town.clientId, town]])
  /** Books of a client that is a municipality itself, such as a special purpose association. Its rows have to be those of the town. */
  const townOf = (c: Client) => {
    if (!kept.has(c.id)) kept.set(c.id, profileOf(db, c)?.state === profile.state ? { ...booksOf(db, c), profile } : null)
    return kept.get(c.id)!
  }
  const rowsOf = (c: Client) => bodies.find((x) => x.bodyId === c.id)?.rows ?? {}
  const moved = (c: Client, positions: Positions): Positions => {
    const rows = rowsOf(c)
    return Object.fromEntries(Object.entries(positions).map(([id, amount]) => [rows[id] && !id.startsWith('passiva.A.') ? tagged(id, rows[id]!) : id, amount]))
  }
  const adjusted = (c: Client, books: CompanyBooks, day: string, start: string | null): CompanyBooks => {
    const positions = moved(c, books.positions)
    for (const [id, amount] of Object.entries(valued(profile, valuations.filter((v) => v.bodyId === c.id), day, start))) add(positions, id, amount)
    return { ...books, positions }
  }
  const at: Reader['at'] = (_, c, day) => {
    const own = townOf(c)
    if (!own) { const books = hgbReader.at(db, c, day); return books && { ...books, ...adjusted(c, books, day, books.fy?.start ?? null) } }
    const fy = fiscalYearAt(db, c.id, day)
    const next = fy ? null : fiscalYearAt(db, c.id, addDays(day, 1))
    if (!fy && !next) return null
    return { ...adjusted(c, townBooks(own, fy, day, next ?? undefined), day, fy?.start ?? null), fy }
  }
  return {
    at,
    upTo: (_, c, fy, to) => { const own = townOf(c); return adjusted(c, own ? townBooks(own, fy, to) : hgbReader.upTo(db, c, fy, to), to, fy.start) },
    mutual: (_, c, fy, to, links, from) => { const own = townOf(c); return own ? townMutual(own, fy, to, links, from) : hgbReader.mutual(db, c, fy, to, links, from).map((m) => ({ ...m, positions: moved(c, m.positions) })) },
    openingMutual: (_, c, day, links) => { const own = townOf(c); return own ? townMutual(own, null, day, links, day) : hgbReader.openingMutual(db, c, day, links).map((m) => ({ ...m, positions: moved(c, m.positions) })) },
    distributed: (_, c, fy, from, to) => (townOf(c) ? 0 : hgbReader.distributed(db, c, fy, from, to)),
    details: (d, _, c, fy, to, skip, factor) => {
      const own = townOf(c)
      if (own) {
        const f = townFlows(own, fy, to)
        for (const [name] of classes) (d.written[name] += Math.round(factor * f.written[name]), d.disposed[name] += Math.round(factor * f.disposed[name]))
        d.disposalGain += Math.round(factor * f.gain)
        d.loansTaken += Math.round(factor * f.loansTaken)
      } else hgbReader.details(d, db, c, fy, to, skip, factor)
      for (const v of valuations) if (v.bodyId === c.id) valuedDetails(d, profile, v, to, fy.start, factor)
    },
    tiers: (stories, companies, holdings) => {
      const entries: Positions = {}
      for (const { body, company, stake, spans, rest } of heldThrough(bodies, stories, companies)) {
        add(entries, 'passiva.A.NB', rest)
        add(entries, holdings.get(body.bodyId!)!, -rest)
        if (!isSummed(stake.method)) continue
        const paid = sum(spans.map((s) => s.paid)) * quotaOf(stake)
        const others = percentOf(paid, body.share) - percentOf(paid, stake.share)
        const span = company.spans.at(-1)
        if (!others || !span) continue
        span.minorityResult -= others
        add(entries, 'guv.9', others)
        add(entries, 'passiva.A.IV', -others)
      }
      return entries
    },
  }
}

/** Bodies held through a company that also has other owners. It shows all of the shares, the group has reckoned with the part of the town; the rest was paid by the other owners. */
export function heldThrough(bodies: Body[], stories: Consolidation['stories'], companies: Company[]) {
  return stories.flatMap(({ member, stake, spans }) => {
    const body = bodies.find((x) => x.bodyId === member.clientId)
    const holder = body?.via ? bodies.find((x) => x.id === body.via) : undefined
    const company = companies.find((c) => c.id === holder?.bodyId)
    return body && holder && company && stake && shareThrough(bodies, holder) < 100 ? [{ body, company, stake, spans, rest: body.price - stake.cost }] : []
  })
}

/** Equity of a body on the evening before it was bought, with the adjustments of that day; null without books. */
export function equityBefore(town: Books, groupId: number, bodyId: number, day: string): number | null {
  const reader = groupReader(town, groupId, { bodyId, day })
  const client = getClient(town.db, bodyId)
  const fy = fiscalYearAt(town.db, bodyId, day)
  const books = reader.at(town.db, client, addDays(day, -1)) ?? (fy && reader.upTo(town.db, client, fy, day))
  if (!books || !Object.keys(books.positions).length) return null
  return -sum(Object.entries(books.positions).filter(([id]) => id.startsWith('passiva.A.') || id.startsWith('guv.')).map(([, v]) => v)) || 0
}

/** Depreciation and write-ups of the year that come from an adjustment. */
function valuedDetails(d: FlowDetails, profile: StateProfile, v: Valuation, to: string, start: string, factor: number): void {
  if (v.day > to) return
  const [debit, credit] = [rowPosition(profile, v.debit), rowPosition(profile, v.credit)]
  const written = (id: string, amount: number) => { for (const [name, prefix] of classes) if (id.startsWith(prefix)) d.written[name] += Math.round(factor * amount) }
  if (v.day >= start && asIncome(credit)) written(debit, -v.amount)
  if (v.day >= start && asIncome(debit)) written(credit, v.amount)
  if (!v.years || !v.wear || !v.lasting) return
  const [object, side] = objectOf(debit, credit)
  written(object, -side * (wornBy(v, to) - wornBy(v, addDays(start, -1))))
}
