import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addDays, localDay, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { type Actor, actor, pdf, person } from './actors.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
let w: World
let a: Client
let anna: Actor
let clerk: Actor
let visitor: Actor
const base64 = (text: string) => Buffer.from(text).toString('base64')
const form = {
  name: 'Tischlerei Nordwind GmbH', legalForm: 'gmbh', street: 'Werkstr. 4', zip: '74523', city: 'Schwäbisch Hall', email: 'post@nordwind.example', phone: '0791 5550', contact: 'Lea Nordwind', industry: 'Tischlerei',
  registerCourt: 'Stuttgart', registerNumber: 'HRB 1234', iban: 'DE89 3704 0044 0532 0130 00', start: '2026-12-01', founding: 'new', activity: 'Möbel nach Maß', revenueFirst: 1_500_000, smallBusiness: 'no', truth: true,
  people: [
    { name: 'Lea Nordwind', role: 'managing', share: 60, birthDate: '1988-04-02', birthPlace: 'Hall', street: 'Gasse 1', zip: '74523', city: 'Schwäbisch Hall', idKind: 'idcard', idNumber: 'L01X00T47', idAuthority: 'Stadt Hall', idExpires: '2031-05-01' },
    { name: 'Tom Nordwind', role: 'shareholder', share: 20 },
  ],
}

beforeAll(async () => {
  w = await world()
  a = testClient(w.db, { name: 'Alpha GmbH', iban: null })
  anna = await person(w, { email: 'anna@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'write' } }] })
  clerk = await person(w, { email: 'carl@test.example', kind: 'staff', role: 'staff', perms: { kanzlei: 'write' } })
  visitor = actor(w, 0, '')
})
const invite = async (extra: object = {}): Promise<{ id: number; token: string }> => w.call('clients.inviteIntake', { name: 'Lea Nordwind', email: 'lea@nordwind.example', ...extra })
const open = (token: string) => visitor.call('clients.intakeOpen', { token })

describe('the link', () => {
  test('shows only what the visitor needs, and only the hash is stored', async () => {
    const { id, token } = await invite({ note: 'Bitte bis Freitag' })
    const seen = await open(token)
    expect(seen).toMatchObject({ name: 'Lea Nordwind', note: 'Bitte bis Freitag', files: [], known: null })
    expect(localDay(seen.expiresAt)).toBe(addDays(today(), 30))
    expect(JSON.stringify(w.db.one('SELECT * FROM intakes WHERE id = ?', [id]))).not.toContain(token)
  })
  test('works until it is handed in, withdrawn or 30 days old', async () => {
    const { id, token } = await invite()
    await visitor.call('clients.intakeSubmit', { token, form })
    await expect(open(token)).rejects.toThrow('gilt nicht mehr')
    await expect(visitor.call('clients.intakeSubmit', { token, form })).rejects.toThrow('gilt nicht mehr')
    const second = await invite()
    await w.call('clients.revokeIntake', { id: second.id })
    await expect(open(second.token)).rejects.toThrow('gilt nicht mehr')
    const third = await invite()
    w.db.run("UPDATE intakes SET expiresAt = '2020-01-01' WHERE id = ?", [third.id])
    await expect(open(third.token)).rejects.toThrow('gilt nicht mehr')
    const renewed = await w.call('clients.renewIntake', { id: third.id })
    expect((await open(renewed.token)).name).toBe('Lea Nordwind')
    await expect(open(third.token)).rejects.toThrow('gilt nicht mehr')
    await expect(w.call('clients.renewIntake', { id })).rejects.toThrow('schon da')
  })
  test('guessing is slowed down', async () => {
    const w2 = await world()
    const tries = await Promise.all(Array.from({ length: 60 }, (_, i) => actor(w2, 0, '').call('clients.intakeOpen', { token: `${'x'.repeat(30)}${i}` }).catch((e: Error) => e.message)))
    expect(tries.filter((t) => String(t).includes('Zu viele')).length).toBeGreaterThan(30)
  })
  test('master data already known are filled in only for that client, nothing internal', async () => {
    w.db.update('clients', a.id, { notes: 'geheime Notiz', phone: '0791 1' })
    const { token } = await invite({ clientId: a.id })
    const seen = await open(token)
    expect(seen.known).toMatchObject({ name: 'Alpha GmbH', phone: '0791 1' })
    expect(JSON.stringify(seen)).not.toContain('geheim')
  })
})

describe('what is handed in', () => {
  test('files: only pictures and PDF, eight at most, and one can be taken back', async () => {
    const { token } = await invite()
    await expect(visitor.call('clients.intakeUpload', { token, kind: 'id', name: 'x.html', body: base64('<script>') })).rejects.toThrow('Foto')
    const files = await visitor.call('clients.intakeUpload', { token, kind: 'trade', name: '../../Gewerbe<b>.pdf', body: base64(pdf) })
    expect(files[0].name).not.toMatch(/[<>/]/)
    const other = await invite()
    await expect(visitor.call('clients.intakeRemove', { token: other.token, id: files[0].id })).rejects.toThrow('gibt es nicht')
    expect(await visitor.call('clients.intakeRemove', { token, id: files[0].id })).toEqual([])
    for (let i = 0; i < 8; i++) await visitor.call('clients.intakeUpload', { token, kind: 'other', name: `${i}.pdf`, body: base64(pdf) })
    await expect(visitor.call('clients.intakeUpload', { token, kind: 'other', name: '9.pdf', body: base64(pdf) })).rejects.toThrow('acht')
  })
  test('a wrong IBAN is named at once; everything is stored sealed', async () => {
    const { id, token } = await invite()
    await expect(visitor.call('clients.intakeSubmit', { token, form: { ...form, iban: 'DE00 1234' } })).rejects.toThrow('IBAN')
    await visitor.call('clients.intakeUpload', { token, kind: 'id', name: 'Ausweis.pdf', body: base64(pdf) })
    await visitor.call('clients.intakeSubmit', { token, form })
    expect(JSON.stringify(w.db.all('SELECT * FROM intakes i JOIN intakeFiles f ON f.intakeId = i.id WHERE i.id = ?', [id]))).not.toMatch(/Nordwind GmbH|L01X00T47|%PDF/)
    expect(w.db.value<string>('SELECT title FROM notices WHERE userId = 1 ORDER BY id DESC')).toContain('Lea Nordwind')
  })
})

describe('the firm takes it over', () => {
  test('field by field into an existing client, with papers and people; the rest stays', async () => {
    const { id, token } = await invite({ clientId: a.id })
    await visitor.call('clients.intakeUpload', { token, kind: 'id', name: 'Ausweis.pdf', body: base64(pdf) })
    await visitor.call('clients.intakeUpload', { token, kind: 'trade', name: 'Gewerbe.pdf', body: base64(pdf) })
    await visitor.call('clients.intakeSubmit', { token, form })
    const sheet = await w.call('clients.intake', { id })
    expect(sheet.fields.find((f: { key: string }) => f.key === 'iban')).toEqual({ key: 'iban', label: 'IBAN', now: null, given: 'DE89370400440532013000', differs: true })
    const [paper] = sheet.files.filter((f: { kind: string }) => f.kind === 'trade')
    const identity = sheet.files.find((f: { kind: string }) => f.kind === 'id')
    await w.call('clients.takeIntake', { id, clientId: a.id, fields: ['iban', 'city'], files: [paper.id, identity.id], people: true })
    expect(w.db.one('SELECT name, iban, city, phone FROM clients WHERE id = ?', [a.id])).toEqual({ name: 'Alpha GmbH', iban: 'DE89370400440532013000', city: 'Schwäbisch Hall', phone: '0791 1' })
    expect(w.db.all('SELECT name, role, share, beneficial FROM clientContacts WHERE clientId = ? ORDER BY id', [a.id])).toEqual([{ name: 'Lea Nordwind', role: 'managing', share: 60, beneficial: 1 }, { name: 'Tom Nordwind', role: 'shareholder', share: 20, beneficial: 0 }])
    const papers = w.db.all<{ title: string; data: string }>("SELECT title, data FROM documents WHERE clientId = ? AND source = 'intake' ORDER BY id", [a.id])
    expect(papers.map((p) => [p.title, JSON.parse(p.data).confidential ?? false])).toEqual([['Aufnahmebogen', true], ['Ausweis', true], ['Gewerbeanmeldung', false]])
    await expect(w.call('clients.takeIntake', { id, clientId: a.id, fields: [], files: [], people: true })).rejects.toThrow('schon übernommen')
    // § 11 GwG: the data wait for the check, which a person decides.
    expect(await w.call('clients.intakeIdentity', { clientId: a.id })).toMatchObject({ person: 'Lea Nordwind', idKind: 'idcard', idNumber: 'L01X00T47', owners: 'Lea Nordwind (60 %)', pep: false })
    expect(w.db.value('SELECT COUNT(*) FROM amlChecks')).toBe(0)
  })
  test('the form and the sheet for the tax office are PDFs', async () => {
    const { id, token } = await invite()
    await visitor.call('clients.intakeSubmit', { token, form })
    for (const kind of ['form', 'registration']) {
      const r = await w.fetch(`clients/intakes/${id}/${kind}.pdf`)
      expect([r.status, (await r.text()).slice(0, 4)]).toEqual([200, '%PDF'])
    }
  })
  test('nobody else: no staff without the right, no client, nobody signed out', async () => {
    const { id, token } = await invite({ clientId: a.id })
    await visitor.call('clients.intakeSubmit', { token, form })
    for (const who of [anna, clerk]) {
      for (const [name, input] of [['intakes', {}], ['intake', { id }], ['inviteIntake', { name: 'Xaver' }], ['takeIntake', { id, clientId: a.id, fields: ['iban'], files: [], people: false }], ['revokeIntake', { id }], ['intakeIdentity', { clientId: a.id }]] as const) {
        await expect(who.call(`clients.${name}`, input)).rejects.toThrow('Recht')
      }
      expect((await who.fetch(`clients/intakes/${id}/form.pdf`)).status).toBe(403)
    }
    expect((await visitor.fetch(`clients/intakes/${id}/form.pdf`)).status).toBe(401)
    // Somebody who may write master data, but not at this client.
    const ben = await person(w, { email: 'ben@test.example', kind: 'staff', role: 'staff', perms: { stammdaten: 'write' } })
    await expect(ben.call('clients.intake', { id })).rejects.toThrow('gibt es nicht')
    expect((await ben.call<{ id: number }[]>('clients.intakes', {})).map((r) => r.id)).not.toContain(id)
  })
})
