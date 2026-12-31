import { createHash } from 'node:crypto'
import { addDays, addMonths, endOfMonth, formatDate, formatMonth, type IsoDate } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import { type FundMonth, isSevere } from '../../../core/payroll/construction.ts'
import { sendsToFund } from '../../../core/payroll/constructionRates.ts'
import { fundFrame, type FundKey, fundKeys, type FundMonthKind, fundNotice, fundOffice, fundPersonal, fundWants, inFund, isFundAccount, isFundNumber, monthGaps, monthRecord, personGaps, personRecord, provisionalNumber, restRecord } from '../../../core/payroll/fundRecord.ts'
import { type EmployeeRecord, fullName } from '../../../core/payroll/record.ts'
import type { Slip } from '../../../core/payroll/slip.ts'
import type { AccidentSettings, SvFrame } from '../../../core/payroll/svBuild.ts'
import type { SvSender } from '../../../core/payroll/svRecords.ts'
import type { XmlFields } from '../../../core/payroll/xmlSchema.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { effective } from './effective.ts'
import { noticeRows, noticeTitle } from './notices.ts'
import { absences, type Change, changes, type Employee, employees, recordAt } from './service.ts'
import { payrollSettings } from './settings.ts'
import type { SvItem } from './svFiles.ts'
import { type SentRecord, sentRecords } from './svSent.ts'

interface Context {
  sender: SvSender
  taxNumber: string | null
  accident: AccidentSettings
  id: (...parts: (string | number)[]) => string
  uuid: (...parts: (string | number)[]) => string
  /** Ids that are out. */
  out: Set<string>
}
/** What a record about a person has said: key, time, and a mark of the personal data. */
interface Said { key: FundKey; from: IsoDate | null; to: IsoDate | null; who: string; withdrawn: boolean }
interface Person { e: Employee; member: boolean; history: Change[]; number: string; ended: IsoDate | null }

const said = (key: FundKey, from: IsoDate | null, to: IsoDate | null, who: string, withdrawn = false): string => JSON.stringify([key, from, to, who, withdrawn])
const readSaid = (r: SentRecord): Said => {
  const [key, from, to, who, withdrawn] = JSON.parse(r.about!.key!) as [FundKey, IsoDate | null, IsoDate | null, string, boolean]
  return { key, from, to, who, withdrawn }
}
const markOf = (e: EmployeeRecord): string => createHash('sha1').update(JSON.stringify(fundPersonal(e))).digest('hex').slice(0, 12)

/** Everybody the fund knows, with their number there or the provisional one. `member`: false for those who do not belong to it any more. */
function members(db: Db, client: Client): Person[] {
  const all = employees(db, client.id, { who: 'all' })
  const told = new Set(sentRecords(db, client.id, 'fund').map((r) => r.about?.number))
  return all.flatMap((e): Person[] => {
    const member = inFund(e)
    if (!member && !told.has(e.number)) return []
    const twins = all.filter((o) => o.birthDate === e.birthDate && o.number <= e.number)
    return [{ e, member, history: changes(db, e.id), ended: e.end, number: e.construction?.number?.replace(/\s/g, '') || (e.birthDate ? provisionalNumber(e.birthDate, twins.length) : '') }]
  })
}
const numberGaps = (p: Person, account: string): string[] => [...(isFundAccount(account) ? [] : ['Betriebskontonummer der Sozialkasse mit acht Ziffern']), ...(!p.number || isFundNumber(p.number) ? [] : ['Arbeitnehmernummer der Kasse mit 13 Ziffern'])]

/** Files for SOKA-BAU: people when something changes, every locked month, and copies of the DEÜV notices (§ 110 SGB IV). */
export function fundItems(db: Db, client: Client, x: SvFrame, o: Context): SvItem[] {
  const s = payrollSettings(client).construction
  if (!sendsToFund(s, x.created.slice(0, 7))) return []
  const people = members(db, client)
  if (!people.length) return []
  const wrap = (record: XmlFields): XmlFields => ({ Datengruppe: { ...fundFrame(x, { id: o.uuid('fundGroup', Object.keys(record)[0]!, x.created), account: s.account, name: client.name, client: client.number }), ...record } })
  const make = { x, o, account: s.account, since: `${s.filesFrom}-01`, wrap }
  return [...personItems(db, client, people, make), ...monthItems(db, client, people, make), ...noticeCopies(db, client, people, make)]
}
interface Make { x: SvFrame; o: Context; account: string; since: IsoDate; wrap: (record: XmlFields) => XmlFields }
const base = { procedure: 'fund' as const, receiver: fundOffice }

/** Times the fund wants to know, as they are on record today. An end is told once it has come. */
function timesOf(db: Db, client: Client, p: Person, today: IsoDate): { key: FundKey; from: IsoDate; to: IsoDate | null }[] {
  if (!p.member) return []
  const over = (end: IsoDate | null) => (end && end <= today ? end : null)
  const kinds: Partial<Record<string, FundKey>> = { military: '0020', care: '0027', parental: '0028' }
  const away = absences(db, client.id, { employeeId: p.e.id }).flatMap((a) => (kinds[a.kind] ? [{ key: kinds[a.kind]!, from: a.start, to: over(a.end) }] : []))
  const severe: { key: FundKey; from: IsoDate; to: IsoDate | null }[] = []
  for (const day of [...new Set([p.e.start, ...p.history.map((c) => c.validFrom).filter((d) => d > p.e.start)])].sort()) {
    const e = recordAt(p.history, day)
    const now = severe.at(-1)
    const is = isSevere(e, day.slice(0, 7))
    if (is && (!now || now.to)) severe.push({ key: '0030', from: day, to: over(e.disability!.until) })
    else if (now && !now.to && !is) now.to = addDays(day, -1)
    else if (now && is) now.to = over(e.disability!.until)
  }
  return [{ key: '0010' as const, from: p.e.start, to: over(p.e.end) }, ...away, ...severe].filter((t) => t.from <= today)
}

function personItems(db: Db, client: Client, people: Person[], { x, o, account, since, wrap }: Make): SvItem[] {
  const today = x.created.slice(0, 10)
  const sent = Map.groupBy(sentRecords(db, client.id, 'fund').filter((r) => r.about?.what === 'fund' && r.about.start !== undefined), (r) => r.about!.number!)
  return people.flatMap((p): SvItem[] => {
    // Who has left the fund is taken back with what it knew.
    const e = p.member ? p.e : { ...p.e, construction: p.history.findLast((c) => c.patch.construction && c.patch.construction.staff !== 'none')?.patch.construction ?? p.e.construction }
    const list = (sent.get(e.number) ?? []).map(readSaid)
    const last = (key: FundKey, from: IsoDate) => list.findLast((r) => r.key === key && r.from === from)
    const own = p.e.construction?.number
    const mark = markOf(e)
    const item = (key: FundKey, from: IsoDate | null, to: IsoDate | null, withdrawn = false): SvItem => {
      const id = o.uuid(e.number, 'fund', key, from ?? '', to ?? '', withdrawn ? 'x' : '', list.length)
      const time = key === '0015' ? '' : `, ${to ? `${formatDate(from!)} bis ${formatDate(to)}` : `ab ${formatDate(from!)}`}`
      return {
        ...base, id, who: fullName(e), title: `${withdrawn ? 'Stornierung: ' : ''}${key === '0010' && !withdrawn && to ? 'Ende der Beschäftigung' : fundKeys[key]}${time}`, about: { what: 'fund', number: e.number, key: said(key, from, to, mark, withdrawn), start: from ?? today },
        gaps: [...personGaps(e), ...numberGaps(p, account)], record: wrap(personRecord({ id, record: e, fundNumber: p.number, number: e.number }, key, { from, to }, o.sender, withdrawn)),
      }
    }
    const times = timesOf(db, client, p, today)
    // What began before the first file was reported elsewhere, unless the fund has not given a number yet.
    const news = times.filter((t) => {
      const before = last(t.key, t.from)
      if (before && !before.withdrawn) return before.to !== t.to
      return t.from >= since || (t.key === '0010' && (t.to === null ? !own : t.to >= since))
    }).map((t) => item(t.key, t.from, t.to))
    const gone = list.filter((r, n) => r.from !== null && !r.withdrawn && !list.slice(n + 1).some((l) => l.key === r.key && l.from === r.from) && !times.some((t) => t.key === r.key && t.from === r.from)).map((r) => item(r.key, r.from, r.to, true))
    const known = list.at(-1)?.who ?? (e.start < since ? markOf(recordAt(p.history, since)) : null)
    const changed = p.member && !news.length && !gone.length && known !== null && known !== mark && (!p.ended || p.ended >= today)
    return [...gone, ...news, ...(changed ? [item('0015', null, null)] : [])]
  })
}

function monthItems(db: Db, client: Client, people: Person[], { x, o, account, since, wrap }: Make): SvItem[] {
  const sent = Map.groupBy(sentRecords(db, client.id, 'fund').filter((r) => r.about?.what === 'fund' && r.about.month !== undefined), (r) => `${r.about!.number}|${r.about!.month}|${r.about!.key?.startsWith(settledMark) ? '22' : ''}`)
  const slips = effective(db, client.id, `${since.slice(0, 4)}-01`, '9999-12')
  return people.flatMap((p): SvItem[] => {
    const own = slips.get(p.e.id) ?? new Map<string, Slip>()
    const report = (month: string, data: FundMonth, kind: FundMonthKind): SvItem[] => {
      const extra = kind === '22' ? '22' : ''
      const before = sent.get(`${p.e.number}|${month}|${extra}`) ?? []
      const record = recordAt(p.history, [endOfMonth(`${month}-01`), p.ended].filter((d) => d !== null).sort()[0]!)
      const yearDays = [...own].filter(([m, s]) => m.slice(0, 4) === month.slice(0, 4) && m <= month && s.construction?.staff === 'trainee').reduce((n, [, s]) => n + s.construction!.vacation.days, 0)
      const source = { record: { ...record, end: p.e.end }, fundNumber: p.number, number: p.e.number, month, kind, data, yearDays }
      // The number may be another one by now, and a name has a report of its own (0015): the month stays the same for the fund.
      const { '@id': _id, Arbeitnehmernummer: _number, Familienname: _last, Vorname: _first, Korrekturnummer: _count, Abrechner_Kontakt: _contact, ...content } = monthRecord({ ...source, id: '', correction: 0 }, o.sender).URMEL as XmlFields
      const key = (extra && settledMark) + createHash('sha1').update(JSON.stringify(content)).digest('hex').slice(0, 20)
      if (before.at(-1)?.about!.key === key) return []
      const id = o.uuid(p.e.number, 'fundMonth', `${month}${extra}`, before.length)
      return [{
        ...base, id, who: fullName(p.e), title: `${extra ? 'Urlaubsabgeltung vor Altersteilzeit' : 'Monatsmeldung'} ${formatMonth(month)}${before.length ? `, ${before.length}. Berichtigung` : ''}`, about: { what: 'fund', number: p.e.number, month, key },
        gaps: [...monthGaps(source), ...numberGaps(p, account), ...(p.number ? [] : ['Geburtsdatum'])], record: wrap(monthRecord({ ...source, id, correction: before.length }, o.sender)),
      }]
    }
    return [...own].filter(([month]) => month >= since.slice(0, 7)).flatMap(([month, slip]): SvItem[] => {
      const c = slip.construction?.fund === 'bau' && slip.construction.staff !== 'clerk' ? slip.construction : null
      const was = (extra: string) => sent.has(`${p.e.number}|${month}|${extra}`)
      return [
        ...(c || was('') ? report(month, c ?? nothing, c?.staff === 'trainee' ? trainingKind(p, month) : '01') : []),
        ...(c?.settled || was('22') ? report(month, c ?? nothing, '22') : []),
      ]
    })
  })
}
/** Tells a report of leave paid out from the month it stands beside. */
const settledMark = '22:'
/** Takes back a month of somebody who does not belong to the fund after all. */
const nothing: FundMonth = { fund: 'bau', region: 'west', staff: 'worker', wageGroup: null, number: null, severe: false, gross: 0, levyBase: 0, hours: 0, rate: 0, days: 0, whole: true, vacation: { days: 0, pay: 0, fromLast: 0, payFromLast: 0 }, lost: { sick: 0, short: 0, season: 0 } }
/** The last month of a training: taken on or „Ausbildung beendet“ means passed, any other reason that it was broken off. */
function trainingKind(p: Person, month: string): FundMonthKind {
  const last = endOfMonth(`${month}-01`)
  if (p.e.end && p.e.end <= last) return p.e.endReason === 'training' ? '52' : '51'
  return recordAt(p.history, addMonths(`${month}-01`, 1)).kind === 'trainee' ? '50' : '52'
}

/** The rest of leave is reported on demand, from „Bescheinigungen“. */
export function fundRestItem(db: Db, client: Client, x: SvFrame, r: { id: string; group: string; about: SvItem['about']; employee: EmployeeRecord; number: number; start: IsoDate; days: number; pay: Cents; correction: number; gaps: string[] }, sender: SvSender): SvItem {
  const s = payrollSettings(client).construction
  const p = members(db, client).find((m) => m.e.number === r.number)
  return {
    ...base, id: r.id, about: r.about, who: fullName(r.employee), title: `Resturlaub ${r.start.slice(0, 4)}${r.correction ? `, ${r.correction}. Berichtigung` : ''}`, gaps: [...r.gaps, ...(p ? numberGaps(p, s.account) : ['Teilnahme an der Sozialkasse'])],
    record: { Datengruppe: { ...fundFrame(x, { id: r.group, account: s.account, name: client.name, client: client.number }), ...restRecord({ id: r.id, record: r.employee, fundNumber: p?.number ?? '', number: r.number }, { from: r.start, days: r.days, pay: r.pay, correction: r.correction }, sender) } },
  }
}

/** The fund gets every DEÜV notice of its people too (§ 110 Abs. 5 SGB IV). */
function noticeCopies(db: Db, client: Client, people: Person[], { x, o, account, since }: Make): SvItem[] {
  const own = new Map(people.filter((p) => p.member).map((p) => [p.e.id, p]))
  const copyId = (number: number, id: number, createdAt: string, withdrawn: boolean) => o.id(number, 'fundNotice', id, createdAt, withdrawn ? 'x' : '')
  const rows = noticeRows(db, client).filter((n) => own.has(n.row.employeeId))
  const byId = new Map(rows.map((n) => [n.row.id, n.row]))
  return rows.flatMap((n): SvItem[] => {
    const { row, draft } = n
    if (!fundWants(row.reason) || (row.createdAt < since && (row.submittedAt ?? since) < since)) return []
    const first = row.cancels === null ? null : byId.get(row.cancels)!
    const original = first && copyId(n.number, first.id, first.createdAt, false)
    // Only what the fund has got can be withdrawn, and what is replaced already needs no copy.
    if (original ? !o.out.has(original) : row.state === 'replaced') return []
    const p = own.get(row.employeeId)!
    const id = copyId(n.number, row.id, row.createdAt, original !== null)
    return [{
      procedure: 'fundNotices', receiver: fundOffice, id, who: n.name, title: `${noticeTitle(row)} (Sozialkasse)`, about: { what: 'fund', number: n.number, key: `${draft.reason}:${draft.start}`, createdAt: row.createdAt, ...(original ? { of: original, cancels: true } : {}) },
      gaps: [...n.gaps, ...numberGaps(p, account), ...(p.number ? [] : ['Geburtsdatum'])], record: fundNotice(x, { record: n.record, number: n.number, draft, id, cancels: original, taxNumber: o.taxNumber, accident: o.accident }, { account, number: p.number }),
    }]
  })
}
