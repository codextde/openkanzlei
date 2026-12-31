import { z } from 'zod'
import { addMonths, endOfMonth, formatMonth, today } from '../../../core/dates.ts'
import { round, sum } from '../../../core/money.ts'
import { bwaRow } from '../../../core/reports/bwa.ts'
import { position } from '../../../core/reports/statements.ts'
import { checkLimits, defaultLimits, type Finding, type WarningFacts, type WarningLimits } from '../../../core/reports/warnings.ts'
import { periodAt } from '../../../core/vat/periods.ts'
import { visibleClients } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { Failures } from '../../jobs.ts'
import { AppError, type Client, client, firm, zId, zMonth } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { clientSetting, type FiscalYear, fiscalYearAt, saveClientSetting } from '../clients/index.ts'
import { planFor } from '../costing/service.ts'
import { getChart } from '../ledger/chart.ts'
import { openItems } from '../opos/service.ts'
import { notify, peopleOf, requireStaff } from '../portal/service.ts'
import { getSetting, setSetting } from '../system/settings.ts'
import { vatDue, vatFigures, vatRhythmOf } from '../vat/service.ts'
import { accountOf, balancesAt, monthsOf } from './data.ts'
import { moneyMonths } from './figures.ts'
import { bwa, hgbStatement } from './service.ts'

export interface WarningSettings {
  /** Check by itself after every month. */
  active: boolean
  /** Findings go to the client's portal at once. */
  toClient: boolean
  /** null: the limits of the firm. */
  limits: WarningLimits | null
}
const settingsKey = 'reportWarnings'
export const warningSettings = (c: Client): WarningSettings => clientSetting(c, settingsKey, { active: true, toClient: false, limits: null })
export const firmLimits = (db: Db): WarningLimits => ({ ...defaultLimits, ...getSetting<Partial<WarningLimits>>(db, 'reports.limits', {}) })
const lastFullMonth = (day: string) => addMonths(`${day.slice(0, 7)}-01`, -1).slice(0, 7)

/** VAT of the months up to this one whose payment is still to come. */
function vatToPay(db: Db, c: Client, month: string): number {
  const end = endOfMonth(`${month}-01`)
  const months: string[] = []
  for (let m = month; months.length < 6; m = lastFullMonth(`${m}-01`)) {
    const rhythm = vatRhythmOf(c, Number(m.slice(0, 4)))
    if (!rhythm || c.vatMethod === 'none' || vatDue(c, periodAt(`${m}-01`, rhythm)) <= end) break
    months.push(m)
  }
  return Math.max(0, sum(Object.values(Object.groupBy(months, (m) => m.slice(0, 4))).flatMap((list) => [...vatFigures(db, c, list!).values()].map((v) => v.payable))))
}

/** Cash accounts that were below zero in the month: from which day, and the lowest point. */
function cashBelowZero(db: Db, c: Client, fy: FiscalYear, month: string): WarningFacts['cashBelowZero'] {
  const chart = getChart(db, c)
  const { opening } = balancesAt(db, c, fy, fy.start)
  const moves = db.all<{ account: string; date: string; amount: number }>("SELECT account, date, SUM(debit - credit) AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase <> 'open' AND date <= ? AND book IN ('all', 'hgb') GROUP BY account, date ORDER BY account, date", [c.id, fy.id, endOfMonth(`${month}-01`)])
  return [...new Set(moves.map((m) => m.account))].flatMap((nr) => {
    const account = accountOf(chart, nr)
    if (!account.cash) return []
    let balance = opening.get(nr) ?? 0
    const below = moves.filter((m) => m.account === nr).map((m) => ({ day: m.date, amount: (balance += m.amount) })).filter((d) => d.day.startsWith(month) && d.amount < 0)
    return below.length ? [{ nr, name: account.name, day: below[0]!.day, amount: Math.min(...below.map((d) => d.amount)) }] : []
  })
}

export function factsOf(db: Db, c: Client, fy: FiscalYear, month: string): WarningFacts {
  const b = bwa(db, c.id, fy, { month })
  const index = b.months.indexOf(month)
  const average = (id: string) => sum(bwaRow(b, id).months.slice(Math.max(0, index - 2), index + 1)) / Math.min(3, index + 1)
  const end = endOfMonth(`${month}-01`)
  const plan = planFor(db, c.id, fy.id).vorl_ergebnis
  const balance = c.profitMethod === 'bilanz' ? hgbStatement(db, c.id, fy, { to: end > fy.end ? fy.end : end }) : null
  const at = (id: string) => (balance ? (position(balance, id)?.amount ?? 0) : 0)
  const deficit = at('aktiva.F') + at('aktiva.G')
  return {
    month,
    money: moneyMonths(db, c, fy)[index]!,
    monthlyCosts: round(average('material') + average('gesamtkosten') - average('abschreibung') + average('zinsaufwand')),
    monthlyTurnover: round(average('umsatz')),
    result: bwaRow(b, 'vorl_ergebnis').cumulated,
    planned: plan ? sum(b.months.slice(0, index + 1).map((m) => plan[m] ?? 0)) : null,
    equity: balance && at('passiva.A') - deficit,
    total: balance && balance.total.aktiva - deficit,
    overdue: sum(openItems(db, c.id, { kind: 'customer', asOf: end }).filter((i) => i.dueDate < end && i.open > 0).map((i) => i.open)),
    vat: vatToPay(db, c, month),
    cashBelowZero: cashBelowZero(db, c, fy, month),
  }
}

interface CheckRow {
  id: number
  clientId: number
  month: string
  checkedAt: string
  /** 0: some entries of the month could still change. */
  locked: number
  findings: string
  clientAt: string | null
  doneAt: string | null
  note: string | null
}
export type WarningCheck = Omit<CheckRow, 'findings'> & { findings: Finding[] }
const read = (row: CheckRow): WarningCheck => ({ ...row, findings: json<Finding[]>(row.findings, []) })
function getCheck(db: Db, clientId: number, id: number): WarningCheck {
  const row = db.one<CheckRow>('SELECT * FROM reportChecks WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Prüfung gibt es nicht.')
  return read(row)
}
/** Entries of the month, and how many of them are still open. */
const stateOf = (db: Db, clientId: number, month: string) =>
  db.one<{ entries: number; open: number }>("SELECT COUNT(*) AS entries, COALESCE(SUM(journalNo IS NULL), 0) AS open FROM entries WHERE clientId = ? AND date BETWEEN ? AND ? AND phase = 'run'", [clientId, `${month}-01`, endOfMonth(`${month}-01`)])!

const pageOf = (clientId: number) => `/m/${clientId}/kennzahlen?ansicht=fruehwarnung`
function tellClient(db: Db, c: Client, check: WarningCheck, userId: number | null): void {
  notify(db, { clientId: c.id, to: 'client', permission: 'rewe:read', title: `Ihre Zahlen im ${formatMonth(check.month)}`, text: check.findings.map((f) => f.forClient).join('\n'), href: pageOf(c.id), except: userId })
  db.update('reportChecks', check.id, { clientAt: new Date().toISOString() })
}

interface News {
  client: Client
  month: string
  text: string
}
/** What stood out at one client is one line for whoever looks after it; several clients at once are one line as well. */
function tellFirm(db: Db, news: News[]): void {
  const people = Map.groupBy(news.flatMap((n) => peopleOf(db, n.client.id, 'firm', 'rewe:read').map((userId) => ({ userId, ...n }))), (n) => n.userId)
  for (const [userId, own] of people) {
    const names = [...new Set(own.map((n) => n.client.name))]
    if (names.length > 1) notify(db, { userId, title: `Frühwarnung: Kennzahlen von ${names.length} Mandanten`, text: names.slice(0, 5).join(', ') + (names.length > 5 ? ` und ${names.length - 5} weitere` : ''), href: '/auswertungen?ansicht=fruehwarnung' })
    else for (const { client: c, month, text } of own) notify(db, { userId, clientId: c.id, title: `Frühwarnung: ${c.name}, ${formatMonth(month)}`, text, href: pageOf(c.id) })
  }
}

/** Compares a month with the limits, keeps the outcome and tells people what is new. */
export function checkMonth(db: Db, c: Client, month: string, tell: (news: News[]) => void = (news) => tellFirm(db, news)): WarningCheck {
  const fy = fiscalYearAt(db, c.id, `${month}-01`) ?? fiscalYearAt(db, c.id, endOfMonth(`${month}-01`))
  if (!fy || !monthsOf(fy).includes(month)) throw new AppError(`Für ${formatMonth(month)} gibt es kein Wirtschaftsjahr.`, 'month')
  const settings = warningSettings(c)
  const findings = checkLimits(settings.limits ?? firmLimits(db), factsOf(db, c, fy, month))
  const { entries, open } = stateOf(db, c.id, month)
  const old = db.one<CheckRow>('SELECT * FROM reportChecks WHERE clientId = ? AND month = ?', [c.id, month])
  const known = new Set(old ? read(old).findings.map((f) => f.kind) : [])
  const fresh = findings.filter((f) => !known.has(f.kind))
  const row = { checkedAt: new Date().toISOString(), locked: entries > 0 && open === 0, findings: JSON.stringify(findings), ...(fresh.length ? { doneAt: null } : {}) }
  const id = old?.id ?? db.insert('reportChecks', { clientId: c.id, month, ...row })
  if (old) db.update('reportChecks', id, row)
  const check = getCheck(db, c.id, id)
  if (fresh.length) {
    tell([{ client: c, month, text: fresh.map((f) => f.text).join('\n') }])
    if (settings.toClient) tellClient(db, c, check, null)
  }
  return getCheck(db, c.id, id)
}

/**
 * Every finished month once: as soon as it is locked, at the latest on the 15th of the next month; and again when it gets locked
 * after that. Looks back three months for books that come late, but never before the first check of a client.
 */
export function checkAll(db: Db, day = today()): void {
  const last = lastFullMonth(day)
  const months = [0, -1, -2].map((n) => addMonths(`${last}-01`, n).slice(0, 7))
  const news: News[] = []
  const failed = new Failures('Frühwarnung aus den Kennzahlen')
  try {
    for (const c of db.all<Client>("SELECT * FROM clients WHERE archived = 0 AND legalForm <> 'privat'")) {
      try {
        checkClient(c)
      } catch (error) {
        failed.add(c.id, error)
      }
    }
  } finally {
    tellFirm(db, news)
  }
  failed.report(db)

  function checkClient(c: Client): void {
    if (!warningSettings(c).active) return
    const known = new Map(db.all<{ month: string; locked: number }>('SELECT month, locked FROM reportChecks WHERE clientId = ?', [c.id]).map((r) => [r.month, r.locked]))
    const due = months.filter((month) => {
      const { entries, open } = stateOf(db, c.id, month)
      const early = open > 0 && month === last && Number(day.slice(8)) < 15
      return entries > 0 && !early && !known.get(month) && (!known.has(month) || open === 0) && fiscalYearAt(db, c.id, `${month}-01`) !== null
    })
    const first = [...known.keys()].sort()[0]
    for (const month of first ? due.filter((m) => m >= first).reverse() : due.slice(0, 1)) db.tx(() => checkMonth(db, c, month, (own) => void news.push(...own)))
  }
}

const zPercent = z.number().min(0).max(1000).nullable()
const zLimits = z.object({ reach: z.number().min(0).max(36).nullable(), plan: zPercent, equity: z.number().min(0).max(100).nullable(), overdue: zPercent, vat: zPercent, cash: z.boolean() })

export const warningsApi = {
  /** People of the client see what was sent to them, in the words meant for them. */
  warnings: client('rewe:read', {}, (c): { settings: WarningSettings | null; firm: WarningLimits | null; checks: WarningCheck[] } => {
    const staff = c.user.kind === 'staff'
    const checks = readRows('Prüfung der Frühwarnung', c.db.all<CheckRow>(`SELECT * FROM reportChecks WHERE clientId = ? ${staff ? '' : 'AND clientAt IS NOT NULL'} ORDER BY month DESC LIMIT 24`, [c.clientId]), read)
    if (staff) return { settings: warningSettings(c.client), firm: firmLimits(c.db), checks }
    return { settings: null, firm: null, checks: checks.map((x) => ({ ...x, doneAt: null, note: null, findings: x.findings.map((f) => ({ ...f, text: f.forClient })) })) }
  }),
  saveWarnings: client('rewe:write', { active: z.boolean(), toClient: z.boolean(), limits: zLimits.nullable() }, (c, i) => {
    requireStaff(c.user)
    saveClientSetting(c.db, c.clientId, settingsKey, i)
    c.audit('setting', 'client', c.clientId, { reportWarnings: i })
    return true
  }),
  checkNow: client('rewe:write', { month: zMonth }, (c, i) => {
    requireStaff(c.user)
    return checkMonth(c.db, c.client, i.month)
  }),
  sendWarning: client('rewe:write', { id: zId }, (c, i) => {
    requireStaff(c.user)
    const check = getCheck(c.db, c.clientId, i.id)
    if (!check.findings.length) throw new AppError('In diesem Monat ist nichts aufgefallen.')
    tellClient(c.db, c.client, check, c.user.id)
    c.audit('publish', 'reportCheck', check.id, { month: check.month })
    return true
  }),
  finishWarning: client('rewe:write', { id: zId, note: z.string().trim().max(1000) }, (c, i) => {
    requireStaff(c.user)
    const check = getCheck(c.db, c.clientId, i.id)
    c.db.update('reportChecks', check.id, { doneAt: new Date().toISOString(), note: i.note || null })
    c.audit('finish', 'reportCheck', check.id, { note: i.note })
    return true
  }),
  /** The last check of every client. */
  firmWarnings: firm('rewe:read', {}, (c) => {
    const ids = visibleClients(c.db, c.user, 'rewe:read')
    const rows = new Map(readRows('Prüfung der Kennzahlen', c.db.all<CheckRow>('SELECT r.* FROM reportChecks r WHERE r.month = (SELECT MAX(month) FROM reportChecks WHERE clientId = r.clientId)').filter((r) => ids.includes(r.clientId)), (r) => [r.clientId, read(r)]))
    const clients = c.db.all<Client>("SELECT * FROM clients WHERE archived = 0 AND legalForm <> 'privat' ORDER BY number").filter((x) => ids.includes(x.id))
    return { limits: firmLimits(c.db), clients: readRows('Mandant', clients, (x) => ({ id: x.id, number: x.number, name: x.name, active: warningSettings(x).active, own: warningSettings(x).limits !== null, check: rows.get(x.id) ?? null })) }
  }),
  saveFirmLimits: firm('kanzlei:write', { limits: zLimits }, (c, i) => {
    setSetting(c.db, 'reports.limits', i.limits)
    c.audit('setting', 'reports.limits', null, i.limits)
    return true
  }),
}
