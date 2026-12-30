import type { LogMessage } from './log.ts'

export type Range = [from: number, to: number]
export interface TseTransaction {
  number: number
  clientId: string
  start: string | null
  end: string | null
  startCounter: number | null
  endCounter: number | null
  processType: string
  processData: string
}
export interface LogFindings {
  messages: number
  system: number
  audit: number
  from: string | null
  to: string | null
  counters: Range | null
  missingCounters: Range[]
  duplicateCounters: number[]
  transactions: Range | null
  missingTransactions: Range[]
  duplicateTransactions: number[]
  /** Started, never finished. */
  open: number[]
  /** Finished, but the start is missing although the archive begins before. */
  headless: number[]
  /** Counter of the message whose time is earlier than that of the message before. */
  backwards: { counter: number; before: string; after: string; seconds: number; updated: boolean }[]
}

const seconds = (iso: string) => Date.parse(`${iso}Z`) / 1000
const decoder = new TextDecoder()

/** Numbers that are missing between the first and the last, and those that come twice. */
export function gaps(numbers: number[]): { span: Range | null; missing: Range[]; twice: number[] } {
  const sorted = Float64Array.from(numbers).sort()
  const missing: Range[] = []
  const twice: number[] = []
  for (let i = 1; i < sorted.length; i++) {
    const step = sorted[i]! - sorted[i - 1]!
    if (step > 1) missing.push([sorted[i - 1]! + 1, sorted[i]! - 1])
    else if (step === 0 && twice.at(-1) !== sorted[i]) twice.push(sorted[i]!)
  }
  return { span: sorted.length ? [sorted[0]!, sorted.at(-1)!] : null, missing, twice }
}
export const countOf = (ranges: Range[]): number => ranges.reduce((n, [from, to]) => n + to - from + 1, 0)

/** Running of counters, times and transactions, as BSI TR-03153-1 version 1.1.1 section 10.3 asks. Feed every message, in any order. */
export class LogCheck {
  readonly transactions = new Map<number, TseTransaction>()
  readonly #steps: { counter: number; seconds: number; updated: boolean }[] = []
  readonly #starts: number[] = []
  readonly #ends: number[] = []
  #system = 0
  #audit = 0

  add(m: LogMessage): void {
    this.#steps.push({ counter: m.counter, seconds: seconds(m.time), updated: /^updateTime$/i.test(m.operation) })
    if (m.kind === 'system') this.#system++
    if (m.kind === 'audit') this.#audit++
    if (m.kind !== 'transaction' || m.transaction === null) return
    const t = this.transactions.get(m.transaction) ?? { number: m.transaction, clientId: m.clientId, start: null, end: null, startCounter: null, endCounter: null, processType: '', processData: '' }
    this.transactions.set(m.transaction, t)
    if (/^start/i.test(m.operation)) (this.#starts.push(m.transaction), (t.start = m.time), (t.startCounter = m.counter))
    if (!/^finish/i.test(m.operation)) return
    this.#ends.push(m.transaction)
    Object.assign(t, { end: m.time, endCounter: m.counter, processType: m.processType, processData: decoder.decode(m.processData) } satisfies Partial<TseTransaction>)
  }

  result(): LogFindings {
    const steps = this.#steps.sort((a, b) => a.counter - b.counter)
    const iso = (s: number) => new Date(s * 1000).toISOString().slice(0, 19)
    const counters = gaps(steps.map((s) => s.counter))
    const numbers = gaps([...this.transactions.keys()])
    const backwards: LogFindings['backwards'] = []
    for (let i = 1; i < steps.length; i++) {
      const [a, b] = [steps[i - 1]!, steps[i]!]
      if (b.seconds < a.seconds) backwards.push({ counter: b.counter, before: iso(a.seconds), after: iso(b.seconds), seconds: a.seconds - b.seconds, updated: a.updated || b.updated })
    }
    const all = [...this.transactions.values()].sort((a, b) => a.number - b.number)
    // An export may begin in the middle: transactions before the first start are older ones being finished.
    const first = all.find((t) => t.start)?.number ?? Number.POSITIVE_INFINITY
    const times = steps.map((s) => s.seconds)
    return {
      messages: steps.length, system: this.#system, audit: this.#audit, from: times.length ? iso(times.reduce((a, b) => Math.min(a, b))) : null, to: times.length ? iso(times.reduce((a, b) => Math.max(a, b))) : null,
      counters: counters.span, missingCounters: counters.missing, duplicateCounters: counters.twice, transactions: numbers.span, missingTransactions: numbers.missing,
      duplicateTransactions: [...new Set([...gaps(this.#starts).twice, ...gaps(this.#ends).twice])].sort((a, b) => a - b),
      open: all.filter((t) => !t.end).map((t) => t.number), headless: all.filter((t) => !t.start && t.number > first).map((t) => t.number), backwards,
    }
  }
}

export interface Receipt {
  /** Type of the process: Beleg, AVTraining … */
  type: string
  /** Gross per tax rate in the order of the specification: standard, reduced, § 24 (1) no. 3 and no. 1 UStG, zero. */
  gross: [number, number, number, number, number]
  cash: number
  other: number
}
const cents = (text: string) => Math.round(Number(text) * 100)
/** Since version 3.0 the type of the process says which kind of receipt it closes. */
const closing: Record<string, string> = { Kassenbeleg: 'Beleg', Rechnung: 'AVRechnung', Transfer: 'AVTransfer', Vorbestellung: 'AVVorbestellung', Training: 'AVTraining', Sachbezug: 'AVSachbezug', Sonstige: 'AVSonstige' }
/** BON_ID, table and what they were before a transfer: `"9.1"_"Tisch 12"_""_""`, quotes inside doubled. */
const criteria = /^"((?:[^"]|"")*)"(?:_"(?:[^"]|"")*"){3}/
/** The receipt a transaction for single items belongs to (DSFinV-K 3.0 annex I); null: it stands for a receipt itself. */
export const itemsOf = (processType: string, data: string): string | null => (/^(Training)?Positionen-V\d+$/.test(processType) ? (criteria.exec(data)?.[1]?.replaceAll('""', '"') ?? '') : null)

/**
 * "Beleg^75.33_7.99_0.00_0.00_0.00^10.00:Bar_5.00:Bar:CHF" (DSFinV-K 2.4 annex I), from 3.0 on with the criteria in front instead of the type.
 * Null for orders, single items and free texts. Payments only count in euros.
 */
export function readProcessData(data: string, processType = ''): Receipt | null {
  const [kind = '', version] = processType.split('-V')
  const second = Number(version) > 1
  const [type, rates, paid] = second ? [closing[kind], ...data.replace(criteria, '').split('^').slice(1)] : data.split('^')
  const gross = rates?.split('_').map(cents)
  if (paid === undefined || !type || gross?.length !== 5 || gross.some(Number.isNaN)) return null
  const payments = paid.split('_').filter(Boolean).map((p) => p.split(':')).filter((p) => !p[2] || p[2] === 'EUR')
  const sum = (kind: string) => payments.filter((p) => p[1] === kind).reduce((n, p) => n + cents(p[0]!), 0)
  return { type, gross: gross as Receipt['gross'], cash: sum('Bar'), other: sum('Unbar') }
}
/** Place of a DSFinV-K tax key in process data: 1, 11 and 21 are the standard rate, everything above 4 without a historic twin is zero. */
export const rateSlot = (key: number): 0 | 1 | 2 | 3 | 4 => {
  const last = key > 10 && key < 1000 ? key % 10 : key
  return last >= 1 && last <= 4 ? ((last - 1) as 0 | 1 | 2 | 3) : 4
}
