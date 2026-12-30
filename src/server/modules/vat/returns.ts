import { today, year as yearOf } from '../../../core/dates.ts'
import { extensionPayload, type Flags, specialPrepaymentPayload, vatAdvancePayload } from '../../../core/elster/anmeldung.ts'
import { formatEuro, sum } from '../../../core/money.ts'
import type { State } from '../../../core/tax/est.ts'
import { vatSpecialPrepayment } from '../../../core/tax/deadlines.ts'
import { changedFields, specialPrepayment, type VatFigures } from '../../../core/vat/form.ts'
import { parsePeriod, periodLabel, periodRange, periodsOf } from '../../../core/vat/periods.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { type FilingStatus, getFiling, prepareFiling, removeFiling, returnHead } from '../elster/service.ts'
import { filedReturn, firstMonth, openEntries, requireOwnReturn, type ReturnKind, type ReturnRow, returnsOf, returnTitle, startedPeriods, vatDue, vatFigures, vatOf, vatRhythmOf } from './service.ts'

/** open: still running. ready: to file. prepared: draft on its way. unclear: sent without an answer. changed: the books differ from what was filed. */
export type PeriodState = 'open' | 'ready' | 'prepared' | 'unclear' | 'filed' | 'corrected' | 'changed' | 'none'

export interface PeriodStatus {
  period: string
  label: string
  due: string
  state: PeriodState
  /** From the books, or what was filed when nothing changed since. */
  payable: number
  filed: { payable: number; at: string | null; reference: string | null; corrected: boolean } | null
  /** Payable now minus payable filed. */
  difference: number
  filingId: number | null
  filingStatus: FilingStatus | null
  openEntries: number
}

const differs = (year: number, filed: ReturnRow, now: VatFigures) => changedFields(year, filed.figures, now.values).length > 0

/** All periods of a year with their state. */
export function vatYear(db: Db, client: Client, year: number): PeriodStatus[] {
  const rhythm = vatRhythmOf(client, year)
  if (!rhythm) return []
  const started = startedPeriods(client, year)
  const figures = vatFigures(db, client, started)
  const rows = returnsOf(db, client.id, 'ustva', `${year}-%`)
  const first = firstMonth(db, client.id)
  return periodsOf(year, rhythm).map((period) => {
    const { from, to } = periodRange(period)
    const now = figures.get(period)
    const own = rows.filter((r) => r.period === period)
    const filed = own.findLast((r) => r.status === 'filed')
    const draft = own.find((r) => r.status === 'prepared')
    const filingStatus = draft?.filingId ? getFiling(db, client.id, draft.filingId).status : null
    const ended = to < today()
    const state: PeriodState =
      draft ? (filingStatus === 'sent' ? 'unclear' : 'prepared')
      : filed ? (now && differs(year, filed, now) ? 'changed' : filed.corrected ? 'corrected' : 'filed')
      : !ended ? 'open'
      : !first || to.slice(0, 7) < first ? 'none' : 'ready'
    const payable = now?.payable ?? 0
    return {
      period, label: periodLabel(period), due: vatDue(client, period), state, payable,
      filed: filed ? { payable: filed.payable, at: filed.filedAt, reference: filed.reference, corrected: filed.corrected } : null,
      difference: filed ? payable - filed.payable : 0, filingId: draft?.filingId ?? filed?.filingId ?? null, filingStatus,
      openEntries: ended && !filed ? openEntries(db, client.id, from, to) : 0,
    }
  })
}

export interface PrepareOptions {
  flags?: Flags
  /** Kz 37, reduction of input tax that is already part of Kz 66. */
  inputReduction?: number
}

/** Writes the draft of a return beside its filing; the older draft goes. */
export function saveReturn(db: Db, client: Client, kind: ReturnKind, period: string, row: { figures: unknown; options?: unknown; payable: number; corrected: boolean; filingId?: number | null }, userId: number | null): number {
  db.run("DELETE FROM vatReturns WHERE clientId = ? AND kind = ? AND period = ? AND status = 'prepared'", [client.id, kind, period])
  return db.insert('vatReturns', {
    clientId: client.id, kind, period, figures: JSON.stringify(row.figures), options: JSON.stringify(row.options ?? {}), payable: row.payable, corrected: row.corrected, filingId: row.filingId,
    createdAt: new Date().toISOString(), createdBy: userId,
  })
}

/** Puts the advance return of a period into the outbox. */
export function prepareReturn(db: Db, client: Client, period: string, options: PrepareOptions = {}, userId: number | null = null): { filingId: number; returnId: number } {
  requireOwnReturn(db, client)
  const { year, rhythm } = parsePeriod(period)
  if (rhythm === 'year') throw new AppError('Eine Voranmeldung gibt es für Monate oder Quartale.')
  if (periodRange(period).from > today()) throw new AppError('Dieser Zeitraum hat noch nicht begonnen.')
  const now = vatFigures(db, client, [period], options.inputReduction ? { [period]: options.inputReduction } : {}).get(period)!
  const filed = filedReturn(db, client.id, 'ustva', period)
  if (filed && !differs(year, filed, now) && !options.flags) throw new AppError('Die Zahlen sind dieselben wie in der abgegebenen Voranmeldung.')
  const values = { ...now.values }
  // A corrected return replaces the first one: what is gone has to be said with a zero.
  if (filed) for (const kz of Object.keys(filed.figures)) values[kz] ??= 0
  const flags: Flags = { ...options.flags, ...(filed ? { '10': '1' } : {}) }
  if (flags['29'] && now.payable >= 0 && !filed) throw new AppError('Eine Verrechnung geht nur bei einer Erstattung.', 'flags')
  if (flags['500_Begruendung'] && !flags['500']) throw new AppError('Zur Begründung gehört auch der Grund (Kennzahl 500).', 'flags')
  const filingId = prepareFiling(db, {
    clientId: client.id, type: 'UStVA', period, version: String(year), title: returnTitle('ustva', period), corrected: Boolean(filed), userId, amount: now.payable,
    payload: vatAdvancePayload(returnHead(db, client, period), values, flags),
    summary: [
      ['Umsatzsteuer', formatEuro(now.lines.tax)],
      ['Vorsteuer', formatEuro(now.lines.tax - now.lines.remaining)],
      [now.payable < 0 ? 'Erstattung' : 'Zahllast', formatEuro(Math.abs(now.payable))],
      ...(filed ? [['Änderung', formatEuro(now.payable - filed.payable)] as [string, string]] : []),
    ],
  })
  return { filingId, returnId: saveReturn(db, client, 'ustva', period, { figures: now.values, options, payable: now.payable, corrected: Boolean(filed), filingId }, userId) }
}

/** Takes a draft back, as long as nothing was sent. */
export function dropReturn(db: Db, client: Client, kind: ReturnKind, period: string): void {
  const row = returnsOf(db, client.id, kind, period).find((r) => r.status === 'prepared')
  if (!row) throw new AppError('Hier ist nichts vorbereitet.')
  if (row.filingId) removeFiling(db, client.id, row.filingId)
  db.run('DELETE FROM vatReturns WHERE id = ?', [row.id])
}

export interface SpecialPrepayment {
  year: number
  due: string
  /** Prepayments of the year before, special prepayment included. */
  basis: number
  /** Months of business in the year before. */
  months: number
  amount: number
  /** The year before is over; until then the amount is a preview. */
  complete: boolean
  filed: { payable: number; at: string | null; reference: string | null } | null
  filingId: number | null
}

/** One eleventh of last year for monthly filers with a permanent extension (§ 47 UStDV). */
export function specialPrepaymentOf(db: Db, client: Client, year: number): SpecialPrepayment | null {
  if (!client.vatExtension || vatRhythmOf(client, year) !== 'month') return null
  const last = vatYear(db, client, year - 1)
  // What was filed counts; for periods without a filing the books do.
  const basis = sum(last.map((p) => p.filed?.payable ?? p.payable)) + (filedReturn(db, client.id, 'sva', String(year - 1))?.payable ?? 0)
  const months = last.filter((p) => p.state !== 'none').length || 12
  const filed = filedReturn(db, client.id, 'sva', String(year))
  const draft = returnsOf(db, client.id, 'sva', String(year)).find((r) => r.status === 'prepared')
  const amount = specialPrepayment(basis, months)
  return { year, due: vatSpecialPrepayment(year, 0, client.state as State).due, basis, months, amount, complete: `${year - 1}-12-31` < today(), filed: filed && { payable: filed.payable, at: filed.filedAt, reference: filed.reference }, filingId: draft?.filingId ?? filed?.filingId ?? null }
}

export function prepareSpecialPrepayment(db: Db, client: Client, year: number, amount: number, flags: Flags, userId: number | null): number {
  if (!client.vatExtension) throw new AppError('Für diesen Mandanten ist keine Dauerfristverlängerung eingetragen.')
  if (amount < 0 || amount % 100 !== 0) throw new AppError('Die Sondervorauszahlung wird in vollen Euro angemeldet.', 'amount')
  const period = String(year)
  const filed = filedReturn(db, client.id, 'sva', period)
  const filingId = prepareFiling(db, {
    clientId: client.id, type: 'UStSVA', period, version: period, title: `Dauerfristverlängerung und Sondervorauszahlung ${year}`, corrected: Boolean(filed), userId, amount,
    payload: specialPrepaymentPayload(returnHead(db, client, period), amount, { ...flags, ...(filed ? { '10': '1' } : {}) }), summary: [['Sondervorauszahlung', formatEuro(amount)]],
  })
  saveReturn(db, client, 'sva', period, { figures: { '38': amount }, payable: amount, corrected: Boolean(filed), filingId }, userId)
  return filingId
}

/** Quarterly filers apply once, without a payment. */
export function prepareExtension(db: Db, client: Client, year: number, userId: number | null): number {
  if (vatRhythmOf(client, year) !== 'quarter') throw new AppError('Wer monatlich anmeldet, beantragt die Dauerfristverlängerung mit der Sondervorauszahlung.')
  const period = String(year)
  const filingId = prepareFiling(db, { clientId: client.id, type: 'UStDV', period, version: period, title: `Antrag auf Dauerfristverlängerung ab ${year}`, userId, payload: extensionPayload(returnHead(db, client, period)), summary: [['Antrag', `ab ${year}`]] })
  saveReturn(db, client, 'dfv', period, { figures: {}, payable: 0, corrected: false, filingId }, userId)
  return filingId
}

/** Filed and current figures side by side. */
export function changesSince(db: Db, client: Client, period: string) {
  const filed = filedReturn(db, client.id, 'ustva', period)
  if (!filed) return null
  const now = vatOf(db, client, period)
  return { filedAt: filed.filedAt, payable: filed.payable, fields: changedFields(yearOf(periodRange(period).from), filed.figures, now.values) }
}
