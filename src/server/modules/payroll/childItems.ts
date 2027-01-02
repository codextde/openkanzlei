import { addDays, formatDate, type IsoDate, localDay } from '../../../core/dates.ts'
import { careDuty, childDifference, childHistoryRange, childQueriesSince, type ChildReport } from '../../../core/payroll/childCount.ts'
import { childCancellation, childFacts, type ChildQuery, childQuery, childReceiver, factsIn } from '../../../core/payroll/childRecord.ts'
import { isTaxId } from '../../../core/payroll/checks.ts'
import { type EmployeeRecord, fullName } from '../../../core/payroll/record.ts'
import type { SvFrame } from '../../../core/payroll/svBuild.ts'
import { textBelow } from '../../../core/payroll/xmlSchema.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import type { Of } from './answerParts.ts'
import { type Change, changes, type Employee, employees, recordAt } from './service.ts'
import type { SvItem } from './svFiles.ts'
import { type SentRecord, sentElement, sentElements, sentRecords } from './svSent.ts'

/** Number of children from the Bundeszentralamt für Steuern: a subscription for everybody who pays into the care insurance here, its end within six weeks, and questions about the past (§ 55a SGB XI). */

/** Days on which the duty can begin or end. */
const turns = (list: Change[]): IsoDate[] => {
  const last = recordAt(list, '9999-12-31')
  const pensions = list.flatMap((c) => c.patch.pension?.list ?? [])
  return [...new Set([last.start, ...list.map((c) => c.validFrom), ...[last, ...pensions].flatMap((p) => [p.start, p.end && addDays(p.end, 1)])].filter((d) => d !== null))].sort()
}
/** First day of the time without a gap that goes on today. */
function dutySince(list: Change[], today: IsoDate): IsoDate {
  let since = today
  for (const day of turns(list).filter((d) => d <= today).reverse()) {
    if (!careDuty(recordAt(list, day), day)) break
    since = day
  }
  return since
}
const personOf = (e: EmployeeRecord, number: number, id: string, payer: string): ChildQuery => ({ id, number, taxId: e.taxIdNumber?.replace(/\s/g, '') ?? null, birthDate: e.birthDate, payer: e.kind === 'companyPension' ? payer : null })
const gapsOf = (q: ChildQuery): string[] => [!(q.taxId && isTaxId(q.taxId)) && 'Steuer-Identifikationsnummer', !q.birthDate && 'Geburtsdatum', q.payer === '' && 'Zahlstellennummer'].filter((g) => typeof g === 'string')
type Item = Pick<SvItem, 'procedure' | 'receiver' | 'who'>
const base = (e: EmployeeRecord): Item => ({ procedure: 'children', receiver: childReceiver, who: fullName(e) })

export function childItems(db: Db, client: Client, x: SvFrame, o: { payer: string; id: (...parts: (string | number)[]) => string }): SvItem[] {
  const today = x.created.slice(0, 10)
  if (today < childQueriesSince) return []
  const sent = Map.groupBy(sentRecords(db, client.id, 'children').filter((r) => r.about?.what === 'children'), (r) => r.about!.number!)
  const all = [...sent.values()].flat()
  const asked = sentElements(db, all.filter((r) => r.about!.key === 'subscribe'), 'Anfrage')
  const cancelled = new Map(all.filter((r) => r.about!.of).map((r) => [r.about!.of!, r]))
  // The office itself ends one when somebody has died or the tax number is void.
  const ended = new Set(db.all<{ reference: string }>("SELECT reference FROM payAnswers WHERE clientId = ? AND kind = 'children' AND reference IS NOT NULL AND json_extract(data, '$.ended')", [client.id]).map((r) => r.reference))
  return employees(db, client.id, { who: 'active', date: today }).flatMap((e): SvItem[] => {
    const due = careDuty(e, today)
    const own = (sent.get(e.number) ?? []).filter((r) => r.about!.key === 'subscribe')
    if (!due && !own.length) return []
    const last = own.at(-1)
    const query = personOf(e, e.number, o.id(e.number, 'children', own.length), o.payer)
    const before = last && asked.get(last.id)
    const same = before !== undefined && factsIn(before) === childFacts(x, query)
    if (last && !cancelled.has(last.id) && !ended.has(last.id)) {
      if ((due && same) || !before) return []
      const id = o.id(e.number, 'children', 'x', last.id)
      return [{ ...base(e), id, about: { what: 'children', number: e.number, key: 'cancel', of: last.id }, title: due ? 'Abfrage der Kinderzahl beenden, neue Angaben folgen' : 'Abfrage der Kinderzahl beenden', gaps: [], record: childCancellation(x, id, before) }]
    }
    // Between an end and a new beginning lies a day (Grundsätze 2.7).
    const end = last && cancelled.get(last.id)
    if (!due || (end ? localDay(end.sentAt) >= today : last && same)) return []
    const from = [dutySince(changes(db, e.id), today), childQueriesSince, childHistoryRange(today).from].sort().at(-1)!
    return [{ ...base(e), id: query.id, about: { what: 'children', number: e.number, key: 'subscribe', start: from }, title: `Kinderzahl abfragen, ab ${formatDate(from)}`, gaps: gapsOf(query), record: childQuery(x, { ...query, from, to: null }) }]
  })
}

/** Question about a past period, entered under „Bescheinigungen“. */
export function childHistoryItem(x: SvFrame, r: { id: string; about: SvItem['about']; employee: EmployeeRecord; number: number; start: IsoDate; end: IsoDate; payer: string }): SvItem {
  const query = personOf(r.employee, r.number, r.id, r.payer)
  return { ...base(r.employee), id: r.id, about: r.about, title: `Kinderzahl abfragen, ${formatDate(r.start)} bis ${formatDate(r.end)}`, gaps: gapsOf(query), record: childQuery(x, { ...query, from: r.start, to: r.end }) }
}
/** Only for times in which contributions were due here (Grundsätze 2.2 and 2.6). */
export function checkChildHistory(db: Db, employee: Pick<Employee, 'id'>, r: { id?: number | undefined; start: IsoDate; end: IsoDate }, today: IsoDate): void {
  const { from, to } = childHistoryRange(today)
  if (r.start < from) throw new AppError(`Das Bundeszentralamt gibt Auskunft ab dem ${formatDate(from)}.`, 'start')
  if (r.end > to) throw new AppError('Das Ende darf nicht in der Zukunft liegen. Für die Zeit ab heute kommt die Kinderzahl von selbst.', 'end')
  const list = changes(db, employee.id)
  if ([r.start, ...turns(list).filter((d) => d > r.start && d <= r.end)].some((d) => !careDuty(recordAt(list, d), d))) throw new AppError('In diesem Zeitraum fallen hier nicht durchgehend Beiträge zur Pflegeversicherung an. Nur dafür darf abgefragt werden (§ 55a SGB XI).', 'start')
  if (db.value("SELECT 1 FROM payRequests WHERE employeeId = ? AND kind = 'childHistory' AND start = ? AND \"end\" = ? AND id <> ? AND (state = 'open' OR submittedAt > ?)", [employee.id, r.start, r.end, r.id ?? 0, addDays(today, -30)])) throw new AppError('Dieser Zeitraum ist schon abgefragt. Noch einmal geht es erst nach 30 Tagen.', 'start')
}

/** What an answer says, for the period that was asked for. */
export function reportOf(db: Db, d: Omit<Of<'children'>, 'created'>, sent: SentRecord | null | undefined): ChildReport {
  const query = sent ? sentElement(db, sent, 'Anfrage') : null
  const from = (query && textBelow(query, 'AbDatum')) ?? [d.parentFrom, ...d.counts.map((c) => c.from), d.asked].filter((x) => x !== null).sort()[0] ?? childQueriesSince
  return { from, to: query && textBelow(query, 'BisDatum'), parentFrom: d.parentFrom, counts: d.counts }
}
/** Nothing to decide: it says what the program has, or confirms the end somebody has asked for. */
export const settledChildren = (db: Db, d: Omit<Of<'children'>, 'created'>, sent: SentRecord | undefined, e: Employee | undefined): boolean =>
  d.ended ? sent?.about?.key === 'cancel' : !d.codes.length && e !== undefined && childDifference(e, reportOf(db, d, sent)) === null
