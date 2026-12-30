import { el } from '../../../core/xml.ts'
import { formatEuro } from '../../../core/money.ts'
import { type Certificate, certificate, certificateLines } from '../../../core/payroll/reports.ts'
import { workedHours } from '../../../core/payroll/deuev.ts'
import { certificatePensionRows } from '../../../core/payroll/pension.ts'
import { fullName } from '../../../core/payroll/record.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { type Filing, filings, prepareFiling } from '../elster/service.ts'
import type { Carry } from './compute.ts'
import { currentDays, effective } from './effective.ts'
import { lastLocked } from './run.ts'
import { absences, employee, employees } from './service.ts'
import { payrollSettings } from './settings.ts'

export interface CertificateView extends Certificate {
  employeeId: number
  number: number
  name: string
  from: string
  to: string
  /** The year, or the employment, is over and paid. */
  complete: boolean
}

const carryOf = (db: Db, employeeId: number, year: number): Carry | null => {
  const text = db.value<string>('SELECT data FROM payCarry WHERE employeeId = ? AND year = ?', [employeeId, year])
  return text ? (JSON.parse(text) as Carry) : null
}

export function certificates(db: Db, client: Client, year: number, employeeId: number | null = null): CertificateView[] {
  const slips = effective(db, client.id, `${year}-01`, `${year}-12`, employeeId)
  const last = lastLocked(db, client.id) ?? ''
  return employees(db, client.id, { who: 'active', date: `${year}-12-31` }).flatMap((e) => {
    const own = [...(slips.get(e.id)?.values() ?? [])]
    const carry = carryOf(db, e.id, year)
    // Yearly sums kept for one-time pay alone are no certificate: the program used before has issued it.
    const lines = Object.values(carry?.lines ?? {}).some(Boolean)
    if (own.length === 0 && !lines) return []
    // Nothing to certify for wages taxed at a flat rate only.
    if (own.every((s) => s.person.taxMode !== 'elstam') && !lines) return []
    const from = e.start > `${year}-01-01` ? e.start : `${year}-01-01`
    const to = e.end && e.end < `${year}-12-31` ? e.end : `${year}-12-31`
    return [{ ...certificate(own, carry?.lines), employeeId: e.id, number: e.number, name: `${e.lastName}, ${e.firstName}`, from, to, complete: last >= to.slice(0, 7) }]
  })
}

/** All certificates of the year as one entry in the ELSTER outbox, to be entered in Mein ELSTER. */
export function fileCertificates(db: Db, client: Client, year: number, userId: number | null): number {
  const list = certificates(db, client, year)
  if (list.length === 0) throw new AppError('Für dieses Jahr gibt es nichts zu bescheinigen.')
  const open = list.filter((c) => !c.complete)
  if (open.length) throw new AppError(`Noch nicht vollständig abgerechnet: ${open.map((c) => c.name).join('; ')}.`)
  const people = list.map((c) => ({ c, e: employee(db, client.id, c.employeeId, c.to) }))
  const missing = people.filter(({ e }) => !e.taxIdNumber || !e.birthDate)
  if (missing.length) throw new AppError(`Steuer-Identifikationsnummer oder Geburtsdatum fehlt: ${missing.map(({ e }) => fullName(e)).join(', ')}.`)
  const sum = (nr: string) => list.reduce((n, c) => n + (c.lines[nr] ?? 0), 0)
  return prepareFiling(db, {
    clientId: client.id, type: 'LStB', period: String(year), version: String(year), title: `Lohnsteuerbescheinigungen ${year}`, userId, amount: null,
    payload: el('Lohnsteuerbescheinigungen', { jahr: year, steuernummer: client.taxNumber }, people.map(({ c, e }) =>
      el('Bescheinigung', { personalnummer: c.number }, el('Identifikationsnummer', null, e.taxIdNumber), el('Name', null, e.lastName), el('Vorname', null, e.firstName), el('Geburtsdatum', null, e.birthDate), el('Von', null, c.from), el('Bis', null, c.to), el('AnzahlU', null, c.gaps), el('Grossbuchstaben', null, c.letters.join(' ') || null),
        certificateLines.filter(([nr]) => c.lines[nr]).map(([nr]) => el('Zeile', { nr }, (c.lines[nr]! / 100).toFixed(2))),
        certificatePensionRows(c.pensions).map((r) => el('Zeile', { nr: r.nr }, typeof r.value === 'number' ? (r.value / 100).toFixed(2) : r.value))))),
    summary: [['Bescheinigungen', String(list.length)], ['Bruttoarbeitslohn', formatEuro(sum('3'))], ['Lohnsteuer', formatEuro(sum('4'))], ['Abgabe bis', `28.02.${year + 1}`]],
  })
}
export const certificateFiling = (db: Db, client: Client, year: number): Pick<Filing, 'id' | 'status' | 'ticket'> | null => {
  const f = filings(db, client.id, { type: 'LStB', period: String(year) })[0]
  return f ? { id: f.id, status: f.status, ticket: f.ticket } : null
}

export interface AccidentRow {
  nr: string
  name: string
  people: number
  hours: number
  pay: number
  /** Contribution at the rate of the class, when it is known: pay × class ÷ 1000. */
  rate: number | null
}
/** Digital pay proof for the Berufsgenossenschaft: pay, hours and people by Gefahrtarifstelle (§ 165 SGB VII). */
export function accidentProof(db: Db, client: Client, year: number): AccidentRow[] {
  const settings = payrollSettings(client)
  const slips = effective(db, client.id, `${year}-01`, `${year}-12`)
  const rows = new Map<string, AccidentRow>()
  for (const e of employees(db, client.id, { who: 'active', date: `${year}-12-31` })) {
    if (!e.personGroup || !slips.has(e.id)) continue
    const nr = e.hazardClass ?? ''
    const known = settings.bg.classes.find((c) => c.nr === nr)
    const row = rows.get(nr) ?? { nr, name: known?.name ?? (nr ? 'Nicht in den Einstellungen' : 'Ohne Gefahrtarifstelle'), people: 0, hours: 0, pay: 0, rate: known?.rate ?? null }
    row.people++
    const away = absences(db, client.id, { employeeId: e.id })
    for (const s of slips.get(e.id)!.values()) {
      row.hours += workedHours(currentDays(e, s, away))
      row.pay += s.sv.regular + s.sv.once.total
    }
    rows.set(nr, row)
  }
  return [...rows.values()].map((r) => ({ ...r, hours: Math.round(r.hours) })).sort((a, b) => a.nr.localeCompare(b.nr))
}
