import { formatMonth, pad, today } from '../../../core/dates.ts'
import { unplacedWageTax, wageTaxPayload } from '../../../core/elster/anmeldung.ts'
import { formatEuro } from '../../../core/money.ts'
import { ofPayer, payerDates, statementName } from '../../../core/payroll/pension.ts'
import { contributions, groupSum, statementGroups, type WageTaxFigures, wageTaxFigures } from '../../../core/payroll/reports.ts'
import { contributionNoticeDue, socialSecurityDue } from '../../../core/practice/plan.ts'
import { wageTaxReturn } from '../../../core/tax/deadlines.ts'
import { el } from '../../../core/xml.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import lsta from '../../../data/lsta.json' with { type: 'json' }
import { type Filing, filings, isFiled, prepareFiling, returnHead } from '../elster/service.ts'
import { placeOf } from '../practice/place.ts'
import { finishDeadline, setDeadline } from '../practice/service.ts'
import { planDisabilityNotice } from './disabilityNotice.ts'
import { paidIn } from './effective.ts'
import { computeRun, lastLocked, nextMonth, payDate } from './run.ts'
import { employees } from './service.ts'
import { payrollSettings, type PayrollSettings } from './settings.ts'
import type { Kept } from './stored.ts'
import { planSurvey } from './survey.ts'

interface StatementRow {
  id: number
  insurer: string
  month: string
  estimated: number
  groups: string
  total: number
  carried: number
  submittedAt: string | null
  ticket: string | null
}
export type Groups = Record<string, number>
/** own: contributions of the month. carry: what the last statement had too much or too little. */
export interface Stored {
  own: Groups
  carry: Groups
}
export interface StatementView {
  /** Betriebsnummer of the insurer, with a letter behind it for the statement of company pensions. */
  insurer: string
  name: string
  /** Contributions on company pensions, under the Zahlstellennummer; due on the 15th of the next month. */
  payer: boolean
  dates: { due: string; arrives: string; pay: string }
  month: string
  /** The month is not locked yet, or its figures were estimated when submitted. */
  estimated: boolean
  groups: { code: string; label: string; amount: number }[]
  carried: number
  total: number
  submittedAt: string | null
  ticket: string | null
  /** Final figures minus submitted ones; they go into the next statement. */
  open: number
}

const minus = (a: Groups, b: Groups): Groups => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, (a[k] ?? 0) - (b[k] ?? 0)]).filter(([, v]) => v !== 0))
const plus = (a: Groups, b: Groups): Groups => minus(a, Object.fromEntries(Object.entries(b).map(([k, v]) => [k, -v])))

/** Contributions of a month: locked, or expected from the data so far or from the month before. */
export type MonthGroups = {
  groups: Map<string, Groups>
  final: boolean
  /** Contributions of the month before as they are locked, once somebody asked. */
  before?: Map<string, Groups> | null
}
export function monthGroups(db: Db, client: Client, month: string): MonthGroups {
  const settings = payrollSettings(client)
  const last = lastLocked(db, client.id)
  if (last && month <= last) return { groups: contributions(paidIn(db, client.id, month, month)), final: true }
  const expected = () => contributions(computeRun(db, client, month, false))
  if (settings.contributions === 'previous' && last === nextMonth(month, -1)) {
    // One-time pay charged to the year before does not come again.
    const before = paidIn(db, client.id, last, last).filter((s) => !s.before).map((s) => ({ ...s, slip: { ...s.slip, sv: { ...s.slip.sv, lines: s.slip.sv.lines.filter((l) => String(l.year) === s.slip.month.slice(0, 4)) } } }))
    // An insurer that is new here has no month before: what this one will bring (§ 23 Abs. 1 Satz 2 and 3 SGB IV).
    const known = contributions(before)
    return { groups: new Map([...expected()].map(([insurer, groups]) => [insurer, known.get(insurer) ?? groups])), final: false }
  }
  return { groups: expected(), final: false }
}

/** Beitragsnachweise of a month, one for each insurer. */
export function statements(db: Db, client: Client, month: string, known: MonthGroups = monthGroups(db, client, month)): StatementView[] {
  const { groups, final } = known
  const settings = payrollSettings(client)
  const rows = new Map(db.all<StatementRow>('SELECT * FROM payStatements WHERE clientId = ? AND month = ?', [client.id, month]).map((r) => [r.insurer, r]))
  const before = nextMonth(month, -1)
  const previous = db.all<StatementRow>('SELECT * FROM payStatements WHERE clientId = ? AND month = ?', [client.id, before])
  const last = lastLocked(db, client.id)
  if (known.before === undefined) known.before = last && before <= last ? contributions(paidIn(db, client.id, before, before)) : null
  const finalBefore = known.before
  const carry = new Map<string, Groups>()
  if (finalBefore) for (const row of previous) carry.set(row.insurer, minus(finalBefore.get(row.insurer) ?? {}, (JSON.parse(row.groups) as Stored).own))
  const dates = { firm: statementDates(month), payer: payerDates(payDate(month, settings.payDay)) }
  const insurers = [...new Set([...groups.keys(), ...rows.keys(), ...[...carry].filter(([, g]) => Object.keys(g).length).map(([k]) => k)])]
  return insurers.map((insurer) => {
    const row = rows.get(insurer)
    const stored = row ? (JSON.parse(row.groups) as Stored) : { own: groups.get(insurer) ?? {}, carry: carry.get(insurer) ?? {} }
    const all = plus(stored.own, stored.carry)
    return {
      insurer, name: statementName(insurer), payer: ofPayer(insurer), dates: dates[ofPayer(insurer) ? 'payer' : 'firm'], month,
      estimated: row ? row.estimated === 1 : !final,
      groups: Object.keys(statementGroups).filter((code) => all[code]).map((code) => ({ code, label: statementGroups[code]!, amount: all[code]! })),
      carried: groupSum(stored.carry), total: groupSum(all), submittedAt: row?.submittedAt ?? null, ticket: row?.ticket ?? null,
      open: row && final ? groupSum(minus(groups.get(insurer) ?? {}, stored.own)) : 0,
    }
  }).sort((a, b) => a.name.localeCompare(b.name, 'de'))
}

type Done = { ticket: string | null; date: string; userId: number | null }
/** The figures of a statement nobody has handed in yet. */
export function statementCopy(db: Db, client: Client, month: string, insurer: string, known: MonthGroups = monthGroups(db, client, month)): Kept<'statement'> {
  const row = db.one<StatementRow>('SELECT * FROM payStatements WHERE clientId = ? AND insurer = ? AND month = ?', [client.id, insurer, month])
  if (row?.submittedAt) throw new AppError('Dieser Beitragsnachweis ist schon abgegeben.')
  if (row) return { estimated: row.estimated === 1, groups: JSON.parse(row.groups) as Stored, total: row.total, carried: row.carried }
  const view = statements(db, client, month, known).find((s) => s.insurer === insurer)
  if (!view) throw new AppError('Für diese Krankenkasse gibt es in dem Monat keine Beiträge.')
  if (!insurer) throw new AppError('Ohne Krankenkasse lässt sich nichts melden. Bitte beim Mitarbeiter eintragen.')
  const own = known.groups.get(insurer) ?? {}
  return { estimated: view.estimated, groups: { own, carry: minus(Object.fromEntries(view.groups.map((g) => [g.code, g.amount])), own) }, total: view.total, carried: view.carried }
}
/** From now on its figures stay as they are. One that is noted already keeps its own. */
export function storeStatement(db: Db, client: Client, month: string, insurer: string, c: Kept<'statement'>, o: Done, known: MonthGroups = monthGroups(db, client, month)): void {
  const row = { estimated: c.estimated, groups: JSON.stringify(c.groups), total: c.total, carried: c.carried, submittedAt: o.date, submittedBy: o.userId, ticket: o.ticket }
  const before = db.one<{ id: number; submittedAt: string | null }>('SELECT id, submittedAt FROM payStatements WHERE clientId = ? AND insurer = ? AND month = ?', [client.id, insurer, month])
  if (before?.submittedAt) return
  if (before) db.update('payStatements', before.id, row)
  else db.insert('payStatements', { clientId: client.id, insurer, month, ...row, createdAt: new Date().toISOString() })
  // A month without contributions needs a statement too when pensions are paid (§ 28f Abs. 3 SGB IV, Grundsätze Beitragsnachweise der Zahlstellen).
  const left = statements(db, client, month, known).filter((s) => !s.submittedAt && (s.payer || s.total !== 0))
  if (!left.some((s) => !s.payer)) finishDeadline(db, `sv:${client.id}:${month}`, o.userId)
  if (!left.some((s) => s.payer)) finishDeadline(db, `svz:${client.id}:${month}`, o.userId)
}
/** The statement was entered in the SV-Meldeportal. */
export const submitStatement = (db: Db, client: Client, month: string, insurer: string, o: Done, known: MonthGroups = monthGroups(db, client, month)): void =>
  storeStatement(db, client, month, insurer, statementCopy(db, client, month, insurer, known), o, known)
/** It never arrived. The next month builds on the figures of this one: then they stay, and only the mark goes. */
export function reopenStatement(db: Db, clientId: number, id: number): void {
  const row = db.one<{ insurer: string; month: string }>('SELECT insurer, month FROM payStatements WHERE id = ? AND clientId = ?', [id, clientId])!
  if (db.value('SELECT 1 FROM payStatements WHERE clientId = ? AND insurer = ? AND month > ?', [clientId, row.insurer, row.month])) db.update('payStatements', id, { submittedAt: null, submittedBy: null, ticket: null })
  else db.remove('payStatements', id)
}

export const statementDates = (month: string) => ({ ...contributionNoticeDue(month), pay: socialSecurityDue(month) })

// ── Lohnsteuer-Anmeldung ───────────────────────────────────────────────────────────────────────────────────────────

/** "2026-11", "2026-Q4" or "2026" with its months. */
export function wageTaxPeriod(month: string, rhythm: PayrollSettings['taxRhythm']): { period: string; from: string; to: string; label: string } {
  const year = month.slice(0, 4)
  if (rhythm === 'year') return { period: year, from: `${year}-01`, to: `${year}-12`, label: year }
  if (rhythm === 'quarter') {
    const q = Math.ceil(Number(month.slice(5)) / 3)
    return { period: `${year}-Q${q}`, from: `${year}-${pad(q * 3 - 2)}`, to: `${year}-${pad(q * 3)}`, label: `${q}. Quartal ${year}` }
  }
  return { period: month, from: month, to: month, label: formatMonth(month) }
}

export interface WageTaxReturn extends WageTaxFigures {
  /** Figures the message of this year has no known place for: the return goes in by hand. */
  byHand: string[]
  period: string
  label: string
  due: string
  moved: string | null
  /** All months of the period are locked. */
  complete: boolean
  /** The open month is in it as it would be calculated now. */
  preview: boolean
  filing: Pick<Filing, 'id' | 'status' | 'ticket' | 'sentAt'> | null
  /** The filed figures no longer match: a corrected return is due. */
  outdated: boolean
  /** The figures in the order of the form. */
  lines: { kz: string; label: string; amount: number; count: boolean }[]
}
export function wageTaxReturnOf(db: Db, client: Client, month: string, withOpen = false): WageTaxReturn {
  const settings = payrollSettings(client)
  const p = wageTaxPeriod(month, settings.taxRhythm)
  const last = lastLocked(db, client.id)
  const open = last ? nextMonth(last) : month
  const preview = withOpen && open >= p.from && open <= p.to
  const list = [...paidIn(db, client.id, p.from, p.to), ...(preview ? computeRun(db, client, open, false).map((r) => ({ ...r, payMonth: open })) : [])]
  const people = new Set(list.filter((s) => s.month === s.payMonth).map((s) => s.employeeId)).size
  const year = Number(month.slice(0, 4))
  const figures = wageTaxFigures(list, people, year)
  const number = p.period.length === 4 ? undefined : Number(p.period.slice(p.period.includes('Q') ? 6 : 5))
  const filing = filings(db, client.id, { type: 'LStA', period: p.period })[0] ?? null
  const fields = lsta.forms[year >= 2027 ? '2027' : '2026'].kennzahlen as { kz: string; label: string; type: string }[]
  const { due, statutory } = wageTaxReturn({ year, rhythm: settings.taxRhythm, number }, placeOf(db, client.id))
  return {
    ...figures, // A yearly settlement can turn the kept tax of a crew negative, which the message does not take.
    byHand: [...unplacedWageTax(year, figures.values), ...((figures.values['33'] ?? 0) < 0 ? ['33'] : [])], period: p.period, label: p.label, due, moved: due === statutory ? null : statutory, complete: Boolean(last && last >= p.to), preview,
    filing: filing && { id: filing.id, status: filing.status, ticket: filing.ticket, sentAt: filing.sentAt }, outdated: filing !== null && !preview && filing.amount !== figures.total,
    lines: fields.filter((f) => figures.values[f.kz] || ['86', '42', '49', '83'].includes(f.kz)).map((f) => ({ kz: f.kz, label: f.label, amount: figures.values[f.kz] ?? 0, count: f.type === 'count' })),
  }
}

/** Hands the Lohnsteuer-Anmeldung to the ELSTER outbox. */
export function fileWageTax(db: Db, client: Client, month: string, userId: number | null): number {
  const r = wageTaxReturnOf(db, client, month)
  if (!r.complete) throw new AppError(`Für ${r.label} sind noch nicht alle Monate festgeschrieben.`)
  const filed = r.filing && isFiled(r.filing.status)
  if (filed && !r.outdated) throw new AppError('Diese Anmeldung ist schon abgegeben und stimmt noch.')
  const flags: Record<string, string> = filed ? { '10': '1' } : {}
  const { '86': people, ...amounts } = r.values
  const v = Object.fromEntries(Object.entries({ ...amounts, '86': people! }).filter(([k, n]) => n !== 0 || ['48', '49', '83', '86'].includes(k)))
  return prepareFiling(db, {
    clientId: client.id, type: 'LStA', period: r.period, title: `Lohnsteuer-Anmeldung ${r.label}`, version: r.period.slice(0, 4), payload: r.byHand.length ? el('NurVonHand', { art: 'LStA', zeitraum: r.period }, Object.entries({ ...v, ...flags }).map(([k, n]) => el(`Kz${k}`, null, n))) : wageTaxPayload(returnHead(db, client, r.period), v, flags), amount: r.total, corrected: Boolean(filed), userId,
    summary: [['Lohnsteuer', formatEuro(r.values['42'] ?? 0)], ['Solidaritätszuschlag', formatEuro(r.values['49'] ?? 0)], ['Kirchensteuer', formatEuro(r.total - r.values['48']! - r.values['49']!)], ['Gesamtbetrag', formatEuro(r.total)], ['Arbeitnehmer', String(people)], ['Fällig', r.due.split('-').reverse().join('.')]],
  })
}

/** Deadlines of the coming month in the firm's deadline book. */
export function planAuthorities(db: Db, client: Client, month: string): void {
  const settings = payrollSettings(client)
  const p = wageTaxPeriod(month, settings.taxRhythm)
  const number = p.period.length === 4 ? undefined : Number(p.period.slice(p.period.includes('Q') ? 6 : 5))
  const { due } = wageTaxReturn({ year: Number(month.slice(0, 4)), rhythm: settings.taxRhythm, number }, placeOf(db, client.id))
  if (due >= today()) setDeadline(db, { clientId: client.id, kind: 'lsta', title: `Lohnsteuer-Anmeldung ${p.label}`, due, ref: `lsta:${client.id}:${p.period}` })
  const next = nextMonth(month)
  const sv = contributionNoticeDue(next)
  if (sv.due >= today()) setDeadline(db, { clientId: client.id, kind: 'sv', title: `Beitragsnachweis ${formatMonth(next)}`, due: sv.due, ref: `sv:${client.id}:${next}` })
  const pensions = payerDates(payDate(month, settings.payDay))
  if (pensions.due >= today() && employees(db, client.id, { who: 'active' }).some((e) => e.kind === 'companyPension') && statements(db, client, month).some((s) => s.payer && !s.submittedAt)) setDeadline(db, { clientId: client.id, kind: 'sv', title: `Beitragsnachweis der Zahlstelle ${formatMonth(month)}`, due: pensions.due, ref: `svz:${client.id}:${month}` })
  planDisabilityNotice(db, client, month)
  planSurvey(db, client, month)
}
