import { crc32, deflateSync } from 'node:zlib'
import { addDays, addMonths, endOfMonth, startOfMonth, today, weekday, type IsoDate } from '../../../core/dates.ts'
import { eachDay, plannedHours } from '../../../core/hr/days.ts'
import { noPapers } from '../../../core/hr/logbookDls.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoEnd, demoIban, demoYear, random } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { renderPdf } from '../../pdf.ts'
import { saveClientSetting } from '../clients/index.ts'
import { saveDocument } from '../files/service.ts'
import { addEmployeeDocument, type Employee, employees, linkUser } from '../payroll/service.ts'
import { absentOn, addAbsence, type LeaveKind, listAbsences } from './absences.ts'
import { askChange } from './changes.ts'
import { addDrive, saveVehicle } from './drives.ts'
import { fileOf, logAccess } from './files.ts'
import { inviteJoiner, submitJoiner, zJoinerForm, zOffer } from './joiners.ts'
import { nowLocal, person, saveProfile } from './people.ts'
import { zHrSettings } from './settings.ts'
import { signSheet, snapshot } from './sheets.ts'
import { demoStaff } from './demoStaff.ts'
import { templatePdf, templates } from './templates.ts'
import { saveShift, timeDays } from './times.ts'
import { approveTrip, nextPayMonth, saveExpense, saveTrip, submitTrip } from './trips.ts'

const workday = (p: ReturnType<typeof person>, from: IsoDate, step = 1): IsoDate => {
  let d = from
  while (plannedHours(d, p.calendar) === 0) d = addDays(d, step)
  return d
}
const clockAt = (date: IsoDate, minutes: number) => `${date}T${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/** A year of leave and sickness: a week in spring, the summer, some days, the end of the year. */
function year(db: Db, client: Client, staff: Employee[], y: number, end: IsoDate, boss: number) {
  const r = random(71)
  const colds = ['Erkältung', 'Grippe', 'Rücken', 'Magen-Darm']
  staff.forEach((e, n) => {
    const p = person(db, client, e.id)
    const take = (kind: LeaveKind, from: IsoDate, days: number, more: object = {}) => {
      const start = workday(p, from < e.start ? addMonths(e.start, 2) : from)
      const last = workday(p, addDays(start, days - 1), -1)
      if (last < start || start > addMonths(end, 2)) return
      try {
        addAbsence(db, client, { employeeId: e.id, kind, start, end: last, ...more }, { userId: boss, by: 'employer' })
      } catch {
        // Overlaps with another entry of this random year.
      }
    }
    // Everything of the year before was taken, but for a few days.
    if (e.start < `${y}-01-01`) db.insert('hrYears', { employeeId: e.id, clientId: client.id, year: y, opening: n % 3, adjustment: 0, informedAt: `${y}-09-15`, informedDays: 8 })
    take('vacation', addDays(`${y}-03-02`, n * 7), 5)
    take('vacation', addDays(`${y}-07-27`, (n % 3) * 14), 12)
    take('vacation', addDays(`${y}-10-26`, n * 3), n % 2 ? 3 : 5)
    // Some have the days between the years off, the others keep the workshop open.
    if (n % 3 === 0) take('vacation', `${y}-12-28`, 4)
    if (n % 4 !== 3) {
      const ill = addDays(`${y}-01-12`, r.int(0, 40) + n * 3)
      const long = r.int(2, 6)
      take('sick', ill, long, { illness: r.pick(colds), certificate: long > 3 ? 'received' : 'none' })
    }
    if (n % 3 === 1) take('sick', addDays(`${y}-05-04`, n * 9), r.int(2, 4), { illness: r.pick(colds), certificate: 'received' })
    if (n === 1) take('training', `${y}-09-21`, 2, { note: 'Arbeitssicherheit, Holz-Berufsgenossenschaft' })
    if (n === 2) take('childSick', `${y}-11-09`, 2, { data: { child: 'Emil' }, certificate: 'received' })
    if (n === 3) take('special', `${y}-06-12`, 1, { data: { occasion: 'Eigene Hochzeit' } })
    if (n === 4) take('sick', addDays(end, -1), 5, { illness: 'Grippe', certificate: 'asked' })
  })
}

/** Clocked times of every working day, a little more or less than agreed. */
function times(db: Db, client: Client, staff: Employee[], from: IsoDate, end: IsoDate) {
  const r = random(72)
  const now = nowLocal()
  const present = now.slice(0, 10)
  for (const e of staff) {
    const p = person(db, client, e.id)
    const start = from > e.start ? from : e.start
    const away = listAbsences(db, client.id, { employeeId: e.id, status: ['approved'] })
    for (const day of eachDay(start, present)) {
      const planned = Math.round(plannedHours(day, p.calendar) * 60)
      if (!planned || absentOn(away, day)) continue
      const begin = (planned >= 360 ? 7 * 60 : 9 * 60) + r.int(-12, 14)
      const pause = planned > 540 ? 45 : planned > 360 ? 30 : 0
      const stop = begin + planned + pause + r.int(-18, 26)
      const breaks = pause ? [[clockAt(day, 12 * 60 + 5), clockAt(day, 12 * 60 + 5 + pause)]] : []
      const row = { clientId: client.id, employeeId: e.id, day, start: clockAt(day, begin), source: 'clock', createdAt: `${day}T06:00:00.000Z`, createdBy: e.userId }
      if (day === present) {
        if (clockAt(day, stop) > now) {
          if (clockAt(day, begin) <= now) db.insert('hrShifts', { ...row, breaks: JSON.stringify(breaks.filter(([, to]) => to! <= now)), status: 'running' })
          continue
        }
      } else if (day > end) continue
      db.insert('hrShifts', { ...row, end: clockAt(day, stop), breaks: JSON.stringify(breaks), status: 'valid' })
    }
  }
}

/** The months before the last one are signed and closed; their PDF is made when somebody opens it. */
function closeMonths(db: Db, client: Client, staff: Employee[], y: number, until: string, boss: number) {
  for (const e of staff) {
    const p = person(db, client, e.id)
    const byMonth = Map.groupBy(timeDays(db, p, `${y}-01-01`, endOfMonth(`${until}-01`)), (d) => d.date.slice(0, 7))
    let before = 0
    for (const [month, days] of byMonth) {
      const sum = (key: 'planned' | 'worked' | 'credit' | 'diff') => days.reduce((n, d) => n + d[key], 0)
      const balance = before + sum('diff')
      const at = `${addMonths(`${month}-01`, 1).slice(0, 8)}03T09:00:00.000Z`
      db.insert('hrSheets', { clientId: client.id, employeeId: e.id, month, ...snapshot({ month, days, before, balance, planned: sum('planned'), worked: sum('worked'), credit: sum('credit') }), signedAt: at, signedName: p.name, approvedAt: at, approvedBy: boss })
      before = balance
    }
  }
}

export const paperPdf = (title: string, lines: [string, string][], kind = 'Rechnung') => renderPdf({ content: [{ text: title, bold: true, fontSize: 14 }, { text: kind, margin: [0, 2, 0, 16] }, ...lines.map(([k, v]) => ({ columns: [{ text: k }, { text: v, alignment: 'right' as const }] }))], pageSize: 'A5' })

export async function demo(db: Db): Promise<void> {
  saveClientSetting(db, demoClient(db, 'brandt').id, 'hr', zHrSettings.parse({ eve: 0.5 }))
  const client = demoClient(db, 'brandt')
  const y = demoYear()
  const end = demoEnd()
  const staff = employees(db, client.id).filter((e) => e.kind !== 'director' && e.kind !== 'owner')
  const lea = staff.find((e) => e.firstName === 'Lea') ?? staff.find((e) => e.kind === 'employee')
  if (!lea) return
  const at = new Date().toISOString()
  const boss = db.one<{ id: number; name: string; passwordHash: string }>("SELECT id, name, passwordHash FROM users WHERE email = 'brandt@openkanzlei.example'")!
  const [hotel, taxi, firstAid] = await Promise.all([paperPdf('Hotel Rheinblick, Köln', [['2 Übernachtungen', '196,00 €'], ['2 Frühstück, Speisen', '23,80 €'], ['2 Frühstück, Getränke', '4,20 €'], ['Summe', '224,00 €'], ['darin 7 % USt', '14,38 €'], ['darin 19 % USt', '0,67 €']]), paperPdf('Taxi Köln', [['Fahrt Messe', '18,40 €'], ['darin 7 % USt', '1,20 €']]), paperPdf('Erste Hilfe im Betrieb', [['Lehrgang', '9 Unterrichtseinheiten'], ['Gültig', '24 Monate']], 'Bescheinigung')])
  const second = staff.find((e) => e.id !== lea.id && e.kind === 'employee') ?? lea
  const papers = await Promise.all([lea, second].flatMap((e) => {
    const p = person(db, client, e.id)
    return [templatePdf(p, 'contract', templates.contract!.preset(p), true).then((bytes) => ({ e, bytes }))]
  }))

  const { trip } = db.tx(() => {
    db.run("UPDATE clientAccess SET perms = json_set(perms, '$.lohn', 'write') WHERE clientId = ? AND userId = ?", [client.id, boss.id])
    const userId = db.insert('users', { email: 'lea@openkanzlei.example', name: `${lea.firstName} ${lea.lastName}`, kind: 'employee', role: 'employee', passwordHash: boss.passwordHash, createdAt: at })
    linkUser(db, client.id, lea.id, userId)
    lea.userId = userId

    const recalc = db.all<{ id: number }>('SELECT rowid AS id FROM payRecalc WHERE clientId = ?', [client.id]).map((x) => x.id)
    year(db, client, staff, y, end, boss.id)
    // Paid leave and the first weeks of sickness change no pay slip that is already out.
    db.run('DELETE FROM payRecalc WHERE clientId = ? AND rowid NOT IN (SELECT value FROM json_each(?))', [client.id, JSON.stringify(recalc)])

    const full = db.insert('hrModels', { clientId: client.id, name: 'Vollzeit', week: JSON.stringify([8, 8, 8, 8, 8, 0, 0]), breakMinutes: 30, start: '07:00', end: '15:30' })
    db.insert('hrModels', { clientId: client.id, name: 'Halbtags', week: JSON.stringify([4, 4, 4, 4, 4, 0, 0]), breakMinutes: 0, start: '08:00', end: '12:00' })
    for (const e of employees(db, client.id)) if (!staff.some((x) => x.id === e.id)) saveProfile(db, client.id, e.id, { tracksTime: 0 })
    for (const e of staff) saveProfile(db, client.id, e.id, { modelId: e.week.reduce((n, h) => n + h, 0) === 40 ? full : null, balanceFrom: `${y}-01-01` > e.start ? `${y}-01-01` : null, balanceStart: 0 })
    times(db, client, staff, `${y}-01-01`, end)
    closeMonths(db, client, staff, y, addMonths(startOfMonth(end), -2).slice(0, 7), boss.id)

    const me = person(db, client, lea.id)
    const last = addMonths(startOfMonth(end), -1).slice(0, 7)
    signSheet(db, me, last)
    // What waits for the employer today.
    const winter = workday(me, addDays(`${y + 1}-02-08`, 0))
    addAbsence(db, client, { employeeId: lea.id, kind: 'vacation', start: winter, end: addDays(winter, 4), note: 'Skifreizeit mit den Kindern' }, { userId, by: 'employee' })
    const forgot = timeDays(db, me, startOfMonth(end), addDays(today(), -1)).findLast((d) => d.shifts.length && d.planned >= 480)?.shifts[0]
    if (forgot?.end) saveShift(db, me, { start: forgot.start, end: `${forgot.day}T18:10`, breakMinutes: 45, reason: 'Ausstempeln vergessen, Auslieferung Goldener Adler' }, { replaces: forgot.id, userId, by: 'employee' })
    askChange(db, me, { street: 'Klosterstraße 14', zip: '74523', city: 'Schwäbisch Hall' }, startOfMonth(addMonths(today(), 1)), 'Umzug', userId)

    // A fair in Cologne, sent in and approved; a day at a customer that waits; a draft.
    const fair = workday(me, addDays(end, -38))
    const days = [...eachDay(fair, addDays(fair, 2))].map((date, i) => ({ date, country: 'Deutschland', breakfast: i > 0, night: 'receipt' as const }))
    const trip = saveTrip(db, me, { purpose: 'Holzfachmesse Köln', site: 'Köln', start: `${fair}T06:30`, end: `${addDays(fair, 2)}T19:15`, overnight: true, days, km: 0, vehicle: 'car', cost: null }, { userId })
    const paper = (name: string, bytes: Uint8Array) => saveDocument(db, { clientId: client.id, name, mime: 'application/pdf', bytes, kind: 'receipt', status: 'filed', title: `Reisebeleg ${me.name}`, source: 'self', userId })
    const base = { currency: 'EUR', fxAmount: null, abroad: false, paidBy: 'employee', guests: null, occasion: null, place: null, tip: 0 } as const
    saveExpense(db, me, trip, { ...base, kind: 'hotel', day: addDays(fair, 2), text: 'Hotel Rheinblick', amount: 22_400, rates: [{ rate: 7, gross: 21_980 }, { rate: 19, gross: 420 }], documentId: paper('hotel-rheinblick.pdf', hotel) })
    saveExpense(db, me, trip, { ...base, kind: 'taxi', day: fair, text: 'Taxi zur Messe', amount: 1_840, rates: [{ rate: 7, gross: 1_840 }], documentId: paper('taxi-koeln.pdf', taxi) })
    submitTrip(db, me, trip, userId)
    const visit = workday(me, addDays(end, -12))
    const waiting = saveTrip(db, me, { purpose: 'Aufmaß Möbelhaus Dietrich', start: `${visit}T07:15`, end: `${visit}T16:40`, overnight: false, days: [], km: 74, vehicle: 'car', route: 'Schwäbisch Hall – Crailsheim und zurück' }, { userId })
    saveExpense(db, me, waiting, { ...base, kind: 'hospitality', day: visit, text: 'Mittagessen', amount: 5_880, rates: [{ rate: 7, gross: 3_900 }, { rate: 19, gross: 1_480 }], documentId: null, guests: 'Karin Dietrich, Möbelhaus Dietrich; ' + me.name, occasion: 'Aufmaß und Angebot Empfangstheke', place: 'Gasthof Post, Crailsheim', tip: 500 })
    submitTrip(db, me, waiting, userId)
    saveTrip(db, me, { purpose: 'Schulung Lacktechnik Wien', site: 'Wien', start: `${workday(me, addDays(end, -6))}T05:50`, end: `${addDays(workday(me, addDays(end, -6)), 1)}T21:30`, overnight: true, days: [{ date: workday(me, addDays(end, -6)), country: 'Österreich' }], km: 0, vehicle: 'car' }, { userId })

    papers.forEach(({ e, bytes }) => logAccess(db, client.id, e.id, boss, 'Abgelegt', fileOf(db, client.id, e.id, addEmployeeDocument(db, client.id, { employeeId: e.id, folder: 'Vertrag', visible: true, file: { name: `Arbeitsvertrag ${e.lastName}.pdf`, title: 'Arbeitsvertrag', mime: 'application/pdf', bytes, date: e.start, source: 'hr', userId: boss.id } }))))
    addEmployeeDocument(db, client.id, { employeeId: second.id, folder: 'Zeugnisse und Schulungen', visible: true, file: { name: 'ersthelfer.pdf', title: 'Ersthelfer-Bescheinigung', mime: 'application/pdf', bytes: firstAid, date: addMonths(today(), -23), source: 'hr', userId: boss.id } })
    db.insert('hrReminders', { clientId: client.id, title: 'Unterweisung Maschinen wiederholen', due: addDays(today(), 9), createdAt: at, createdBy: boss.id })
    journeys(db, client, lea, { id: userId, name: me.name }, workday(me, addDays(end, -7)))
    joiners(db, client, boss.id)
    return { trip }
  })
  await demoStaff(db, client, boss)
  await approveTrip(db, client, trip, { payout: 'payroll', payMonth: nextPayMonth(db, client.id), userId: boss.id })
}

/** Company van with a mileage log of the last weeks. */
function journeys(db: Db, client: Client, driver: Employee, user: { id: number; name: string }, end: IsoDate) {
  const r = random(73)
  const goals = [['Crailsheim', 'Aufmaß', 'Dietrich Möbelhaus GmbH', 37], ['Rosengarten', 'Montage Innentüren', 'Gemeinde Rosengarten', 9], ['Schwäbisch Hall', 'Auslieferung', 'Hotel Goldener Adler KG', 6], ['Gaildorf', 'Holz abholen', 'Holzgroßhandel Kocher GmbH', 21], ['Heilbronn', 'Besprechung Umbau', 'Architekturbüro Lenz + Krämer', 54]] as const
  const from = addDays(end, -45)
  const vehicle = saveVehicle(db, client.id, { plate: 'SHA-TB 210', name: 'VW Caddy', employeeId: driver.id, startKm: 48_210, startDate: from, archived: false, papers: { ...noPapers, vin: 'WV2ZZZSKZRX000210', body: 'BB Van', fuel: '0002', firstDate: addMonths(startOfMonth(from), -20), handedDate: addMonths(startOfMonth(from), -20), bought: '1', listPrice: 31_400_00, price: 27_900_00, co2: 129 } })
  let km = 48_210
  const add = (day: IsoDate, length: number, d: { kind: 'business' | 'commute' | 'private'; origin?: string; destination?: string; purpose?: string; partner?: string }) => {
    const id = addDrive(db, client.id, vehicle, { day, startKm: km, endKm: km + length, ...d }, { user, at: `${day}T16:30:00.000Z` })
    km += length
    return id
  }
  for (const day of eachDay(from, end)) {
    if (weekday(day) === 6 && r.next() < 0.5) add(day, r.int(12, 60), { kind: 'private' })
    if (weekday(day) > 5 || r.next() < 0.45) continue
    const [place, purpose, partner, distance] = r.pick(goals)
    add(day, distance * 2 + r.int(0, 3), { kind: 'business', origin: 'Werkstatt', destination: `${place} und zurück`, purpose, partner })
  }
  const wrong = add(end, 74, { kind: 'business', origin: 'Werkstatt', destination: 'Crailsheim', purpose: 'Aufmaß', partner: 'Dietrich Möbelhaus GmbH' })
  addDrive(db, client.id, vehicle, { day: end, startKm: km - 74, endKm: km, kind: 'business', origin: 'Werkstatt', destination: 'Crailsheim und zurück', purpose: 'Aufmaß Empfangstheke', partner: 'Dietrich Möbelhaus GmbH' }, { user, corrects: wrong, reason: 'Rückweg ergänzt', at: `${end}T17:05:00.000Z` })
}

/** One form that came back, one link still out. */
function joiners(db: Db, client: Client, boss: number) {
  const start = startOfMonth(addMonths(today(), 2))
  const helper = inviteJoiner(db, client, { name: 'Nele Baumann', email: null, offer: zOffer.parse({ kind: 'minijob', start, jobTitle: 'Bürohilfe', payKind: 'salary', salary: 52_000, week: [0, 4.5, 0, 4.5, 0, 0, 0], vacationDays: 12 }) }, boss)
  const answers = zJoinerForm.parse({
    firstName: 'Nele', lastName: 'Baumann', birthDate: '2002-08-19', birthPlace: 'Crailsheim', nationality: 'DE', sex: 'w', street: 'Gelbinger Gasse 40', zip: '74523', city: 'Schwäbisch Hall', email: 'nele.baumann@post.example', phone: '0171 5550987',
    school: 'abitur', training: 'none', status: 'student', insurance: 'private', mainJob: false, iban: demoIban('62250030', 881_204), otherJobs: [{ employer: 'Buchhandlung am Markt', kind: 'minijob', since: `${start.slice(0, 4)}-01-01`, pay: 12_000 }], pensionOptOut: true, truth: true,
  })
  submitJoiner(db, helper.token, 'demo', answers, drawnSignature())
  inviteJoiner(db, client, { name: 'Tarek Yilmaz', email: 'tarek.yilmaz@post.example', offer: zOffer.parse({ start, jobTitle: 'Tischlergeselle', payKind: 'hourly', salary: 1_950 }) }, boss)
}

/** A name written with a finger, as PNG. */
function drawnSignature(): string {
  const [width, height] = [520, 160]
  const raw = Buffer.alloc((width * 4 + 1) * height)
  const dot = (x: number, y: number) => {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (dx * dx + dy * dy < 6) raw.writeUInt32BE(0x1c_1d_22_ff, (width * 4 + 1) * Math.round(y + dy) + 1 + 4 * Math.round(x + dx))
  }
  for (let t = 0; t < 1; t += 0.0004) dot(30 + t * 440 + 16 * Math.sin(t * 58), 84 + 30 * Math.sin(t * 58 + 1.1) * (t < 0.12 || (t > 0.45 && t < 0.56) ? 1.7 : 0.55) - 10 * t)
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8)
    head.writeUInt32BE(data.length)
    head.write(type, 4, 'latin1')
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])))
    return Buffer.concat([head, data, sum])
  }
  const size = Buffer.alloc(13)
  size.writeUInt32BE(width, 0)
  size.writeUInt32BE(height, 4)
  size.set([8, 6], 8)
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', size), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
  return `data:image/png;base64,${png.toString('base64')}`
}
