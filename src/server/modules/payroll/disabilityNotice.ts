import { addDays, endOfMonth, formatMonth, today } from '../../../core/dates.ts'
import { payrollYears, yearParams } from '../../../core/payroll/params.ts'
import { type EmployeeRecord, employmentKinds, fullName, weekHours } from '../../../core/payroll/record.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { finishDeadline, setDeadline } from '../practice/service.ts'
import { type Group, isCompanyNumber, type LevyAmounts, levy, noProof, type Proof, type Workplace, workplace } from '../../../core/payroll/disabilityNotice.ts'
import { lastLocked } from './run.ts'
import { absences, changes, type Employee, employee, employees, recordAt } from './service.ts'
import { payrollSettings } from './settings.ts'

export interface MonthFigures {
  /** Columns 1, 2, 3 and 5 of the form; column 4 follows from them. */
  all: number
  training: number
  except: number
  filled: number
}
export interface YearInput {
  /** Typed in: months from before this payroll, or corrections. */
  months: Record<string, MonthFigures>
  /** File number with the Integrationsamt. */
  reference: string | null
}
interface YearRow {
  data: string
  submittedAt: string | null
  ticket: string | null
}
const yearRow = (db: Db, clientId: number, year: number) => db.one<YearRow>('SELECT data, submittedAt, ticket FROM payDisabilityYears WHERE clientId = ? AND year = ?', [clientId, year])
const monthsOf = (year: number) => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)

/** One line of the list after § 163 Abs. 1 SGB IX: a stretch with the same hours. */
export interface ListRecord {
  employeeId: number
  start: string
  end: string | null
  time: Workplace['time']
  group: Group
}

const needsTraining = (g: Group) => /^(SBA|GLA|MSBA|MGLA)\d$/.test(g)
const needsEnd = (g: Group) => /^(SBAF|GLAF|SBWF|GLWF)2$/.test(g)
function gapsOf(e: Employee, p: Proof, list: ListRecord[]): string[] {
  if (!list.length) return []
  const gaps: string[] = []
  if (!p.office) gaps.push('Dienststelle des Nachweises')
  if (!p.reference) gaps.push('Aktenzeichen des Nachweises')
  if (!p.from) gaps.push('Beginn der Gültigkeit')
  if (!e.birthDate) gaps.push('Geburtsdatum')
  if (list.some((r) => needsTraining(r.group) || needsEnd(r.group)) && !p.trainingEnd) gaps.push(list.some((r) => /WF/.test(r.group)) ? 'Letzter Tag in der Werkstatt' : 'Ende der Ausbildung')
  return gaps
}

/** The months of a person become one line; other hours mean leaving and coming back with the next month, as IW-Elan wants it. */
function recordsOf(e: Employee, p: Proof, months: { month: string; at: Workplace }[]): ListRecord[] {
  const list: (ListRecord & { groups: Set<Group> })[] = []
  let before: Workplace['time'] | null = null
  let uncounted = false
  const close = (month: string) => {
    if (list.length && before !== null) list.at(-1)!.end = addDays(`${month}-01`, -1)
  }
  for (const { month, at } of months) {
    if (!at.group || at.time === 4) {
      close(month)
      uncounted ||= at.group !== null
      before = null
    } else {
      if (before === at.time) list.at(-1)!.groups.add(at.group)
      else {
        close(month)
        list.push({ employeeId: e.id, start: list.length || uncounted ? `${month}-01` : e.start, end: null, time: at.time, group: at.group, groups: new Set([at.group]) })
      }
      before = at.time
    }
  }
  if (list.length && before !== null) list.at(-1)!.end = e.end
  // IW-Elan works out the year after a training itself when the line begins with a training in full time here.
  const trainedHere = p.trainingEnd !== null && e.start <= p.trainingEnd
  return list.map(({ groups, ...r }) => {
    const trained = [...groups].find(needsTraining) ?? ([...groups].some((g) => /AF2$/.test(g)) && trainedHere && r.time === 1 && r.start === e.start ? (r.group.startsWith('SB') ? 'SBA2' : 'GLA2') : undefined)
    return { ...r, group: trained ?? r.group }
  })
}

export function disabilityYear(db: Db, client: Client, year: number) {
  const months = monthsOf(year)
  const [from, to] = [`${year}-01-01`, `${year}-12-31`]
  const settings = payrollSettings(client)
  const row = yearRow(db, client.id, year)
  const input: YearInput = { months: {}, reference: null, ...(row && readRow(`Angaben zur Ausgleichsabgabe ${year}`, row, (r) => JSON.parse(r.data ?? '{}') as Partial<YearInput>)) }
  const proofs = new Map(readRows('Nachweis der Schwerbehinderung, Mitarbeiter', db.all<{ id: number; data: string }>('SELECT employeeId AS id, data FROM payDisabilityProofs WHERE clientId = ?', [client.id]), (r) => [r.id, { ...noProof, ...(JSON.parse(r.data) as Partial<Proof>) }]))
  const away = Map.groupBy(absences(db, client.id, { from, to }).filter((a) => a.kind === 'parental' || a.kind === 'unpaid'), (a) => a.employeeId)
  const staff = employees(db, client.id, { who: 'active', date: to }).filter((e) => e.start <= to && (!e.end || e.end >= from)).map((e) => {
    const history = changes(db, e.id)
    const proof = proofs.get(e.id) ?? noProof
    // Within a month the first state counts: one day is enough for a place, and a change of hours shows from the next month on.
    const list = months.filter((m) => e.start <= endOfMonth(`${m}-01`) && (!e.end || e.end >= `${m}-01`)).map((month) => {
      const record: EmployeeRecord = { ...recordAt(history, e.start > `${month}-01` ? e.start : `${month}-01`), start: e.start, end: e.end }
      return { month, at: workplace(record, proof, `${month}-01`), leave: record.partialRetirement?.leave ?? null }
    })
    return { e, proof, list }
  })

  const first = db.value<string>("SELECT MIN(month) FROM payRuns WHERE clientId = ? AND status = 'locked'", [client.id])
  const last = lastLocked(db, client.id)
  const figures = months.map((month) => {
    const typed = input.months[month]
    if (typed) return { month, ...typed, jobs: typed.all - typed.training - typed.except, typed: true }
    if (!first || !last || month < first || month > last) return { month, all: null, training: null, except: null, filled: null, jobs: null, typed: false }
    const here = staff.flatMap(({ e, list }) => list.filter((x) => x.month === month && x.at.column !== 'none').map(({ at }) => ({ e, at })))
    // Column 1 is the highest number of the month: the day with the most people decides.
    const days = [...new Set([`${month}-01`, ...here.map(({ e }) => e.start).filter((d) => d.startsWith(month))])]
    const most = days.map((day) => here.filter(({ e }) => e.start <= day && (!e.end || e.end >= day))).reduce((a, b) => (b.length > a.length ? b : a))
    const count = (column: Workplace['column']) => most.filter(({ at }) => at.column === column).length
    return { month, all: most.length, training: count('training'), except: count('except'), filled: here.reduce((n, { at }) => n + at.units, 0), jobs: count('job'), typed: false }
  })

  const people = staff
    .filter(({ e, proof, list }) => proof !== noProof || (e.disability && (e.disability.degree >= 50 || e.disability.equal)) || away.has(e.id) || list.some((x) => x.leave && x.leave <= to))
    .map(({ e, proof, list }) => {
      const records = recordsOf(e, proof, list)
      const absent = away.get(e.id)?.[0]
      return {
        id: e.id, name: `${e.lastName}, ${e.firstName}`, number: e.number, kind: employmentKinds[e.kind], hours: Math.round(weekHours(e) * 100) / 100, disability: e.disability, proof, records, gaps: gapsOf(e, proof, records),
        units: list.map((x) => ({ month: x.month, units: x.at.units })), away: absent ? { from: absent.start, to: absent.end } : null, limited: list.some((x) => x.leave && x.leave <= to),
      }
    })
  // Not moved from a weekend: the agency names 31 March also then, as for 2023 (Easter Sunday), and grants no later day.
  const missing = figures.filter((m) => m.all === null).map((m) => formatMonth(m.month))
  const gaps = [
    ...(isCompanyNumber(settings.companyNumber) ? [] : [settings.companyNumber ? 'Betriebsnummer mit richtiger Prüfziffer' : 'Betriebsnummer in den Einstellungen']),
    ...(/^\d{5}$/.test(client.zip ?? '') ? [] : ['Postleitzahl des Arbeitgebers']),
    ...(missing.length ? [`Arbeitsplätze für ${missing.join(', ')}: nicht hier abgerechnet`] : []),
    ...people.filter((p) => p.gaps.length).map((p) => `${p.name}: ${p.gaps.join(', ')}`),
  ]
  const amounts = payrollYears.includes(year as 2026) ? yearParams(year).ausgleichsabgabe : null
  const known = figures.flatMap((m) => (m.jobs === null ? [] : [{ jobs: m.jobs, filled: m.filled! }]))
  return {
    year, months: figures, people, records: people.flatMap((p) => p.records), gaps, reference: input.reference, due: `${year + 1}-03-31`, submittedAt: row?.submittedAt ?? null, ticket: row?.ticket ?? null,
    levy: amounts && known.length ? levy(known, amounts as LevyAmounts) : null, open: amounts?.status !== 'final',
    others: staff.filter(({ e, list }) => list.some((x) => x.at.column !== 'none') && !people.some((p) => p.id === e.id)).map(({ e }) => ({ id: e.id, name: fullName(e) })),
  }
}
export type DisabilityYear = ReturnType<typeof disabilityYear>

export function saveProof(db: Db, clientId: number, employeeId: number, proof: Proof): void {
  employee(db, clientId, employeeId)
  if (JSON.stringify(proof) === JSON.stringify(noProof)) db.run('DELETE FROM payDisabilityProofs WHERE employeeId = ?', [employeeId])
  else db.run('INSERT INTO payDisabilityProofs (employeeId, clientId, data) VALUES ($employeeId, $clientId, $data) ON CONFLICT (employeeId) DO UPDATE SET data = excluded.data', { employeeId, clientId, data: JSON.stringify(proof) })
}
export function saveYear(db: Db, clientId: number, year: number, input: YearInput): void {
  const wrong = Object.entries(input.months).find(([month, m]) => !month.startsWith(`${year}-`) || m.training + m.except > m.all)
  if (wrong) throw new AppError(`${formatMonth(wrong[0])}: Ausbildung und Ausnahmen zusammen sind mehr als alle Arbeitsplätze.`)
  db.run('INSERT INTO payDisabilityYears (clientId, year, data) VALUES ($clientId, $year, $data) ON CONFLICT (clientId, year) DO UPDATE SET data = excluded.data', { clientId, year, data: JSON.stringify(input) })
}

const ref = (clientId: number, year: number) => `disability:${clientId}:${year}`
export function submitYear(db: Db, clientId: number, year: number, o: { date: string; ticket: string | null; userId: number } | null): void {
  db.run('INSERT INTO payDisabilityYears (clientId, year) VALUES (?, ?) ON CONFLICT DO NOTHING', [clientId, year])
  db.run('UPDATE payDisabilityYears SET submittedAt = $date, ticket = $ticket, submittedBy = $userId WHERE clientId = $clientId AND year = $year', { date: o?.date ?? null, ticket: o?.ticket ?? null, userId: o?.userId ?? null, clientId, year })
  if (o) finishDeadline(db, ref(clientId, year), o.userId)
}
/** With the pay of December the notice goes into the deadline book: from 20 jobs on, by 31 March, never later (§ 163 Abs. 2 SGB IX). */
export function planDisabilityNotice(db: Db, client: Client, month: string): void {
  if (!month.endsWith('-12')) return
  const year = Number(month.slice(0, 4))
  const y = disabilityYear(db, client, year)
  if (y.levy?.group && !y.submittedAt && y.due >= today()) setDeadline(db, { clientId: client.id, kind: 'payroll', title: `Anzeige schwerbehinderte Menschen ${year}`, due: y.due, ref: ref(client.id, year) })
}
