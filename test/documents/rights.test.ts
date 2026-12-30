import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { readWaiting } from '../../src/server/modules/documents/reader.ts'
import { testClient, type World, world } from '../helpers.ts'
import { send } from './paper.ts'
import { person } from './person.ts'

let w: World
let mine: Client
let theirs: Client
let theirDoc: number
const text = (content: string) => new TextEncoder().encode(content)

beforeAll(async () => {
  w = await world()
  mine = testClient(w.db)
  theirs = testClient(w.db)
  theirDoc = saveDocument(w.db, { clientId: theirs.id, name: 'fremd.txt', mime: 'text/plain', bytes: text('fremd'), kind: 'invoice_in' })
})

test('an id of another client is refused everywhere', async () => {
  const i = { clientId: mine.id, id: theirDoc }
  for (const [name, input] of Object.entries({
    get: i, text: i, history: i, einvoice: i, propose: i, save: { ...i, number: 'X' }, vote: { ...i, yes: true }, withdrawApproval: i, write: { ...i, text: 'Hallo' }, closeQuestion: i, link: { ...i, entryId: 1 }, pay: { ...i, iban: 'DE02120300000000202051', amount: 1, date: '2099-01-01' },
    remove: { clientId: mine.id, ids: [theirDoc], reason: 'x' }, restore: { clientId: mine.id, ids: [theirDoc] }, setHold: { clientId: mine.id, ids: [theirDoc], reason: 'Streit' }, setLimit: { clientId: mine.id, ids: [theirDoc], people: [1], groups: [] }, checkOut: i, checkIn: i, finalise: { clientId: mine.id, ids: [theirDoc] }, indexDocument: { ...i, typeId: null, values: {} }, linkEngagement: { clientId: mine.id, ids: [theirDoc], engagementId: null }, flowsFor: i, cancelRun: i, share: { clientId: mine.id, ids: [theirDoc] }, file: { clientId: mine.id, ids: [theirDoc] }, sort: { clientId: mine.id, ids: [theirDoc], folder: 'x' }, reread: { clientId: mine.id, ids: [theirDoc] }, unbook: { clientId: mine.id, ids: [theirDoc] }, bookGreen: { clientId: mine.id, ids: [theirDoc] }, startApproval: { clientId: mine.id, ids: [theirDoc] },
  })) await expect(w.call(`documents.${name}`, input), name).rejects.toThrow('Diesen Beleg gibt es nicht.')
  for (const path of [`files/${mine.id}/${theirDoc}`, `documents/${mine.id}/${theirDoc}/xml`, `documents/${mine.id}/${theirDoc}/version/1`]) expect((await w.fetch(path)).status).toBe(404)
  expect((await w.fetch(`documents/${mine.id}/zip?ids=${theirDoc}`)).status).toBe(400)
})

describe('a user of the client', () => {
  let user: ReturnType<typeof person>
  beforeAll(() => {
    user = person(w, 'client', [[mine.id, { belege: 'write' }]])
  })
  const add = (kind: 'payroll' | 'assessment' | 'invoice_in' | 'letter', name: string, internal = 0) => {
    const id = saveDocument(w.db, { clientId: mine.id, name, mime: 'text/plain', bytes: text(name), kind })
    w.db.update('documents', id, { internal })
    return id
  }
  test('reaches nothing of another client', async () => {
    await expect(user.call('documents.list', { clientId: theirs.id })).rejects.toThrow('Dafür fehlt das Recht.')
    expect((await w.fetch(`files/${theirs.id}/${theirDoc}`, { headers: { cookie: user.cookie } })).status).toBe(403)
    expect((await send(w, theirs.id, [{ name: 'a.txt', bytes: text('a') }], {}, user.cookie)).status).toBe(403)
  })
  test('sees no payslips, assessments or internal papers', async () => {
    const hidden = [add('payroll', 'lohn.txt'), add('assessment', 'bescheid.txt'), add('invoice_in', 'intern.txt', 1), add('letter', 'entwurf.txt')]
    const open = add('invoice_in', 'offen.txt')
    const { rows } = await user.call('documents.list', { clientId: mine.id })
    expect(rows.map((r: any) => r.id)).toEqual([open])
    for (const id of hidden) {
      await expect(user.call('documents.get', { clientId: mine.id, id })).rejects.toThrow('gibt es nicht')
      expect((await w.fetch(`files/${mine.id}/${id}`, { headers: { cookie: user.cookie } })).status).toBe(404)
    }
  })
  test('sees a letter of the firm once it is shared', async () => {
    const id = add('letter', 'brief.txt')
    await w.call('documents.share', { clientId: mine.id, ids: [id] })
    expect((await user.call('documents.get', { clientId: mine.id, id })).name).toBe('brief.txt')
  })
  test('sends documents in, corrects only fresh ones of their own, and never books', async () => {
    const { body } = await send(w, mine.id, [{ name: 'neu.txt', bytes: text('Quittung vom Kiosk') }], { target: 'archive', internal: '1' }, user.cookie)
    const id = body.taken[0]!.id
    expect(w.db.one<any>('SELECT status, internal FROM documents WHERE id = ?', [id])).toEqual({ status: 'new', internal: 0 })
    await readWaiting(w.db)
    await user.call('documents.save', { clientId: mine.id, id, title: 'Kiosk' })
    w.db.update('documents', id, { status: 'checked' })
    await expect(user.call('documents.save', { clientId: mine.id, id, title: 'Anders' })).rejects.toThrow('bearbeitet schon Ihre Kanzlei')
    await expect(user.call('documents.remove', { clientId: mine.id, ids: [id], reason: 'x' })).rejects.toThrow('bearbeitet schon Ihre Kanzlei')
    for (const [name, input] of [['propose', { id }], ['file', { ids: [id] }], ['mailbox', {}], ['history', { id }], ['approvalSettings', {}]] as const) {
      if (name === 'approvalSettings') continue
      await expect(user.call(`documents.${name}`, { clientId: mine.id, ...input }), name).rejects.toThrow('Das kann nur Ihre Kanzlei.')
    }
    await expect(user.call('documents.bookGreen', { clientId: mine.id, ids: [id] })).rejects.toThrow('Dafür fehlt das Recht.')
  })
  test('answers questions, does not see notes', async () => {
    const id = add('invoice_in', 'frage.txt')
    const input = { clientId: mine.id, id }
    await w.call('documents.write', { ...input, text: 'Wofür war das?' })
    await w.call('documents.write', { ...input, text: 'Kommt mir komisch vor', note: true })
    expect((await user.call('documents.counts', { clientId: mine.id })).questions).toBe(1)
    await user.call('documents.write', { ...input, text: 'Für das Sommerfest.' })
    const { messages } = await user.call('documents.get', input)
    expect(messages.map((m: any) => [m.kind, m.text, m.open, m.side])).toEqual([['question', 'Wofür war das?', 0, 'firm'], ['answer', 'Für das Sommerfest.', 0, 'client']])
    expect((await w.call('documents.get', input)).messages).toHaveLength(3)
    expect(w.db.value<string>('SELECT title FROM notices WHERE userId = ? ORDER BY id DESC', [user.id])).toBe('Frage zu einem Beleg: frage.txt')
  })
})
