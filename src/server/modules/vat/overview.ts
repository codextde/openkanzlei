import { addDays, addMonths, today, year as yearOf } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import type { State } from '../../../core/tax/est.ts'
import { vatRhythm, vatSpecialPrepayment } from '../../../core/tax/deadlines.ts'
import { ossSchemes, type OssScheme } from '../../../core/vat/oss.ts'
import { periodAt, periodRange } from '../../../core/vat/periods.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { Failures } from '../../jobs.ts'
import type { Client } from '../../module.ts'
import type { FilingStatus } from '../elster/service.ts'
import { finishDeadline, setDeadline } from '../practice/service.ts'
import { ossDeadlines, ossDue, ossOld, ossPeriod, ossRef } from './oss.ts'
import { type PeriodState, specialPrepaymentOf, vatYear } from './returns.ts'
import { filedReturn, ossTitle, returnTitle, vatRhythmOf } from './service.ts'
import { exemptSales, totalTurnover } from './turnover.ts'
import { zmYear } from './zm.ts'

export interface DueReturn {
  clientId: number
  clientName: string
  clientNumber: number
  kind: 'ustva' | 'sva' | 'zm' | 'oss'
  scheme?: OssScheme
  period: string
  title: string
  due: string
  state: PeriodState
  /** Kz 83, tax or sum. */
  amount: number
  difference: number
  filingId: number | null
  filingStatus: FilingStatus | null
  /** Entries not locked yet, or sales without a VAT number. */
  openEntries: number
  issues: number
  /** One-Stop-Shop: foreign tax this return makes up for, because version 0.4.0 reported invoices wrongly. */
  short?: number
}

const base = (client: Client) => ({ clientId: client.id, clientName: client.name, clientNumber: client.number })
/** The month a period ends in: that is when its returns are made. */
const endsIn = (period: string, month: string) => periodRange(period).to.startsWith(month)

/** What a client has to hand in for a month. */
export function dueReturns(db: Db, client: Client, month: string): DueReturn[] {
  const year = Number(month.slice(0, 4))
  const list: DueReturn[] = []
  for (const p of vatYear(db, client, year)) {
    if (!endsIn(p.period, month) || p.state === 'none') continue
    list.push({ ...base(client), kind: 'ustva', period: p.period, title: returnTitle('ustva', p.period), due: p.due, state: p.state, amount: p.payable, difference: p.difference, filingId: p.filingId, filingStatus: p.filingStatus, openEntries: p.openEntries, issues: 0 })
  }
  if (month.endsWith('-12')) {
    const special = specialPrepaymentOf(db, client, year + 1)
    if (special && (special.amount || special.filed)) {
      list.push({ ...base(client), kind: 'sva', period: String(year + 1), title: `Sondervorauszahlung ${year + 1}`, due: special.due, state: special.filed ? 'filed' : special.filingId ? 'prepared' : special.complete ? 'ready' : 'open', amount: special.filed?.payable ?? special.amount, difference: 0, filingId: special.filingId, filingStatus: null, openEntries: 0, issues: 0 })
    }
  }
  if (client.vatMethod !== 'none') {
    for (const z of zmYear(db, client, year)) {
      if (!endsIn(z.period, month) || z.state === 'none') continue
      list.push({ ...base(client), kind: 'zm', period: z.period, title: returnTitle('zm', z.period), due: z.due, state: z.state, amount: z.total, difference: 0, filingId: z.filingId, filingStatus: null, openEntries: 0, issues: z.issues })
    }
  }
  for (const scheme of Object.keys(ossSchemes) as OssScheme[]) {
    const period = periodAt(`${month}-01`, ossSchemes[scheme].rhythm)
    if (!endsIn(period, month)) continue
    const q = ossPeriod(db, client, scheme, period)
    // A period is never filed twice: what changed goes into the next return.
    const old = scheme === 'eu' ? ossOld(db, client) : null
    if (q.state !== 'none') list.push({ ...base(client), kind: 'oss', scheme, period: q.period, title: ossTitle(scheme, q.period), due: q.due, state: q.state === 'changed' ? 'filed' : q.state, amount: q.tax, difference: 0, filingId: null, filingStatus: null, openEntries: 0, issues: q.problems.length, ...(old?.rows.length && old.next === period ? { short: old.short } : {}) })
  }
  const status = new Map(list.some((r) => r.filingId) ? db.all<{ id: number; status: FilingStatus }>(`SELECT id, status FROM filings WHERE clientId = ? AND id IN (${list.flatMap((r) => r.filingId ?? []).join(',')})`, [client.id]).map((f) => [f.id, f.status]) : [])
  return list.map((r) => ({ ...r, filingStatus: r.filingId ? (status.get(r.filingId) ?? null) : null }))
}

const isDone = (state: PeriodState) => state === 'filed' || state === 'corrected' || state === 'none'
/** Open returns of the last three finished months and the running one, the most urgent first. */
export function openReturns(db: Db, client: Client): DueReturn[] {
  const months = [-3, -2, -1, 0].map((n) => addMonths(`${today().slice(0, 7)}-01`, n).slice(0, 7))
  return months.flatMap((m) => dueReturns(db, client, m)).filter((r) => !isDone(r.state)).sort((a, b) => a.due.localeCompare(b.due))
}

/** Tax of the year so far and what it means for the rhythm of the next one (§ 18 Abs. 2 UStG). */
export function nextYear(db: Db, client: Client, year: number) {
  const periods = vatYear(db, client, year).filter((p) => p.state !== 'none')
  const special = filedReturn(db, client.id, 'sva', String(year))?.payable ?? 0
  const december = periods.some((p) => p.period.endsWith('-12') && p.state !== 'open')
  const tax = sum(periods.map((p) => p.filed?.payable ?? p.payable)) + (december ? special : 0)
  const rhythm = vatRhythm(tax, year + 1)
  const now = vatRhythmOf(client, year)
  const planned = vatRhythmOf(client, year + 1)
  return { year: year + 1, tax, complete: `${year}-12-31` < today(), rhythm, now, planned, change: planned !== (rhythm === 'exempt' || rhythm === 'year' ? null : rhythm), monthlyOption: tax < -900_000 }
}

/** § 19 UStG: 25,000 euros last year, 100,000 in the running one. `mainAccount`: where exempt sales go that are the main business (§ 19 Abs. 2 Satz 1 Nr. 2). */
export function smallBusiness(db: Db, client: Client, year: number) {
  return { year, now: totalTurnover(db, client, year), before: totalTurnover(db, client, year - 1), limitNow: 10_000_000, limitBefore: 2_500_000, exempt: exemptSales(db, client, year - 1) + exemptSales(db, client, year), mainAccount: client.chart === 'skr03' ? '8160' : '4160' }
}

/** Enters the coming deadlines of a client in the firm's deadline book. */
export function noteDeadlines(db: Db, client: Client): void {
  const id = client.id
  const month = today().slice(0, 7)
  const since = addDays(today(), -45)
  const set = (kind: 'ustva' | 'zm' | 'oss', title: string, due: string, ref: string) => due >= since && setDeadline(db, { clientId: id, kind, title, due, ref })
  const years = [...new Set([yearOf(addMonths(`${month}-01`, -2)), yearOf(today())])]
  for (const y of years) {
    for (const p of vatYear(db, client, y)) {
      // A plan made after the return was filed still has it open.
      if (p.filed) finishDeadline(db, `ustva:${id}:${p.period}`)
      else if (p.state !== 'none' && periodRange(p.period).from <= today()) set('ustva', `Umsatzsteuer-Voranmeldung ${p.label}`, p.due, `ustva:${id}:${p.period}`)
    }
    if (client.vatMethod !== 'none') {
      for (const z of zmYear(db, client, y)) {
        if (z.filed) finishDeadline(db, `zm:${id}:${z.period}`)
        else if (z.state !== 'none') set('zm', `Zusammenfassende Meldung ${z.label}`, z.due, `zm:${id}:${z.period}`)
      }
    }
  }
  for (const { scheme, period } of ossDeadlines(db, client)) set('oss', ossTitle(scheme, period), ossDue(period), `oss:${id}:${ossRef(scheme, period)}`)
  const special = Number(month.slice(5)) >= 11 ? yearOf(today()) + 1 : yearOf(today())
  if (client.vatExtension && vatRhythmOf(client, special) === 'month' && !filedReturn(db, id, 'sva', String(special))) set('ustva', `Sondervorauszahlung ${special}`, vatSpecialPrepayment(special, 0, client.state as State).due, `ustsva:${id}:${special}`)
}
export function noteAllDeadlines(db: Db): void {
  const failed = new Failures('Fristen der Umsatzsteuer')
  for (const { id } of db.all<{ id: number }>("SELECT id FROM clients WHERE archived = 0 AND (vatPeriod IN ('month','quarter') OR vatMethod <> 'none' OR settings ->> '$.vat.oss' IS NOT NULL)")) {
    try {
      db.tx(() => noteDeadlines(db, getClient(db, id)))
    } catch (error) {
      failed.add(id, error)
    }
  }
  failed.report(db)
}

