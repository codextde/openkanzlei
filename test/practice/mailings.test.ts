import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addDays, today } from '../../src/core/dates.ts'
import { type Candidate, emptyFilter, mailingText, recipientsOf } from '../../src/core/practice/mailing.ts'
import type { Mail } from '../../src/server/mail.ts'
import type { Client } from '../../src/server/module.ts'
import { sendWaiting } from '../../src/server/modules/practice/mailings.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
const one = (o: Partial<Candidate>): Candidate => ({ clientId: 1, contactId: 1, name: 'Eva', client: 'Alpha', email: 'eva@alpha.example', consent: true, consentAt: null, greeting: 'Guten Tag', ...o })

describe('who may get it', () => {
  const list = [one({}), one({ clientId: 2, email: 'EVA@alpha.example ' }), one({ clientId: 3, email: 'max@beta.example', consent: false }), one({ clientId: 4, email: null }), one({ clientId: 5, email: 'kein at' }), one({ clientId: 6, email: 'x@y.example' })]
  test('§ 7 Abs. 2 Nr. 2 UWG: news only with consent, one mail per address', () => {
    const { to, out } = recipientsOf(list, 'news', [6])
    expect(to.map((r) => r.email)).toEqual(['eva@alpha.example'])
    expect(out.map((r) => [r.clientId, r.reason])).toEqual([[2, 'Adresse schon dabei'], [3, 'Keine Einwilligung'], [4, 'Keine E-Mail-Adresse'], [5, 'E-Mail-Adresse stimmt nicht'], [6, 'Von Hand herausgenommen']])
  })
  test('a word about the mandate needs no consent', () => expect(recipientsOf(list, 'mandate', []).to.map((r) => r.clientId)).toEqual([1, 3, 6]))
  test('news say how to stop them', () => {
    const s = { name: 'Kanzlei', address: 'Weg 1', unsubscribe: 'https://kanzlei.example/x' }
    expect(mailingText('{{anrede}},\n\nHallo', 'news', { anrede: 'Guten Tag Eva' }, s)).toContain('Abmelden: https://kanzlei.example/x')
    expect(mailingText('Hallo', 'news', {}, { ...s, unsubscribe: null })).toContain('genügt eine kurze Antwort')
    expect(mailingText('Hallo', 'mandate', {}, s)).toBe('Hallo\n\nKanzlei\nWeg 1')
  })
})

let w: World
let a: Client
let b: Client
let clerk: Actor
let eva: number
const contact = (clientId: number, extra: object) => w.call('practice.saveContact', { clientId, role: 'contact', name: 'Eva Alt', email: 'eva@alpha.example', mailing: true, ...extra })
beforeAll(async () => {
  w = await world()
  a = testClient(w.db, { name: 'Alpha GmbH', email: 'info@alpha.example', contact: 'Eva Alt' })
  b = testClient(w.db, { name: 'Beta OHG', legalForm: 'ohg', email: 'info@beta.example' })
  setSetting(w.db, 'url', 'https://kanzlei.example')
  clerk = await person(w, { kind: 'staff', role: 'staff', allClients: false, name: 'Mia Klein', email: 'mia@test.example', perms: { kanzlei: 'write' } })
})

describe('mailings', () => {
  const draft = { purpose: 'news', subject: 'Einladung', body: '{{anrede}},\n\nwir laden {{mandant}} ein.', filter: emptyFilter }
  test('the consent is kept with its day, and its end too', async () => {
    eva = (await contact(a.id, { mailingAt: '2026-02-03', mailingHow: 'form' })).id
    const get = () => w.db.one<object>('SELECT mailing, mailingAt, mailingHow, mailingOff FROM clientContacts WHERE id = ?', [eva])
    await contact(a.id, { id: eva, phone: '123' })
    expect(get()).toEqual({ mailing: 1, mailingAt: '2026-02-03', mailingHow: 'form', mailingOff: null })
    await contact(a.id, { id: eva, mailing: false })
    expect(get()).toEqual({ mailing: 0, mailingAt: '2026-02-03', mailingHow: 'form', mailingOff: today() })
    await contact(a.id, { id: eva, mailingAt: '2026-05-01' })
    expect(get()).toEqual({ mailing: 1, mailingAt: '2026-05-01', mailingHow: 'form', mailingOff: null })
  })
  test('the filter and the preview', async () => {
    const all = await w.call('practice.previewMailing', draft)
    expect(all.to.map((r: Candidate) => r.name)).toEqual(['Eva Alt'])
    expect(all.out).toMatchObject([{ clientId: b.id, reason: 'Keine Einwilligung' }])
    expect(all.text).toContain('Guten Tag Eva Alt,\n\nwir laden Alpha GmbH ein.')
    expect((await w.call('practice.previewMailing', { ...draft, purpose: 'mandate', filter: { ...emptyFilter, legalForms: ['ohg'] } })).to.map((r: Candidate) => r.email)).toEqual(['info@beta.example'])
    expect((await w.call('practice.previewMailing', { ...draft, purpose: 'mandate', filter: { ...emptyFilter, kinds: ['payroll'] } })).to).toEqual([])
    await expect(w.call('practice.saveMailing', { ...draft, body: 'Hallo {{steuernummer}}, wie geht es' })).rejects.toThrow('steuernummer')
    expect((await clerk.call('practice.previewMailing', draft)).to).toEqual([])
  })
  test('sent once, with a log; the link ends it', async () => {
    const { id } = await w.call('practice.saveMailing', draft)
    await expect(w.call('practice.sendMailing', { id, expected: 1 })).rejects.toThrow('Postausgang')
    setSetting(w.db, 'mail', { host: 'x', port: 465, user: 'x', password: 'x', from: 'kanzlei@test.example' })
    await expect(w.call('practice.sendMailing', { id, expected: 2 })).rejects.toThrow('1 Empfänger')
    await expect(clerk.call('practice.sendMailing', { id, expected: 1 })).rejects.toThrow('Recht')
    await w.call('practice.sendMailing', { id, expected: 1 })
    const mails: Mail[] = []
    const send = async (_: unknown, mail: Mail) => void mails.push(mail)
    expect(await sendWaiting(w.db, send)).toBe(1)
    expect(await sendWaiting(w.db, send)).toBe(0)
    expect(mails.map((m) => m.to)).toEqual(['eva@alpha.example'])
    const m = await w.call('practice.mailing', { id })
    expect(m.status).toBe('sent')
    expect(m.log.map((r: { state: string; reason: string | null }) => [r.state, r.reason])).toEqual([['sent', null], ['skipped', 'Keine Einwilligung']])
    expect(JSON.stringify(m.log)).not.toContain('token')
    await expect(w.call('practice.removeMailing', { id })).rejects.toThrow('erhalten')
    expect((await w.call('practice.clientHistory', { clientId: a.id }))[0]).toMatchObject({ source: 'mailing', title: 'Einladung' })

    const link = /Abmelden: https:\/\/kanzlei\.example\/api\/(\S+)/.exec(mails[0]!.text)![1]!
    // Looking at the page changes nothing.
    expect(await (await w.fetch(link)).text()).toContain('eva@alpha.example')
    expect(w.db.value<number>('SELECT mailing FROM clientContacts WHERE id = ?', [eva])).toBe(1)
    expect((await w.fetch(link, { method: 'POST' })).status).toBe(200)
    expect(w.db.one<object>('SELECT mailing, mailingOff FROM clientContacts WHERE id = ?', [eva])).toEqual({ mailing: 0, mailingOff: today() })
    expect((await w.fetch('practice/abmelden/falsch', { method: 'POST' })).status).toBe(404)
  })
  test('who leaves while it is on its way gets nothing; a dead server stops after three', async () => {
    await contact(a.id, { id: eva })
    const { id } = await w.call('practice.saveMailing', draft)
    await w.call('practice.sendMailing', { id, expected: 1 })
    await contact(a.id, { id: eva, mailing: false })
    expect(await sendWaiting(w.db, async () => { throw new Error('nie') })).toBe(0)
    expect((await w.call('practice.mailing', { id })).log[0]).toMatchObject({ state: 'skipped', reason: 'Zwischenzeitlich abgemeldet' })
    for (let n = 0; n < 4; n++) testClient(w.db, { name: `Gamma ${n}`, email: `g${n}@gamma.example` })
    const second = (await w.call('practice.saveMailing', { ...draft, purpose: 'mandate' })).id
    await w.call('practice.sendMailing', { id: second, expected: 6 })
    let tries = 0
    await sendWaiting(w.db, async () => { tries++; throw new Error('Der Mailserver antwortet nicht.') })
    expect(tries).toBe(3)
    expect((await w.call('practice.mailings')).find((m: { id: number }) => m.id === second)).toMatchObject({ status: 'sending', failed: 3, waiting: 3 })
    expect(await w.call('practice.retryMailing', { id: second })).toBe(3)
    expect(await sendWaiting(w.db, async () => {})).toBe(6)
  })
})

describe('notes', () => {
  const note = (extra: object = {}) => ({ clientId: a.id, date: today(), kind: 'call', person: 'Eva Alt', subject: 'Leasing für den Transporter', text: 'Will zwei Angebote vergleichen.', ...extra })
  test('a follow-up becomes a task', async () => {
    const due = addDays(today(), 7)
    await expect(w.call('practice.saveNote', note({ date: addDays(today(), 1) }))).rejects.toThrow('Zukunft')
    const { id } = await w.call('practice.saveNote', note({ followUp: { due, userId: null } }))
    const [row] = await w.call('practice.notes', { open: true })
    expect(row).toMatchObject({ id, clientName: 'Alpha GmbH', followUp: due, followDone: 0 })
    expect(w.db.value<string>('SELECT title FROM firmTasks WHERE id = ?', [row.taskId])).toBe('Nachfassen: Leasing für den Transporter')
    await w.call('practice.saveNote', note({ id, followUp: { due: addDays(due, 1), userId: null } }))
    expect(w.db.value<string>('SELECT due FROM firmTasks WHERE id = ?', [row.taskId])).toBe(addDays(due, 1))
    w.db.update('firmTasks', row.taskId, { status: 'done' })
    expect(await w.call('practice.notes', { open: true })).toEqual([])
  })
  test('only the author or the management changes it, and only who sees the client reads it', async () => {
    const colleague = await person(w, { kind: 'staff', role: 'staff', allClients: true, name: 'Ali', email: 'ali@test.example', perms: { kanzlei: 'write' } })
    const [row] = await w.call('practice.notes', { clientId: a.id })
    await expect(colleague.call('practice.saveNote', note({ id: row.id }))).rejects.toThrow('geschrieben')
    await expect(colleague.call('practice.removeNote', { id: row.id })).rejects.toThrow('geschrieben')
    expect(await clerk.call('practice.notes')).toEqual([])
    await expect(clerk.call('practice.notes', { clientId: a.id })).rejects.toThrow('Recht')
    expect(await w.call('practice.removeNote', { id: row.id })).toBe(true)
  })
})
