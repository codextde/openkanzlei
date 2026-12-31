import { z } from 'zod'
import { addDays, addMonths, endOfMonth, formatDate, localDay, today, year as yearOf } from '../../../core/dates.ts'
import { plannedHours } from '../../../core/hr/days.ts'
import { countries } from '../../../core/hr/travel.ts'
import { insurerName } from '../../../core/payroll/params.ts'
import { holidays } from '../../../core/tax/deadlines.ts'
import { AppError, type Ctx, open, self, zDate, zId, zMonth } from '../../module.ts'
import { payDate } from '../payroll/run.ts'
import { employeeDocuments, employees, employeesOfUser, payslips, socialCertificates } from '../payroll/service.ts'
import { payrollSettings } from '../payroll/settings.ts'
import { certificates } from '../payroll/yearEnd.ts'
import { addAbsence, cancelAbsence, changeAbsence, leaveAccount, leaveKinds, listAbsences, recount, sickPayOf, tellEmployer } from './absences.ts'
import { askChange, listChanges, zOwnChange } from './changes.ts'
import { addDrive, logbook, vehicles } from './drives.ts'
import { maxUpload, openJoiner, removeUpload, submitJoiner, uploadToJoiner, zJoinerForm } from './joiners.ts'
import { childDays, leavePreview, requireLeave, zAbsenceData, zSpan } from './leaveApi.ts'
import { fullName, own, type Person, profileOf } from './people.ts'
import { hrSettings } from './settings.ts'
import { signSheet, unsignSheet } from './sheets.ts'
import { zShift } from './timeApi.ts'
import { balanceAt, clock, removeShift, runningShift, saveShift, timeDays, timeMonth } from './times.ts'
import { standings } from './trainings.ts'
import { zDrive, zExpense, zTrip } from './tripApi.ts'
import { getTrip, listExpenses, listTrips, removeExpense, removeTrip, saveExpense, saveTrip, shownResult, submitTrip, withdrawTrip } from './trips.ts'

/** The job, when a person has more than one. */
const job = { job: zId.optional() }
const text = (max: number) => z.string().trim().max(max).nullable().default(null)
/** What a person says beside dates, kind and certificate: only what the kind cannot do without. Who pays, and what the insurer is asked, is for the employer. */
const zOwnAbsence = zAbsenceData.pick({ child: true, alone: true, occasion: true, childBorn: true })
const ask = Object.entries(leaveKinds).filter(([, k]) => k.by !== 'staff').map(([k]) => k) as [keyof typeof leaveKinds]

/** Papers an employee attaches must be their own upload. */
function requireOwnUpload(c: Ctx, p: Person, documentId: number | null | undefined) {
  if (documentId && !c.db.value("SELECT id FROM documents WHERE id = ? AND clientId = ? AND createdBy = ? AND source = 'self'", [documentId, p.client.id, c.user.id])) throw new AppError('Diesen Beleg gibt es nicht.', 'documentId')
}
const leaveRest = (c: Ctx, p: Person) => leaveAccount(c.db, p, today()).find((a) => a.year === yearOf(today()))

export const selfApi = {
  myJobs: self({}, (c) => employeesOfUser(c.db, c.user.id).map((e) => ({ id: e.id, employer: c.db.value<string>('SELECT name FROM clients WHERE id = ?', [e.clientId])!, start: e.start, end: e.end }))),
  myStart: self(job, (c, i) => {
    const p = own(c, i.job)
    const day = today()
    const { payDay } = payrollSettings(p.client)
    // Pay of the last month may still be on its way when payday lies in the month after.
    const pay = [addMonths(`${day.slice(0, 7)}-01`, -1), `${day.slice(0, 7)}-01`, addMonths(`${day.slice(0, 7)}-01`, 1)].map((m) => payDate(m.slice(0, 7), payDay)).find((d) => d >= day)!
    const account = leaveRest(c, p)
    const tracks = Boolean(profileOf(c.db, p.e.id).tracksTime)
    const all = listAbsences(c.db, p.client.id, { employeeId: p.e.id })
    const last = addMonths(`${day.slice(0, 7)}-01`, -1).slice(0, 7)
    const lastMonth = tracks && last >= p.e.start.slice(0, 7) ? timeMonth(c.db, p, last) : null
    return {
      jobId: p.e.id, name: p.e.firstName, employer: p.client.name, day, payDay: pay, payslip: payslips(c.db, p.client.id, p.e.id)[0] ?? null,
      leave: account ? { rest: account.rest, planned: account.planned, asked: account.asked, lapses: account.carriedUntil && account.carriedUntil >= day ? account.carriedUntil : null } : null,
      clock: tracks ? { running: runningShift(c.db, p.e.id), today: timeDays(c.db, p, day, day)[0] ?? null, planned: Math.round(plannedHours(day, p.calendar) * 60), balance: balanceAt(c.db, p, addDays(day, -1)) } : null,
      absence: all.find((a) => a.status === 'approved' && a.start <= day && a.end >= day) ?? null,
      next: all.filter((a) => a.status === 'approved' && a.start > day).map((a) => ({ id: a.id, label: leaveKinds[a.kind].label, start: a.start, end: a.end }))[0] ?? null,
      waiting: [
        ...all.filter((a) => a.status === 'requested' || a.cancelAsked).map((a) => ({ key: `a${a.id}`, title: `${leaveKinds[a.kind].label} ${formatDate(a.start)} bis ${formatDate(a.end)}`, href: '/urlaub' })),
        ...listTrips(c.db, p.client.id, { employeeId: p.e.id, status: ['submitted'] }).map((t) => ({ key: `t${t.id}`, title: `Reise ${t.purpose}`, href: '/reisen' })),
        ...listChanges(c.db, p.client.id, { employeeId: p.e.id, open: true }).map((r) => ({ key: `c${r.id}`, title: 'Geänderte Daten', href: '/daten' })),
      ],
      todo: [
        ...(lastMonth && !lastMonth.sheet && lastMonth.worked > 0 ? [{ key: 'sheet', title: 'Stundenzettel des letzten Monats prüfen und unterschreiben', href: `/zeiten?monat=${last}` }] : []),
        ...all.filter((a) => a.kind === 'sick' && a.status === 'approved' && a.certificate === 'none' && a.start >= addDays(day, -30) && addDays(a.start, hrSettings(p.client).certificateDays) <= a.end).map((a) => ({ key: `s${a.id}`, title: `Krankschreibung ab ${formatDate(a.start)} nachreichen`, href: '/urlaub' })),
        ...listTrips(c.db, p.client.id, { employeeId: p.e.id, status: ['draft', 'rejected'] }).map((t) => ({ key: `d${t.id}`, title: `Reise „${t.purpose}“ ${t.status === 'rejected' ? 'berichtigen' : 'fertig ausfüllen'}`, href: `/reisen?reise=${t.id}` })),
      ],
    }
  }),

  myClock: self({ ...job, action: z.enum(['in', 'pause', 'resume', 'out']) }, (c, i) => clock(c.db, own(c, i.job), i.action, c.user.id)),
  myTimes: self({ ...job, month: zMonth }, (c, i) => {
    const p = own(c, i.job)
    if (!profileOf(c.db, p.e.id).tracksTime) return null
    return { ...timeMonth(c.db, p, i.month), start: p.e.start, approve: hrSettings(p.client).approveTimes }
  }),
  mySaveShift: self({ ...job, replaces: zId.nullable().default(null), ...zShift }, (c, { job: id, replaces, ...i }) => saveShift(c.db, own(c, id), i, { replaces, userId: c.user.id, by: 'employee' })),
  myRemoveShift: self({ ...job, id: zId, reason: z.string().trim().max(300).default('') }, (c, i) => removeShift(c.db, own(c, i.job), i.id, i.reason, { userId: c.user.id, by: 'employee' })),
  mySign: self({ ...job, month: zMonth, signed: z.boolean() }, (c, i) => {
    const p = own(c, i.job)
    if (i.signed) signSheet(c.db, p, i.month)
    else unsignSheet(c.db, p, i.month)
    return true
  }),

  myLeave: self(job, (c, i) => {
    const p = own(c, i.job)
    const all = recount(c.db, p.client, listAbsences(c.db, p.client.id, { employeeId: p.e.id }))
    const sick = sickPayOf(p, all)
    const day = today()
    const s = hrSettings(p.client)
    const colleagues = employees(c.db, p.client.id, { who: 'staff' })
    // Only the days: nothing else of a colleague is read, and nothing of it can stop this page.
    const team = s.teamCalendar
      ? c.db.all<{ id: number; employeeId: number; start: string; end: string }>('SELECT id, employeeId, start, "end" FROM hrAbsences WHERE clientId = ? AND status = \'approved\' AND start <= ? AND "end" >= ? ORDER BY start, id', [p.client.id, addDays(day, 60), day]).flatMap((a) => {
          const e = colleagues.find((x) => x.id === a.employeeId && x.id !== p.e.id)
          return e ? [{ id: a.id, name: fullName(e), start: a.start < day ? day : a.start, end: a.end }] : []
        })
      : []
    return {
      accounts: leaveAccount(c.db, p, day).toReversed(), certificateDays: s.certificateDays, child: childDays(all, yearOf(day)), team, kinds: ask.map((k) => ({ kind: k, label: leaveKinds[k].label, by: leaveKinds[k].by })), insurer: insurerName(p.e.insurer), hasInsurer: Boolean(p.e.insurer),
      entries: all.toReversed().map((a) => ({ ...a, label: leaveKinds[a.kind].label, insurerFrom: sick.get(a.id)?.insurerFrom ?? null })),
      holidays: [yearOf(day), yearOf(day) + 1].flatMap((y) => holidays(y, p.calendar.place)),
    }
  }),
  myLeaveDays: self({ ...job, ...zSpan }, (c, { job: id, ...i }) => leavePreview(c.db, own(c, id), i)),
  myRequest: self({ ...job, kind: z.enum(ask), start: zDate, end: zDate, halfStart: z.boolean().default(false), halfEnd: z.boolean().default(false), note: text(500), documentId: zId.nullable().default(null), certificate: z.enum(['none', 'received']).default('none'), data: zOwnAbsence.default({}) }, (c, { job: id, ...i }) => {
    const p = own(c, id)
    requireOwnUpload(c, p, i.documentId)
    // A picture of the certificate is a hint; the employer confirms that it is there.
    return { id: addAbsence(c.db, p.client, { ...i, data: i.kind === 'parental' ? { ...i.data, asked: today() } : i.data, certificate: i.kind === 'sick' && i.certificate === 'received' ? 'asked' : 'none', employeeId: p.e.id }, { userId: c.user.id, by: 'employee' }) }
  }),
  /** The doctor extended it, or the certificate comes later. */
  mySickUpdate: self({ ...job, id: zId, end: zDate.optional(), certificate: z.boolean().default(false), documentId: zId.nullable().default(null) }, (c, i) => {
    const p = own(c, i.job)
    const a = requireLeave(c.db, p.client.id, i.id, p.e.id)
    if (a.kind !== 'sick' && a.kind !== 'childSick') throw new AppError('Das geht nur bei Krankheit.')
    requireOwnUpload(c, p, i.documentId)
    if (i.end && i.end < a.end && a.end < today()) throw new AppError('Bitte wenden Sie sich dafür an Ihren Arbeitgeber.')
    changeAbsence(c.db, p.client, a.id, { end: i.end ?? a.end, certificate: i.certificate && a.certificate === 'none' ? 'asked' : a.certificate, documentId: i.documentId ?? a.documentId }, c.user.id)
    tellEmployer(c.db, p.client.id, `${p.name}: Krankmeldung ab ${formatDate(a.start)} geändert`, '/personal', c.user.id)
    return true
  }),
  myCancel: self({ ...job, id: zId }, (c, i) => {
    const p = own(c, i.job)
    requireLeave(c.db, p.client.id, i.id, p.e.id)
    return { result: cancelAbsence(c.db, p.client, i.id, { userId: c.user.id, by: 'employee' }) }
  }),

  myPay: self(job, (c, i) => {
    const p = own(c, i.job)
    return {
      jobId: p.e.id, payslips: payslips(c.db, p.client.id, p.e.id), trainings: standings(c.db, p.client.id).filter((t) => t.employeeId === p.e.id && t.state !== 'missing').map((t) => ({ course: t.course, last: t.last, validUntil: t.validUntil, planned: t.planned })),
      years: [yearOf(today()) - 1, yearOf(today())].filter((y) => certificates(c.db, p.client, y, p.e.id).some((x) => x.complete)),
      socialYears: socialCertificates(c.db, p.client.id, p.e.id).filter((x) => x.complete).map((x) => x.year),
      files: employeeDocuments(c.db, p.client.id, p.e.id).filter((d) => d.visible).map((d) => ({ id: d.id, title: d.title ?? d.name, folder: d.folder, date: d.date ?? localDay(d.createdAt) })),
    }
  }),
  myData: self(job, (c, i) => {
    const p = own(c, i.job)
    const { e } = p
    return {
      employer: p.client.name, number: e.number, firstName: e.firstName, lastName: e.lastName, birthDate: e.birthDate, street: e.street, zip: e.zip, city: e.city, phone: e.phone, email: e.email, iban: e.iban, bic: e.bic, accountHolder: e.accountHolder, children: e.children,
      start: e.start, end: e.end, jobTitle: e.jobTitle, department: e.department, week: e.week, vacationDays: e.vacationDays, insurer: e.insurer ? insurerName(e.insurer) : null, taxClass: e.taxClass, childAllowance: e.childAllowance, svNumber: e.svNumber, taxIdNumber: e.taxIdNumber,
      requests: listChanges(c.db, p.client.id, { employeeId: e.id }).slice(0, 10),
    }
  }),
  myChange: self({ ...job, patch: zOwnChange, validFrom: zDate, note: text(300) }, (c, i) => ({ id: askChange(c.db, own(c, i.job), i.patch, i.validFrom, i.note, c.user.id) })),

  myTrips: self(job, (c, i) => {
    const p = own(c, i.job)
    return { trips: listTrips(c.db, p.client.id, { employeeId: p.e.id }).map(({ days: _, ...t }) => t), vehicles: vehicles(c.db, p.client.id, p.e.id).filter((v) => !v.archived) }
  }),
  myTrip: self({ ...job, id: zId }, (c, i) => {
    const p = own(c, i.job)
    const trip = getTrip(c.db, p.client.id, i.id, p.e.id)
    return { trip, expenses: listExpenses(c.db, trip.id), result: shownResult(c.db, p.client.id, trip) }
  }),
  mySaveTrip: self({ ...job, id: zId.optional(), ...zTrip }, (c, { job: j, id, ...i }) => ({ id: saveTrip(c.db, own(c, j), i, { id, userId: c.user.id }) })),
  myRemoveTrip: self({ ...job, id: zId }, (c, i) => {
    removeTrip(c.db, own(c, i.job), i.id)
    return true
  }),
  mySaveExpense: self({ ...job, tripId: zId, id: zId.optional(), ...zExpense }, (c, { job: j, tripId, id, ...e }) => {
    const p = own(c, j)
    requireOwnUpload(c, p, e.documentId)
    return { id: saveExpense(c.db, p, tripId, e, id) }
  }),
  myRemoveExpense: self({ ...job, tripId: zId, id: zId }, (c, i) => {
    removeExpense(c.db, own(c, i.job), i.tripId, i.id)
    return true
  }),
  mySubmitTrip: self({ ...job, id: zId, submit: z.boolean() }, (c, i) => {
    const p = own(c, i.job)
    if (i.submit) submitTrip(c.db, p, i.id, c.user.id)
    else withdrawTrip(c.db, p, i.id)
    return true
  }),
  myCountries: self({ year: z.number().int().min(2020).max(2100) }, (_, i) => countries(i.year)),
  myLogbook: self({ ...job, vehicleId: zId, month: zMonth }, (c, i) => {
    const p = own(c, i.job)
    return logbook(c.db, p.client.id, i.vehicleId, `${i.month}-01`, endOfMonth(`${i.month}-01`), p.e.id)
  }),
  myDrive: self({ ...job, vehicleId: zId, corrects: zId.nullable().default(null), reason: text(200), cancelled: z.boolean().default(false), ...zDrive }, (c, { job: j, vehicleId, corrects, reason, cancelled, ...d }) => {
    const p = own(c, j)
    if (!vehicles(c.db, p.client.id, p.e.id).some((v) => v.id === vehicleId && !v.archived)) throw new AppError('Dieses Fahrzeug gibt es nicht.', undefined, 404)
    return { id: addDrive(c.db, p.client.id, vehicleId, d, { user: c.user, corrects, reason, cancelled }) }
  }),

  /** The form for new employees, opened with the link alone. */
  joinerOpen: open({ token: z.string().min(20).max(100) }, (c, i) => openJoiner(c.db, i.token, c.ip)),
  joinerUpload: open({ token: z.string().min(20).max(100), name: z.string().max(200), body: z.base64().max(Math.ceil(maxUpload / 3) * 4 + 4) }, (c, i) => uploadToJoiner(c.db, i.token, c.ip, i)),
  joinerRemoveUpload: open({ token: z.string().min(20).max(100), index: z.number().int().min(0).max(20) }, (c, i) => removeUpload(c.db, i.token, c.ip, i.index)),
  joinerSubmit: open({ token: z.string().min(20).max(100), form: zJoinerForm, signature: z.string().max(400_000) }, (c, i) => {
    submitJoiner(c.db, i.token, c.ip, i.form, i.signature)
    return true
  }),
}
