import { isRealDay, withOlderDays } from '../../module.ts'
import { isSha } from '../files/service.ts'
import { type Column, isJson, type Row, tableOfKey, wrongRow } from './importRows.ts'
import { shapes } from './shapes/index.ts'

const isMonth = (v: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v)
const isMoment = (v: string) => isRealDay(v.slice(0, 10)) && (v.length === 10 || (/^[T ]\d\d:\d\d/.test(v.slice(10)) && !Number.isNaN(Date.parse(v))))

/** Columns that by their name hold a day, a month or a moment. */
const dayName = /^(acquired|asOf|birthday|booked|born|date|day|deadline|decided|delivered|due|effective|end|expires|from|joined|left|notice|opened|received|served|since|start|started|to|until)$|[a-z](Date|Due|End|Expires|From|On|Seen|Start|Started|Until)$|^(deferredTo|replyBy|validTo)$/
const dateRule = (name: string) => (/^month$|[a-z]Month$/.test(name) ? isMonth : dayName.test(name) ? isRealDay : /^at$|[a-z]At$/.test(name) ? isMoment : null)
/** Where the name says something else; null: no date at all. */
const dates: Record<string, ((v: string) => boolean) | null> = {
  'recurring.start': isMonth, 'recurring.end': isMonth, 'imputedCosts.start': isMonth, 'imputedCosts.end': isMonth,
  'hrShifts.start': isMoment, 'hrShifts.end': isMoment, 'hrTrips.start': isMoment, 'hrTrips.end': isMoment, 'tillReceipts.start': isMoment, 'tillReceipts.end': isMoment, 'tillTransactions.start': isMoment, 'tillTransactions.end': isMoment,
  'hrModels.start': null, 'hrModels.end': null, 'accountOverrides.basedOn': null, 'publicTariffs.due': null, 'portalThreads.lastFrom': null, 'assets.disposalMonth': null,
}

/** Says what is wrong with a value, or gives the value to store. */
type Check = (value: string, row: Row) => { why: string } | { value: string }
const fine = (right: (v: string) => boolean, why: string): Check => (value) => (right(value) ? { value } : { why })

const dateRules = (table: string, name: string) => (`${table}.${name}` in dates ? dates[`${table}.${name}`]! : dateRule(name))
/** Links are opened with a click: only pages of this program. */
const isLink = (v: string) => /^(\/(?![/\\])|fremd:)/.test(v)

/** Deeper than anything the program writes. SQLite stops at 1,000 levels, and one such row would take down every page that asks for it. */
const deepest = 100
const tooDeep = (value: unknown, left = deepest): boolean => typeof value === 'object' && value !== null && (left === 0 || Object.values(value).some((v) => tooDeep(v, left - 1)))

/** The import empties a reference that leads nowhere. When such a client moves on, the empty one is no fault: here it stands as a number again. */
const refilled = (place: string, key: string, value: unknown): unknown =>
  Array.isArray(value) ? value.map((v) => refilled(place, key, v))
  : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, refilled(place, k, v)]))
  : value === null && tableOfKey(place, key) ? 1 : value

function jsonCheck(table: string, name: string): Check {
  const shape = shapes[`${table}.${name}`]
  return (value, row) => {
    const now = typeof shape === 'function' ? shape(row) : shape
    // Text of a person may start with a bracket and is no JSON then.
    if (!now && !isJson(value)) return { value }
    let content: unknown
    try {
      content = JSON.parse(value)
    } catch (error) {
      return now || error instanceof RangeError ? { why: `ist „${name}“ unlesbar` } : { value }
    }
    if (tooDeep(content)) return { why: `ist „${name}“ zu tief verschachtelt` }
    if (!now) return { value }
    const issue = now.safeParse(content).error?.issues[0] && now.safeParse(refilled(`${table}.${name}`, '', content)).error?.issues[0]
    // Of two keys with the same name this keeps the one that was checked; SQLite would read the other.
    return issue ? { why: `stimmt „${[name, ...issue.path].join('.')}“ nicht: ${issue.message.replace(/\.$/, '')}` } : { value: JSON.stringify(content) }
  }
}

function checkOf(table: string, name: string): Check {
  if (name === 'sha') return fine(isSha, 'ist „sha“ keine Prüfsumme')
  if (/^(firmTasks|taskSteps)\.link$/.test(`${table}.${name}`)) return fine(isLink, `führt „${name}“ aus dem Programm hinaus`)
  const right = shapes[`${table}.${name}`] ? null : dateRules(table, name)
  return right ? fine(right, `ist „${name}“ kein gültiges Datum`) : jsonCheck(table, name)
}

/** A day that does not exist, such as 31 February. Earlier versions took it, so it comes along and is named. */
export interface OddDay {
  table: string
  id: unknown
  day: string
}

/**
 * An export can be changed by hand. What the program could not read later is refused here, before anything is written.
 * Exports of older versions pass: keys nobody knows are no fault, and neither is the content a column has by itself.
 * JSON is written anew from what was checked, right in `rows`.
 */
export function checkRows(table: string, columns: Column[], rows: Row[]): OddDay[] {
  const checks = columns.flatMap((c) => (c.type === 'TEXT' ? [{ ...c, check: checkOf(table, c.name) }] : []))
  const odd: OddDay[] = []
  for (const [n, row] of rows.entries()) {
    for (const { name, required, empty, check } of checks) {
      const value = row[name]
      if (typeof value !== 'string' || value === empty || (value === '' && !required)) continue
      const days = new Set<string>()
      const result = withOlderDays(() => check(value, row), (day) => days.add(day))
      if ('why' in result) throw wrongRow(table, row, n, result.why)
      row[name] = result.value
      for (const day of days) odd.push({ table, id: row.id, day })
    }
  }
  return odd
}
