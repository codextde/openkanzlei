import { z } from 'zod'
import { addDays, formatDate, today } from '../../../core/dates.ts'
import { berlinToUtc, type CalendarEvent, invitation } from '../../../core/practice/ics.ts'
import { atSite } from '../../access.ts'
import type { Db } from '../../db.ts'
import { mailReady, sendMail } from '../../mail.ts'
import { AppError, client, type Ctx, fileResponse, firm, type RouteCtx, type User, zDate, zId } from '../../module.ts'
import { berlinDay } from '../../rows.ts'
import type { FeedRequest } from '../practice/service.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { mayRead, notify, peopleOf } from './service.ts'

export const appointmentSchema = `CREATE TABLE appointmentSlots (
     id INTEGER PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, clientId INTEGER REFERENCES clients(id) ON DELETE CASCADE, at TEXT NOT NULL, minutes INTEGER NOT NULL CHECK (minutes BETWEEN 10 AND 480),
     place TEXT, video TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE UNIQUE INDEX appointmentSlotsByPerson ON appointmentSlots(userId, at);
   CREATE TABLE appointments (
     id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE, clientId INTEGER NOT NULL REFERENCES clients(id), userId INTEGER NOT NULL REFERENCES users(id), guestId INTEGER REFERENCES users(id), slotId INTEGER REFERENCES appointmentSlots(id) ON DELETE SET NULL,
     at TEXT NOT NULL, minutes INTEGER NOT NULL, subject TEXT NOT NULL, place TEXT, video TEXT, status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','cancelled')), sequence INTEGER NOT NULL DEFAULT 0, reason TEXT,
     createdAt TEXT NOT NULL, createdBy INTEGER, changedAt TEXT, cancelledBy INTEGER, remindedOn TEXT);
   CREATE UNIQUE INDEX appointmentsBySlot ON appointments(slotId) WHERE status = 'booked';
   CREATE INDEX appointmentsByClient ON appointments(clientId, at);
   CREATE INDEX appointmentsByPerson ON appointments(userId, at);`

interface Slot {
  id: number
  userId: number
  clientId: number | null
  /** "2027-01-14T10:30" as the clock shows it in Germany. */
  at: string
  minutes: number
  place: string | null
  video: string | null
}
interface Appointment extends Slot {
  uid: string
  clientId: number
  guestId: number | null
  slotId: number | null
  subject: string
  status: 'booked' | 'cancelled'
  sequence: number
  reason: string | null
}
export type AppointmentView = Omit<Appointment, 'uid' | 'slotId' | 'sequence'> & { clientName: string; clientNumber: number; advisor: string; guest: string | null }

/** Nobody can book a time that starts in the next two hours: the firm has to see it first. */
const lead = 2 * 3_600_000
const atMost = 5
const startOf = (at: string) => Date.parse(`${berlinToUtc(at)}Z`)
const clock = (at: string) => `${formatDate(at)}, ${at.slice(11, 16)} Uhr`
const plus = (at: string, minutes: number) => new Date(Date.parse(`${at}:00Z`) + minutes * 60_000).toISOString().slice(0, 16)
const view = `SELECT a.id, a.clientId, a.userId, a.guestId, a.at, a.minutes, a.subject, a.place, a.video, a.status, a.reason, c.name AS clientName, c.number AS clientNumber, u.name AS advisor, g.name AS guest
  FROM appointments a JOIN clients c ON c.id = a.clientId JOIN users u ON u.id = a.userId LEFT JOIN users g ON g.id = a.guestId`

/** Times this client can still take: of the people who look after it, or offered to it alone. */
function freeSlots(db: Db, clientId: number, now = Date.now()): (Slot & { advisor: string })[] {
  const team = new Set(peopleOf(db, clientId, 'firm'))
  return db
    .all<Slot & { advisor: string }>(
      `SELECT s.id, s.userId, s.clientId, s.at, s.minutes, s.place, s.video, u.name AS advisor FROM appointmentSlots s JOIN users u ON u.id = s.userId AND u.active = 1
       WHERE s.at >= $day AND (s.clientId IS NULL OR s.clientId = $clientId) AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.slotId = s.id AND a.status = 'booked') ORDER BY s.at, u.name`, { day: today(), clientId })
    .filter((s) => startOf(s.at) > now + lead && (s.clientId === clientId ? mayRead(db, s.userId, clientId, 'stammdaten:read') : team.has(s.userId)))
}

function load(c: Ctx & { clientId: number }, id: number): Appointment {
  const row = c.db.one<Appointment>('SELECT * FROM appointments WHERE id = ? AND clientId = ?', [id, c.clientId])
  // What somebody wants to talk about is not for the colleagues in the company.
  if (!row || (c.user.kind !== 'staff' && row.guestId !== c.user.id)) throw new AppError('Diesen Termin gibt es nicht.', undefined, 404)
  return row
}
function open(row: Appointment): void {
  if (row.status !== 'booked') throw new AppError('Dieser Termin ist schon abgesagt.')
  if (startOf(row.at) < Date.now()) throw new AppError('Dieser Termin ist schon vorbei.')
}

/** The calendar entry. It leaves the house, so it says neither the topic nor, to the firm, the name of the client. */
function entry(db: Db, a: Appointment, side: 'guest' | 'advisor'): string {
  const own = getSetting<FirmProfile>(db, 'firm', { name: 'Kanzlei' })
  const person = (id: number | null) => db.one<{ name: string; email: string }>('SELECT name, email FROM users WHERE id = ?', [id])
  const advisor = person(a.userId)!
  const guest = person(a.guestId)
  const client = db.one<{ number: number; email: string | null }>('SELECT number, email FROM clients WHERE id = ?', [a.clientId])!
  return invitation({
    uid: a.uid, sequence: a.sequence, at: a.at, minutes: a.minutes, title: side === 'guest' ? `Termin bei ${own.name}` : `Termin mit Mandant ${client.number}`,
    text: side === 'guest' ? `Mit ${advisor.name}` : null, place: a.place ?? a.video, url: a.video && URL.canParse(a.video) ? a.video : null, cancelled: a.status === 'cancelled',
    organizer: { name: own.name, email: own.email ?? advisor.email }, attendee: side === 'guest' ? (guest ?? { name: 'Mandant', email: client.email ?? own.email ?? advisor.email }) : advisor,
  }, new Date().toISOString())
}

type News = 'booked' | 'moved' | 'cancelled'
const words: Record<'de' | 'en', Record<News, { subject: (firm: string) => string; text: string }> & { hello: string; with: string; place: string; video: string; reason: string; bye: string }> = {
  de: {
    booked: { subject: (f) => `Ihr Termin bei ${f}`, text: 'Ihr Termin steht fest:' }, moved: { subject: (f) => `Neue Zeit für Ihren Termin bei ${f}`, text: 'Ihr Termin ist verschoben. Es gilt jetzt:' }, cancelled: { subject: (f) => `Ihr Termin bei ${f} fällt aus`, text: 'Dieser Termin ist abgesagt:' },
    hello: 'Guten Tag', with: 'Mit', place: 'Ort', video: 'Videogespräch', reason: 'Grund', bye: 'Mit freundlichen Grüßen',
  },
  en: {
    booked: { subject: (f) => `Your appointment at ${f}`, text: 'Your appointment is confirmed:' }, moved: { subject: (f) => `New time for your appointment at ${f}`, text: 'Your appointment has been moved to:' }, cancelled: { subject: (f) => `Your appointment at ${f} is cancelled`, text: 'This appointment is cancelled:' },
    hello: 'Dear', with: 'With', place: 'Place', video: 'Video call', reason: 'Reason', bye: 'Kind regards',
  },
}

/** Mails both sides with the calendar entry. Says how it went; the appointment stands either way. */
export async function mailBoth(db: Db, id: number, news: News, send = sendMail): Promise<'sent' | 'off' | 'failed'> {
  if (!mailReady(db)) return 'off'
  const a = db.one<Appointment>('SELECT * FROM appointments WHERE id = ?', [id])!
  const own = getSetting<FirmProfile>(db, 'firm', { name: 'Kanzlei' })
  const user = (userId: number | null) => db.one<{ name: string; email: string; mailLanguage: 'de' | 'en' }>('SELECT name, email, mailLanguage FROM users WHERE id = ?', [userId])
  const advisor = user(a.userId)!
  const client = db.one<{ number: number; email: string | null; contact: string | null; name: string }>('SELECT number, email, contact, name FROM clients WHERE id = ?', [a.clientId])!
  const guest = user(a.guestId) ?? (client.email ? { name: client.contact ?? client.name, email: client.email, mailLanguage: 'de' as const } : null)
  const letter = (to: { name: string; email: string; mailLanguage: 'de' | 'en' }, side: 'guest' | 'advisor') => {
    const t = words[to.mailLanguage]
    const at = to.mailLanguage === 'en' ? a.at.replace('T', ', ') : clock(a.at)
    const lines = [at, side === 'guest' ? `${t.with}: ${advisor.name}` : `Mandant ${client.number}`, a.place && `${t.place}: ${a.place}`, a.video && `${t.video}: ${a.video}`, news === 'cancelled' && a.reason && `${t.reason}: ${a.reason}`]
    return send(db, {
      to: to.email, fromName: own.name, replyTo: own.email, subject: side === 'guest' ? t[news].subject(own.name) : `${{ booked: 'Neuer Termin', moved: 'Termin verschoben', cancelled: 'Termin abgesagt' }[news]}: ${clock(a.at)}`,
      text: [`${t.hello} ${to.name},`, '', t[news].text, '', ...lines.filter(Boolean), '', t.bye, own.name].join('\n'),
      attachments: [{ name: 'Termin.ics', mime: `text/calendar; charset=utf-8; method=${news === 'cancelled' ? 'CANCEL' : 'REQUEST'}`, bytes: new TextEncoder().encode(entry(db, a, side)) }],
    })
  }
  const results = await Promise.allSettled([...(guest ? [letter(guest, 'guest')] : []), letter(advisor, 'advisor')])
  for (const r of results) if (r.status === 'rejected') console.error('appointment', r.reason)
  return results.every((r) => r.status === 'fulfilled') ? 'sent' : 'failed'
}
/** A line in the inbox of the side that did not do it. */
function tellOther(c: Ctx, a: Pick<Appointment, 'clientId' | 'userId' | 'guestId' | 'at'>, title: string): void {
  if (c.user.kind === 'staff' && a.guestId) notify(c.db, { userId: a.guestId, clientId: a.clientId, title: `${title}: ${clock(a.at)}`, href: `/m/${a.clientId}/termine`, except: c.user.id })
  if (c.user.id !== a.userId) notify(c.db, { userId: a.userId, clientId: a.clientId, title: `${title}: ${clock(a.at)}`, href: `/m/${a.clientId}/termine`, except: c.user.id })
}

function mustOfferFor(c: Ctx, userId: number): void {
  if (!c.db.value(`SELECT 1 FROM users WHERE id = ? AND kind = 'staff' AND active = 1 AND ${atSite(c.user)}`, [userId])) throw new AppError('Diese Person arbeitet nicht in der Kanzlei.', 'userId')
}
const zTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Uhrzeit prüfen')
const zText = (max: number) => z.string().trim().max(max).nullable().default(null).transform((v) => v || null)

export const appointmentApi = {
  /** Times on offer and appointments of the people of the firm, from today on. */
  offers: firm('stammdaten:read', {}, (c) => ({
    mail: mailReady(c.db),
    slots: c.db.all<Slot & { advisor: string; clientName: string | null }>(
      `SELECT s.id, s.userId, s.clientId, s.at, s.minutes, s.place, s.video, u.name AS advisor, c.name AS clientName FROM appointmentSlots s JOIN users u ON u.id = s.userId LEFT JOIN clients c ON c.id = s.clientId
       WHERE s.at >= ? AND ${atSite(c.user, 'u')} AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.slotId = s.id AND a.status = 'booked') ORDER BY s.at, u.name LIMIT 1000`, [today()])
      .filter((s) => s.clientId === null || c.can('stammdaten:read', s.clientId)),
    booked: c.db.all<AppointmentView>(`${view} WHERE a.at >= ? AND a.status = 'booked' ORDER BY a.at LIMIT 1000`, [today()]).filter((a) => c.can('stammdaten:read', a.clientId)),
  })),
  /** Cuts a span of the day into times and repeats it for some weeks. Where the person already offers something, nothing is added. */
  offerTimes: firm('stammdaten:read', { userId: zId, day: zDate, from: zTime, to: zTime, minutes: z.number().int().min(10).max(480), pause: z.number().int().min(0).max(120).default(0), weeks: z.number().int().min(1).max(26).default(1), clientId: zId.nullable().default(null), place: zText(200), video: zText(500) }, (c, i) => {
    mustOfferFor(c, i.userId)
    if (i.clientId && !c.can('stammdaten:read', i.clientId)) throw new AppError('Diesen Mandanten gibt es nicht.', 'clientId', 404)
    if (i.day < today()) throw new AppError('Dieser Tag ist schon vorbei.', 'day')
    let added = 0
    for (let week = 0; week < i.weeks; week++) {
      const day = addDays(i.day, week * 7)
      const taken = c.db.all<{ at: string; minutes: number }>("SELECT at, minutes FROM appointmentSlots WHERE userId = $u AND substr(at, 1, 10) = $day UNION SELECT at, minutes FROM appointments WHERE userId = $u AND status = 'booked' AND substr(at, 1, 10) = $day", { u: i.userId, day })
      for (let at = `${day}T${i.from}`; plus(at, i.minutes) <= `${day}T${i.to}`; at = plus(at, i.minutes + i.pause)) {
        const end = plus(at, i.minutes)
        if (startOf(at) < Date.now() || taken.some((t) => t.at < end && plus(t.at, t.minutes) > at)) continue
        c.db.insert('appointmentSlots', { userId: i.userId, clientId: i.clientId, at, minutes: i.minutes, place: i.place, video: i.video, createdAt: new Date().toISOString(), createdBy: c.user.id })
        added++
      }
    }
    if (!added) throw new AppError('In dieser Zeitspanne passt kein neuer Termin. Entweder ist sie zu kurz, oder dort ist schon etwas angeboten.', 'to')
    c.audit('offer', 'appointmentSlot', i.userId, { ...i, added })
    return { added }
  }),
  advisors: firm('stammdaten:read', {}, (c) => c.db.all<{ id: number; name: string }>(`SELECT id, name FROM users WHERE kind = 'staff' AND active = 1 AND ${atSite(c.user)} ORDER BY name`)),
  withdrawTimes: firm('stammdaten:read', { ids: z.array(zId).min(1).max(1000) }, (c, i) => {
    let gone = 0
    for (const id of i.ids) {
      const slot = c.db.one<Slot>('SELECT * FROM appointmentSlots WHERE id = ?', [id])
      if (!slot) continue
      mustOfferFor(c, slot.userId)
      if (c.db.value("SELECT 1 FROM appointments WHERE slotId = ? AND status = 'booked'", [id])) throw new AppError(`Am ${clock(slot.at)} ist schon ein Termin. Bitte zuerst absagen.`)
      gone += c.db.remove('appointmentSlots', id)
    }
    c.audit('withdraw', 'appointmentSlot', null, { count: gone })
    return { gone }
  }),

  appointments: client('stammdaten:read', {}, (c) => {
    const rows = c.db.all<AppointmentView>(`${view} WHERE a.clientId = $clientId AND ($all OR a.guestId = $me) ORDER BY a.at DESC LIMIT 200`, { clientId: c.clientId, all: c.user.kind === 'staff', me: c.user.id })
    const coming = (a: AppointmentView) => a.status === 'booked' && startOf(plus(a.at, a.minutes)) > Date.now()
    return {
      mail: mailReady(c.db), coming: rows.filter(coming).reverse(), past: rows.filter((a) => !coming(a)).slice(0, 50), free: freeSlots(c.db, c.clientId),
      /** Who comes, when the firm books for the client. */
      guests: c.user.kind === 'staff' ? c.db.all<{ id: number; name: string }>('SELECT id, name FROM users WHERE id IN (SELECT value FROM json_each(?)) ORDER BY name', [JSON.stringify(peopleOf(c.db, c.clientId, 'client'))]) : [],
    }
  }),
  bookAppointment: client('stammdaten:read', { slotId: zId, subject: z.string().trim().min(3, 'Worum geht es?').max(500), guestId: zId.nullable().default(null) }, async (c, i) => {
    const id = c.db.tx(() => {
      const slot = freeSlots(c.db, c.clientId).find((s) => s.id === i.slotId)
      if (!slot) throw new AppError('Diese Zeit ist inzwischen vergeben. Bitte eine andere wählen.', 'slotId')
      const staff = c.user.kind === 'staff'
      const guestId = staff ? i.guestId : c.user.id
      if (staff && guestId !== null && !peopleOf(c.db, c.clientId, 'client').includes(guestId)) throw new AppError('Diese Person gehört nicht zum Mandanten.', 'guestId')
      const ahead = c.db.value<number>("SELECT COUNT(*) FROM appointments WHERE clientId = ? AND status = 'booked' AND at >= ?", [c.clientId, today()]) ?? 0
      if (!staff && ahead >= atMost) throw new AppError(`Es sind schon ${atMost} Termine vereinbart. Weitere machen wir gern am Telefon aus.`)
      const row = c.db.insert('appointments', { uid: `${crypto.randomUUID()}@openkanzlei`, clientId: c.clientId, userId: slot.userId, guestId, slotId: slot.id, at: slot.at, minutes: slot.minutes, subject: i.subject, place: slot.place, video: slot.video, createdAt: new Date().toISOString(), createdBy: c.user.id })
      tellOther(c, { ...slot, clientId: c.clientId, guestId }, 'Neuer Termin')
      c.audit('book', 'appointment', row, { at: slot.at, userId: slot.userId })
      return row
    })
    return { id, mail: await mailBoth(c.db, id, 'booked') }
  }),
  moveAppointment: client('stammdaten:read', { id: zId, slotId: zId }, async (c, i) => {
    c.db.tx(() => {
      const row = load(c, i.id)
      open(row)
      const slot = freeSlots(c.db, c.clientId).find((s) => s.id === i.slotId)
      if (!slot) throw new AppError('Diese Zeit ist inzwischen vergeben. Bitte eine andere wählen.', 'slotId')
      if (slot.userId !== row.userId) throw new AppError(`Verschieben geht nur bei ${c.db.value<string>('SELECT name FROM users WHERE id = ?', [row.userId])}. Für jemand anderen bitte absagen und neu buchen.`, 'slotId')
      c.db.update('appointments', row.id, { slotId: slot.id, at: slot.at, minutes: slot.minutes, place: slot.place, video: slot.video, sequence: row.sequence + 1, changedAt: new Date().toISOString(), remindedOn: null })
      tellOther(c, { ...row, at: slot.at }, 'Termin verschoben auf')
      c.audit('move', 'appointment', row.id, { from: row.at, to: slot.at })
    })
    return { mail: await mailBoth(c.db, i.id, 'moved') }
  }),
  /** The time goes back on offer when the client calls off, or when the firm says so. */
  cancelAppointment: client('stammdaten:read', { id: zId, reason: zText(300), offerAgain: z.boolean().default(false) }, async (c, i) => {
    c.db.tx(() => {
      const row = load(c, i.id)
      open(row)
      c.db.update('appointments', row.id, { status: 'cancelled', reason: i.reason, sequence: row.sequence + 1, changedAt: new Date().toISOString(), cancelledBy: c.user.id, slotId: null })
      if (c.user.kind === 'staff' && !i.offerAgain && row.slotId) c.db.remove('appointmentSlots', row.slotId)
      tellOther(c, row, 'Termin abgesagt')
      c.audit('cancel', 'appointment', row.id, { at: row.at, reason: i.reason })
    })
    return { mail: await mailBoth(c.db, i.id, 'cancelled') }
  }),
}

/** The entry for the own calendar, also without a mail server. */
export function appointmentFile(c: RouteCtx): Response {
  const clientId = Number(c.params.clientId)
  c.requireClient(clientId, 'stammdaten:read')
  const row = load({ ...c, clientId }, Number(c.params.id))
  return fileResponse(entry(c.db, row, c.user.kind === 'staff' ? 'advisor' : 'guest'), 'Termin.ics', 'text/calendar; charset=utf-8')
}

/** The day before, once. */
export function remindAppointments(db: Db, day = addDays(today(), 1)): void {
  for (const a of db.all<Appointment>(`SELECT * FROM appointments WHERE status = 'booked' AND substr(at, 1, 10) = ? AND remindedOn IS NULL AND ${berlinDay('createdAt')} < ?`, [day, addDays(day, -1)])) {
    for (const userId of [a.userId, a.guestId]) if (userId) notify(db, { userId, clientId: a.clientId, title: `Morgen um ${a.at.slice(11, 16)} Uhr: Termin`, href: `/m/${a.clientId}/termine` })
    db.update('appointments', a.id, { remindedOn: today() })
  }
}

/** Appointments in the calendar subscription of the firm. */
export function appointmentEvents(db: Db, { user, clientIds, all, names }: FeedRequest & { user: User }): CalendarEvent[] {
  const seen = new Set(clientIds)
  return db.all<AppointmentView>(`${view} WHERE a.status = 'booked' AND a.at >= ? ORDER BY a.at`, [addDays(today(), -30)])
    .filter((a) => seen.has(a.clientId) && (all || a.userId === user.id))
    .map((a) => ({ uid: `appointment-${a.id}@openkanzlei`, at: a.at, title: names ? `${a.clientName}: Termin mit ${a.advisor}` : `Mandant ${a.clientNumber}: Termin`, text: names ? a.subject : null, place: a.place ?? a.video }))
}
