import { isDate } from '../../../core/dates.ts'
import { type Column, type Row, wrongRow } from './importRows.ts'
import { shapes } from './shapes/index.ts'

const isMonth = (v: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v)
const isMoment = (v: string) => isDate(v.slice(0, 10)) && (v.length === 10 || (/^[T ]\d\d:\d\d/.test(v.slice(10)) && !Number.isNaN(Date.parse(v))))

/** Columns that by their name hold a day, a month or a moment. */
const dayName = /^(acquired|asOf|birthday|booked|born|date|day|deadline|decided|delivered|due|effective|end|expires|from|joined|left|notice|opened|received|served|since|start|started|to|until)$|[a-z](Date|Due|End|Expires|From|On|Seen|Start|Started|Until)$|^(deferredTo|replyBy|validTo)$/
const dateRule = (name: string) => (/^month$|[a-z]Month$/.test(name) ? isMonth : dayName.test(name) ? isDate : /^at$|[a-z]At$/.test(name) ? isMoment : null)
/** Where the name says something else; null: no date at all. */
const dates: Record<string, ((v: string) => boolean) | null> = {
  'recurring.start': isMonth, 'recurring.end': isMonth, 'imputedCosts.start': isMonth, 'imputedCosts.end': isMonth,
  'hrShifts.start': isMoment, 'hrShifts.end': isMoment, 'hrTrips.start': isMoment, 'hrTrips.end': isMoment, 'tillReceipts.start': isMoment, 'tillReceipts.end': isMoment, 'tillTransactions.start': isMoment, 'tillTransactions.end': isMoment,
  'hrModels.start': null, 'hrModels.end': null, 'accountOverrides.basedOn': null, 'publicTariffs.due': null, 'portalThreads.lastFrom': null, 'assets.disposalMonth': null,
}

type Fault = (value: string, row: Row) => string | null

function dateFault(table: string, name: string): Fault | null {
  const place = `${table}.${name}`
  const right = place in dates ? dates[place]! : dateRule(name)
  return right && ((v) => (right(v) ? null : `ist „${name}“ kein gültiges Datum`))
}

function jsonFault(table: string, name: string): Fault | null {
  const shape = shapes[`${table}.${name}`]
  if (!shape) return null
  return (value, row) => {
    const now = typeof shape === 'function' ? shape(row) : shape
    if (!now) return null
    let content: unknown
    try {
      content = JSON.parse(value)
    } catch {
      return `ist „${name}“ unlesbar`
    }
    const issue = now.safeParse(content).error?.issues[0]
    return issue ? `stimmt „${[name, ...issue.path].join('.')}“ nicht: ${issue.message.replace(/\.$/, '')}` : null
  }
}

/**
 * An export can be changed by hand. What the program could not read later is refused here, before anything is written.
 * Exports of older versions pass: keys nobody knows are no fault, and neither is the content a column has by itself.
 */
export function checkRows(table: string, columns: Column[], rows: Row[]): void {
  const checks = columns.flatMap((c) => {
    const fault = c.type === 'TEXT' ? (jsonFault(table, c.name) ?? dateFault(table, c.name)) : null
    return fault ? [{ ...c, fault }] : []
  })
  for (const [n, row] of rows.entries()) {
    for (const { name, required, empty, fault } of checks) {
      const value = row[name]
      if (typeof value !== 'string' || value === empty || (value === '' && !required)) continue
      const why = fault(value, row)
      if (why) throw wrongRow(table, row, n, why)
    }
  }
}
