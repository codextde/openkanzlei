import { endOfMonth, formatDate, formatMonth, type IsoDate, today } from '../../../core/dates.ts'
import { hindrances, hindrancesOf, payDataDue, type PayDataRequest, requestKindOf, useNames } from '../../../core/payroll/payDataRequest.ts'
import { fullName } from '../../../core/payroll/record.ts'
import { pensionReceiver, type SvFrame } from '../../../core/payroll/svBuild.ts'
import type { AnswerFile } from '../../../core/payroll/svAnswers.ts'
import { payDataRecord } from '../../../core/payroll/svXml.ts'
import type { State } from '../../../core/tax/est.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { checkJson, jsonAt } from '../../rows.ts'
import { type AnswerContext, type Of, type View, view } from './answerParts.ts'
import { effective } from './effective.ts'
import { refreshNotices } from './notices.ts'
import { type Employee, employees } from './service.ts'
import { readStored, zAnswer } from './stored.ts'
import type { SvItem } from './svFiles.ts'

/** Requests of the pension insurance for pay data and for the notice 57: what becomes of them here (rvBEA, GML57). */

interface Wanted extends PayDataRequest {
  /** Its id, which the answer has to name. */
  id: string
  svNumber: string | null
  number: string | null
  employeeId: number | null
  due: IsoDate
  until: IsoDate
}
const mostRequests = 500
interface Row { key: string; employeeId: number | null; data: string; createdAt: string }
const answers = (use: string, kind: string) => use !== 'GML57' && requestKindOf(use) === kind
const idIn = (key: string) => key.replace(/^payData:|#.*$/g, '')
function wantedIn(client: Client, row: Row): Wanted | null {
  const d = readStored(zAnswer, row.data)
  if (d?.kind !== 'payData') return null
  return { ...d, id: idIn(row.key), employeeId: row.employeeId, svNumber: d.person.svNumber, number: d.person.number, ...payDataDue(d.use, row.createdAt.slice(0, 10), client.state as State) }
}
/** The request with this id that such a certificate answers, as it was read. Some offices use an id twice. */
export const wantedOf = (db: Db, client: Client, id: string, kind: string): Wanted | null =>
  db.all<Row>("SELECT key, employeeId, data, createdAt FROM payAnswers WHERE clientId = ? AND kind = 'payData' ORDER BY id DESC", [client.id])
    .filter((row) => idIn(row.key) === id).map((row) => wantedIn(client, row)).find((w) => w !== null && answers(w.use, kind)) ?? null
export const lateFor = (w: Pick<Wanted, 'until'>, today: IsoDate): string | null => (today > w.until ? `Zu spät: Seit dem ${formatDate(w.until)} nimmt die Rentenversicherung dazu nichts mehr elektronisch an` : null)

/** For files somebody loads by hand: more requests at once than a client ever gets, or months that have not begun, are a mistake or worse. */
export function mustBePlausible(file: AnswerFile): void {
  const asked = file.answers.flatMap((a) => (a.data.kind === 'payData' ? [a.data] : []))
  if (asked.length > mostRequests) throw new AppError(`Die Datei hat mehr als ${mostRequests} Anforderungen von Entgeltdaten. Bitte teilen.`)
  const early = asked.flatMap((d) => d.months).find((m) => m > today().slice(0, 7))
  if (early) throw new AppError(`Eine Anforderung liegt in der Zukunft (${formatMonth(early)}). Die Datei wird nicht eingelesen.`)
}

const ends = (d: PayDataRequest): IsoDate => endOfMonth(`${d.months.at(-1)}-01`)
const worksAt = (e: Pick<Employee, 'start' | 'end'>, day: IsoDate) => e.start <= day && (!e.end || e.end >= day)
const answering = (db: Db, clientId: number, id: string, use: string) => {
  checkJson(db, 'Antrag oder Bescheinigung', 'payRequests', 'data', 'clientId = $clientId', { clientId })
  return db.one<{ id: number; employeeId: number; state: string }>(`SELECT id, employeeId, state FROM payRequests WHERE clientId = ? AND kind = ? AND ${jsonAt('data', '$.reference')} = ? ORDER BY id DESC`, [clientId, requestKindOf(use), id])
}
const asked57 = (db: Db, employeeId: number, end: IsoDate) => db.value<number>("SELECT id FROM payRequests WHERE employeeId = ? AND kind = 'pension' AND \"end\" = ?", [employeeId, end])

/** A notice that reports the pay up to this day, whether it was `before` the request. */
const reported = (db: Db, employeeId: number, day: IsoDate, requested: IsoDate) => {
  checkJson(db, 'Meldung zur Sozialversicherung', 'payNotices', 'data', 'employeeId = $employeeId', { employeeId })
  return db.one<{ reason: string; before: number }>(
    `SELECT reason, state = 'submitted' AND submittedAt < ? AS before FROM payNotices n WHERE employeeId = ? AND cancels IS NULL AND state <> 'replaced' AND ${jsonAt('data', '$.end')} >= ? AND NOT EXISTS (SELECT 1 FROM payNotices c WHERE c.cancels = n.id) ORDER BY before DESC, reason = '57' DESC`,
    [requested, employeeId, day],
  )
}
/** Why there can be no notice 57 for this day: the job was over, everything is reported, or there was no pay. Null as long as it can come. */
function against57(db: Db, client: Client, e: Pick<Employee, 'id' | 'end'>, day: IsoDate, requested: IsoDate): string | null {
  if (e.end && e.end < day) return '14'
  const told = reported(db, e.id, day, requested)
  if (told?.before) return told.reason === '57' ? '13' : '16'
  if (told?.reason === '57') return null
  const month = day.slice(0, 7)
  const slip = effective(db, client.id, month, month, e.id).get(e.id)?.get(month)
  return !slip ? null : !slip.gross ? '15' : !told && asked57(db, e.id, day) ? '16' : null
}
const reasonOf = (db: Db, client: Client, d: PayDataRequest, e: Employee | null, requested: IsoDate): string | null => d.refused ?? (d.use === 'GML57' && e ? against57(db, client, e, ends(d), requested) : null)

/** Prepares the answer for somebody who is known here: the certificate, or the notice 57. Once for each request. `anyhow`: the notice although there was no pay. True: a notice is missing now, the caller brings the list up to date (refreshNotices), once for a whole file. */
export function prepareAnswer(db: Db, client: Client, key: string, d: PayDataRequest, e: Employee, userId: number, anyhow = false): boolean {
  if (!anyhow && d.months.at(-1)! > today().slice(0, 7)) return false
  const row = { clientId: client.id, employeeId: e.id, createdAt: new Date().toISOString(), createdBy: userId }
  if (d.use === 'GML57') {
    const requested = db.value<string>('SELECT createdAt FROM payAnswers WHERE clientId = ? AND key = ?', [client.id, key])!.slice(0, 10)
    if (!worksAt(e, ends(d)) || asked57(db, e.id, ends(d)) || (!anyhow && against57(db, client, e, ends(d), requested))) return false
    db.insert('payRequests', { ...row, kind: 'pension', start: ends(d), end: ends(d), data: '{}' })
    return true
  }
  const before = answering(db, client.id, idIn(key), d.use)
  if (!before) db.insert('payRequests', { ...row, kind: requestKindOf(d.use), start: `${d.months[0]}-01`, end: ends(d), data: JSON.stringify({ reference: idIn(key) }) })
  else if (before.state === 'open') db.update('payRequests', before.id, { employeeId: e.id })
  return false
}
/** The certificate with this content is handed in: nobody has to look at the request any more. */
export function closeRequest(db: Db, clientId: number, kind: string, data: string): void {
  const id = (JSON.parse(data) as { reference?: string | null }).reference
  if (!id) return
  for (const row of db.all<{ id: number; key: string; use: string }>("SELECT id, key, json_extract(data, '$.use') AS use FROM payAnswers WHERE clientId = ? AND state = 'open' AND kind = 'payData'", [clientId]))
    if (idIn(row.key) === id && answers(row.use, kind)) db.update('payAnswers', row.id, { state: 'noted', doneAt: new Date().toISOString() })
}

export function payDataView({ db, client, row, employee: e, userId }: AnswerContext, d: Of<'payData'>): View {
  const notice = d.use === 'GML57'
  const { due, until } = payDataDue(d.use, row.createdAt.slice(0, 10), client.state as State)
  const here = e !== null && worksAt(e, ends(d))
  const allowed = hindrancesOf(d.use)
  const requested = row.createdAt.slice(0, 10)
  const reason = reasonOf(db, client, d, e, requested)
  const codes = (notice ? (!e ? ['11', '52', '99'] : here ? ['13', '15', '16', '18', '99'] : ['14', '16', '18', '99']) : e ? [] : ['11', '52', '99'].filter((c) => c in allowed)).filter((c) => c !== reason)
  const prepared = e && (notice ? asked57(db, e.id, ends(d)) : answering(db, client.id, idIn(row.key), d.use))
  const months = d.months.length > 3 ? `${formatMonth(d.months[0]!)} bis ${formatMonth(d.months.at(-1)!)}` : d.months.map(formatMonth).join(', ')
  return view(notice ? 'Gesonderte Meldung angefordert' : `Entgeltdaten angefordert: ${useNames[d.use] ?? d.use}`, [
    ['Versicherungsnummer', !e && row.data.person.svNumber], [notice ? 'Entgelt bis' : 'Monate', months], ['Angaben', !notice && String(d.values.length)],
    ['Antworten bis', d.use === 'BEEG' ? 'zur nächsten Abrechnung' : formatDate(due)], ['Elektronisch höchstens bis', formatDate(until)], ['Antwort', reason && hindrances[reason]],
  ], d.refused ? 'Die Antwort geht mit der nächsten Datei hinaus.'
    : reason ? 'Das Programm antwortet mit diesem Grund, die Antwort liegt bei den Dateien bereit. Stimmt er nicht, wählen Sie einen anderen. „Erledigt“ heißt: Es geht keine Antwort hinaus.'
    : !e ? 'Diese Versicherungsnummer hat hier niemand. Bitte den Mitarbeiter zuordnen oder antworten, warum es keine Angaben gibt.'
      : notice ? 'Die Meldung mit Grund 57 steht bei den An- und Abmeldungen, sobald der Monat festgeschrieben ist. Einen Grund schicken Sie nur, wenn es keine Meldung geben kann.'
        : 'Die Antwort steht unter „Bescheinigungen“ und liegt bei den Dateien bereit, sobald alle Monate abgerechnet sind. Gibt es zu einem Monat oder zur ganzen Anforderung nichts zu melden, nennen Sie dort den Grund.', [
    e && !prepared && (!notice || (here && !reported(db, e.id, ends(d), requested))) && { key: 'prepare', label: notice ? 'Meldung 57 anlegen' : 'Bescheinigung anlegen', run: () => void (prepareAnswer(db, client, row.key, d, e, userId ?? 0, true) && refreshNotices(db, client)) },
    ...codes.map((c) => ({
      key: `refuse-${c}`, label: hindrances[c]!, run: () => {
        if (notice && e) db.run("DELETE FROM payRequests WHERE employeeId = ? AND kind = 'pension' AND state = 'open' AND \"end\" = ?", [e.id, ends(d)])
        db.update('payAnswers', row.id, { data: JSON.stringify({ ...row.data, refused: c }) })
      },
    })),
  ])
}

/** Answers that name only a reason, for requests nobody here fits. */
export function refusedItems(db: Db, client: Client, x: SvFrame, id: (...parts: string[]) => string): SvItem[] {
  const rows = db.all<Row>("SELECT key, employeeId, data, createdAt FROM payAnswers WHERE clientId = ? AND kind = 'payData' AND (state = 'taken' AND json_extract(data, '$.refused') IS NOT NULL OR state = 'open' AND json_extract(data, '$.use') = 'GML57') ORDER BY id", [client.id])
  if (!rows.length) return []
  const staff = new Map(employees(db, client.id, { who: 'all' }).map((e) => [e.id, e]))
  return rows.flatMap((row): SvItem[] => {
    const w = wantedIn(client, row)
    const e = staff.get(w?.employeeId ?? -1)
    const reason = w && reasonOf(db, client, w, e ?? null, row.createdAt.slice(0, 10))
    if (!reason) return []
    const own = id('payData', w.id)
    const late = lateFor(w, x.created.slice(0, 10))
    return [{
      id: own, about: { what: 'payData', key: row.key }, procedure: 'payData', receiver: pensionReceiver, who: e ? fullName(e) : `Versicherungsnummer ${w.svNumber ?? ''}`, title: `${useNames[w.use] ?? w.use}: ${hindrances[reason]}`, gaps: late ? [late] : [],
      record: payDataRecord(x, own, e ? String(e.number) : w.number, { Bezugs_Id: w.id, Vsnr: w.svNumber, Bbnrvu: w.company, Anfgr: w.use, Anfgr_Vers: w.version, Entgeltbescheinigungen: { Hinderungsgrund: reason } }),
    }]
  })
}
/** The reason is out: nobody has to look at the request any more. */
export function closeRefusal(db: Db, client: Client, key: string): void {
  const row = db.one<Row & { id: number }>("SELECT id, key, employeeId, data, createdAt FROM payAnswers WHERE clientId = ? AND key = ? AND state = 'open'", [client.id, key])
  if (row) db.update('payAnswers', row.id, { state: 'taken', doneAt: new Date().toISOString() })
}
/** Turned away as well: the user answers once more. */
export function reopenRefusal(db: Db, clientId: number, key: string): (() => void) | null {
  const row = db.one<{ id: number; data: string }>("SELECT id, data FROM payAnswers WHERE clientId = ? AND key = ? AND state = 'taken'", [clientId, key])
  return row && (() => db.update('payAnswers', row.id, { state: 'open', doneAt: null, doneBy: null, data: JSON.stringify({ ...JSON.parse(row.data), refused: undefined }) }))
}
