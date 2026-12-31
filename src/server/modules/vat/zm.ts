import { today } from '../../../core/dates.ts'
import { isVatId } from '../../../core/checks.ts'
import { zmBulk, type ZmHead, zmPayload } from '../../../core/elster/zm.ts'
import { formatWhole, sum } from '../../../core/money.ts'
import type { State } from '../../../core/tax/est.ts'
import { ecSalesList } from '../../../core/tax/deadlines.ts'
import { type VatCode, vatRules } from '../../../core/vat/codes.ts'
import { parsePeriod, periodAt, periodLabel, periodRange, periodsOf } from '../../../core/vat/periods.ts'
import { zmCorrection, zmCsv, type ZmIssue, zmIssue, type ZmKind, type ZmLine, zmLines, zmMonthly, zmReconcile, type ZmSale } from '../../../core/vat/zm.ts'
import { xml } from '../../../core/xml.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { getFiling, prepareFiling } from '../elster/service.ts'
import type { PeriodState } from './returns.ts'
import { saveReturn } from './returns.ts'
import { joinedVat, requireOwnReturn, type ReturnRow, returnsOf, returnTitle, type Sees, unseen, vatOf, vatSettings } from './service.ts'

interface Sale extends ZmSale {
  /** The client whose books hold it. */
  books: number
  entryId: number
  date: string
  doc1: string | null
  text: string | null
  partner: string | null
  partnerId: number | null
}
export const zmCodes = Object.values(vatRules).flatMap((r) => (r.zm ? [[r.code, r.zm] as const] : []))
const kindOf = new Map<VatCode, ZmKind>(zmCodes)

/** Sales for the report. The VAT number comes from the entry, otherwise from the customer. */
const sales = (db: Db, client: Client, from: string, to: string): Sale[] => [client, ...joinedVat(db, client).map((b) => b.client)].flatMap((c) => salesIn(db, c, from, to))
function salesIn(db: Db, client: Client, from: string, to: string): Sale[] {
  return db
    .all<Omit<Sale, 'kind' | 'books'> & { code: VatCode }>(
      `SELECT p.entryId, p.date, p.vatCode AS code, p.vatBase AS base, e.doc1, e.text, COALESCE(NULLIF(e.vatId, ''), c.vatId) AS vatId, c.name AS partner, c.id AS partnerId
       FROM postings p JOIN entries e ON e.id = p.entryId LEFT JOIN partners c ON c.clientId = p.clientId AND c.kind = 'customer' AND c.account IN (e.account, e.contra)
       WHERE p.clientId = $clientId AND p.date BETWEEN $from AND $to AND p.phase <> 'open' AND p.book IN ('all','hgb') AND p.vatCode IN (${zmCodes.map(([code]) => `'${code}'`).join(',')}) AND p.vatBase <> 0
       ORDER BY p.date, p.id`,
      { clientId: client.id, from, to },
    )
    .map(({ code, ...row }) => ({ ...row, books: client.id, kind: kindOf.get(code)! }))
}

/** Sales of a period; services wait for the end of the quarter when the client chose so. */
function salesOf(db: Db, client: Client, period: string): Sale[] {
  const { from, to } = periodRange(period)
  const { rhythm, number = 1 } = parsePeriod(period)
  const own = sales(db, client, from, to)
  if (rhythm !== 'month' || !vatSettings(client).zmServicesLast) return own
  const goods = own.filter((s) => s.kind !== 'S')
  if (number % 3 !== 0) return goods
  const quarter = periodRange(periodAt(to, 'quarter'))
  return [...goods, ...sales(db, client, quarter.from, to).filter((s) => s.kind === 'S')]
}

export interface ZmFigures {
  lines: ZmLine[]
}
const same = (a: ZmLine[], b: ZmLine[]) => zmCorrection(a, b).length === 0

export interface ZmStatus {
  period: string
  label: string
  due: string
  state: PeriodState
  total: number
  lines: number
  issues: number
  filed: { at: string | null; reference: string | null; corrected: boolean } | null
  filingId: number | null
}
export const zmDue = (client: Client, period: string): string => ecSalesList(parsePeriod(period), client.state as State).due

function stateOf(db: Db, client: Client, period: string, lines: ZmLine[], hasSales: boolean): { state: PeriodState; filed: ReturnRow<ZmFigures> | null; filingId: number | null } {
  const rows = returnsOf<ZmFigures>(db, client.id, 'zm', period)
  const filed = rows.findLast((r) => r.status === 'filed') ?? null
  const draft = rows.find((r) => r.status === 'prepared')
  const ended = periodRange(period).to < today()
  const state: PeriodState =
    draft ? (draft.filingId && getFiling(db, client.id, draft.filingId).status === 'sent' ? 'unclear' : 'prepared')
    : filed ? (same(filed.figures.lines, lines) ? (filed.corrected ? 'corrected' : 'filed') : 'changed')
    : !hasSales ? 'none' : ended ? 'ready' : 'open'
  return { state, filed, filingId: draft?.filingId ?? filed?.filingId ?? null }
}

export function zmYear(db: Db, client: Client, year: number): ZmStatus[] {
  return periodsOf(year, vatSettings(client).zm)
    .filter((p) => periodRange(p).from <= today())
    .map((period) => {
      const own = salesOf(db, client, period)
      const lines = zmLines(own)
      const { state, filed, filingId } = stateOf(db, client, period, lines, own.length > 0)
      return {
        period, label: periodLabel(period), due: zmDue(client, period), state, total: sum(lines.map((l) => l.amount)), lines: lines.length, issues: own.filter((s) => zmIssue(s.vatId, s.kind)).length,
        filed: filed && { at: filed.filedAt, reference: filed.reference, corrected: filed.corrected }, filingId,
      }
    })
}

export interface ZmDetail extends ZmStatus {
  rows: (ZmLine & { partner: string | null; partnerId: number | null; entries: number; check: { at: string; result: 'valid' | 'invalid'; service: string } | null })[]
  problems: { entryId: number; date: string; doc1: string | null; text: string | null; partner: string | null; vatId: string | null; base: number; issue: ZmIssue }[]
  reconcile: ReturnType<typeof zmReconcile>
  correction: ZmLine[]
  /** Lines from the books of businesses the person has no rights at. */
  closed: { name: string; lines: number; amount: number } | null
}
const lineOf = (s: { vatId: string | null; kind: ZmKind }) => `${s.kind}|${s.vatId?.replace(/[\s.-]/g, '').toUpperCase()}`

export function zmDetail(db: Db, client: Client, period: string, sees: Sees): ZmDetail {
  const own = salesOf(db, client, period)
  const locked = joinedVat(db, client).filter((b) => !sees(b.client.id)).map((b) => b.client.id)
  const [open, closed] = [own.filter((s) => !locked.includes(s.books)), own.filter((s) => locked.includes(s.books))]
  const [shown, hidden] = [new Set(open.map(lineOf)), new Set(closed.map(lineOf))]
  const mayShow = (l: ZmLine) => !locked.length || (shown.has(lineOf(l)) && !hidden.has(lineOf(l)))
  const lines = zmLines(own)
  const { state, filed, filingId } = stateOf(db, client, period, lines, own.length > 0)
  const problems = open.flatMap((s) => {
    const issue = zmIssue(s.vatId, s.kind)
    return issue ? [{ entryId: s.entryId, date: s.date, doc1: s.doc1, text: s.text, partner: s.partner, vatId: s.vatId, base: s.base, issue }] : []
  })
  const rows = lines.filter(mayShow).map((l) => {
    const from = open.filter((s) => lineOf(s) === lineOf(l))
    const check = db.one<{ at: string; result: 'valid' | 'invalid'; service: string }>('SELECT at, result, service FROM vatIdChecks WHERE clientId = ? AND vatId = ? ORDER BY id DESC LIMIT 1', [client.id, l.vatId])
    return { ...l, partner: from[0]?.partner ?? null, partnerId: from[0]?.partnerId ?? null, entries: from.length, check }
  })
  const correction = filed ? zmCorrection(filed.figures.lines, lines) : []
  const rest = lines.filter((l) => !mayShow(l))
  return {
    period, label: periodLabel(period), due: zmDue(client, period), state, total: sum(lines.map((l) => l.amount)), lines: lines.length, issues: own.filter((s) => zmIssue(s.vatId, s.kind)).length,
    filed: filed && { at: filed.filedAt, reference: filed.reference, corrected: filed.corrected }, filingId, rows, problems,
    reconcile: zmReconcile(vatOf(db, client, period).values, vatSettings(client).zmServicesLast ? zmLines(sales(db, client, periodRange(period).from, periodRange(period).to)) : lines),
    correction: correction.filter(mayShow), closed: closed.length || !correction.every(mayShow) ? { name: unseen(locked.length), lines: rest.length, amount: sum(rest.map((l) => l.amount)) } : null,
  }
}

/** § 18a Abs. 1 UStG: goods over 50,000 euros in this quarter or one of the four before. */
export function zmMustBeMonthly(db: Db, client: Client, date = today()): boolean {
  let quarter = periodAt(date, 'quarter')
  const totals: number[] = []
  for (let n = 0; n < 5; n++) {
    const { from, to } = periodRange(quarter)
    totals.push(sum(sales(db, client, from, to).filter((s) => s.kind !== 'S').map((s) => s.base)))
    const { year, number = 1 } = parsePeriod(quarter)
    quarter = number === 1 ? `${year - 1}-Q4` : `${year}-Q${number - 1}`
  }
  return zmMonthly(totals)
}

const headOf = (client: Client, period: string, corrected: boolean, announceMonthly = false): ZmHead => ({
  period, corrected, announceMonthly, vatId: (client.vatId ?? '').replace(/\s/g, ''), business: { name: client.name, street: client.street ?? '', zip: client.zip ?? '', city: client.city ?? '', country: client.country },
})

/** The report names every customer, so making it takes the right to see them all. */
function wholeDetail(db: Db, client: Client, period: string, sees: Sees): ZmDetail {
  const detail = zmDetail(db, client, period, sees)
  if (detail.closed) throw new AppError(`${client.name}: Die Meldung nennt Kunden eines Betriebs, dessen Bücher Sie nicht sehen dürfen.`, undefined, 403)
  return detail
}

export function prepareZm(db: Db, client: Client, period: string, options: { announceMonthly?: boolean }, userId: number | null, sees: Sees): number {
  requireOwnReturn(db, client)
  if (client.vatMethod === 'none') throw new AppError('Kleinunternehmer geben keine Zusammenfassende Meldung ab (§ 18a Abs. 4 UStG).')
  if (!client.vatId || !isVatId(client.vatId)) throw new AppError('Die USt-IdNr. des Mandanten fehlt oder stimmt nicht. Bitte in den Stammdaten ergänzen.')
  const detail = wholeDetail(db, client, period, sees)
  if (detail.problems.length) throw new AppError(`${detail.problems.length === 1 ? 'Bei einer Buchung' : `Bei ${detail.problems.length} Buchungen`} fehlt eine gültige USt-IdNr. Bitte zuerst ergänzen.`)
  const lines = detail.rows.map(({ vatId, kind, amount }) => ({ vatId, kind, amount }))
  const corrected = detail.filed !== null
  if (corrected && detail.correction.length === 0) throw new AppError('Die Zahlen sind dieselben wie in der abgegebenen Meldung.')
  if (!corrected && lines.length === 0) throw new AppError('In diesem Zeitraum gibt es nichts zu melden. Eine Nullmeldung ist nicht nötig.')
  const report = corrected ? detail.correction : lines
  const filingId = prepareFiling(db, {
    clientId: client.id, type: 'ZM', period, version: '000005', title: returnTitle('zm', period), corrected, userId, payload: zmPayload(headOf(client, period, corrected, options.announceMonthly), report),
    summary: [['Summe', `${formatWhole(sum(lines.map((l) => l.amount)))} €`], ['Kunden', String(new Set(lines.map((l) => l.vatId)).size)]],
  })
  saveReturn(db, client, 'zm', period, { figures: { lines }, options, payable: 0, corrected, filingId }, userId)
  return filingId
}

export function zmFile(db: Db, client: Client, period: string, sees: Sees): string {
  const detail = wholeDetail(db, client, period, sees)
  const lines = detail.filed && detail.correction.length ? detail.correction : detail.rows
  if (lines.length > 1500) throw new AppError('Das Portal nimmt höchstens 1.500 Zeilen je Datei an. Bitte die XML-Datei verwenden.')
  return zmCsv(lines)
}

/** One bulk file for the BZSt with the reports of several clients. */
export function zmBulkFile(db: Db, clients: Client[], period: string, account: string, sees: Sees): string {
  const reports = clients.flatMap((client) => {
    const detail = wholeDetail(db, client, period, sees)
    const lines = detail.filed ? detail.correction : detail.rows
    if (!lines.length || detail.problems.length || !client.vatId) return []
    return [{ id: crypto.randomUUID(), head: headOf(client, period, detail.filed !== null), lines: lines.map(({ vatId, kind, amount }) => ({ vatId, kind, amount, id: crypto.randomUUID() })) }]
  })
  if (reports.length === 0) throw new AppError('In diesem Zeitraum gibt es nichts zu melden.')
  return xml(zmBulk({ account, inputId: crypto.randomUUID(), created: new Date().toISOString() }, reports))
}
