import { endOfMonth, formatMonth } from '../../../core/dates.ts'
import { fundReceiver } from '../../../core/payroll/a1Office.ts'
import { fundOf, inProfessionalFund, memberNumber } from '../../../core/payroll/professionalFunds.ts'
import { type EmployeeRecord, fullName } from '../../../core/payroll/record.ts'
import { schemeGap, schemeGaps, type SchemeMonth, schemeMonth, schemeNotice, schemeNoticePay, schemePay, schemeWants } from '../../../core/payroll/schemeRecord.ts'
import { type Slip, svParts } from '../../../core/payroll/slip.ts'
import { type Firm, head, type SvFrame } from '../../../core/payroll/svBuild.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { effective } from './effective.ts'
import { noticeRows, noticeTitle } from './notices.ts'
import { changes, type Employee, employees, recordAt } from './service.ts'
import type { SvItem } from './svFiles.ts'
import { type SentRecord, sentRecords, sentValues } from './svSent.ts'

/** The program sends these files from here on; what is older was reported elsewhere. */
export const schemesSince = '2027-01-01'

interface Context {
  firm: Firm
  taxNumber: string | null
  accident: { office: string; firm: string }
  id: (...parts: (string | number)[]) => string
  /** Ids that are out. */
  out: Set<string>
}
type Member = { e: Employee; at: (day: string) => EmployeeRecord; slips: Map<string, Slip> }
const base = { receiver: fundReceiver }
/** The number often comes later than the first notice: it counts for all of its scheme. */
const numberOf = (own: EmployeeRecord, at: Member['at']): string | null => {
  const latest = at('9999-12-31')
  return latest.pensionFundOffice === own.pensionFundOffice ? latest.pensionFundNumber : own.pensionFundNumber
}
const none: SchemeMonth = { days: 0, regular: 0, once: 0, counted: 0, due: 0 }

/** What the professional pension schemes get: a copy of every notice, and the pay of every month until the job ends (§ 28a Abs. 10 and 11 SGB IV). */
export function schemeItems(db: Db, client: Client, x: SvFrame, o: Context): SvItem[] {
  if (x.created.slice(0, 10) < schemesSince) return []
  const people = employees(db, client.id, { who: 'all' }).filter((e) => e.kind !== 'companyPension').flatMap((e): Member[] => {
    const history = changes(db, e.id)
    if (!history.some((c) => c.patch.pensionFund || c.patch.pensionFundOffice)) return []
    return [{ e, at: (day) => recordAt(history, day), slips: effective(db, client.id, `${Number(schemesSince.slice(0, 4)) - 1}-12`, '9999-12', e.id).get(e.id) ?? new Map() }]
  })
  if (!people.length) return []
  return [...new Map([...noticeCopies(db, client, x, o, people), ...monthlyPay(db, client, x, o, people)].map((i) => [i.id, i])).values()]
}
/** There is something to report, but nobody has said to whom: one line for each person. */
const ask = (e: Employee, o: Context): SvItem => ({ ...base, id: o.id(e.number, 'scheme'), procedure: 'schemePay', who: fullName(e), title: 'Meldungen an das Versorgungswerk', about: { what: 'scheme', number: e.number, key: 'none' }, gaps: schemeGaps(e, null), record: { name: 'DSBE', values: {} } })

function noticeCopies(db: Db, client: Client, x: SvFrame, o: Context, people: Member[]): SvItem[] {
  const members = new Map(people.map((p) => [p.e.id, p]))
  const rows = noticeRows(db, client).filter((n) => members.has(n.row.employeeId))
  const byId = new Map(rows.map((n) => [n.row.id, n]))
  return rows.flatMap((n): SvItem[] => {
    const { row, draft } = n
    const { e, at, slips } = members.get(row.employeeId)!
    const own = at(draft.end ?? draft.start)
    if (!inProfessionalFund(own) || (row.createdAt < schemesSince && (row.submittedAt ?? schemesSince) < schemesSince)) return []
    const fund = fundOf(own.pensionFundOffice)
    if (!fund) return [ask(e, o)]
    if (!schemeWants(fund, row.reason)) return []
    const key = `${draft.reason}:${draft.start}`
    const copyId = (createdAt: string, withdrawn = false) => o.id(n.number, 'schemeNotice', key, createdAt, withdrawn ? 'x' : '')
    const original = row.cancels === null ? null : copyId(byId.get(row.cancels)!.row.createdAt)
    // Only what the scheme has got can be withdrawn, and what is replaced already needs no copy.
    if (original ? !o.out.has(original) : row.state === 'replaced') return []
    const record = { ...n.record, pensionFundOffice: own.pensionFundOffice, pensionFundNumber: numberOf(own, at) }
    const id = copyId(row.createdAt, original !== null)
    return [{
      ...base, id, procedure: 'schemeNotices', who: n.name, title: `${noticeTitle(row)} (${fund.name})`, about: { what: 'scheme', number: n.number, key, createdAt: row.createdAt, ...(original ? { of: original, cancels: true } : {}) },
      gaps: [...n.gaps.filter((g) => !g.startsWith('Mitgliedsnummer') && g !== 'Krankenkasse'), ...schemeGaps(record, row.reason)],
      record: schemeNotice(x, { record, number: n.number, draft, id, cancels: original, taxNumber: o.taxNumber, accident: o.accident }, schemeNoticePay(draft, slips)),
    }]
  })
}

/** One report for every member and month, whatever the number of contracts; a changed month goes out again as a whole. */
function monthlyPay(db: Db, client: Client, x: SvFrame, o: Context, people: Member[]): SvItem[] {
  const asked: SvItem[] = []
  const now = new Map<string, { e: EmployeeRecord; number: number; month: string; pay: SchemeMonth; gaps: Set<string> }>()
  for (const { e, at, slips } of people) {
    for (const [month, slip] of slips) {
      const next = month.endsWith('-12') ? [1, 2, 3].flatMap((m) => slips.get(`${Number(month.slice(0, 4)) + 1}-0${m}`) ?? []).filter((s) => svParts(s).some((p) => p.marchRule)) : []
      const last = endOfMonth(`${month}-01`)
      const own = at(e.end && e.end < last ? e.end : last)
      if ((`${month}-01` < schemesSince && !next.length) || !inProfessionalFund(own)) continue
      const fund = fundOf(own.pensionFundOffice)
      if (!fund) asked.push(ask(e, o))
      if (!fund || fund.off) continue
      const pay = schemeMonth(month, slip, next)
      const key = [own.pensionFundOffice, memberNumber(own) || e.number, own.birthDate, own.site, month].join('|')
      const before = now.get(key)
      const gap = schemeGap(slip)
      now.set(key, {
        e: { ...own, pensionFundNumber: numberOf(own, at) }, number: before?.number ?? e.number, month,
        pay: before ? { days: Math.max(before.pay.days, pay.days), regular: before.pay.regular + pay.regular, once: before.pay.once + pay.once, counted: before.pay.counted + pay.counted, due: before.pay.due + pay.due, ...(before.pay.assumed && pay.assumed ? { assumed: true } : {}) } : pay,
        gaps: new Set([...(before?.gaps ?? []), ...(gap ? [gap] : [])]),
      })
    }
  }
  const place = (number: number, month: string, office: string) => `${number}|${month}|${office}`
  const officeOf = (r: SentRecord) => String((JSON.parse(r.about!.key!) as unknown[])[0])
  const sent = Map.groupBy(sentRecords(db, client.id, 'schemePay').filter((r) => r.about?.what === 'scheme' && r.about.month), (r) => place(r.about!.number!, r.about!.month!, officeOf(r)))
  const said = (office: string, pay: SchemeMonth) => JSON.stringify([office, ...Object.values(pay)])
  const open = new Set<string>()
  const items = [...now.values()].flatMap((m): SvItem[] => {
    const office = m.e.pensionFundOffice!
    const at = place(m.number, m.month, office)
    open.add(at)
    const [list, key] = [sent.get(at) ?? [], said(office, m.pay)]
    if (list.at(-1)?.about!.key === key) return []
    const id = o.id(m.number, 'schemePay', m.month, office, list.length)
    return [{
      ...base, id, procedure: 'schemePay', who: fullName(m.e), title: `Beitragserhebung ${formatMonth(m.month)}${list.length ? ', berichtigt' : ''} (${fundOf(office)!.name})`, about: { what: 'scheme', number: m.number, month: m.month, key },
      gaps: [...m.gaps, ...schemeGaps(m.e, null), ...(o.firm.zip && o.firm.city ? [] : ['Anschrift des Mandanten'])], record: schemePay(x, { id, record: m.e, number: m.number, month: m.month, pay: m.pay, firm: o.firm }),
    }]
  })
  // A scheme that was not in charge after all gets the month back with nothing in it.
  const back = [...sent].flatMap(([at, list]): SvItem[] => {
    const last = list.at(-1)!
    const { number, month } = last.about!
    const [office, id] = [officeOf(last), o.id(number!, 'schemePay', month!, officeOf(last), list.length)]
    const key = said(office, none)
    const values = open.has(at) || last.about!.key === key ? null : sentValues(db, last)
    if (!values) return []
    return [{
      ...base, id, procedure: 'schemePay', who: last.who, title: `Beitragserhebung ${formatMonth(month!)} zurücknehmen (${fundOf(office)?.name ?? office})`, about: { what: 'scheme', number: number!, month: month!, key }, gaps: [],
      record: { name: 'DSBE', values: { ...values, ...head(x, 'DSBE', office), 'ds-id': id, vemo: x.created.slice(0, 7).replace('-', ''), svtg: 0, lga: 0, lgaf: 0, ega: 0, egab: 0, pb: 0 } },
    }]
  })
  return [...asked, ...items, ...back]
}
