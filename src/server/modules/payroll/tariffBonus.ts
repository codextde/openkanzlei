import { allocate, type Cents, percentOf, sum } from '../../../core/money.ts'
import { sumLines } from '../../../core/payroll/slip.ts'
import type { Tariff } from '../../../core/payroll/tariff.ts'
import { agreement } from '../../../core/payroll/tariffData.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { effective } from './effective.ts'
import { nameOf } from './run.ts'
import { addMovement, type Change, changes, type Employee, employees, isLocked, recordAt, removeMovement, requireOpen } from './service.ts'
import { tariffs } from './tariffTables.ts'

/** Leistungsentgelt (§ 18 TVöD): the pool of a year and how it is paid out. */
export interface BonusPool {
  /** Percent of last year's monthly pay. */
  percent: number
  /** Monthly pay of last year when it was not paid with this program. */
  base: Cents | null
  /** Left over from the year before; null: what the pool of that year says. */
  carry: Cents | null
  /** share: the whole pool by table pay and rating. flat: 6 % of September's table pay, as long as there is no agreement at the workplace. */
  mode: 'share' | 'flat'
  /** Rating in percent by employee; 100 when missing. */
  ratings: Record<string, number>
  /** Month it is paid with. */
  month: string | null
}

/** Table pay, monthly allowances, and pay during sickness and leave; no overtime, one-time pay or surcharges (§ 18 Abs. 3 VKA). */
const counted = new Set('1000 1010 1050 1051 1052 1080 1081 1082 1083 1084 1310 1350 1420 1430'.split(' '))
const FLAT = 6
const ref = (year: number, id: number) => `lob:${year}:${id}`

const inPool = (list: Tariff[], history: Change[], day: string): Tariff | null => {
  const place = recordAt(history, day).tariff
  const t = place && list.find((x) => x.id === place.table)
  return t?.agreement && agreement(t.agreement).lob ? t : null
}
const present = (e: Pick<Employee, 'start' | 'end'>, day: string) => e.start <= day && (!e.end || e.end >= day)

export interface BonusView {
  pool: BonusPool
  /** Monthly pay of last year from the locked pay slips, and how many of them. */
  earned: Cents
  months: number
  before: Cents
  total: Cents
  rows: { id: number; number: number; name: string; group: string; step: number; pay: Cents; rating: number; amount: Cents; paid: Cents | null }[]
  planned: Cents
  rest: Cents
  paidTotal: Cents
  /** The month it was paid with is locked. */
  settled: boolean
}
const stored = (db: Db, clientId: number, year: number): Partial<BonusPool> | null => {
  const row = db.one<{ data: string }>('SELECT data FROM payBonusPools WHERE clientId = ? AND year = ?', [clientId, year])
  return row && readRow(`Topf der leistungsorientierten Bezahlung ${year}`, row, (r) => JSON.parse(r.data) as Partial<BonusPool>)
}
const leftOver = (db: Db, client: Client, year: number): Cents => {
  if (!stored(db, client.id, year)?.month) return 0
  const before = bonusPool(db, client, year)
  return Math.max(0, before.total - before.paidTotal)
}

export function bonusPool(db: Db, client: Client, year: number): BonusView {
  const list = tariffs(db, client.id)
  const people = employees(db, client.id, { who: 'active' }).map((e) => ({ e, history: changes(db, e.id) }))
  const day = `${year}-09-30`
  const members = people.flatMap(({ e, history }) => {
    const r = recordAt(history, day)
    const t = present(r, day) ? inPool(list, history, day) : null
    return t ? [{ id: e.id, number: e.number, name: nameOf(e), group: r.tariff!.group, step: r.tariff!.step, pay: r.salary, agreement: t.agreement! }] : []
  })
  const pool: BonusPool = { percent: members[0] ? agreement(members[0].agreement).lob : 0, base: null, carry: null, mode: 'share', ratings: {}, month: null, ...stored(db, client.id, year) }

  const histories = new Map(people.map((p) => [p.e.id, p.history]))
  let earned = 0
  let months = 0
  for (const [id, slips] of effective(db, client.id, `${year - 1}-01`, `${year - 1}-12`)) {
    for (const [month, slip] of slips) {
      if (!inPool(list, histories.get(id) ?? [], `${month}-28`)) continue
      earned += sumLines(slip.lines, (l) => counted.has(l.nr))
      months++
    }
  }
  const before = leftOver(db, client, year - 1)
  const total = percentOf(pool.base ?? earned, pool.percent) + (pool.carry ?? before)
  const weights = members.map((m) => m.pay * (pool.ratings[m.id] ?? 100))
  const amounts = pool.mode === 'flat' ? members.map((m) => percentOf(m.pay, FLAT)) : sum(weights) ? allocate(total, weights) : members.map(() => 0)
  const paid = new Map(db.all<{ employeeId: number; amount: number }>("SELECT employeeId, SUM(amount) AS amount FROM payMovements WHERE clientId = ? AND ref LIKE ? GROUP BY employeeId", [client.id, `lob:${year}:%`]).map((r) => [r.employeeId, r.amount]))
  const rows = members.map((m, i) => ({ ...m, rating: pool.ratings[m.id] ?? 100, amount: amounts[i]!, paid: paid.get(m.id) ?? null }))
  const planned = sum(amounts)
  return { pool, earned, months, before, total, rows, planned, rest: total - planned, paidTotal: sum(paid.values()), settled: pool.month !== null && isLocked(db, client.id, pool.month) }
}

export function saveBonusPool(db: Db, clientId: number, year: number, pool: Omit<BonusPool, 'month'> & { month?: string | null }): void {
  db.run('INSERT INTO payBonusPools (clientId, year, data) VALUES (?, ?, ?) ON CONFLICT (clientId, year) DO UPDATE SET data = excluded.data', [clientId, year, JSON.stringify({ ...stored(db, clientId, year), ...pool })])
}

/** Puts the amounts into the month as movements; the same year again replaces them, until they are paid. */
export function payBonus(db: Db, client: Client, year: number, month: string, userId: number | null): number {
  return db.tx(() => {
    const { pool, rows, rest } = bonusPool(db, client, year)
    const list = rows.filter((r) => r.amount > 0)
    if (!list.length) throw new AppError('Es gibt nichts auszuzahlen.')
    if (rest < 0) throw new AppError('Die Beträge sind höher als das Budget. Bitte die Verteilung prüfen.')
    dropBonus(db, client.id, year)
    for (const r of list) addMovement(db, client.id, { employeeId: r.id, month, nr: '1440', amount: r.amount, text: `Leistungsentgelt ${year}`, ref: ref(year, r.id), userId })
    saveBonusPool(db, client.id, year, { ...pool, month })
    return list.length
  })
}
export function dropBonus(db: Db, clientId: number, year: number): void {
  const paid = db.all<{ ref: string; month: string }>('SELECT ref, month FROM payMovements WHERE clientId = ? AND ref LIKE ?', [clientId, `lob:${year}:%`])
  for (const m of paid) requireOpen(db, clientId, m.month)
  for (const m of paid) removeMovement(db, clientId, { ref: m.ref })
  db.run("UPDATE payBonusPools SET data = json_set(data, '$.month', NULL) WHERE clientId = ? AND year = ?", [clientId, year])
}
