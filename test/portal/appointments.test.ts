import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addDays, today } from '../../src/core/dates.ts'
import { berlinToUtc, invitation } from '../../src/core/practice/ics.ts'
import type { Mail } from '../../src/server/mail.ts'
import type { Client } from '../../src/server/module.ts'
import { appointmentEvents, mailBoth, remindAppointments } from '../../src/server/modules/portal/appointments.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { loadUser } from '../../src/server/access.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
let w: World
let a: Client
let b: Client
let anna: Actor
let paul: Actor
let bea: Actor
const day = addDays(today(), 7)
beforeEach(async () => {
  w = await world()
  a = testClient(w.db, { name: 'Alpha GmbH' })
  b = testClient(w.db, { name: 'Beta GmbH' })
  const outside = (email: string, clientId: number) => person(w, { email, clients: [{ clientId, perms: { stammdaten: 'read' } }] })
  anna = await outside('anna@alpha.example', a.id)
  paul = await outside('paul@alpha.example', a.id)
  bea = await outside('bea@beta.example', b.id)
})
const offer = (extra: object = {}) => w.call('portal.offerTimes', { userId: 1, day, from: '09:00', to: '11:00', minutes: 45, pause: 15, place: 'Kanzlei', ...extra })
const free = async (who: Actor, clientId = a.id) => (await who.call('portal.appointments', { clientId })).free as { id: number; at: string }[]
const book = async (who: Actor, n = 0, clientId = a.id) => who.call('portal.bookAppointment', { clientId, slotId: (await free(who, clientId))[n]!.id, subject: 'Nachfolge im Betrieb' })
const count = (sql: string) => w.db.value<number>(sql)

describe('times on offer', () => {
  test('a span of the day is cut into times with a pause and repeats weekly', async () => {
    expect(await offer({ weeks: 2 })).toEqual({ added: 4 })
    expect((await free(anna)).map((s) => s.at)).toEqual([`${day}T09:00`, `${day}T10:00`, `${addDays(day, 7)}T09:00`, `${addDays(day, 7)}T10:00`])
  })
  test('nothing overlaps: a second offer fills only the gaps', async () => {
    await offer()
    await expect(offer()).rejects.toThrow('kein neuer Termin')
    expect(await offer({ to: '12:00' })).toEqual({ added: 1 })
  })
  test('offered to one client, only that one sees them; people outside cannot offer', async () => {
    await offer({ clientId: a.id })
    expect([(await free(anna)).length, (await free(bea, b.id)).length]).toEqual([2, 0])
    await expect(anna.call('portal.offerTimes', { userId: 1, day, from: '09:00', to: '10:00', minutes: 30 })).rejects.toThrow('Recht')
    await expect(anna.call('portal.offers')).rejects.toThrow('Recht')
  })
  test('only those who look after the client', async () => {
    const carl = await person(w, { email: 'carl@test.example', kind: 'staff', role: 'staff', perms: { stammdaten: 'read' }, clients: [{ clientId: b.id, perms: {} }] })
    await carl.call('portal.offerTimes', { userId: carl.id, day, from: '14:00', to: '15:00', minutes: 60 })
    expect([(await free(anna)).length, (await free(bea, b.id)).length]).toEqual([0, 1])
  })
})

describe('booking', () => {
  beforeEach(() => offer())
  test('takes the time, tells the firm and leaves a line in the log', async () => {
    const r = await book(anna)
    expect(r.mail).toBe('off')
    expect((await free(paul)).map((s) => s.at)).toEqual([`${day}T10:00`])
    expect(w.db.value<string>("SELECT title FROM notices WHERE userId = 1 ORDER BY id DESC")).toContain('Neuer Termin')
    expect(count("SELECT COUNT(*) FROM auditLog WHERE action = 'book' AND entity = 'appointment'")).toBe(1)
  })
  test('two at the same time: one gets it', async () => {
    const [slot] = await free(anna)
    const tries = await Promise.allSettled([anna, paul, bea].map((who) => who.call('portal.bookAppointment', { clientId: who === bea ? b.id : a.id, slotId: slot!.id, subject: 'Steuerbescheid' })))
    expect(tries.filter((t) => t.status === 'fulfilled')).toHaveLength(1)
  })
  test('colleagues of the same company do not see it, another client not at all', async () => {
    const { id } = await book(anna)
    expect((await paul.call('portal.appointments', { clientId: a.id })).coming).toEqual([])
    await expect(paul.call('portal.cancelAppointment', { clientId: a.id, id })).rejects.toThrow('gibt es nicht')
    await expect(bea.call('portal.cancelAppointment', { clientId: b.id, id })).rejects.toThrow('gibt es nicht')
    await expect(bea.call('portal.appointments', { clientId: a.id })).rejects.toThrow('Recht')
    expect((await bea.fetch(`portal/${b.id}/appointments/${id}`)).status).toBe(404)
  })
  test('moving frees the old time, cancelling puts it back on offer', async () => {
    const { id } = await book(anna)
    await anna.call('portal.moveAppointment', { clientId: a.id, id, slotId: (await free(anna))[0]!.id })
    expect((await free(anna)).map((s) => s.at)).toEqual([`${day}T09:00`])
    await anna.call('portal.cancelAppointment', { clientId: a.id, id, reason: 'Krank' })
    expect(await free(anna)).toHaveLength(2)
    await expect(anna.call('portal.cancelAppointment', { clientId: a.id, id })).rejects.toThrow('schon abgesagt')
    expect(w.db.value<number>('SELECT sequence FROM appointments WHERE id = ?', [id])).toBe(2)
  })
  test('what the firm calls off is not offered again unless it says so', async () => {
    await w.call('portal.cancelAppointment', { clientId: a.id, id: (await book(anna)).id })
    expect(await free(anna)).toHaveLength(1)
    expect(w.db.value<string>('SELECT title FROM notices WHERE userId = ? ORDER BY id DESC', [anna.id])).toContain('Termin abgesagt')
  })
  test('a booked time cannot be withdrawn', async () => {
    const [slot] = await free(anna)
    await book(anna)
    await expect(w.call('portal.withdrawTimes', { ids: [slot!.id] })).rejects.toThrow('schon ein Termin')
  })
  test('the day before both sides are reminded, once', async () => {
    await book(anna)
    w.db.run('UPDATE appointments SET createdAt = ?', [`${today()}T06:00:00.000Z`])
    for (let i = 0; i < 2; i++) remindAppointments(w.db, day)
    expect(count("SELECT COUNT(*) FROM notices WHERE title LIKE 'Morgen um 09:00 Uhr%'")).toBe(2)
  })
})

describe('mail and calendar', () => {
  test('both sides get the entry; neither the topic nor the name of the client leaves the house', async () => {
    await offer({ video: 'https://meet.example/abc' })
    setSetting(w.db, 'mail', { host: 'mail.invalid', port: 465, user: 'x', from: 'x@test.example', password: '' })
    const { id } = await book(anna)
    const sent: Mail[] = []
    expect(await mailBoth(w.db, id, 'booked', async (_, mail) => void sent.push(mail))).toBe('sent')
    expect(sent.map((m) => m.to)).toEqual(['anna@alpha.example', 'admin@test.example'])
    const all = sent.map((m) => m.subject + m.text + new TextDecoder().decode(m.attachments![0]!.bytes).replace(/\r\n /g, '')).join('\n')
    expect(all).not.toContain('Nachfolge')
    expect(all).not.toContain('Alpha GmbH')
    expect(all).toContain('https://meet.example/abc')
    expect(sent[0]!.attachments![0]!.mime).toContain('method=REQUEST')
  })
  test('a mail that fails does not undo the booking', async () => {
    await offer()
    const { id } = await book(anna)
    setSetting(w.db, 'mail', { host: 'mail.invalid', port: 465, user: 'x', from: 'x@test.example', password: '' })
    expect(await mailBoth(w.db, id, 'booked', () => Promise.reject(new Error('weg')))).toBe('failed')
    expect(w.db.value<string>('SELECT status FROM appointments WHERE id = ?', [id])).toBe('booked')
  })
  test('the file opens without a mail server', async () => {
    await offer()
    const { id } = await book(anna)
    const text = await (await anna.fetch(`portal/${a.id}/appointments/${id}`)).text()
    expect(text).toContain('BEGIN:VEVENT')
    expect(text).toContain(`DTSTART:${berlinToUtc(`${day}T09:00`).replace(/[-:]/g, '')}Z`)
  })
  test('RFC 5546: same UID, higher SEQUENCE; a cancellation is METHOD CANCEL with STATUS CANCELLED', () => {
    const base = { uid: 'u@x', at: '2027-07-01T10:00', minutes: 30, title: 'Termin', organizer: { name: 'Kanzlei', email: 'k@test.example' }, attendee: { name: 'Anna', email: 'a@test.example' } }
    const ask = invitation({ ...base, sequence: 0 }, '2027-01-01T00:00:00Z')
    const end = invitation({ ...base, sequence: 1, cancelled: true }, '2027-01-01T00:00:00Z')
    // Summer time: 10:00 in Berlin is 08:00 UTC.
    for (const line of ['METHOD:REQUEST', 'UID:u@x', 'SEQUENCE:0', 'DTSTART:20270701T080000Z', 'DTEND:20270701T083000Z']) expect(ask.split('\r\n')).toContain(line)
    for (const line of ['METHOD:CANCEL', 'UID:u@x', 'SEQUENCE:1', 'STATUS:CANCELLED']) expect(end.split('\r\n')).toContain(line)
  })
  test('the calendar subscription of the firm has it, without names unless asked for', async () => {
    await offer()
    await book(anna)
    const user = loadUser(w.db, 1)!
    const events = (names: boolean) => appointmentEvents(w.db, { user, clientIds: [a.id], all: true, names })
    expect(events(false)[0]).toMatchObject({ title: `Mandant ${a.number}: Termin`, text: null })
    expect(events(true)[0]!.title).toContain('Alpha GmbH')
  })
})
