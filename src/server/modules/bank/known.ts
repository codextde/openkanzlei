import { lineKey, type Statement, type StatementLine } from '../../../core/bank/statement.ts'
import { likeness } from '../../../core/bank/twins.ts'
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
export interface StoredLine extends Pick<StatementLine, 'date' | 'amount' | 'bankRef' | 'name' | 'text' | 'iban' | 'type' | 'endToEndId' | 'mandateRef' | 'creditorId'> {
  id: number
  hash: string
}
/** What an account has of a line. */
export interface Hit {
  /** The stored line it is the same as. */
  id: number | null
  /** Set when only a person can tell: the stored line that may be the same, or null when the whole statement is here already in another form and this line does not appear in it. */
  ask?: StoredLine | null
}
type Allowed = (statements: number[], key: string) => boolean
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
  // Paper comes by the month, files by the day.
  if ((a.format === 'pdf') !== (b.format === 'pdf')) return false
  const [m, n] = [Number(a.number), Number(b.number)]
  return m > 0 && n > 0 && (a.format === b.format ? m !== n : Math.abs(m - n) === 1)
}

const dayKey = (line: Pick<StatementLine, 'date' | 'amount'>) => `${line.date}|${line.amount}`

/** What an account already has of the statements in a file. */
export class Known {
  readonly hashes: Map<StatementLine, string>
  #same = new Map<string, number>()
  #byOpening = new Map<number, Head[]>()
  #byClosing = new Map<number, Head[]>()
  #lines = new Map<string, number[]>()
  /** The statements a stored line is in. */
  #in = new Map<number, number[]>()
  /** Lines by day and amount: paper and file have nothing else word by word. Only with a paper among them. */
  #days = new Map<string, StoredLine[]>()
  #all: StoredLine[] = []
  /** Statements read off paper. */
  #papers = new Set<number>()
  #heads: Head[] = []
  readonly #paper: boolean

  constructor(db: Db, accountId: number, news: Statement[]) {
    this.#paper = news.some((s) => s.format === 'pdf')
    for (const s of db.all<Head>('SELECT id, format, number, fromDate, toDate, opening, closing, lineSum, lineCount FROM bankStatements WHERE bankAccountId = ? ORDER BY id', [accountId])) this.addStatement(s)
    this.hashes = new Map(news.flatMap((s) => s.lines.map((l) => [l, lineKey(l)] as const)))
    const columns = `id, hash, bankRef, amount, date, name, text, iban, type, endToEndId, mandateRef, creditorId, statementId, (SELECT group_concat(r.statementId) FROM bankRepeats r WHERE r.transactionId = bankTransactions.id) AS others FROM bankTransactions`
    const find = (column: 'hash' | 'bankRef') => `SELECT ${columns} WHERE bankAccountId = ? AND ${column} IN (SELECT value FROM json_each(?))`
    const hashes = JSON.stringify([...new Set(this.hashes.values())])
    const refs = JSON.stringify([...new Set([...this.hashes.keys()].flatMap((l) => l.bankRef ?? []))])
    type Found = StoredLine & { statementId: number; others: string | null }
    const add = ({ statementId, others, ...line }: Found) => this.addLine(line, [statementId, ...(others?.split(',').map(Number) ?? [])])
    const found = db.all<Found>(`${find('hash')} UNION ${find('bankRef')} ORDER BY id`, [accountId, hashes, accountId, refs])
    found.forEach(add)
    if (!this.#paper && !this.#papers.size) return
    const days = [...[...this.hashes.keys()].map((l) => l.date), ...news.flatMap((s) => [s.from ?? [], s.to ?? []].flat())].sort()
    const had = new Set(found.map((l) => l.id))
    db.all<Found>(`SELECT ${columns} WHERE bankAccountId = ? AND date BETWEEN ? AND ? ORDER BY id`, [accountId, days[0] ?? '', days.at(-1) ?? '']).filter((l) => !had.has(l.id)).forEach(add)
  }
  same = (s: Omit<Head, 'id'>): number | undefined => this.#same.get(headKey(s))
  addStatement(s: Head): void {
    if (!this.#same.has(headKey(s))) this.#same.set(headKey(s), s.id)
    if (s.format === 'pdf') this.#papers.add(s.id)
    this.#heads.push(s)
    if (s.opening === null || s.closing === null || !s.fromDate || !s.toDate) return
    push(this.#byOpening, s.opening, s)
    push(this.#byClosing, s.closing, s)
  }
  addLine(line: StoredLine, statements: number[]): void {
    push(this.#lines, `text|${line.hash}`, line.id)
    push(this.#lines, line.bankRef ? refKey(line) : `bare|${line.hash}`, line.id)
    this.#in.set(line.id, statements)
    if (!this.#paper && !this.#papers.size) return
    push(this.#days, dayKey(line), line)
    this.#all.push(line)
  }
  repeat = (lineId: number, statementId: number): void => push(this.#in, lineId, statementId)
  onPaper = (lineId: number): boolean => this.#papers.size > 0 && this.#in.get(lineId)!.some((id) => this.#papers.has(id))

  /** For every line of a new statement the stored one it is the same as, or the question whether it is. */
  match(s: Head, lines: StatementLine[]): Hit[] {
    // The same statement once on paper and once as a file: a bank may date a booking differently on them, but all of its lines are here.
    const twin = this.#heads.find((o) => o.id !== s.id && (o.format === 'pdf') !== (s.format === 'pdf') && s.opening !== null && s.fromDate !== null && o.fromDate === s.fromDate && o.toDate === s.toDate && o.opening === s.opening && o.closing === s.closing && o.lineSum === s.lineSum)
    if (twin) return this.#find(lines, () => true, s, twin)
    const free = this.#find(lines, () => true, s)
    if (free.every((h) => h.id === null && h.ask === undefined)) return free
    const apart = this.#apart(s, lines)
    // A reference of the bank needs no other proof.
    return apart.size ? this.#find(lines, (statements, key) => key.startsWith('ref|') || !statements.some((id) => apart.has(id)), s) : free
  }
  /** `twin`: the statement that is this one in another form. */
  #find(lines: StatementLine[], allowed: Allowed, s: Head, twin?: Head): Hit[] {
    const result = this.#pair(lines, allowed).map((id): Hit => ({ id }))
    if (!this.#days.size) return result
    const taken = new Set(result.flatMap((h) => h.id ?? []))
    const rest = twin && Map.groupBy(this.#all.filter((o) => this.#in.get(o.id)!.includes(twin.id)), (o) => o.amount)
    // Lines that came the other way: from a file for a paper, from a paper for a file.
    const across = (line: StatementLine) => (this.#days.get(dayKey(line)) ?? []).filter((o) => (s.format === 'pdf' || this.onPaper(o.id)) && allowed(this.#in.get(o.id)!, 'day|'))
    const open = lines.flatMap((line, i) => (result[i]!.id === null ? (rest ? (rest.get(line.amount) ?? []) : across(line)).map((o) => ({ hit: result[i]!, o, ...likeness(line, o) })) : [])).sort((a, b) => b.score - a.score)
    // The likest first: equal amounts on one day are possible, and each stored line answers for one.
    for (const { hit, o, fits } of open) if (fits && hit.id === null && !taken.has(o.id)) taken.add((hit.id = o.id))
    for (const { hit, o } of open) if (hit.id === null && !hit.ask && !taken.has(o.id)) taken.add((hit.ask = o).id)
    if (twin) for (const hit of result) if (hit.id === null) hit.ask ??= null
    return result
  }
  /** Equal lines on one day are possible, so each stored line answers for one line of a statement only. */
  #pair(lines: StatementLine[], allowed: Allowed): (number | null)[] {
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
    const twin = (o: Head, begins: boolean) => o.lineCount > 0 && !isOther(o, s) && this.#find(begins ? lines.slice(0, o.lineCount) : lines.slice(-o.lineCount), (statements) => statements.includes(o.id), s).every((h) => h.id !== null)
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
