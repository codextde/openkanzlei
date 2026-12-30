import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { mailNotices } from '../../src/server/modules/portal/notices.ts'
import { askClient, notify, requestApproval, shareWithClient, withdrawApproval } from '../../src/server/modules/portal/service.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import type { Client } from '../../src/server/module.ts'
import type { Mail } from '../../src/server/mail.ts'
import { type Actor, pdf, person, upload } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
let w: World
let a: Client
let b: Client
let anna: Actor
let payroll: Actor
let bob: Actor
let mia: Actor

beforeAll(async () => {
  w = await world()
  a = testClient(w.db, { name: 'Alpha GmbH' })
  b = testClient(w.db, { name: 'Beta GmbH' })
  anna = await person(w, { email: 'anna@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read', belege: 'write', steuern: 'read', rewe: 'read' }, manage: true }] })
  payroll = await person(w, { email: 'lohn@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read', lohn: 'read' } }] })
  bob = await person(w, { email: 'bob@beta.example', clients: [{ clientId: b.id, perms: { stammdaten: 'read', belege: 'write' } }] })
  mia = await person(w, { email: 'mia@kanzlei.example', kind: 'staff', role: 'staff', perms: { stammdaten: 'write', belege: 'write' }, clients: [{ clientId: a.id, perms: { stammdaten: 'write', belege: 'write' } }] })
})
const titles = async (p: Actor) => (await p.call('portal.notices', { unread: true })).rows.map((n: { title: string }) => n.title)

describe('messages', () => {
  test('both sides write, with files and read state; other clients see nothing', async () => {
    const file = (await upload(anna, a.id, 'foto.png', 'bild')).ids[0]!
    const { id } = await anna.call('portal.startThread', { clientId: a.id, subject: 'Mietvertrag', area: 'belege', text: 'Hier das Foto.', documentIds: [file] })
    expect(await titles(mia)).toContain('Nachricht: Mietvertrag')
    expect((await mia.call('portal.inbox', { state: 'waiting' })).rows).toMatchObject([{ id, clientName: 'Alpha GmbH', unread: 1, lastText: 'Hier das Foto.' }])
    expect((await mia.fetch(`portal/${a.id}/files/${file}`)).status).toBe(200)
    await mia.call('portal.readThread', { clientId: a.id, id })
    expect(await titles(mia)).not.toContain('Nachricht: Mietvertrag')
    expect((await anna.call('portal.thread', { clientId: a.id, id })).readUpTo).toBeGreaterThan(0)
    await mia.call('portal.reply', { clientId: a.id, id, text: 'Danke.' })
    expect((await mia.call('portal.inbox', { state: 'waiting' })).rows).toEqual([])
    expect(await titles(anna)).toContain('Nachricht: Mietvertrag')

    await expect(bob.call('portal.thread', { clientId: a.id, id })).rejects.toThrow('Recht')
    await expect(bob.call('portal.thread', { clientId: b.id, id })).rejects.toThrow('gibt es nicht')
    await expect(bob.call('portal.reply', { clientId: b.id, id, text: 'x' })).rejects.toThrow('gibt es nicht')
    await expect(bob.call('portal.startThread', { clientId: b.id, subject: 'Fremd', text: 'x', documentIds: [file] })).rejects.toThrow('gibt es nicht')
    await expect(anna.call('portal.inbox')).rejects.toThrow('nur Ihre Kanzlei')
    // Same client, but no right in the area of the thread.
    await expect(payroll.call('portal.thread', { clientId: a.id, id })).rejects.toThrow('Recht')
    expect(await payroll.call('portal.threads', { clientId: a.id })).toEqual([])
  })

  test('internal notes and their files stay in the firm', async () => {
    const { id } = await anna.call('portal.startThread', { clientId: a.id, subject: 'Frage', text: 'Wie lange noch?' })
    const secret = (await upload(mia, a.id, 'intern.pdf', pdf)).ids[0]!
    await mia.call('portal.reply', { clientId: a.id, id, text: 'Mandant zahlt spät', internal: true, documentIds: [secret] })
    const seen = await anna.call('portal.thread', { clientId: a.id, id })
    expect(JSON.stringify(seen)).not.toContain('zahlt spät')
    expect(JSON.stringify(await anna.call('portal.threads', { clientId: a.id }))).not.toContain('zahlt spät')
    expect((await anna.fetch(`portal/${a.id}/files/${secret}`)).status).toBe(404)
    expect(w.db.value('SELECT internal FROM documents WHERE id = ?', [secret])).toBe(1)
    expect((await mia.call('portal.thread', { clientId: a.id, id })).messages).toHaveLength(2)
    await expect(anna.call('portal.reply', { clientId: a.id, id, text: 'x', internal: true })).rejects.toThrow('nur Ihre Kanzlei')
    await expect(anna.call('portal.setThread', { clientId: a.id, id, status: 'done' })).rejects.toThrow('nur Ihre Kanzlei')
  })
})

describe('requests and documents', () => {
  test('the firm sees in one list what it waits for, only of its own clients', async () => {
    const q = askClient(w.db, { clientId: a.id, kind: 'question', title: 'Wer war dabei?', due: '2026-05-01' })
    const other = askClient(w.db, { clientId: b.id, kind: 'document', title: 'Mietvertrag' })
    requestApproval(w.db, { clientId: a.id, title: 'Brief', ref: 'waiting:1', area: 'stammdaten' })
    const lines = await mia.call('portal.waiting')
    expect(lines.map((l: { title: string; kind: string; status: string }) => [l.title, l.kind, l.status])).toEqual([['Wer war dabei?', 'question', 'open'], ['Brief', 'approval', 'open']])
    expect((await w.call('portal.waiting')).map((l: { title: string }) => l.title)).toContain('Mietvertrag')
    await expect(anna.call('portal.waiting')).rejects.toThrow('nur Ihre Kanzlei')
    w.db.run("UPDATE portalRequests SET status = 'withdrawn' WHERE id IN (?, ?)", [q, other])
    withdrawApproval(w.db, 'waiting:1')
  })
  test('question answered with text, document with a file', async () => {
    const q = askClient(w.db, { clientId: a.id, kind: 'question', title: 'Wofür war die Zahlung an Müller?', ref: 'entry:1' })
    expect(askClient(w.db, { clientId: a.id, kind: 'question', title: 'Wofür war die Zahlung an Müller KG?', ref: 'entry:1' })).toBe(q)
    const d = askClient(w.db, { clientId: a.id, kind: 'document', title: 'Rechnung Müller' })
    const start = await anna.call('portal.start', { clientId: a.id })
    expect(start.questions).toMatchObject([{ id: q, title: 'Wofür war die Zahlung an Müller KG?' }])
    expect(start.documents).toMatchObject([{ id: `r${d}` }])
    await expect(anna.call('portal.answer', { clientId: a.id, id: q })).rejects.toThrow('Antwort')
    await anna.call('portal.answer', { clientId: a.id, id: q, answer: 'Werkzeug' })
    const file = (await upload(anna, a.id, 'mueller.pdf', pdf)).ids[0]!
    await anna.call('portal.answer', { clientId: a.id, id: d, documentIds: [file] })
    expect((await w.call('portal.requests', { clientId: a.id })).rows.map((r: { status: string }) => r.status)).toEqual(['answered', 'answered'])
    await expect(bob.call('portal.answer', { clientId: b.id, id: q, answer: 'x' })).rejects.toThrow('gibt es nicht')
    await expect(anna.call('portal.setRequest', { clientId: a.id, id: q, status: 'done' })).rejects.toThrow('nur Ihre Kanzlei')
  })

  test('lists of the post book are ticked off by the client', async () => {
    const request = w.db.insert('documentRequests', { clientId: a.id, title: 'Steuer 2025', due: '2027-01-15', sentAt: '2026-12-01', createdAt: '2026-12-01' })
    const item = w.db.insert('requestItems', { requestId: request, position: 0, title: 'Spendenquittung' })
    const file = (await upload(anna, a.id, 'spende.pdf', pdf)).ids[0]!
    await expect(bob.call('portal.deliverItem', { clientId: b.id, id: item, documentIds: [file] })).rejects.toThrow('nicht mehr gebraucht')
    await anna.call('portal.deliverItem', { clientId: a.id, id: item, documentIds: [file] })
    expect(w.db.value<string>('SELECT status FROM documentRequests WHERE id = ?', [request])).toBe('complete')
  })

  test('shared documents: area rights, seen by the other side, taking back', async () => {
    const documentId = saveDocument(w.db, { clientId: a.id, name: 'Lohnjournal.pdf', mime: 'application/pdf', bytes: new TextEncoder().encode(`${pdf}lohn`), kind: 'payroll' })
    shareWithClient(w.db, { clientId: a.id, documentId })
    expect((await payroll.call('portal.shares', { clientId: a.id })).rows).toMatchObject([{ documentId, folder: 'Lohn', side: 'firm', seenAt: null }])
    expect((await anna.call('portal.shares', { clientId: a.id })).rows.some((r: { documentId: number }) => r.documentId === documentId)).toBe(false)
    expect((await anna.fetch(`portal/${a.id}/files/${documentId}`)).status).toBe(404)
    expect((await payroll.fetch(`portal/${a.id}/files/${documentId}`)).status).toBe(200)
    expect((await payroll.call('portal.shares', { clientId: a.id })).rows[0].seenAt).not.toBeNull()
    expect(await titles(anna)).not.toContain('Neues Dokument: Lohnjournal.pdf')

    expect((await upload(payroll, a.id, 'x.txt', 'x', { folder: 'Steuern' })).status).toBe(403)
    const own = await upload(anna, a.id, 'bescheid.pdf', pdf, { folder: 'Steuern' })
    const share = (await anna.call('portal.shares', { clientId: a.id })).rows.find((r: { documentId: number }) => r.documentId === own.ids[0])
    expect(share).toMatchObject({ side: 'client', folder: 'Steuern' })
    await anna.call('portal.unshare', { clientId: a.id, id: share.id })
    await expect(anna.call('portal.shareable', { clientId: a.id })).rejects.toThrow('nur Ihre Kanzlei')
  })

  test('an unshared document of the archive is out of reach by its number', async () => {
    const documentId = saveDocument(w.db, { clientId: a.id, name: 'Vermerk.pdf', mime: 'application/pdf', bytes: new TextEncoder().encode(`${pdf}vermerk`) })
    expect((await anna.fetch(`portal/${a.id}/files/${documentId}`)).status).toBe(404)
  })
})

describe('notices', () => {
  test('mails say that there is news, never what', async () => {
    setSetting(w.db, 'mail', { host: 'mail.example', port: 465, user: 'x', password: 'x', from: 'kanzlei@kanzlei.example' })
    setSetting(w.db, 'url', 'https://portal.kanzlei.example')
    w.db.run("UPDATE notices SET createdAt = '2026-01-01T00:00:00Z'")
    await payroll.call('system.saveAccount', { mailNotices: 'never' })
    await anna.call('system.saveAccount', { mailLanguage: 'en' })
    const sent: Mail[] = []
    const send = async (_db: unknown, mail: Mail) => void sent.push(mail)
    await mailNotices(w.db, send)
    const texts = sent.map((m) => `${m.subject} ${m.text}`).join('\n')
    expect(sent.map((m) => m.to)).toContain('anna@alpha.example')
    expect(sent.map((m) => m.to)).not.toContain('lohn@alpha.example')
    expect(sent.find((m) => m.to.startsWith('anna'))!.text).toContain('Dear')
    for (const { title } of w.db.all<{ title: string }>('SELECT title FROM notices')) expect(texts).not.toContain(title)
    expect(texts).not.toContain('Alpha')
    sent.length = 0
    await mailNotices(w.db, send)
    expect(sent).toEqual([])
  })

  test('notify reaches the right side once', async () => {
    notify(w.db, { clientId: a.id, title: 'Nur Mandant', to: 'client' })
    notify(w.db, { clientId: a.id, title: 'Nur Mandant', to: 'client' })
    notify(w.db, { clientId: a.id, title: 'Nur Kanzlei', to: 'firm' })
    expect((await titles(anna)).filter((t: string) => t.startsWith('Nur'))).toEqual(['Nur Mandant'])
    expect((await titles(mia)).filter((t: string) => t.startsWith('Nur'))).toEqual(['Nur Kanzlei'])
    expect((await titles(bob)).filter((t: string) => t.startsWith('Nur'))).toEqual([])
    const [row] = (await anna.call('portal.notices', { unread: true })).rows
    expect(await bob.call('portal.readNotices', { id: row.id })).toBe(0)
    expect(await anna.call('portal.readNotices', { id: row.id })).toBe(1)
  })
})

describe('the client manages access', () => {
  test('never more than the own rights, never themselves, never other clients', async () => {
    const colleague = await person(w, { email: 'tom@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read', belege: 'read' } }] })
    const save = (extra: object) => anna.call('portal.savePerson', { clientId: a.id, userId: colleague.id, perms: { stammdaten: 'read', belege: 'write' }, approve: false, ...extra })
    await save({})
    await expect(save({ perms: { lohn: 'read' } })).rejects.toThrow('Mehr Rechte')
    await expect(save({ perms: { belege: 'commit' } })).rejects.toThrow('Mehr Rechte')
    await expect(save({ userId: anna.id })).rejects.toThrow('gibt es hier nicht')
    await expect(save({ userId: mia.id })).rejects.toThrow('gibt es hier nicht')
    await expect(save({ userId: payroll.id })).rejects.toThrow('nur Ihre Kanzlei')
    await expect(save({ clientId: b.id })).rejects.toThrow('Recht')
    await expect(colleague.call('portal.savePerson', { clientId: a.id, userId: payroll.id, perms: {}, approve: false })).rejects.toThrow('andere Person')
    expect((await colleague.call('portal.people', { clientId: a.id })).rows).toEqual([])
    await anna.call('portal.removePerson', { clientId: a.id, userId: colleague.id })
    await expect(colleague.call('portal.start', { clientId: a.id })).rejects.toThrow('Recht')
  })
})
