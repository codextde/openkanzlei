import { beforeAll, describe, expect, test } from 'bun:test'
import { addDays, addMonths, startOfMonth, today, year } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { movements } from '../../src/server/modules/payroll/service.ts'
import { testClient, type World, world } from '../helpers.ts'
import { signIn, staffMember } from './helpers.ts'

let w: World
let client: Client
let lea: number
let me: ReturnType<typeof signIn>
let second: ReturnType<typeof signIn>
beforeAll(async () => {
  w = await world()
  client = testClient(w.db, { fiscalYearStart: `${year(today())}-01-01` })
  lea = staffMember(w, client)
  me = signIn(w, 'employee', { client, employeeId: lea })
  second = signIn(w, 'employee', { client, employeeId: staffMember(w, client) })
})

const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
const form = (extra: Record<string, string> = {}, bytes = png, name = 'beleg.png') => {
  const f = new FormData()
  f.append('file', new File([bytes], name))
  for (const [k, v] of Object.entries(extra)) f.append(k, v)
  return { method: 'POST', body: f }
}
const start = addDays(today(), -20)

describe('travel expenses', () => {
  let id = 0
  test('per diem, kilometres and a receipt add up', async () => {
    // Two half days of 14 euros, one full day of 28 less breakfast (5.60).
    id = (await me.call('hr.mySaveTrip', { purpose: 'Messe Hannover', start: `${start}T08:00`, end: `${addDays(start, 2)}T18:00`, km: 100, route: 'Büro – Hannover', days: [{ date: addDays(start, 1), country: 'Deutschland', breakfast: true }, { date: start, country: 'Deutschland' }, { date: addDays(start, 2), country: 'Deutschland' }] })).id
    const upload = await (await me.fetch(`hr/me/upload/${lea}`, form())).json() as { id: number }
    await me.call('hr.mySaveExpense', { tripId: id, kind: 'hotel', day: start, amount: 21400, rates: [{ rate: 7, gross: 21400 }], documentId: upload.id })
    const { result } = await me.call('hr.myTrip', { id })
    expect(result).toMatchObject({ meals: 1400 + 2240 + 1400, km: 3000, receipts: 21400, total: 5040 + 3000 + 21400 })
    // The receipt of somebody else cannot be attached.
    const other = (await second.call('hr.mySaveTrip', { purpose: 'Kundentermin', start: `${start}T08:00`, end: `${start}T19:00`, overnight: false })).id
    await expect(second.call('hr.mySaveExpense', { tripId: other, kind: 'taxi', day: start, amount: 2000, documentId: upload.id })).rejects.toThrow('gibt es nicht')
  })
  test('other employees and clients do not get at it', async () => {
    await expect(second.call('hr.myTrip', { id })).rejects.toThrow('gibt es nicht')
    expect((await second.fetch(`hr/me/trip/${lea}/${id}`)).status).toBe(403)
    const { expenses } = await me.call('hr.myTrip', { id })
    expect((await me.fetch(`hr/me/receipt/${lea}/${id}/${expenses[0].id}`)).headers.get('content-type')).toBe('image/png')
    const other = testClient(w.db)
    await expect(w.call('hr.trip', { clientId: other.id, id })).rejects.toThrow('gibt es nicht')
    expect((await w.fetch(`hr/receipt/${other.id}/${id}/${expenses[0].id}`)).status).toBe(404)
  })
  test('hospitality needs guests, occasion and place', async () => {
    await expect(me.call('hr.mySaveExpense', { tripId: id, kind: 'hospitality', day: start, amount: 5000, place: 'Gasthof Adler' })).rejects.toThrow('Teilnehmer')
  })
  test('drafts stay private; approved trips are booked and paid with the wages', async () => {
    expect(await w.call('hr.trips', { clientId: client.id })).toHaveLength(0)
    await me.call('hr.mySubmitTrip', { id, submit: true })
    await expect(me.call('hr.myRemoveTrip', { id })).rejects.toThrow('eingereicht')
    const view = await w.call('hr.trip', { clientId: client.id, id })
    const payMonth = view.payMonth as string
    await w.call('hr.approveTrip', { clientId: client.id, id, payout: 'payroll', payMonth })
    const paid = movements(w.db, client.id, payMonth)
    expect(paid.map((m) => m.nr).sort()).toEqual(['7000', '7010', '7060'])
    // The hotel is booked here with input tax against the clearing account; meals and kilometres come with the pay run.
    expect(w.db.all('SELECT account, contra, amount FROM entries WHERE clientId = ?', [client.id])).toEqual([{ account: '4666', contra: '1590', amount: 21400 }])
    expect(w.db.value("SELECT SUM(debit) FROM postings WHERE clientId = ? AND account = '1571'", [client.id])).toBe(1400)
    expect((await w.fetch(`hr/trip/${client.id}/${id}`)).headers.get('content-type')).toBe('application/pdf')
    await expect(w.call('hr.approveTrip', { clientId: client.id, id, payout: 'payroll', payMonth })).rejects.toThrow()
  })
  test('the employer enters a trip from paper', async () => {
    const day = addMonths(startOfMonth(today()), -1)
    const { id: paper } = await w.call('hr.saveTrip', { clientId: client.id, employeeId: lea, purpose: 'Schulung', start: `${day}T07:00`, end: `${day}T18:00`, overnight: false })
    await w.call('hr.submitTrip', { clientId: client.id, id: paper })
    expect((await w.call('hr.trip', { clientId: client.id, id: paper })).result.meals).toBe(1400)
    await expect(w.call('hr.rejectTrip', { clientId: client.id, id: paper, reason: '' })).rejects.toThrow()
  })
  test('only pictures and PDFs are taken', async () => {
    expect((await me.fetch(`hr/me/upload/${lea}`, form({}, new TextEncoder().encode('<script>'), 'x.pdf'))).status).toBe(400)
  })
})

describe('mileage log', () => {
  test('lines are never changed, only corrected, and the kilometres must follow', async () => {
    const { id: vehicleId } = await w.call('hr.saveVehicle', { clientId: client.id, plate: 'SHA-T 12', employeeId: lea, startKm: 1000, startDate: start })
    const drive = { vehicleId, day: start, startKm: 1000, endKm: 1080, kind: 'business', destination: 'Heilbronn', purpose: 'Baustelle', partner: 'Muster GmbH' }
    const { id } = await me.call('hr.myDrive', drive)
    await expect(me.call('hr.myDrive', { ...drive, startKm: 1080, endKm: 1100, purpose: null, partner: null })).rejects.toThrow()
    await expect(me.call('hr.myDrive', { ...drive, corrects: id, endKm: 1090 })).rejects.toThrow()
    await me.call('hr.myDrive', { ...drive, corrects: id, endKm: 1090, reason: 'Zahlendreher' })
    const book = await w.call('hr.logbook', { clientId: client.id, vehicleId, from: start, to: today() })
    expect(book).toMatchObject({ nextKm: 1090, intact: true, sum: { km: 90, business: 90 } })
    expect(book.rows[0].before).toHaveLength(1)
    expect(() => w.db.run('UPDATE hrDrives SET endKm = 5 WHERE id = ?', [id])).toThrow('festgeschrieben')
    expect(() => w.db.run('DELETE FROM hrDrives')).toThrow('festgeschrieben')
    await expect(second.call('hr.myDrive', { ...drive, startKm: 1090, endKm: 1100 })).rejects.toThrow('gibt es nicht')
    expect((await w.fetch(`hr/logbook/${client.id}/${vehicleId}?from=${start}&to=${today()}`)).status).toBe(200)
  })
})
