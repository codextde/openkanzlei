import { lineKey, type Statement, type StatementLine } from '../../../core/bank/statement.ts'
import type { Db } from '../../db.ts'

export interface Head {
  id: number
  format: string
  number: string | null
  fromDate: string | null
  toDate: string | null
  opening: number | null
  closing: number | null
  lineSum: number
  lineCount: number
}
interface StoredLine extends Pick<StatementLine, 'date' | 'amount' | 'bankRef'> {
  id: number
  hash: string
}
/** Far more than a bank sends of one day. */
const mostInRow = 500

const headKey = (s: Omit<Head, 'id' | 'format'>) => JSON.stringify([s.number, s.fromDate, s.toDate, s.opening, s.closing, s.lineSum, s.lineCount])
const refKey = (line: Pick<StatementLine, 'date' | 'amount' | 'bankRef'>) => `ref|${line.bankRef}|${line.amount}|${line.date}`
const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}
/** The bank counts its statements. In another format the count can be another one, too. */
const isOther = (a: Head, b: Head) => {
  const [m, n] = [Number(a.number), Number(b.number)]
  return m > 0 && n > 0 && (a.format === b.format ? m !== n : Math.abs(m - n) === 1)
}

/** What an account already has of the statements in a file. */
export class Known {
  readonly hashes: Map<StatementLine, string>
  #same = new Map<string, number>()
  #byOpening = new Map<number, Head[]>()
  #byClosing = new Map<number, Head[]>()
  #lines = new Map<string, number[]>()
  /** The statements a stored line is in. */
  #in = new Map<number, number[]>()

  constructor(db: Db, accountId: number, news: Statement[]) {
    for (const s of db.all<Head>('SELECT id, format, number, fromDate, toDate, opening, closing, lineSum, lineCount FROM bankStatements WHERE bankAccountId = ? ORDER BY id', [accountId])) this.addStatement(s)
    this.hashes = new Map(news.flatMap((s) => s.lines.map((l) => [l, lineKey(l)] as const)))
    const find = (column: 'hash' | 'bankRef') => `SELECT id, hash, bankRef, amount, date, statementId, (SELECT group_concat(r.statementId) FROM bankRepeats r WHERE r.transactionId = bankTransactions.id) AS others FROM bankTransactions WHERE bankAccountId = ? AND ${column} IN (SELECT value FROM json_each(?))`
    const hashes = JSON.stringify([...new Set(this.hashes.values())])
    const refs = JSON.stringify([...new Set([...this.hashes.keys()].flatMap((l) => l.bankRef ?? []))])
    for (const { statementId, others, ...line } of db.all<StoredLine & { statementId: number; others: string | null }>(`${find('hash')} UNION ${find('bankRef')} ORDER BY id`, [accountId, hashes, accountId, refs])) this.addLine(line, [statementId, ...(others?.split(',').map(Number) ?? [])])
  }
  same = (s: Omit<Head, 'id'>): number | undefined => this.#same.get(headKey(s))
  addStatement(s: Head): void {
    if (!this.#same.has(headKey(s))) this.#same.set(headKey(s), s.id)
    if (s.opening === null || s.closing === null || !s.fromDate || !s.toDate) return
    push(this.#byOpening, s.opening, s)
    push(this.#byClosing, s.closing, s)
  }
  addLine(line: StoredLine, statements: number[]): void {
    push(this.#lines, `text|${line.hash}`, line.id)
    push(this.#lines, line.bankRef ? refKey(line) : `bare|${line.hash}`, line.id)
    this.#in.set(line.id, statements)
  }
  repeat = (lineId: number, statementId: number): void => push(this.#in, lineId, statementId)

  /** For every line of a new statement the stored one it is the same as, or null. */
  match(s: Head, lines: StatementLine[]): (number | null)[] {
    const free = this.#pair(lines, () => true)
    if (free.every((id) => id === null)) return free
    const apart = this.#apart(s, lines)
    // A reference of the bank needs no other proof.
    return apart.size ? this.#pair(lines, (statements, key) => key.startsWith('ref|') || !statements.some((id) => apart.has(id))) : free
  }
  /** Equal lines on one day are possible, so each stored line answers for one line of a statement only. */
  #pair(lines: StatementLine[], allowed: (statements: number[], key: string) => boolean): (number | null)[] {
    const taken = new Set<number>()
    const starts = new Map<string, number>()
    const next = (key: string): number | null => {
      const list = this.#lines.get(key) ?? []
      let n = starts.get(key) ?? 0
      while (n < list.length && (taken.has(list[n]!) || !allowed(this.#in.get(list[n]!)!, key))) n++
      starts.set(key, n)
      return list[n] ?? null
    }
    const found: (number | null)[] = lines.map(() => null)
    // The surest first: the same reference, both without one, then one with and one without.
    const keys = [(l: StatementLine) => (l.bankRef ? refKey(l) : ''), (l: StatementLine, hash: string) => (l.bankRef ? '' : `bare|${hash}`), (l: StatementLine, hash: string) => `${l.bankRef ? 'bare' : 'text'}|${hash}`]
    for (const keyOf of keys)
      for (const [i, line] of lines.entries()) {
        const key = found[i] === null && keyOf(line, this.hashes.get(line)!)
        const id = key ? next(key) : null
        if (id !== null) taken.add((found[i] = id))
      }
    return found
  }
  /** Statements that end where this one begins, or begin where it ends, and so on: they cannot hold the same bookings. */
  #apart(s: Head, lines: StatementLine[]): Set<number> {
    if (s.opening === null || s.closing === null || !s.fromDate || !s.toDate) return new Set()
    const days = lines.map((l) => l.date).sort()
    const [first, last] = [days[0]!, days.at(-1)!]
    const before = this.#walk('before', s.opening, s.fromDate, first)
    const after = this.#walk('after', s.closing, s.toDate, last)
    // The balance was the same twice that day. One that begins or ends there too and has the same lines is rather this one from another file.
    const twin = (o: Head, begins: boolean) => o.lineCount > 0 && !isOther(o, s) && this.#pair(begins ? lines.slice(0, o.lineCount) : lines.slice(-o.lineCount), (statements) => statements.includes(o.id)).every((id) => id !== null)
    const same = new Set<Head>()
    for (const [side, list] of [['before', before], ['after', after]] as const)
      for (const o of list) {
        const begins = o.opening === s.opening && o.fromDate === s.fromDate && twin(o, true)
        const ends = o.closing === s.closing && o.toDate === s.toDate && twin(o, false)
        if (!begins && !ends) continue
        same.add(o)
        if (side === 'before' && begins) for (const x of this.#walk('after', o.closing!, o.toDate!, last)) same.add(x)
        if (side === 'after' && ends) for (const x of this.#walk('before', o.opening!, o.fromDate!, first)) same.add(x)
      }
    return new Set([...before, ...after].filter((o) => !same.has(o)).map((o) => o.id))
  }
  #walk(side: 'before' | 'after', balance: number, day: string, limit: string): Head[] {
    const found = new Set<Head>()
    const queue = [{ balance, day }]
    for (let at = queue.pop(); at && found.size < mostInRow; at = queue.pop()) {
      for (const s of (side === 'before' ? this.#byClosing : this.#byOpening).get(at.balance) ?? []) {
        if (found.has(s) || (side === 'before' ? s.toDate! > at.day || s.toDate! < limit : s.fromDate! < at.day || s.fromDate! > limit)) continue
        found.add(s)
        queue.push(side === 'before' ? { balance: s.opening!, day: s.fromDate! } : { balance: s.closing!, day: s.toDate! })
        if (found.size === mostInRow) break
      }
    }
    return [...found]
  }
}
