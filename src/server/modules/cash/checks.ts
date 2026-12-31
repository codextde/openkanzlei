import { missingNumbers } from '../../../core/cash/export.ts'
import { cashLimit, limitLaw, moneyMoves } from '../../../core/cash/limit.ts'
import { formatDate } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import { jsonText, readRows } from '../../rows.ts'
import type { Comparison } from './devices.ts'

export const tillChecks = {
  receiptGaps: 'Lücken in den Belegnummern',
  closingGaps: 'Lücken in den Nummern der Abschlüsse',
  closingTotals: 'Abschluss und Belege gehen nicht auf',
  voids: 'Stornos, Rückgaben und Abbrüche',
  lineVoids: 'Stornierte Positionen',
  training: 'Trainingsbelege',
  hours: 'Belege außerhalb der üblichen Zeiten',
  zero: 'Nullbelege',
  discounts: 'Hohe Rabatte',
  duration: 'Lange zwischen Beginn und Ende',
  tseFailures: 'Belege ohne Signatur',
  tseCompare: 'Belege und TSE weichen ab',
  cashLimit: 'Bar über 10.000 €',
} as const
export type TillCheck = keyof typeof tillChecks

export interface CheckOptions {
  /** Day of the closing. */
  from?: string
  to?: string
  registerId?: number
  /** Usual hours, for example [6, 23]: from 6:00 until before 23:00. Without them they follow from the receipts. */
  hours?: [from: number, to: number]
  /** Share of the full price from which a discount counts as high. */
  discountPercent?: number
  /** Minutes between start and end from which a receipt counts as long open. */
  minutes?: number
  /** Rows per check; count and amount are always complete. */
  limit?: number
}
export interface FindingRow {
  register: string
  date: string
  /** "14:05", null when the finding is no single receipt. */
  time: string | null
  closing: string
  receiptId: number | null
  receipt: string | null
  amount: number | null
  text: string
}
export interface CheckResult {
  check: TillCheck
  label: string
  /** bad: does not fit together. warn: ask about it. plain: for information. good: nothing found. */
  tone: 'good' | 'plain' | 'warn' | 'bad'
  count: number
  /** Sum of the amounts in question: gross of the receipts, of the struck lines, or the discounts. null where a sum says nothing. */
  amount: number | null
  /** What was looked at and by which rule. */
  text: string
  rows: FindingRow[]
}

interface Scope {
  db: Db
  where: string
  params: Record<string, string | number | null>
  limit: number
}
const from = 'FROM tillReceipts r JOIN tillClosings c ON c.id = r.closingId JOIN tillRegisters g ON g.id = c.registerId'
const rowFields = `g.name AS register, c.date, substr(r.start, 12, 5) AS time, c.number AS closing, r.id AS receiptId, r.number AS receipt`

/** Receipts for which a condition holds, with SQL expressions for the text and the amount that matters. */
function receipts(s: Scope, condition: string, text: string, { amountOf = 'r.gross', ...more }: Record<string, string | number> = {}): Pick<CheckResult, 'count' | 'amount' | 'rows'> {
  const params = { ...s.params, ...more }
  const { count, amount } = s.db.one<{ count: number; amount: number | null }>(`SELECT COUNT(*) AS count, SUM(${amountOf}) AS amount ${from} WHERE ${s.where} AND ${condition}`, params)!
  return { count, amount: amount ?? 0, rows: count ? s.db.all<FindingRow>(`SELECT ${rowFields}, ${amountOf} AS amount, ${text} AS text ${from} WHERE ${s.where} AND ${condition} ORDER BY r.start, r.id LIMIT ${s.limit}`, params) : [] }
}
const spread = (gaps: string[]) => gaps.reduce((n, gap) => n + (/^(\d+) bis (\d+)$/.test(gap) ? Number(gap.split(' bis ')[1]) - Number(gap.split(' bis ')[0]) + 1 : 1), 0)

interface ClosingRow {
  id: number
  registerId: number
  register: string
  number: string
  date: string
  total: number
  opening: number
  receipts: number
}

/** "R-0118" → "R-" and 118. */
const parts = (number: string): [prefix: string, value: number] | null => {
  const [, prefix, digits] = /^(.*?)(\d{1,15})$/.exec(number) ?? []
  return digits === undefined ? null : [prefix!, Number(digits)]
}

/**
 * BON_NR is unique within a closing and may start again in the next one (DSFinV-K 2.4, file transactions.csv). So numbers must not be missing within a closing,
 * and not between two closings that follow each other when the counter ran on.
 */
function receiptGaps(s: Scope, closings: ClosingRow[]): Pick<CheckResult, 'count' | 'rows'> {
  const rows: FindingRow[] = []
  let count = 0
  const last = new Map<string, { value: number; closing: string }>()
  const numbers = s.db.raw.query('SELECT number, type, uid FROM tillReceipts WHERE closingId = ?')
  for (const c of closings) {
    if (!c.receipts) continue
    const series = Map.groupBy((numbers.all(c.id) as { number: string; type: string }[]).flatMap((r) => { const p = parts(r.number); return p ? [{ prefix: p[0], value: p[1], type: r.type }] : [] }), (r) => r.prefix)
    const add = (text: string, n: number) => {
      count += n
      if (rows.length < s.limit) rows.push({ register: c.register, date: c.date, time: null, closing: c.number, receiptId: null, receipt: null, amount: null, text })
    }
    for (const [prefix, list] of series) {
      const values = list.map((r) => r.value)
      const [low, high] = values.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [Number.POSITIVE_INFINITY, 0])
      const key = `${c.registerId}\n${prefix}`
      const before = last.get(key)
      if (before && low > before.value + 1 && Number(c.number) === Number(before.closing) + 1) add(`Zwischen Abschluss ${before.closing} und ${c.number} ${low === before.value + 2 ? `fehlt Nummer ${prefix}${before.value + 1}` : `fehlen die Nummern ${prefix}${before.value + 1} bis ${low - 1}`}.`, low - before.value - 1)
      last.set(key, { value: high, closing: c.number })
      const gaps = missingNumbers(values.map(String))
      if (gaps.length) add(`Es ${spread(gaps) === 1 ? 'fehlt Nummer' : 'fehlen die Nummern'} ${prefix}${gaps.slice(0, 5).join(', ')}${gaps.length > 5 ? ` und ${gaps.length - 5} weitere Lücken` : ''}.`, spread(gaps))
      // Training and orders may have a counter of their own.
      const twice = [...Map.groupBy(list, (r) => `${r.type}\n${r.value}`).values()].filter((same) => same.length > 1).map((same) => same[0]!.value)
      if (twice.length) add(`Doppelt vergeben: ${prefix}${twice.slice(0, 5).join(', ')}${twice.length > 5 ? ` und ${twice.length - 5} weitere` : ''}.`, twice.length)
    }
  }
  return { count, rows }
}

function closingGaps(s: Scope, closings: ClosingRow[]): Pick<CheckResult, 'count' | 'rows'> {
  const found = [...Map.groupBy(closings, (c) => c.registerId).values()].flatMap((list) => missingNumbers(list.map((c) => c.number)).map((gap) => {
    const next = list.find((c) => Number(c.number) === Number(gap.split(' ').at(-1)) + 1)!
    return { gap, row: { register: next.register, date: next.date, time: null, closing: next.number, receiptId: null, receipt: null, amount: null, text: `Vor Abschluss ${next.number} ${spread([gap]) === 1 ? 'fehlt' : 'fehlen'} ${gap}.` } }
  }))
  return { count: spread(found.map((f) => f.gap)), rows: found.map((f) => f.row).slice(0, s.limit) }
}

/** The payments of a closing are the sum of its receipts of the type "Beleg"; all other types move no money (DSFinV-K 2.4 annex B). Some tills write no receipt for the opening stock. */
function closingTotals(s: Scope, closings: ClosingRow[]): Pick<CheckResult, 'count' | 'amount' | 'rows'> {
  const sums = new Map(s.db.all<{ id: number; gross: number }>(`SELECT c.id, SUM(r.gross) AS gross ${from} WHERE ${s.where} AND r.type = 'Beleg' GROUP BY c.id`, s.params).map((r) => [r.id, r.gross]))
  const wrong = closings.filter((c) => c.receipts).map((c) => ({ ...c, sum: sums.get(c.id) ?? 0 })).filter((c) => c.sum !== c.total && c.sum !== c.total - c.opening)
  return {
    count: wrong.length, amount: wrong.reduce((n, c) => n + c.sum - c.total, 0),
    rows: wrong.slice(0, s.limit).map((c) => ({ register: c.register, date: c.date, time: null, closing: c.number, receiptId: null, receipt: null, amount: c.sum - c.total, text: `Belege ${formatEuro(c.sum)}, Abschluss ${formatEuro(c.total)}.` })),
  }
}

/** Hours in which sales are rare: on at most every tenth day. Our own rule, and only from ten days on. */
function rareHours(s: Scope): { hours: number[]; days: number } {
  const days = s.db.value<number>(`SELECT COUNT(DISTINCT substr(r.start, 1, 10)) ${from} WHERE ${s.where} AND r.type = 'Beleg'`, s.params) ?? 0
  const rows = s.db.all<{ hour: number; days: number }>(`SELECT CAST(substr(r.start, 12, 2) AS INTEGER) AS hour, COUNT(DISTINCT substr(r.start, 1, 10)) AS days ${from} WHERE ${s.where} AND r.type = 'Beleg' AND r.start <> '' GROUP BY hour`, s.params)
  return { days, hours: days < 10 ? [] : rows.filter((r) => r.days * 10 <= days).map((r) => r.hour).sort((a, b) => a - b) }
}

function tseFailures(s: Scope): Pick<CheckResult, 'count' | 'amount' | 'rows'> & { bare: string[] } {
  const signed = s.db.all<{ register: string; id: number; signed: number; failed: number }>(`SELECT g.name AS register, g.id, SUM(r.tseNumber IS NOT NULL) AS signed, SUM(r.tseError <> '') AS failed ${from} WHERE ${s.where} GROUP BY g.id`, s.params)
  // Without a single signature the till has no TSE at all: one sentence instead of every receipt.
  const bare = signed.filter((r) => !r.signed && !r.failed)
  const found = receipts(s, `(r.tseNumber IS NULL OR r.tseError <> '') AND g.id NOT IN (SELECT value FROM json_each($bare))`, `CASE WHEN r.tseError <> '' THEN 'TSE meldet: ' || r.tseError ELSE 'Keine Transaktionsnummer der TSE.' END`, { bare: JSON.stringify(bare.map((r) => r.id)) })
  return { ...found, bare: bare.map((r) => r.register) }
}

function tseCompare(s: Scope): Pick<CheckResult, 'count' | 'rows'> & { units: number } {
  const units = readRows('Vergleich mit der TSE', s.db.all<{ id: number; compared: string }>('SELECT id, compared FROM tillUnits WHERE clientId = $clientId AND compared IS NOT NULL', { clientId: s.params.clientId! }), (u) => json<Comparison | null>(u.compared, null)!)
  const about = (list: { receiptId: number; text: string }[]) => {
    const texts = new Map(list.map((x) => [x.receiptId, x.text]))
    return s.db.all<FindingRow>(`SELECT ${rowFields}, r.gross AS amount, '' AS text ${from} WHERE ${s.where} AND r.id IN (SELECT value FROM json_each($ids)) ORDER BY r.start`, { ...s.params, ids: JSON.stringify([...texts.keys()]) }).map((r) => ({ ...r, text: texts.get(r.receiptId!)! }))
  }
  const inSpan = (time: string) => time.slice(0, 10) >= String(s.params.from) && time.slice(0, 10) <= String(s.params.to)
  const rows = units.flatMap((u) => [
    ...u.noReceipt.rows.filter((r) => inSpan(r.end)).map((r): FindingRow => ({ register: '', date: r.end.slice(0, 10), time: r.end.slice(11, 16), closing: '', receiptId: null, receipt: null, amount: r.gross, text: `Transaktion ${r.number.toLocaleString('de-DE')} der TSE hat keinen Beleg.` })),
    ...about([...u.noTransaction.rows.map((r) => ({ receiptId: r.receiptId, text: `Transaktion ${r.tseNumber.toLocaleString('de-DE')} fehlt in der TSE.` })), ...u.different.rows.map((r) => ({ receiptId: r.receiptId, text: `${r.what}.` }))]),
  ])
  return { units: units.length, count: rows.length, rows: rows.slice(0, s.limit) }
}

/** The export names the voided receipt by its internal number (BON_ID), people know the printed one. */
const voidText = `CASE WHEN r.type = 'AVBelegabbruch' THEN 'Abgebrochen, bevor bezahlt wurde' WHEN r.type = 'AVBelegstorno' THEN 'Ganzer Beleg vor dem Abschluss storniert'
  ELSE CASE WHEN r.void THEN 'Storno' ELSE 'Rückgabe' END || COALESCE((SELECT ' zu Beleg ' || o.number FROM tillReceipts o JOIN tillClosings oc ON oc.id = o.closingId WHERE o.uid = r.voids AND oc.registerId = c.registerId LIMIT 1), CASE WHEN r.voids IS NULL THEN ' ohne Verweis auf einen Beleg' ELSE ', der Beleg ' || r.voids || ' ist nicht geladen' END) END`
const struckText = `(SELECT group_concat(l.text || ' ' || replace(printf('%.2f', l.gross / 100.0), '.', ',') || ' EUR', ', ') FROM tillLines l WHERE l.receiptId = r.id AND l.void = 1)`
/** A receipt over 0.00 with amounts in it, like a redeemed voucher, is none. */
const empty = `r.gross = 0 AND NOT EXISTS (SELECT 1 FROM json_each(${jsonText('r.taxes', '[]')}) t WHERE json_extract(t.value, '$.gross') <> 0)`
const duration = `(julianday(r."end") - julianday(r.start)) * 1440`

export function runTillChecks(db: Db, clientId: number, options: CheckOptions = {}): CheckResult[] {
  const { from: low = '', to: high = '9999', registerId = null, hours, discountPercent = 20, minutes = 180, limit = 200 } = options
  const s: Scope = { db, limit, params: { clientId, from: low, to: high, registerId }, where: 'c.clientId = $clientId AND c.date BETWEEN $from AND $to AND ($registerId IS NULL OR c.registerId = $registerId)' }
  const closings = readRows('Kassenabschluss', db.all<Omit<ClosingRow, 'opening'> & { cases: string }>(`SELECT c.id, c.registerId, g.name AS register, c.number, c.date, c.total, c.receipts, c.cases FROM tillClosings c JOIN tillRegisters g ON g.id = c.registerId WHERE c.clientId = $clientId AND c.date BETWEEN $from AND $to AND ($registerId IS NULL OR c.registerId = $registerId) ORDER BY c.registerId, c.createdAt`, s.params),
    ({ cases, ...c }): ClosingRow => ({ ...c, opening: json<{ type: string; gross: number }[]>(cases, []).filter((k) => k.type === 'Anfangsbestand').reduce((n, k) => n + k.gross, 0) }))
  if (!closings.length) return []

  const result = (check: TillCheck, tone: CheckResult['tone'], text: string, found: { count: number; amount?: number | null; rows: FindingRow[] }): CheckResult => ({ check, label: tillChecks[check], tone: found.count ? tone : 'good', count: found.count, amount: found.amount ?? null, text, rows: found.rows })
  const rare = hours ? null : rareHours(s)
  const outside = hours ? "NOT CAST(substr(r.start, 12, 2) AS INTEGER) BETWEEN $first AND $last - 1" : 'CAST(substr(r.start, 12, 2) AS INTEGER) IN (SELECT value FROM json_each($rare))'
  const failures = tseFailures(s)
  const compare = tseCompare(s)
  const overLimit = receipts(s, "r.type = 'Beleg' AND r.void = 0 AND r.cash > $limit AND c.date >= $since AND NOT EXISTS (SELECT 1 FROM tillLines l WHERE l.receiptId = r.id AND l.type IN (SELECT value FROM json_each($moves)))", "'Bar bezahlt'", { amountOf: 'r.cash', limit: cashLimit.amount, since: cashLimit.from, moves: JSON.stringify(moneyMoves) })
  return [
    result('receiptGaps', 'bad', 'Innerhalb eines Abschlusses müssen die Belegnummern aufeinander folgen. Beginnt die Zählung mit einem neuen Abschluss von vorn, ist das erlaubt.', receiptGaps(s, closings)),
    result('closingGaps', 'bad', 'Die Abschlüsse einer Kasse sind fortlaufend nummeriert.', closingGaps(s, closings)),
    result('closingTotals', 'bad', 'Verglichen wird die Summe der Belege mit den Zahlungen des Abschlusses.', closingTotals(s, closings)),
    result('voids', 'plain', 'Belege, die einen anderen aufheben oder nie bezahlt wurden.', receipts(s, "(r.void = 1 OR r.voids IS NOT NULL OR r.type IN ('AVBelegstorno', 'AVBelegabbruch'))", voidText)),
    result('lineVoids', 'plain', 'Positionen, die während der Eingabe gestrichen wurden.', receipts(s, 'EXISTS (SELECT 1 FROM tillLines l WHERE l.receiptId = r.id AND l.void = 1)', struckText, { amountOf: '(SELECT SUM(l.gross) FROM tillLines l WHERE l.receiptId = r.id AND l.void = 1)' })),
    result('training', 'plain', 'Übungsbuchungen zählen nicht zum Umsatz. Auffällig sind viele oder hohe Beträge und immer derselbe Bediener.', receipts(s, `r.type = 'AVTraining'`, `CASE WHEN r.operator = '' THEN 'Trainingsbeleg' ELSE 'Bediener ' || r.operator END`)),
    result('hours', 'warn', hours ? `Als üblich gilt ${hours[0]} bis ${hours[1]} Uhr.` : rare!.days < 10 ? 'Erst ab zehn Verkaufstagen lässt sich sagen, was üblich ist.' : 'Als unüblich gilt eine Stunde, in der an höchstens jedem zehnten Tag verkauft wurde.',
      receipts(s, `r.type = 'Beleg' AND r.start <> '' AND ${outside}`, `'Beginn um ' || substr(r.start, 12, 5) || ' Uhr'`, hours ? { first: hours[0], last: hours[1] } : { rare: JSON.stringify(rare!.hours) })),
    result('zero', 'warn', 'Belege über 0,00 EUR ohne einen Umsatz darin.', receipts(s, `r.type = 'Beleg' AND r.void = 0 AND ${empty}`, `CASE WHEN r.name = '' THEN 'Beleg über 0,00 EUR' ELSE r.name END`)),
    result('discounts', 'warn', `Nachlass ab ${discountPercent} % des vollen Preises.`, receipts(s, `r.type = 'Beleg' AND r.void = 0 AND r.discount > 0 AND r.discount * 100 >= $percent * (r.gross + r.discount)`, `'Nachlass ' || CAST(ROUND(r.discount * 100.0 / (r.gross + r.discount)) AS INTEGER) || ' %'`, { percent: discountPercent, amountOf: 'r.discount' })),
    result('duration', 'warn', `Mehr als ${minutes} Minuten zwischen Beginn und Ende. In der Gastronomie sind offene Tische normal.`, receipts(s, `r.start <> '' AND r."end" <> '' AND ${duration} > $minutes`, `CAST(ROUND(${duration}) AS INTEGER) || ' Minuten'`, { minutes })),
    { ...result('tseFailures', 'bad', failures.bare.length ? `${failures.bare.length === 1 ? 'Kasse' : 'Kassen'} ${failures.bare.join(', ')}: Kein Beleg nennt eine TSE. Elektronische Kassen brauchen eine (§ 146a AO).` : 'Belege ohne Transaktion der TSE oder mit einer Fehlermeldung.', failures), ...(failures.bare.length && !failures.count ? { tone: 'bad' as const, count: failures.bare.length, amount: null } : {}) },
    ...(compare.units ? [result('tseCompare', 'bad', 'Zu jeder Transaktion der TSE gehört ein Beleg mit gleicher Art und gleichem Betrag, und umgekehrt.', compare)] : []),
    ...(overLimit.count ? [result('cashLimit', 'bad', `Seit dem ${formatDate(cashLimit.from)} dürfen Betriebe höchstens ${formatEuro(cashLimit.amount)} in bar annehmen, auch in Teilbeträgen (${limitLaw}).`, overLimit)] : []),
  ]
}
