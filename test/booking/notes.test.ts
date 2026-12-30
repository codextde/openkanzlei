import { beforeAll, expect, test } from 'bun:test'
import { post, updateEntry } from '../../src/server/modules/ledger/service.ts'
import { rewriteText } from '../../src/server/modules/system/importRows.ts'
import { texts } from '../../src/server/modules/system/importRules.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const line = { date: '2026-03-15', amount: 11900, side: 'H', account: '1200', contra: '4650', taxKey: '9', text: 'Restaurant Krone' } as const

async function person(clientId: number, perms: Record<string, string>, email = `p${Math.random()}@test.example`) {
  const { invite } = await w.call('system.saveUser', { email, name: 'Eva Kundin', kind: 'client', role: 'client', clients: [{ clientId, perms }] })
  const accepted = await w.fetch('system.acceptInvite', { method: 'POST', headers: { cookie: '', 'content-type': 'application/json' }, body: JSON.stringify({ token: invite, password: 'noch-geheimer-2' }) })
  const cookie = accepted.headers.get('set-cookie')!.split(';')[0]!
  return async (name: string, input: object) => {
    const response = await w.fetch(name, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ clientId, ...input }) })
    return { status: response.status, body: (await response.json()) as any }
  }
}

test('a question on a posting reaches the client, the answer comes back to the posting', async () => {
  const c = testClient(w.db)
  const [id] = post(w.db, c.id, [line])
  const eva = await person(c.id, { stammdaten: 'read', belege: 'write' })
  await w.call('booking.askAboutEntry', { clientId: c.id, entryId: id, text: 'Wer war beim Essen dabei?', due: '2026-04-01' })
  const [request] = (await eva('portal.requests', {})).body.rows
  expect(request).toMatchObject({ kind: 'question', title: 'Wer war beim Essen dabei?', text: 'Es geht um die Buchung vom 15.03.2026 über 119,00 €: Restaurant Krone.', due: '2026-04-01', status: 'open' })
  // Asking again while the first question waits is a second question, not a new text for the first.
  await w.call('booking.askAboutEntry', { clientId: c.id, entryId: id, text: 'War es ein Geschäftsessen?' })
  expect((await eva('portal.answer', { id: request.id, answer: 'Herr Krämer vom Büro Lenz' })).status).toBe(200)

  const seen = await w.call('booking.entryNotes', { clientId: c.id, entryId: id })
  expect(seen.questions.map((q: any) => [q.text, q.status, q.answer, q.answeredBy])).toEqual([['Wer war beim Essen dabei?', 'answered', 'Herr Krämer vom Büro Lenz', 'Eva Kundin'], ['War es ein Geschäftsessen?', 'open', null, null]])
  const open = await w.call('booking.openNotes', { clientId: c.id })
  expect(open.map((o: any) => [o.kind, o.state, o.text, o.entry.id])).toEqual([['question', 'answered', 'Wer war beim Essen dabei?', id], ['question', 'open', 'War es ein Geschäftsessen?', id]])
  await w.call('booking.settleQuestion', { clientId: c.id, id: request.id })
  expect((await w.call('booking.openNotes', { clientId: c.id })).length).toBe(1)
  // Asking back opens the same question again, with the reason.
  await w.call('booking.settleQuestion', { clientId: c.id, id: request.id, again: 'Bitte auch die Firma nennen.' })
  expect((await eva('portal.requests', {})).body.rows.find((r: any) => r.id === request.id)).toMatchObject({ status: 'open', text: 'Bitte auch die Firma nennen.' })
})

test('notes and to-dos stay inside the firm', async () => {
  const c = testClient(w.db)
  const [id] = post(w.db, c.id, [line])
  await w.call('booking.addNote', { clientId: c.id, entryId: id, text: 'Laut Telefonat privat veranlasst', todo: false })
  await w.call('booking.addNote', { clientId: c.id, entryId: id, text: 'Auf Privat umbuchen', todo: true })
  const { notes } = await w.call('booking.entryNotes', { clientId: c.id, entryId: id })
  expect(notes.map((n: any) => [n.text, n.todo, n.doneAt, n.by])).toEqual([['Laut Telefonat privat veranlasst', false, null, 'Test Admin'], ['Auf Privat umbuchen', true, null, 'Test Admin']])
  expect((await w.call('booking.openNotes', { clientId: c.id })).map((o: any) => [o.kind, o.text])).toEqual([['todo', 'Auf Privat umbuchen']])
  await w.call('booking.finishNote', { clientId: c.id, id: notes[1].id, done: true })
  expect(await w.call('booking.openNotes', { clientId: c.id })).toEqual([])

  const eva = await person(c.id, { rewe: 'commit', stammdaten: 'read', belege: 'write' })
  expect((await eva('booking.entryNotes', { entryId: id })).body).toEqual({ notes: [], questions: [] })
  expect((await eva('booking.openNotes', {})).status).toBe(403)
  expect((await eva('booking.addNote', { entryId: id, text: 'Hallo', todo: false })).status).toBe(403)
  expect((await eva('booking.askAboutEntry', { entryId: id, text: 'Hallo?' })).status).toBe(403)
  const { rows } = (await eva('booking.journal', { fiscalYearId: w.db.value('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id]) })).body
  expect(rows[0].marks).toEqual({ notes: 0, question: null })
})

test('notes belong to one client, survive a change of the entry and go with it', async () => {
  const [a, b] = [testClient(w.db), testClient(w.db)]
  const [id] = post(w.db, a.id, [line])
  await w.call('booking.addNote', { clientId: a.id, entryId: id, text: 'Prüfen', todo: true })
  await w.call('booking.askAboutEntry', { clientId: a.id, entryId: id, text: 'Was ist das?' })
  const { notes, questions } = await w.call('booking.entryNotes', { clientId: a.id, entryId: id })
  for (const [name, input] of [['entryNotes', { entryId: id }], ['addNote', { entryId: id, text: 'x', todo: false }], ['finishNote', { id: notes[0].id, done: true }], ['removeNote', { id: notes[0].id }], ['settleQuestion', { id: questions[0].id }]] as const) {
    expect(w.call(`booking.${name}`, { clientId: b.id, ...input })).rejects.toThrow('gibt es nicht')
  }
  updateEntry(w.db, a.id, id!, { ...line, amount: 5950 })
  expect((await w.call('booking.openNotes', { clientId: a.id })).length).toBe(2)
  await w.call('ledger.remove', { clientId: a.id, id })
  expect(await w.call('booking.openNotes', { clientId: a.id })).toEqual([])
  expect(w.db.value<string>('SELECT status FROM portalRequests WHERE id = ?', [questions[0].id])).toBe('withdrawn')
})

test('a question stays with its posting when the client moves to another installation', () => {
  expect(rewriteText(texts['portalRequests.ref']!, 'posting:7:2', (table, id) => (table === 'entries' ? id + 100 : null))).toBe('posting:107:2')
})
