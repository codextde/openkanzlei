import { diffDays } from '../dates.ts'

/** Single receipts of a till, looked at person by person, hour by hour and day by day. */

export interface Receipt {
  type: string
  operator: string
  gross: number
  cash: number
  discount: number
  void: boolean
  voids: string | null
  /** "2026-12-01T09:30:00" */
  start: string
  end: string
}
export interface OperatorRow {
  operator: string
  receipts: number
  gross: number
  voids: number
  /** As a positive amount. */
  voidGross: number
  discounts: number
  zero: number
  training: number
}
export interface HourRow {
  hour: number
  receipts: number
  gross: number
}
export const takesBack = (r: Pick<Receipt, 'type' | 'void' | 'voids'>): boolean => r.void || r.voids !== null || r.type === 'AVBelegstorno' || r.type === 'AVBelegabbruch'

export function byOperator(receipts: Iterable<Receipt>): { operators: OperatorRow[]; hours: HourRow[]; sales: number } {
  const people = new Map<string, OperatorRow>()
  const hours = new Map<number, HourRow>()
  let sales = 0
  for (const r of receipts) {
    const name = r.operator || 'Ohne Bediener'
    let o = people.get(name)
    if (!o) people.set(name, (o = { operator: name, receipts: 0, gross: 0, voids: 0, voidGross: 0, discounts: 0, zero: 0, training: 0 }))
    if (takesBack(r)) (o.voids++, (o.voidGross += Math.abs(r.gross)))
    else if (r.type === 'AVTraining') o.training++
    if (r.type !== 'Beleg') continue
    o.gross += r.gross
    if (takesBack(r)) continue
    sales++
    o.receipts++
    o.discounts += r.discount
    if (r.gross === 0) o.zero++
    const hour = Number(r.start.slice(11, 13))
    if (!r.start || Number.isNaN(hour)) continue
    const h = hours.get(hour) ?? { hour, receipts: 0, gross: 0 }
    h.receipts++
    h.gross += r.gross
    hours.set(hour, h)
  }
  return { operators: [...people.values()].sort((a, b) => b.receipts - a.receipts || a.operator.localeCompare(b.operator)), hours: [...hours.values()].sort((a, b) => a.hour - b.hour), sales }
}

const share = (n: number, of: number) => (of ? n / of : 0)
/** People who take back receipts three times as often as the others together. Our own rule; five voids are the least that say anything. */
export function oddOperators(rows: OperatorRow[]): { row: OperatorRow; own: number; others: number }[] {
  if (rows.length < 2) return []
  return rows.flatMap((row) => {
    const rest = rows.filter((r) => r !== row)
    const own = share(row.voids, row.receipts + row.voids)
    const others = share(rest.reduce((n, r) => n + r.voids, 0), rest.reduce((n, r) => n + r.receipts + r.voids, 0))
    return row.voids >= 5 && own > others * 3 ? [{ row, own, others }] : []
  })
}

const minutes = (from: string, to: string) => (Date.parse(`${to}Z`) - Date.parse(`${from}Z`)) / 60_000
export interface VoidPair {
  receipt: Receipt
  original: Receipt | null
}
/** Cash that was paid and is taken back later than `after` minutes: the customer has long gone. */
export const lateVoids = <P extends VoidPair>(pairs: P[], after = 30): (P & { minutes: number })[] =>
  pairs.flatMap((p) => {
    if (!p.original || p.original.cash <= 0 || !p.original.end || !p.receipt.start) return []
    const wait = Math.round(minutes(p.original.end, p.receipt.start))
    return wait > after ? [{ ...p, minutes: wait }] : []
  })

export interface DrawerDay {
  register: string
  number: string
  date: string
  /** Counted minus expected. */
  difference: number
  cash: boolean
}
/** Months of cash without a single cent of difference are as odd as a large one: nobody counts that well. */
export function drawerFindings(days: DrawerDay[], floor = 1_000): { large: DrawerDay[]; silent: { register: string; closings: number; from: string; to: string }[] } {
  const silent = [...Map.groupBy(days.filter((d) => d.cash), (d) => d.register)].flatMap(([register, list]) => {
    const dates = list.map((d) => d.date).sort()
    return list.length >= 60 && diffDays(dates[0]!, dates.at(-1)!) >= 60 && list.every((d) => d.difference === 0) ? [{ register, closings: list.length, from: dates[0]!, to: dates.at(-1)! }] : []
  })
  return { large: days.filter((d) => Math.abs(d.difference) >= floor), silent }
}
