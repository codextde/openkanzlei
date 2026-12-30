import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { approvalFor, onApprovalAnswered, requestApproval } from '../../src/server/modules/portal/service.ts'
import type { Client } from '../../src/server/module.ts'
import { type Actor, pdf, person, upload } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

const heard: string[] = []
onApprovalAnswered((_db, a) => void heard.push(`${a.ref} ${a.status} ${a.answeredBy}`))

setDefaultTimeout(60_000)
let w: World
let a: Client
let b: Client
let anna: Actor
let ben: Actor
let clerk: Actor
let other: Actor
const all = { stammdaten: 'read', belege: 'write', steuern: 'read', abschluss: 'read' }

beforeAll(async () => {
  w = await world()
  a = testClient(w.db, { name: 'Alpha GmbH' })
  b = testClient(w.db, { name: 'Beta GmbH' })
  anna = await person(w, { email: 'anna@alpha.example', clients: [{ clientId: a.id, perms: all }] })
  ben = await person(w, { email: 'ben@alpha.example', clients: [{ clientId: a.id, perms: all }] })
  clerk = await person(w, { email: 'clerk@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read', belege: 'write' }, approve: false }] })
  other = await person(w, { email: 'bob@beta.example', clients: [{ clientId: b.id, perms: all }] })
})

const request = (ref: string, extra: object = {}) => {
  const documentId = saveDocument(w.db, { clientId: a.id, name: 'Steuererklärung.pdf', mime: 'application/pdf', bytes: new TextEncoder().encode(pdf + ref), kind: 'tax' })
  return { id: requestApproval(w.db, { clientId: a.id, title: 'Umsatzsteuererklärung 2025', message: 'Bitte prüfen.', ref, documentId, ...extra }), documentId }
}

describe('Freizeichnung', () => {
  test('release with the password, listener inside the transaction, proof as PDF', async () => {
    const { id, documentId } = request('filing:1')
    expect(approvalFor(w.db, 'filing:1')).toMatchObject({ status: 'open', answeredBy: null })
    expect((await anna.fetch(`portal/${a.id}/files/${documentId}`)).status).toBe(200)
    await expect(anna.call('portal.answerApproval', { clientId: a.id, id, decision: 'approved', password: 'falsch-falsch' })).rejects.toThrow('Passwort')
    expect(await anna.call('portal.answerApproval', { clientId: a.id, id, decision: 'approved', password: 'sehr-geheim-1', comment: 'In Ordnung' })).toEqual({ final: true })
    expect(approvalFor(w.db, 'filing:1')).toMatchObject({ status: 'approved', answeredBy: 'anna', comment: 'In Ordnung' })
    expect(heard).toContain('filing:1 approved anna')
    const row = await anna.call('portal.approval', { clientId: a.id, id })
    const proof = await anna.fetch(`portal/${a.id}/files/${row.proofId}`)
    expect(proof.headers.get('content-type')).toBe('application/pdf')
    expect(new TextDecoder('latin1').decode(await proof.arrayBuffer()).startsWith('%PDF-')).toBe(true)
    await expect(ben.call('portal.answerApproval', { clientId: a.id, id, decision: 'rejected', comment: 'zu spät', password: 'sehr-geheim-1' })).rejects.toThrow('schon entschieden')
  })

  test('rejecting needs a reason', async () => {
    const { id } = request('filing:2')
    await expect(anna.call('portal.answerApproval', { clientId: a.id, id, decision: 'rejected', password: 'sehr-geheim-1' })).rejects.toThrow('was nicht stimmt')
    await anna.call('portal.answerApproval', { clientId: a.id, id, decision: 'rejected', password: 'sehr-geheim-1', comment: 'Fahrtkosten fehlen' })
    expect(approvalFor(w.db, 'filing:2')).toMatchObject({ status: 'rejected', comment: 'Fahrtkosten fehlen' })
  })

  test('a password typed into the remark is refused and stored nowhere', async () => {
    const { id } = request('filing:remark')
    const answer = (comment: string, decision = 'approved') => anna.call('portal.answerApproval', { clientId: a.id, id, decision, password: 'sehr-geheim-1', comment })
    for (const comment of ['sehr-geheim-1', ' sehr-geheim-1 ', 'In Ordnung sehr-geheim-1']) await expect(answer(comment)).rejects.toThrow('Hier steht Ihr Passwort')
    await expect(answer('sehr-geheim-1', 'rejected')).rejects.toThrow('Hier steht Ihr Passwort')
    // Typed only into the remark, the password field stayed empty.
    await expect(anna.call('portal.answerApproval', { clientId: a.id, id, decision: 'approved', comment: 'sehr-geheim-1' })).rejects.toThrow('Hier steht Ihr Passwort')
    expect(approvalFor(w.db, 'filing:remark')).toMatchObject({ status: 'open', comment: null })
    expect(JSON.stringify([w.db.all('SELECT * FROM approvalAnswers'), w.db.all('SELECT * FROM auditLog')])).not.toContain('sehr-geheim')
    // A slip in the password field is not mistaken for the password in the remark.
    await expect(anna.call('portal.answerApproval', { clientId: a.id, id, decision: 'approved', password: 'o', comment: 'In Ordnung' })).rejects.toThrow('Das Passwort stimmt nicht')
    expect(await answer('Geheimhaltung beachten')).toEqual({ final: true })
  })

  test('a new request replaces the open one', async () => {
    const first = request('filing:3').id
    const second = request('filing:3').id
    await expect(anna.call('portal.answerApproval', { clientId: a.id, id: first, decision: 'approved', password: 'sehr-geheim-1' })).rejects.toThrow('zurückgezogen')
    await anna.call('portal.answerApproval', { clientId: a.id, id: second, decision: 'approved', password: 'sehr-geheim-1' })
    expect(approvalFor(w.db, 'filing:3')!.id).toBe(second)
  })

  test('two people when the client wants it', async () => {
    const { id } = request('accounts:1:2025', { needed: 2 })
    expect(await anna.call('portal.answerApproval', { clientId: a.id, id, decision: 'approved', password: 'sehr-geheim-1' })).toEqual({ final: false })
    await expect(anna.call('portal.answerApproval', { clientId: a.id, id, decision: 'approved', password: 'sehr-geheim-1' })).rejects.toThrow('zweite Person')
    expect(approvalFor(w.db, 'accounts:1:2025')!.status).toBe('open')
    await ben.call('portal.answerApproval', { clientId: a.id, id, decision: 'approved', password: 'sehr-geheim-1' })
    expect(approvalFor(w.db, 'accounts:1:2025')!.status).toBe('approved')
  })

  test('nobody answers without the right: other client, no release right, no area, the firm', async () => {
    const { id, documentId } = request('filing:4')
    const answer = { id, decision: 'approved', password: 'sehr-geheim-1' }
    await expect(other.call('portal.answerApproval', { clientId: a.id, ...answer })).rejects.toThrow('Recht')
    await expect(other.call('portal.answerApproval', { clientId: b.id, ...answer })).rejects.toThrow('gibt es nicht')
    await expect(clerk.call('portal.answerApproval', { clientId: a.id, ...answer })).rejects.toThrow('Recht')
    await expect(w.call('portal.answerApproval', { clientId: a.id, ...answer })).rejects.toThrow('nur der Mandant')
    expect((await other.fetch(`portal/${a.id}/files/${documentId}`)).status).toBe(403)
    expect((await other.fetch(`portal/${b.id}/files/${documentId}`)).status).toBe(404)
    expect((await clerk.fetch(`portal/${a.id}/files/${documentId}`)).status).toBe(404)
    expect((await clerk.call('portal.approvals', { clientId: a.id })).length).toBe(0)
  })

  test('a signature on paper is entered by the firm only', async () => {
    const { id } = request('filing:5')
    const input = { clientId: a.id, id, name: 'Anna Alpha', date: '2026-12-01', decision: 'approved' }
    await expect(anna.call('portal.recordPaper', input)).rejects.toThrow('Recht')
    await w.call('portal.recordPaper', input)
    expect(approvalFor(w.db, 'filing:5')).toMatchObject({ status: 'approved', answeredBy: 'Anna Alpha' })
  })

  test('changing the evidence is refused, and found when the triggers are gone', async () => {
    expect(await w.call('portal.verifyApprovals', { clientId: a.id })).toMatchObject({ brokenAt: null, checked: 7 })
    expect(() => w.db.run("UPDATE approvalAnswers SET name = 'Eva'")).toThrow('festgeschrieben')
    expect(() => w.db.run("UPDATE approvals SET title = 'x'")).toThrow('ändert sich nicht')
    expect(() => w.db.run("UPDATE approvals SET status = 'open' WHERE status = 'approved'")).toThrow('schon entschieden')
    w.db.raw.run('DROP TRIGGER approvalAnswersNoUpdate')
    w.db.run("UPDATE approvalAnswers SET decision = 'approved' WHERE decision = 'rejected'")
    expect((await w.call('portal.verifyApprovals', { clientId: a.id })).brokenAt).not.toBeNull()
  })

  test('a wrong password is not tried forever', async () => {
    const { id } = request('filing:6')
    const wrong = () => ben.call('portal.answerApproval', { clientId: a.id, id, decision: 'approved', password: 'falsch-falsch' })
    for (let n = 0; n < 8; n++) await expect(wrong()).rejects.toThrow('Passwort stimmt nicht')
    await expect(wrong()).rejects.toThrow('Zu viele Versuche')
  })

  test('askApproval takes only PDFs, and uploads refuse programs', async () => {
    expect(await upload(anna, a.id, 'rechnung.exe', 'MZ')).toMatchObject({ status: 400 })
    expect(await upload(anna, a.id, 'falsch.pdf', '<html>')).toMatchObject({ status: 400 })
    await expect(anna.call('portal.askApproval', { clientId: a.id, title: 'Test', documentId: null, area: 'steuern', due: null })).rejects.toThrow('Recht')
  })
})
