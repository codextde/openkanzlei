import type { CheckKey, Finding } from '../../../core/audit/checks.ts'
import { byOperator, drawerFindings, type HourRow, lateVoids, oddOperators, type OperatorRow } from '../../../core/audit/till.ts'
import { formatDate } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { type ArchivedReceipt, type ArchivedRegister, eachTillReceipt, type TillCheck, tillClosings, tillFindings, tillRegisters, tillVoids } from '../cash/service.ts'
import type { FiscalYear } from '../clients/index.ts'

export interface LateVoid {
  id: number
  register: string
  date: string
  number: string
  original: string
  operator: string
  amount: number
  minutes: number
}
export interface TillView {
  registers: ArchivedRegister[]
  operators: OperatorRow[]
  hours: HourRow[]
  sales: number
  late: LateVoid[]
  /** Closings with counted cash that differs. */
  drawer: { id: number; register: string; number: string; date: string; difference: number }[]
}

export function tillView(db: Db, fy: FiscalYear, registerId?: number): TillView {
  const span = { from: fy.start, to: fy.end, registerId }
  const registers = tillRegisters(db, fy.clientId).filter((r) => r.from <= fy.end && r.to >= fy.start)
  if (!registers.length) return { registers, operators: [], hours: [], sales: 0, late: [], drawer: [] }
  const late = lateVoids(tillVoids(db, fy.clientId, span)).map(({ receipt: r, original: o, minutes }): LateVoid => ({ id: r.id, register: r.register, date: r.date, number: r.number, original: (o as ArchivedReceipt).number, operator: r.operator, amount: Math.abs(r.gross), minutes }))
  return { registers, ...byOperator(eachTillReceipt(db, fy.clientId, span)), late: late.slice(0, 500), drawer: drawerDays(db, fy, registerId).filter((d) => d.difference !== 0) }
}
/** What was counted against what should have been there stands in the closing as a case of its own (DSFinV-K annex C). */
const drawerDays = (db: Db, fy: FiscalYear, registerId?: number) =>
  tillClosings(db, fy.clientId, { from: fy.start, to: fy.end, registerId }).map((c) => ({ id: c.id, register: c.register, number: c.number, date: c.date, cash: c.payments.some((p) => p.type === 'Bar'), difference: c.cases.filter((x) => x.type === 'DifferenzSollIst').reduce((n, x) => n + x.gross, 0) }))

const kinds: Partial<Record<TillCheck, CheckKey>> = { receiptGaps: 'tillNumbers', closingGaps: 'tillNumbers', closingTotals: 'tillTotals', training: 'tillTraining', hours: 'tillHours', zero: 'tillZero', discounts: 'tillDiscount', duration: 'tillOpen', tseFailures: 'tillTse', tseCompare: 'tillTse' }
const percent = (share: number) => `${(share * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`

/** Single receipts of the year as findings; null when no till export is loaded. */
export function tillChecks(db: Db, fy: FiscalYear, floor: number): { findings: Finding[]; keys: CheckKey[]; looked: number } | null {
  const results = tillFindings(db, fy.clientId, { from: fy.start, to: fy.end, limit: 6 })
  if (!results.length) return null
  const findings: Finding[] = []
  const add = (check: CheckKey, key: string, severity: Finding['severity'], title: string, reason: string, amount = 0) => findings.push({ check, key, severity, title, reason, entryIds: [], amount: Math.abs(amount) })
  for (const r of results) {
    const kind = kinds[r.check]
    if (!kind || !r.count || r.tone === 'good') continue
    // Training is normal; a lot of money in it is not.
    if (r.check === 'training' && (r.amount ?? 0) < floor) continue
    const some = r.rows.slice(0, 4).map((x) => `${[x.register && `Kasse ${x.register}`, formatDate(x.date), x.time, x.receipt && `Beleg ${x.receipt}`, x.amount !== null && formatEuro(x.amount)].filter(Boolean).join(', ')}: ${x.text}`)
    add(kind, r.check, r.tone === 'bad' ? 'high' : r.tone === 'warn' ? 'medium' : 'low', `${r.label}: ${r.count.toLocaleString('de-DE')}`, [r.text, ...some, r.count > some.length && some.length ? 'Alle stehen auf der Seite Kasse im Kassenarchiv.' : ''].filter(Boolean).join(' '), r.amount ?? 0)
  }
  const view = tillView(db, fy)
  for (const { row, own, others } of oddOperators(view.operators)) add('tillVoid', `operator:${row.operator}`, 'medium', `${row.operator}: ${row.voids.toLocaleString('de-DE')} Stornos über ${formatEuro(row.voidGross)}`, `${percent(own)} aller Vorgänge dieser Person sind Stornos oder Abbrüche, bei den anderen zusammen ${percent(others)}. Das kann an der Aufgabe liegen; sonst einzelne Stornos mit dem Tagesablauf vergleichen.`, row.voidGross)
  if (view.late.length) add('tillVoid', 'late', 'medium', `${view.late.length.toLocaleString('de-DE')} ${view.late.length === 1 ? 'Barverkauf' : 'Barverkäufe'} mehr als 30 Minuten später storniert`, `Der Kunde ist dann meist schon gegangen, und das Bargeld bleibt in der Kasse übrig. Zum Beispiel ${view.late.slice(0, 3).map((v) => `Beleg ${v.original} am ${formatDate(v.date)} über ${formatEuro(v.amount)}, nach ${v.minutes.toLocaleString('de-DE')} Minuten`).join('; ')}.`, view.late.reduce((n, v) => n + v.amount, 0))
  const { large, silent } = drawerFindings(drawerDays(db, fy))
  if (large.length) add('tillDrawer', 'large', large.some((d) => Math.abs(d.difference) >= 10_000) ? 'high' : 'medium', `${large.length.toLocaleString('de-DE')} ${large.length === 1 ? 'Kassendifferenz' : 'Kassendifferenzen'} ab 10 €`, `Gezählter und errechneter Bestand weichen ab, zum Beispiel ${large.slice(0, 4).map((d) => `${formatEuro(d.difference)} am ${formatDate(d.date)}`).join(', ')}.`, large.reduce((n, d) => n + Math.abs(d.difference), 0))
  for (const s of silent) add('tillDrawer', `silent:${s.register}`, 'medium', `Kasse ${s.register}: ${s.closings.toLocaleString('de-DE')} Abschlüsse ohne einen Cent Differenz`, `Vom ${formatDate(s.from)} bis ${formatDate(s.to)} stimmt die Kasse immer genau. Wird wirklich gezählt, oder nur der errechnete Bestand übernommen?`)
  return { findings, keys: ['tillNumbers', 'tillTotals', 'tillVoid', 'tillTraining', 'tillHours', 'tillZero', 'tillDiscount', 'tillOpen', 'tillDrawer', 'tillTse'], looked: view.registers.reduce((n, r) => n + r.receipts, 0) }
}
