import { z } from 'zod'
import { addDays, formatDate, localDay, makeDate, today, year as yearOf } from '../../../core/dates.ts'
import { workingDays } from '../../../core/hr/days.ts'
import { maternity, parentalLeave } from '../../../core/hr/maternity.ts'
import { certificateDue } from '../../../core/hr/sick.ts'
import { sickCauses, type SickCause } from '../../../core/payroll/kinds.ts'
import { holidays, isWorkday } from '../../../core/tax/deadlines.ts'
import personal from '../../../data/personal.json' with { type: 'json' }
import { type Db } from '../../db.ts'
import { AppError, client, type Client, zDate, zId } from '../../module.ts'
import { letterPdf, plainTable } from '../../pdf.ts'
import { type AbsenceEntry, accountOf, addAbsence, cancelAbsence, changeAbsence, decideAbsence, getAbsence, leaveAccount, leaveKinds, listAbsences, recount, sickPayOf, tellEmployee } from './absences.ts'
import { fullName, type Person, person, staffBetween, toPerson } from './people.ts'
import { hrSettings, placeOf } from './settings.ts'

const kinds = z.enum(Object.keys(leaveKinds) as [keyof typeof leaveKinds])
const note = z.string().trim().max(500).nullable().optional()
export const zAbsenceData = z.object({
  cause: z.enum(Object.keys(sickCauses) as [SickCause]).optional(), pay: z.enum(['law', 'none', 'until']).optional(), paidUntil: zDate.optional(), reported: z.boolean().optional(), certifiedUntil: zDate.nullable().optional(), child: z.string().trim().max(60).optional(), alone: z.boolean().optional(), occasion: z.string().trim().max(120).optional(),
  expected: zDate.optional(), born: zDate.nullable().optional(), twelveWeeks: z.boolean().optional(), childBorn: zDate.optional(), asked: zDate.optional(), partTime: z.boolean().optional(), cut: z.boolean().optional(),
})
const zAbsence = { kind: kinds, start: zDate, end: zDate, halfStart: z.boolean().default(false), halfEnd: z.boolean().default(false), note, illness: note, certificate: z.enum(['none', 'asked', 'received']).optional(), data: zAbsenceData.default({}) }

/** Days for a sick child in a year against the limits of § 45 SGB V. */
export function childDays(entries: AbsenceEntry[], year: number) {
  const list = entries.filter((a) => a.kind === 'childSick' && a.status === 'approved' && yearOf(a.start) === year)
  const limits = personal.kindKrank.jahre[String(year) as '2026'] ?? personal.kindKrank.jahre['2027']
  const alone = list.some((a) => a.data.alone)
  return { used: list.reduce((n, a) => n + a.days, 0), perChild: alone ? limits.jeKindAlleinerziehend : limits.jeKind, total: alone ? limits.gesamtAlleinerziehend : limits.gesamt, children: [...Map.groupBy(list, (a) => a.data.child ?? 'Kind')].map(([child, l]) => ({ child, days: l.reduce((n, a) => n + a.days, 0) })) }
}

export function requireLeave(db: Db, clientId: number, id: number, employeeId?: number): AbsenceEntry {
  const a = getAbsence(db, clientId, id)
  if (employeeId !== undefined && a.employeeId !== employeeId) throw new AppError('Diesen Eintrag gibt es nicht.', undefined, 404)
  return a
}

export const zSpan = { kind: kinds, start: zDate, end: zDate, halfStart: z.boolean().default(false), halfEnd: z.boolean().default(false) }
/** What an entry would cost, while the dates are being chosen. */
export function leavePreview(db: Db, p: Person, i: { kind: keyof typeof leaveKinds; start: string; end: string; halfStart: boolean; halfEnd: boolean }): { days: number; rest: number | null } {
  if (i.end < i.start || addDays(i.start, 1100) < i.end) return { days: 0, rest: null }
  const days = workingDays({ from: i.start, to: i.end, halfStart: i.halfStart, halfEnd: i.start !== i.end && i.halfEnd }, p.calendar)
  const account = i.kind === 'vacation' ? leaveAccount(db, p, today(), true).find((a) => a.year === yearOf(i.start)) : undefined
  return { days, rest: account ? account.rest - days : null }
}

/** Letter that tells an employee how many days are left and when they lapse: without it nothing lapses. */
export async function leaveNotice(db: Db, c: Client, employeeId: number, year: number): Promise<{ name: string; bytes: Uint8Array }> {
  const p = person(db, c, employeeId)
  const a = accountOf(db, p, year)
  if (!a) throw new AppError('Für dieses Jahr gibt es kein Urlaubskonto.')
  const days = (n: number) => `${String(n).replace('.', ',')} Tage`
  const until = hrSettings(c).carry === 'none' ? makeDate(year, 12, 31) : makeDate(year + 1, 3, 31)
  const bytes = await letterPdf(db, {
    from: { name: c.name, street: c.street, zip: c.zip, city: c.city, email: c.email, phone: c.phone }, to: { name: p.name, street: p.e.street, zip: p.e.zip, city: p.e.city }, subject: `Ihr Urlaub ${year}`, date: a.informedAt ?? today(), facts: [['Personalnummer', String(p.e.number)]],
    content: [
      { text: `Guten Tag ${p.name},\n\nso steht Ihr Urlaubskonto:`, margin: [0, 0, 0, 8] },
      { table: { widths: ['*', 80], body: [['Anspruch für das Jahr', days(a.entitlement + a.adjustment)], ['Übertrag aus dem Vorjahr', days(a.carried - a.lapsed)], ['Genommen und genehmigt', days(a.taken + a.planned)], [{ text: 'Noch offen', bold: true }, { text: days(a.rest), bold: true }]].map(([l, r]) => [l!, typeof r === 'string' ? { text: r, alignment: 'right' } : { ...(r as object), alignment: 'right' }] as never) }, layout: plainTable, margin: [0, 0, 0, 12] },
      { text: [`Wir bitten Sie, diesen Urlaub so zu beantragen, dass Sie ihn bis zum 31. Dezember ${year} nehmen können. `, { text: `Urlaub, den Sie nicht bis zum ${formatDate(until)} nehmen, verfällt ersatzlos`, bold: true }, ', wenn Sie ihn trotz dieses Hinweises aus freien Stücken nicht genommen haben. Das gilt nicht, soweit Sie ihn wegen Krankheit, Mutterschutz oder Elternzeit nicht nehmen konnten.\n\nWenn betriebliche Gründe Ihrem Urlaub entgegenstehen, sprechen Sie uns bitte an.\n\nMit freundlichen Grüßen\n\n', c.name] },
    ],
  })
  return { name: `Urlaub ${year} ${p.name}.pdf`, bytes }
}

export const leaveApi = {
  /** Everything for the calendar and the list of a stretch of time. */
  absences: client('lohn:read', { from: zDate, to: zDate, employeeId: zId.optional() }, (c, i) => {
    const staff = staffBetween(c.db, c.clientId, i.from, i.to)
    const place = placeOf(c.client)
    return {
      people: staff.map((e) => ({ id: e.id, name: fullName(e), number: e.number, department: e.department, week: e.week, start: e.start, end: e.end })),
      entries: recount(c.db, c.client, listAbsences(c.db, c.clientId, i)).map((a) => ({ ...a, label: leaveKinds[a.kind].label })),
      holidays: Array.from({ length: yearOf(i.to) - yearOf(i.from) + 1 }, (_, n) => holidays(yearOf(i.from) + n, place)).flat().filter((h) => h.date >= i.from && h.date <= i.to),
    }
  }),
  absence: client('lohn:read', { id: zId }, (c, i) => {
    const { employeeId } = getAbsence(c.db, c.clientId, i.id)
    const p = person(c.db, c.client, employeeId)
    const all = recount(c.db, c.client, listAbsences(c.db, c.clientId, { employeeId }))
    const a = all.find((x) => x.id === i.id)!
    const account = a.kind === 'vacation' ? accountOf(c.db, p, yearOf(a.start)) : undefined
    const place = placeOf(c.client, p.e.workState)
    const birth = a.data.expected
    return {
      ...a, name: p.name, label: leaveKinds[a.kind].label, decidedName: a.decidedBy ? c.db.value<string>('SELECT name FROM users WHERE id = ?', [a.decidedBy]) : null,
      account: account && { entitlement: account.entitlement, rest: account.rest, asked: account.asked },
      sick: a.kind === 'sick' ? { ...sickPayOf(p, all).get(a.id)!, due: certificateDue(a.start, a.end, (d) => isWorkday(d, place), hrSettings(c.client).certificateDays), others: all.filter((x) => x.kind === 'sick' && x.id !== a.id && x.status === 'approved').map((x) => ({ id: x.id, start: x.start, end: x.end, illness: x.illness })) } : null,
      child: a.kind === 'childSick' ? childDays(all, yearOf(a.start)) : null,
      maternity: a.kind === 'maternity' && birth ? maternity({ expected: birth, born: a.data.born, twelveWeeks: a.data.twelveWeeks }) : null,
      parental: a.kind === 'parental' && a.data.childBorn ? parentalLeave(a.data.childBorn, a.start, a.end, a.data.asked ?? localDay(a.createdAt)) : null,
      // Others away at the same time matter for the decision.
      sameTime: listAbsences(c.db, c.clientId, { from: a.start, to: a.end, status: ['approved'] }).filter((x) => x.employeeId !== a.employeeId).map((x) => ({ name: person(c.db, c.client, x.employeeId).name, start: x.start, end: x.end })),
    }
  }),
  absenceDays: client('lohn:read', { employeeId: zId, ...zSpan }, (c, { employeeId, ...i }) => leavePreview(c.db, person(c.db, c.client, employeeId), i)),
  addAbsence: client('lohn:write', { employeeId: zId, ...zAbsence }, (c, i) => ({ id: addAbsence(c.db, c.client, i, { userId: c.user.id, by: 'employer' }) })),
  changeAbsence: client('lohn:write', { id: zId, start: zDate.optional(), end: zDate.optional(), halfStart: z.boolean().optional(), halfEnd: z.boolean().optional(), note, illness: note, certificate: zAbsence.certificate, data: zAbsenceData.optional() }, (c, { id, ...i }) => {
    changeAbsence(c.db, c.client, id, i, c.user.id)
    return true
  }),
  decideAbsence: client('lohn:write', { id: zId, approve: z.boolean(), reason: z.string().trim().max(500).nullable().default(null) }, (c, i) => {
    decideAbsence(c.db, c.client, i.id, i.approve, i.reason, c.user.id)
    return true
  }),
  cancelAbsence: client('lohn:write', { id: zId, reason: z.string().trim().max(500).nullable().default(null) }, (c, i) => ({ result: cancelAbsence(c.db, c.client, i.id, { userId: c.user.id, by: 'employer', reason: i.reason }) })),

  leaveAccounts: client('lohn:read', { year: z.number().int().min(2000).max(2100) }, (c, i) => {
    const last = makeDate(i.year, 12, 31)
    return staffBetween(c.db, c.clientId, makeDate(i.year, 1, 1), last).flatMap((e) => {
      const p = toPerson(c.db, c.client, e)
      const a = leaveAccount(c.db, p, today()).find((x) => x.year === i.year) ?? (i.year > yearOf(today()) ? undefined : accountOf(c.db, p, i.year, last))
      // BUrlG does not cover the owner who runs the company.
      return a ? [{ ...a, employeeId: e.id, name: p.name, number: e.number, protected: e.kind !== 'owner' }] : []
    })
  }),
  saveLeaveYear: client('lohn:write', { employeeId: zId, year: z.number().int().min(2000).max(2100), opening: z.number().min(-60).max(200).nullable(), adjustment: z.number().min(-60).max(60), note }, (c, i) => {
    person(c.db, c.client, i.employeeId)
    c.db.run('INSERT INTO hrYears (employeeId, clientId, year, opening, adjustment, note) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET opening = excluded.opening, adjustment = excluded.adjustment, note = excluded.note', [i.employeeId, c.clientId, i.year, i.opening, i.adjustment, i.note])
    c.audit('update', 'leaveAccount', `${i.employeeId}:${i.year}`, i)
    return true
  }),
  /** Records the notice about unused leave and tells everybody with an own access. */
  informLeave: client('lohn:write', { year: z.number().int(), employeeIds: z.array(zId).min(1).max(2000), date: zDate }, (c, i) => {
    let told = 0
    for (const id of i.employeeIds) {
      const p = person(c.db, c.client, id)
      const a = accountOf(c.db, p, i.year)
      if (!a) continue
      c.db.run('INSERT INTO hrYears (employeeId, clientId, year, informedAt, informedDays) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET informedAt = excluded.informedAt, informedDays = excluded.informedDays', [id, c.clientId, i.year, i.date, a.rest])
      if (p.e.userId) told++
      tellEmployee(c.db, p, `Bitte nehmen Sie Ihren Urlaub ${i.year}`, '/urlaub', `Es sind noch ${String(a.rest).replace('.', ',')} Tage offen. Nicht genommener Urlaub verfällt.`)
    }
    c.audit('inform', 'leaveAccount', i.year, i)
    return { told }
  }),
}
