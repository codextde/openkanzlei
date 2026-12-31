import { z } from 'zod'
import { addDays, addMonths, daysInMonth, makeDate, today, weekday } from '../../../core/dates.ts'
import { percentOf, round, sum } from '../../../core/money.ts'
import { isWorkday, nextWorkday, type Place } from '../../../core/tax/deadlines.ts'
import type { Account } from '../../../core/ledger/types.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { dueItems } from '../booking/recurring.ts'
import { clientSetting, fiscalYearAt, saveClientSetting } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { openItems } from '../opos/service.ts'
import { yearBalances } from './positions.ts'
import { planData, planResult, type PlanRow } from './service.ts'

export const cashKinds = {
  customer: 'Kunden, offene Rechnungen',
  planIn: 'Kunden, geplanter Umsatz',
  income: 'Übrige Einzahlungen',
  supplier: 'Lieferanten, offene Rechnungen',
  planOut: 'Lieferanten, geplanter Einkauf',
  payroll: 'Löhne und Sozialabgaben',
  vat: 'Umsatzsteuer',
  tax: 'Ertragsteuern',
  loan: 'Zins und Tilgung',
  cost: 'Laufende Kosten',
  other: 'Sonstiges',
} as const
export type CashKind = keyof typeof cashKinds
export interface CashItem {
  /** Stable name of the source, so that a move or a hidden item survives the next calculation. */
  ref: string
  date: string
  /** Positive: money comes in. */
  amount: number
  kind: CashKind
  label: string
  /** Where the figure comes from. */
  source: 'opos' | 'recurring' | 'books' | 'plan' | 'own'
  moved?: boolean
  hidden?: boolean
  id?: number
}
export interface LiquiditySettings {
  creditLine: number
  minimum: number
  /** Days customers usually pay after the due date. */
  delay: number
  discount: boolean
  plan: boolean
}
const defaults: LiquiditySettings = { creditLine: 0, minimum: 0, delay: 5, discount: true, plan: true }
export const liquiditySettings = (c: Client) => clientSetting(c, 'liquidity', defaults)

const inMonth = (month: string, day: number) => makeDate(Number(month.slice(0, 4)), Number(month.slice(5)), Math.min(day, daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5)))))
/** The last banking day of a month, or the nth from the end. */
function lastWorkday(month: string, n: number, place: Place): string {
  let date = inMonth(month, 31)
  for (let left = n; ; date = addDays(date, -1)) if (isWorkday(date, place) && --left === 0) return date
}
const placeOf = (c: Client) => c.state as Place
const monthOf = (d: string, offset = 0) => addMonths(`${d.slice(0, 7)}-01`, offset).slice(0, 7)
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!

/** Payments that came every month: same account, similar text and amount in each of the last three finished months. */
export function recurringPayments(db: Db, c: Client, asOf: string): { account: string; text: string; amount: number; day: number; kind: CashKind }[] {
  const chart = getChart(db, c)
  const first = monthOf(asOf, -3)
  const rows = db.all<{ date: string; amount: number; side: string; account: string; contra: string; text: string | null }>(
    "SELECT date, amount, side, account, contra, text FROM entries WHERE clientId = ? AND phase = 'run' AND reversal = 0 AND book IN ('all','hgb') AND date >= ? AND date < ? AND COALESCE(origin, '') NOT LIKE 'recurring:%'",
    [c.id, `${first}-01`, `${monthOf(asOf)}-01`],
  )
  const groups = new Map<string, { account: string; text: string; items: { month: string; day: number; amount: number }[] }>()
  for (const r of rows) {
    const money = [r.account, r.contra].map((nr) => Boolean(chart.get(nr)?.bank))
    if (money[0] === money[1]) continue
    const other = money[0] ? r.contra : r.account
    const info = chart.get(other)
    if (!info || info.kind === 'customer' || info.kind === 'supplier' || info.cash || info.kind === 'tax_in' || info.kind === 'tax_out' || /^Umsatzsteuer/.test(info.name)) continue
    const text = (r.text ?? info.name).replace(/\d+/g, '').replace(/\b(Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)\b/g, '').replace(/\s+/g, ' ').trim()
    const key = `${other}|${text.toLowerCase()}`
    const group = groups.get(key) ?? { account: other, text: text || info.name, items: [] }
    group.items.push({ month: r.date.slice(0, 7), day: Number(r.date.slice(8)), amount: (r.side === 'S') === money[0] ? r.amount : -r.amount })
    groups.set(key, group)
  }
  return [...groups.values()].flatMap(({ account, text, items }) => {
    const months = [...new Set(items.map((i) => i.month))]
    if (months.length < 3 || items.length > 3 * 2) return []
    const info = chart.get(account)!
    const sums = months.map((m) => sum(items.filter((i) => i.month === m).map((i) => i.amount)))
    const middle = median(sums)
    const kind = kindOf(info, middle)
    const tolerance = kind === 'payroll' ? 0.4 : 0.35
    if (middle === 0 || sums.some((s) => Math.abs(s - middle) > Math.abs(middle) * tolerance)) return []
    return [{ account, text, amount: round(sum(sums) / sums.length), day: median(items.map((i) => i.day)), kind }]
  })
}

function openItemPayments(db: Db, c: Client, asOf: string, s: LiquiditySettings): CashItem[] {
  const place = placeOf(c)
  return openItems(db, c.id, { asOf }).map((o) => {
    const out = o.kind === 'supplier'
    const early = out && s.discount && o.discount > 0 && o.discountUntil !== null && o.discountUntil >= asOf
    const due = early ? o.discountUntil! : out ? o.dueDate : addDays(o.dueDate, s.delay)
    // What should have been paid already is expected with the next week's payments.
    const date = due < asOf ? addDays(asOf, out ? 1 : 7) : due
    return { ref: `opos:${o.entryId}`, date: nextWorkday(date, place), amount: (out ? -1 : 1) * (o.open - (early ? o.discount : 0)), kind: out ? 'supplier' : 'customer', label: `${o.name}${o.doc1 ? `, ${o.doc1}` : ''}`, source: 'opos' }
  })
}

/** VAT of finished months as booked, of later ones at the average of the last three. The running month counts what is booked already when that is more. */
function vatPayments(db: Db, c: Client, asOf: string, end: string): CashItem[] {
  if (c.vatMethod === 'none' || (c.vatPeriod !== 'month' && c.vatPeriod !== 'quarter')) return []
  const chart = getChart(db, c)
  const place = placeOf(c)
  const byMonth = new Map<string, number>()
  for (const r of db.all<{ account: string; month: string; amount: number }>("SELECT account, substr(date, 1, 7) AS month, SUM(credit - debit) AS amount FROM postings WHERE clientId = ? AND phase = 'run' AND date >= ? AND vatRole IN ('in','out') GROUP BY 1, 2", [c.id, `${monthOf(asOf, -6)}-01`])) {
    if (['tax_in', 'tax_out'].includes(chart.get(r.account)?.kind ?? '')) byMonth.set(r.month, (byMonth.get(r.month) ?? 0) + r.amount)
  }
  const usual = round(sum([1, 2, 3].map((n) => byMonth.get(monthOf(asOf, -n)) ?? 0)) / 3)
  const amountOf = (month: string) => {
    const booked = byMonth.get(month) ?? 0
    return month < monthOf(asOf) ? booked : month === monthOf(asOf) ? Math.max(booked, usual) : usual
  }
  const items: CashItem[] = []
  const step = c.vatPeriod === 'month' ? 1 : 3
  for (let n = -5; n <= 4; n++) {
    const month = monthOf(asOf, n)
    if (step === 3 && Number(month.slice(5)) % 3 !== 0) continue
    const due = nextWorkday(inMonth(monthOf(`${month}-01`, 1 + (c.vatExtension ? 1 : 0)), 10), place)
    if (due < asOf || due > end) continue
    const amount = sum(Array.from({ length: step }, (_, k) => amountOf(monthOf(`${month}-01`, -k))))
    if (amount) items.push({ ref: `vat:${month}`, date: due, amount: -amount, kind: 'vat', label: `Umsatzsteuer ${step === 3 ? `${Number(month.slice(5)) / 3}. Quartal ${month.slice(0, 4)}` : `${month.slice(5)}/${month.slice(0, 4)}`}${month < monthOf(asOf) ? '' : ', geschätzt'}`, source: 'books' })
  }
  return items
}

/** Net pay, wage tax and social security from the balances of their accounts, when the books show no regular payment. */
function payrollPayments(db: Db, c: Client, asOf: string, end: string, covered: Set<string>): CashItem[] {
  const place = placeOf(c)
  const chart = getChart(db, c)
  const accounts = c.chart === 'skr03' ? { net: '1740', tax: '1741', social: '1742' } : { net: '3720', tax: '3730', social: '3740' }
  const items: CashItem[] = []
  for (const [part, raw] of Object.entries(accounts) as [keyof typeof accounts, string][]) {
    const nr = chart.std(raw)
    if (covered.has(nr)) continue
    const last = db.value<number>("SELECT SUM(credit) FROM postings WHERE clientId = ? AND account = ? AND phase = 'run' AND substr(date, 1, 7) = (SELECT MAX(substr(date, 1, 7)) FROM postings WHERE clientId = ? AND account = ? AND credit > 0 AND date < ? AND date >= ?)", [c.id, nr, c.id, nr, asOf, `${monthOf(asOf, -2)}-01`])
    if (!last) continue
    const label = { net: 'Auszahlung Löhne und Gehälter', tax: 'Lohnsteuer-Anmeldung', social: 'Sozialversicherung' }[part]
    for (let n = 0; n <= 4; n++) {
      const month = monthOf(asOf, n)
      // Wage tax on the 10th of the next month (§ 41a EStG), contributions on the third-last banking day (§ 23 SGB IV).
      const date = part === 'tax' ? nextWorkday(inMonth(month, 10), place) : lastWorkday(month, part === 'social' ? 3 : 1, place)
      if (date >= asOf && date <= end) items.push({ ref: `payroll:${part}:${month}`, date, amount: -last, kind: 'payroll', label, source: 'books' })
    }
  }
  return items
}

const kindOf = (info: Account | undefined, amount: number): CashKind =>
  info?.bwa === 'personal' || info?.hgb === 'passiva.C.8.sv' || /Lohn|Gehalt/.test(info?.name ?? '') ? 'payroll' : info?.bwa === 'zinsaufwand' || info?.hgb === 'passiva.C.2' ? 'loan' : info?.bwa === 'steuern_ee' ? 'tax' : amount > 0 ? 'income' : 'cost'

/** Recurring entries that are set up in the booking module and touch a bank account or a customer or supplier. */
function plannedEntries(db: Db, c: Client, asOf: string, end: string): CashItem[] {
  const place = placeOf(c)
  const chart = getChart(db, c)
  return dueItems(db, c.id, end).flatMap(({ id, month, name, entry }): CashItem[] => {
    const account = chart.get(entry.account)
    const contra = chart.get(entry.contra)
    const money = account?.bank ? account : contra?.bank ? contra : null
    const person = [account, contra].find((a) => a?.kind === 'customer' || a?.kind === 'supplier')
    const own = money ?? person
    if (!own || (account?.bank && contra?.bank) || entry.book === 'tax' || entry.book === 'calc') return []
    // Debit on the bank is money in; an invoice to a customer is debit too and comes in later.
    const amount = (entry.side === 'S') === (own === account) ? entry.amount : -entry.amount
    const date = nextWorkday(money ? entry.date : addDays(entry.date, 14), place)
    return date < asOf || date > end ? [] : [{ ref: `entry:${id}:${month}`, date, amount, kind: money ? kindOf(own === account ? contra : account, amount) : person!.kind === 'customer' ? 'income' : 'cost', label: name, source: 'recurring' }]
  })
}

/** Turnover and purchases that are planned but not invoiced yet, and the tax prepayments of the plan. */
function plannedPayments(db: Db, c: Client, asOf: string, end: string): CashItem[] {
  const place = placeOf(c)
  const items: CashItem[] = []
  const seen = new Set<string>()
  const plans = db.all<PlanRow>('SELECT p.* FROM businessPlans p JOIN fiscalYears f ON f.id = p.fiscalYearId WHERE p.clientId = ? AND p.active = 1 ORDER BY f.start DESC', [c.id])
  for (const { params, result } of readRows('Planung', plans, (plan) => ({ params: planData(plan).params, result: planResult(db, c.id, plan) }))) {
    result.months.forEach((month, m) => {
      if (month < monthOf(asOf) || `${month}-01` > end || seen.has(month)) return
      seen.add(month)
      const length = daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5)))
      for (const [row, kind, days] of [['umsatz', 'planIn', params.customerDays], ['material', 'planOut', params.supplierDays]] as const) {
        const net = result.rows[row]![m]!
        const gross = net + percentOf(net, params.vatMethod === 'none' ? 0 : (params.vat[row] ?? 0))
        // Four invoices a month stand for many.
        ;[7, 14, 21, length].forEach((day, k) => {
          const invoiced = inMonth(month, day)
          const date = nextWorkday(addDays(invoiced, days), place)
          if (invoiced > asOf && date <= end) items.push({ ref: `plan:${row}:${month}:${k}`, date, amount: (kind === 'planIn' ? 1 : -1) * round(gross / 4), kind, label: `${row === 'umsatz' ? 'Umsatz' : 'Einkauf'} laut Planung ${month.slice(5)}/${month.slice(0, 4)}`, source: 'plan' })
        })
      }
      const prepayment = nextWorkday(inMonth(month, 10), place)
      if (params.taxPrepayment && Number(month.slice(5)) % 3 === 0 && prepayment >= asOf && prepayment <= end) items.push({ ref: `plan:tax:${month}`, date: prepayment, amount: -params.taxPrepayment, kind: 'tax', label: 'Vorauszahlung Ertragsteuern', source: 'plan' })
    })
  }
  return items
}

interface OwnItem {
  id: number
  name: string
  amount: number
  kind: CashKind
  date: string
  repeat: 'none' | 'week' | 'month' | 'quarter' | 'year'
  until: string | null
  active: number
}
const ownItems = (db: Db, clientId: number) => db.all<OwnItem>('SELECT id, name, amount, kind, date, repeat, until, active FROM liquidityItems WHERE clientId = ? ORDER BY date', [clientId])
function ownPayments(db: Db, clientId: number, asOf: string, end: string): CashItem[] {
  return ownItems(db, clientId).filter((o) => o.active).flatMap((o) => {
    const dates: string[] = []
    const next = (n: number) => (o.repeat === 'week' ? addDays(o.date, 7 * n) : addMonths(o.date, { none: 0, month: 1, quarter: 3, year: 12 }[o.repeat as 'none'] * n))
    for (let n = 0; n < 600; n++) {
      const date = next(n)
      if (date > end || (o.until && date > o.until)) break
      if (date >= asOf) dates.push(date)
      if (o.repeat === 'none') break
    }
    return dates.map((date): CashItem => ({ ref: `own:${o.id}:${date}`, date, amount: o.amount, kind: o.kind, label: o.name, source: 'own', id: o.id }))
  })
}

/** Thirteen weeks from Monday of this week: money today, what comes in and what goes out. */
export function liquidityPreview(db: Db, c: Client, asOf = today()) {
  const place = placeOf(c)
  const settings = liquiditySettings(c)
  const chart = getChart(db, c)
  const start = addDays(asOf, 1 - weekday(asOf))
  const end = addDays(start, 13 * 7 - 1)
  const fy = fiscalYearAt(db, c.id, asOf) ?? db.one<NonNullable<ReturnType<typeof fiscalYearAt>>>('SELECT * FROM fiscalYears WHERE clientId = ? AND start <= ? ORDER BY start DESC LIMIT 1', [c.id, asOf])
  if (!fy) throw new AppError('Es gibt noch kein Wirtschaftsjahr.')
  const accounts = [...yearBalances(db, c, fy).accounts].flatMap(([nr, balance]) => {
    const info = chart.get(nr)
    return info && (info.bank || info.cash) && balance ? [{ nr, name: info.name, balance }] : []
  })
  const regular = recurringPayments(db, c, asOf)
  const items: CashItem[] = [...openItemPayments(db, c, asOf, settings), ...vatPayments(db, c, asOf, end), ...payrollPayments(db, c, asOf, end, new Set(regular.map((r) => r.account)))]
  for (const r of regular) {
    for (let n = 0; n <= 4; n++) {
      const date = nextWorkday(inMonth(monthOf(asOf, n), r.day), place)
      if (date >= asOf && date <= end) items.push({ ref: `rec:${r.account}:${r.text}:${monthOf(asOf, n)}`, date, amount: r.amount, kind: r.kind, label: r.text, source: 'recurring' })
    }
  }
  items.push(...plannedEntries(db, c, asOf, end))
  if (settings.plan) items.push(...plannedPayments(db, c, asOf, end))
  items.push(...ownPayments(db, c.id, asOf, end))
  const moves = new Map(db.all<{ ref: string; date: string | null; hidden: number }>('SELECT ref, date, hidden FROM liquidityMoves WHERE clientId = ?', [c.id]).map((m) => [m.ref, m]))
  for (const item of items) {
    const move = moves.get(item.ref)
    if (move?.date) Object.assign(item, { date: move.date < asOf ? asOf : move.date, moved: true })
    if (move?.hidden) item.hidden = true
  }
  let balance = sum(accounts.map((a) => a.balance))
  const opening = balance
  const weeks = Array.from({ length: 13 }, (_, w) => {
    const from = addDays(start, 7 * w)
    const to = addDays(from, 6)
    const own = items.filter((i) => !i.hidden && i.date >= from && i.date <= to)
    const byKind = Object.fromEntries((Object.keys(cashKinds) as CashKind[]).map((k) => [k, sum(own.filter((i) => i.kind === k).map((i) => i.amount))])) as Record<CashKind, number>
    const before = balance
    balance += sum(own.map((i) => i.amount))
    return { from, to, opening: before, byKind, closing: balance }
  })
  const lowest = weeks.reduce((a, b) => (b.closing < a.closing ? b : a))
  return { asOf, accounts, opening, weeks, items: items.filter((i) => i.date <= end).sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount), settings, lowest: { week: lowest.from, amount: lowest.closing }, own: ownItems(db, c.id), lastEntry: db.value<string>("SELECT MAX(e.date) FROM entries e WHERE e.clientId = ? AND e.phase = 'run' AND e.date <= ?", [c.id, asOf]) }
}
export type LiquidityPreview = ReturnType<typeof liquidityPreview>

export const liquidityApi = {
  liquidity: client('beratung:read', {}, (c) => liquidityPreview(c.db, c.client)),
  saveLiquiditySettings: client('beratung:write', { creditLine: zCents.nonnegative(), minimum: zCents, delay: z.number().int().min(-30).max(180), discount: z.boolean(), plan: z.boolean() }, (c, i) => {
    saveClientSetting(c.db, c.clientId, 'liquidity', i)
    c.audit('setting', 'liquidity', c.clientId, i)
    return true
  }),
  saveCashItem: client('beratung:write', { id: zId.optional(), name: z.string().trim().min(1).max(80), amount: zCents.refine((n) => n !== 0, 'Betrag fehlt'), kind: z.enum(Object.keys(cashKinds) as [CashKind]), date: zDate, repeat: z.enum(['none', 'week', 'month', 'quarter', 'year']), until: zDate.nullable(), active: z.boolean() }, (c, i) => {
    const { id, ...row } = i
    if (id && !c.db.value('SELECT id FROM liquidityItems WHERE id = ? AND clientId = ?', [id, c.clientId])) throw new AppError('Diesen Eintrag gibt es nicht.')
    const saved = id ?? c.db.insert('liquidityItems', { clientId: c.clientId, ...row })
    if (id) c.db.update('liquidityItems', id, row)
    c.audit('save', 'cashItem', saved, i)
    return { id: saved }
  }),
  removeCashItem: client('beratung:write', { id: zId }, (c, i) => {
    c.audit('delete', 'cashItem', i.id)
    return c.db.run('DELETE FROM liquidityItems WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes > 0
  }),
  /** Expects a payment on another day, or leaves it out. Neither changes the open item. */
  moveCashItem: client('beratung:write', { ref: z.string().min(3).max(200), date: zDate.nullable(), hidden: z.boolean() }, (c, i) => {
    c.db.run('DELETE FROM liquidityMoves WHERE clientId = ? AND ref = ?', [c.clientId, i.ref])
    if (i.date || i.hidden) c.db.insert('liquidityMoves', { clientId: c.clientId, ...i })
    c.audit('move', 'cashItem', i.ref, i)
    return true
  }),
}
