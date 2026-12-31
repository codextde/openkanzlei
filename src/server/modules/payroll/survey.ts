import { addMonths, endOfMonth, today } from '../../../core/dates.ts'
import { businessRow, leftOut, personRow, type SurveyMonthFlags, surveyColumns, surveyGaps, surveyValues } from '../../../core/payroll/survey.ts'
import { dueBy } from '../../../core/payroll/due.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { clientSetting, saveClientSetting } from '../clients/index.ts'
import { placeOf } from '../practice/place.ts'
import { finishDeadline, setDeadline } from '../practice/service.ts'
import { paidIn } from './effective.ts'
import { changes, employees, recordAt } from './service.ts'

export interface SurveySettings {
  /** BerichtseinheitID in the letter of the Statistisches Landesamt, nine digits; empty: the client is not in the sample. */
  unit: string
  agreement: number | null
}
const settingsOf = (client: Client) => clientSetting<SurveySettings>(client, 'payroll.survey', { unit: '', agreement: null })
export const saveSurveySettings = (db: Db, clientId: number, s: SurveySettings): void => saveClientSetting(db, clientId, 'payroll.survey', s)

const noFlags: SurveyMonthFlags = { merger: false, shortTime: false, seasonal: false, strike: false, other: false, note: null }
const ref = (clientId: number, month: string) => `survey:${clientId}:${month}`

export function surveyMonth(db: Db, client: Client, month: string) {
  const settings = settingsOf(client)
  const row = db.one<{ data: string; submittedAt: string | null }>('SELECT data, submittedAt FROM paySurveyMonths WHERE clientId = ? AND month = ?', [client.id, month])
  const paid = Map.groupBy(paidIn(db, client.id, month, month), (p) => p.employeeId)
  const people = employees(db, client.id, { who: 'active', date: endOfMonth(`${month}-01`) }).flatMap((e) => {
    const slips = paid.get(e.id)
    if (!slips) return []
    const history = changes(db, e.id)
    const left = leftOut(e, month, slips)
    const values = left ? null : surveyValues((m) => recordAt(history, endOfMonth(`${m}-01`)), slips)
    return [{ id: e.id, number: e.number, name: `${e.lastName}, ${e.firstName}`, left, values, gaps: values ? surveyGaps(e, values) : [], row: values && personRow(e.number, e, values) }]
  })
  const flags: SurveyMonthFlags = { ...noFlags, shortTime: people.some((p) => paid.get(p.id)!.some((s) => s.slip.lines.some((l) => l.nr === '6000' || l.nr === '6006'))), seasonal: people.some((p) => paid.get(p.id)!.some((s) => s.slip.lines.some((l) => l.nr === '6001'))), ...JSON.parse(row?.data ?? '{}') }
  return {
    month, settings, people, flags, ...dueBy(`${addMonths(`${month}-01`, 1).slice(0, 7)}-10`, placeOf(db, client.id)), submittedAt: row?.submittedAt ?? null, columns: surveyColumns,
    gaps: [...(settings.unit ? [] : ['Berichtseinheit laut Schreiben des Statistischen Landesamts']), ...(settings.agreement ? [] : ['Tarifbindung']), ...(paid.size ? [] : ['Abrechnung des Monats']), ...people.filter((p) => p.gaps.length).map((p) => `${p.name}: ${p.gaps.join(', ')}`)],
  }
}

export function saveSurveyMonth(db: Db, clientId: number, month: string, flags: SurveyMonthFlags): void {
  db.run('INSERT INTO paySurveyMonths (clientId, month, data) VALUES ($clientId, $month, $data) ON CONFLICT (clientId, month) DO UPDATE SET data = excluded.data', { clientId, month, data: JSON.stringify(flags) })
}
export function submitSurvey(db: Db, clientId: number, month: string, date: string | null, userId: number): void {
  db.run('INSERT INTO paySurveyMonths (clientId, month) VALUES (?, ?) ON CONFLICT DO NOTHING', [clientId, month])
  db.run('UPDATE paySurveyMonths SET submittedAt = $date, submittedBy = $userId WHERE clientId = $clientId AND month = $month', { date, userId: date && userId, clientId, month })
  if (date) finishDeadline(db, ref(clientId, month), userId)
}
/** Clients in the sample get the tenth of the next month into the deadline book once the month is locked. */
export function planSurvey(db: Db, client: Client, month: string): void {
  if (!settingsOf(client).unit) return
  const { due, submittedAt } = surveyMonth(db, client, month)
  if (!submittedAt && due >= today()) setDeadline(db, { clientId: client.id, kind: 'payroll', title: `Verdiensterhebung ${month.slice(5)}/${month.slice(0, 4)}`, due, ref: ref(client.id, month) })
}

/** One line for each person and one for the business; the number of the unit stands in every line. Without quotes: CORE splits at the semicolons. */
export function surveyCsv(db: Db, client: Client, month: string): Uint8Array {
  const s = surveyMonth(db, client, month)
  if (s.gaps.length) throw new AppError(`Es fehlt noch: ${s.gaps.join('; ')}.`)
  const rows = [...s.people.flatMap((p) => (p.row ? [p.row] : [])), businessRow(s.settings.agreement!, s.flags)]
  return new TextEncoder().encode(rows.map((r) => `${[s.settings.unit, ...r].join(';')}\r\n`).join(''))
}
