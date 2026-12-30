import { beforeAll, describe, expect, test } from 'bun:test'
import { addDays, addMonths, startOfMonth, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { employee, employeeDocuments, employees } from '../../src/server/modules/payroll/service.ts'
import { testClient, type World, world } from '../helpers.ts'
import { signIn, staffMember } from './helpers.ts'

let w: World
let client: Client
let lea: number
beforeAll(async () => {
  w = await world()
  client = testClient(w.db)
  lea = staffMember(w, client, { street: 'Gasse 1', zip: '74523', city: 'Schwäbisch Hall', probationUntil: addDays(today(), 20), limitedUntil: addDays(today(), 60) })
})
const pdf = new TextEncoder().encode('%PDF-1.4 Vertrag')
const file = (fields: Record<string, string>) => {
  const body = new FormData()
  body.append('file', new File([pdf], 'vertrag.pdf'))
  for (const [k, v] of Object.entries(fields)) body.append(k, v)
  return { method: 'POST', body }
}

describe('personnel file', () => {
  test('upload, visibility, access log, deletion', async () => {
    const hidden = (await (await w.fetch(`hr/file/${client.id}/${lea}`, file({ folder: 'Abmahnungen', title: 'Abmahnung' }))).json() as { id: number }).id
    const shown = (await (await w.fetch(`hr/file/${client.id}/${lea}`, file({ folder: 'Vertrag', title: 'Arbeitsvertrag', visible: '1', expires: addDays(today(), 10) }))).json() as { id: number }).id
    const me = signIn(w, 'employee', { client, employeeId: lea })
    expect((await me.call('hr.myPay')).files.map((f: { id: number }) => f.id)).toEqual([shown])
    expect((await me.fetch(`hr/me/file/${lea}/${shown}`)).status).toBe(200)
    expect((await me.fetch(`hr/me/file/${lea}/${hidden}`)).status).toBe(404)
    expect((await me.fetch(`files/${client.id}/${hidden}`)).status).toBeGreaterThanOrEqual(403)
    const second = signIn(w, 'employee', { client, employeeId: staffMember(w, client) })
    expect((await second.fetch(`hr/me/file/${lea}/${shown}`)).status).toBe(403)

    expect((await w.fetch(`hr/file/${client.id}/${lea}/${hidden}`)).status).toBe(200)
    await w.call('hr.removeFile', { clientId: client.id, employeeId: lea, id: hidden })
    const log = await w.call('hr.accessLog', { clientId: client.id, employeeId: lea })
    expect(log.map((l: { action: string }) => l.action)).toEqual(['Gelöscht', 'Geöffnet', 'Abgelegt', 'Abgelegt'])
    expect(() => w.db.run('DELETE FROM hrFileAccess')).toThrow('festgeschrieben')
    expect((await w.fetch(`hr/file/${testClient(w.db).id}/${lea}/${shown}`)).status).toBe(404)
  })
  test('reminders come from the data and can be finished', async () => {
    const list = await w.call('hr.reminders', { clientId: client.id })
    expect(list.map((r: { kind: string }) => r.kind)).toEqual(expect.arrayContaining(['probation', 'contract', 'document']))
    const { ref } = list.find((r: { kind: string }) => r.kind === 'probation')
    await w.call('hr.finishReminder', { clientId: client.id, ref })
    expect((await w.call('hr.reminders', { clientId: client.id })).some((r: { ref: string }) => r.ref === ref)).toBe(false)
  })
  test('every template becomes a PDF with its hint about the form', async () => {
    const list = await w.call('hr.templates', { clientId: client.id, employeeId: lea })
    expect(list.map((t: { key: string }) => t.key)).toEqual(['contract', 'amendment', 'reference', 'warning', 'termination'])
    for (const t of list) {
      const required = Object.fromEntries(t.fields.filter((f: { key: string }) => !t.values[f.key]).map((f: { key: string; type?: string; options?: Record<string, string> }) => [f.key, f.type === 'date' ? addDays(today(), 400) : f.type === 'number' || f.type === 'money' ? 1 : f.options ? Object.keys(f.options)[0] : f.type === 'check' ? true : 'Am Montag kam er ohne Nachricht erst um elf Uhr.']))
      const made = await w.call('hr.makeTemplate', { clientId: client.id, employeeId: lea, key: t.key, values: { ...t.values, ...required } })
      expect(Buffer.from(made.pdf, 'base64').subarray(0, 5).toString()).toBe('%PDF-')
    }
    expect(list.at(-1).paper).toContain('§ 623 BGB')
  })
})

describe('own access', () => {
  test('a new address gets a link, an existing one never does', async () => {
    const { invite } = await w.call('hr.openAccess', { clientId: client.id, employeeId: lea, email: 'neu@test.example', origin: 'http://localhost' })
    expect(invite).toBeString()
    expect(employee(w.db, client.id, lea).userId).toBeNumber()
    w.db.run("UPDATE users SET passwordHash = 'x' WHERE email = 'neu@test.example'")
    expect((await w.call('hr.openAccess', { clientId: client.id, employeeId: lea, email: 'neu@test.example', origin: 'http://localhost' })).invite).toBeNull()
    await expect(w.call('hr.openAccess', { clientId: client.id, employeeId: lea, email: 'admin@test.example', origin: 'http://localhost' })).rejects.toThrow('schon einen Zugang')
    // Somebody at another employer who has not set a password yet: this employer must not get into that account.
    const other = testClient(w.db)
    const elsewhere = staffMember(w, other)
    await w.call('hr.openAccess', { clientId: other.id, employeeId: elsewhere, email: 'zwei@test.example', origin: 'http://localhost' })
    await expect(w.call('hr.openAccess', { clientId: client.id, employeeId: lea, email: 'zwei@test.example', origin: 'http://localhost' })).rejects.toThrow('per E-Mail bestätigen')
  })
  test('closing it ends the sessions', async () => {
    const id = staffMember(w, client)
    const me = signIn(w, 'employee', { client, employeeId: id })
    await me.call('hr.myStart')
    await w.call('hr.closeAccess', { clientId: client.id, employeeId: id })
    await expect(me.call('hr.myStart')).rejects.toThrow()
  })
})

describe('onboarding', () => {
  const anonymous = async (name: string, input: unknown) => {
    const r = await w.fetch(`hr.${name}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: '' }, body: JSON.stringify(input) })
    const body = await r.json() as any
    if (!r.ok) throw new Error(body.error)
    return body
  }
  const answers = { firstName: 'Mia', lastName: 'Neumann', birthDate: '1999-05-17', nationality: 'DE', street: 'Hof 2', zip: '74523', city: 'Schwäbisch Hall', insurance: 'private', iban: 'DE89370400440532013000', truth: true, pensionOptOut: true }

  test('the link works once and ends as a draft for payroll', async () => {
    const start = addMonths(startOfMonth(today()), 1)
    const real = await signaturePng()
    const { id: applicantId } = await w.call('hr.saveApplicant', { clientId: client.id, name: 'Mia Neumann', job: 'Aushilfe', received: today() })
    await w.fetch(`hr/applicant/${client.id}/${applicantId}`, { method: 'POST', body: file({}).body })
    const { id, token } = await w.call('hr.inviteJoiner', { clientId: client.id, name: 'Mia Neumann', email: null, applicantId, offer: { kind: 'minijob', start, payKind: 'salary', salary: 50000, week: [4, 4, 0, 0, 0, 0, 0], vacationDays: 12 } })
    expect((await anonymous('joinerOpen', { token })).employer).toBe('Test GmbH')
    await expect(anonymous('joinerUpload', { token, name: 'x.exe', body: Buffer.from('MZ').toString('base64') })).rejects.toThrow('Foto')
    await expect(anonymous('joinerSubmit', { token, form: { ...answers, iban: 'DE12' }, signature: real })).rejects.toThrow('IBAN')
    await expect(anonymous('joinerSubmit', { token, form: answers, signature: 'data:image/png;base64,' })).rejects.toThrow('unterschreiben')
    await anonymous('joinerSubmit', { token, form: answers, signature: real })
    await expect(anonymous('joinerOpen', { token })).rejects.toThrow('gilt nicht mehr')
    await expect(anonymous('joinerSubmit', { token, form: answers, signature: real })).rejects.toThrow('gilt nicht mehr')
    expect(employees(w.db, client.id, { who: 'active' }).some((e) => e.lastName === 'Neumann')).toBe(false)
    // Nothing personal is readable in the database.
    expect(w.db.value<string>('SELECT data FROM hrJoiners WHERE id = ?', [id])).not.toContain('Neumann')

    expect((await w.fetch(`hr/joiner/${client.id}/${id}`)).status).toBe(200)
    await expect(w.call('hr.joiner', { clientId: testClient(w.db).id, id })).rejects.toThrow('gibt es nicht')
    const { employeeId } = await w.call('hr.acceptJoiner', { clientId: client.id, id })
    // Pension key 5: exempt.
    expect(employee(w.db, client.id, employeeId, start)).toMatchObject({ state: 'active', lastName: 'Neumann', contributionGroup: '6500', personGroup: '109' })
    expect(w.db.value('SELECT data FROM hrJoiners WHERE id = ?', [id])).toBeNull()
    // The application moves into the personnel file and is gone from the applicants.
    expect(employeeDocuments(w.db, client.id, employeeId).map((d) => d.folder).sort()).toEqual(['Bewerbung', 'Vertrag'])
    await expect(w.call('hr.applicant', { clientId: client.id, id: applicantId })).rejects.toThrow('gibt es nicht')
  })
  test('expired, revoked and guessed links are refused, guessing is slowed down', async () => {
    const offer = { start: today() }
    const { id, token } = await w.call('hr.inviteJoiner', { clientId: client.id, name: 'Alt', email: null, offer }).catch(() => w.call('hr.inviteJoiner', { clientId: client.id, name: 'Alte Einladung', email: null, offer }))
    w.db.run("UPDATE hrJoiners SET expiresAt = '2020-01-01T00:00:00.000Z' WHERE id = ?", [id])
    await expect(anonymous('joinerOpen', { token })).rejects.toThrow('gilt nicht mehr')
    const { token: fresh } = await w.call('hr.renewJoiner', { clientId: client.id, id })
    await anonymous('joinerOpen', { token: fresh })
    await w.call('hr.revokeJoiner', { clientId: client.id, id })
    await expect(anonymous('joinerOpen', { token: fresh })).rejects.toThrow('gilt nicht mehr')
    for (let i = 0; i < 20; i++) await anonymous('joinerOpen', { token: `falsch-falsch-falsch-${i}` }).catch(() => null)
    await expect(anonymous('joinerOpen', { token: 'falsch-falsch-falsch-x' })).rejects.toThrow('Zu viele Versuche')
  })
})

/** A real picture with a stroke, as the signature pad sends it. */
async function signaturePng(): Promise<string> {
  const { deflateSync, crc32 } = await import('node:zlib')
  const [width, height] = [200, 60]
  const raw = Buffer.alloc((width + 1) * height)
  for (let i = 0; i < raw.length; i++) if (i % (width + 1)) raw[i] = (i * 7919) % 251
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
    length.writeUInt32BE(data.length)
    sum.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, sum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
  return `data:image/png;base64,${png.toString('base64')}`
}
