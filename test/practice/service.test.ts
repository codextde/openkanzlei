import { expect, test } from 'bun:test'
import { type DeadlineRow, finishDeadline, setDeadline } from '../../src/server/modules/practice/service.ts'
import { testClient, world } from '../helpers.ts'

const get = (db: Parameters<typeof setDeadline>[0], id: number) => db.one<DeadlineRow>('SELECT * FROM deadlines WHERE id = ?', [id])!

test('the same ref moves a deadline instead of adding one', async () => {
  const { db } = await world()
  const client = testClient(db)
  const input = { clientId: client.id, kind: 'ustva', title: 'USt November', due: '2026-12-10', ref: 'ustva:1:2026-11' } as const
  const id = setDeadline(db, input)
  expect(setDeadline(db, { ...input, due: '2027-01-11' })).toBe(id)
  expect(get(db, id).due).toBe('2027-01-11')
  expect(db.value<number>('SELECT COUNT(*) FROM deadlines')).toBe(1)
  expect(db.all<{ action: string }>('SELECT action FROM deadlineLog WHERE deadlineId = ?', [id]).map((r) => r.action)).toEqual(['created', 'moved'])
})

test('a day moved by hand survives when the source repeats itself', async () => {
  const { db } = await world()
  const input = { clientId: testClient(db).id, kind: 'return', title: 'ESt 2025', due: '2027-03-01', ref: 'return:1:2025:est' } as const
  const id = setDeadline(db, input)
  db.update('deadlines', id, { due: '2027-05-31' })
  setDeadline(db, input)
  expect(get(db, id).due).toBe('2027-05-31')
})

test('finishing: a normal deadline is done, a strict one waits for the second look, a done one stays', async () => {
  const { db } = await world()
  const clientId = testClient(db).id
  const normal = setDeadline(db, { clientId, kind: 'zm', title: 'ZM', due: '2026-12-28', ref: 'zm:1' })
  const strict = setDeadline(db, { clientId, kind: 'objection', title: 'Einspruch', due: '2026-12-28', ref: 'ob:1', strict: true })
  finishDeadline(db, 'zm:1', 1)
  finishDeadline(db, 'ob:1', 1)
  finishDeadline(db, 'unknown')
  expect(get(db, normal).status).toBe('done')
  expect(get(db, strict).status).toBe('check')
  setDeadline(db, { clientId, kind: 'zm', title: 'ZM', due: '2027-01-25', ref: 'zm:1' })
  expect(get(db, normal)).toMatchObject({ status: 'done', due: '2026-12-28' })
})

test('nobody deletes from the deadline book', async () => {
  const { db } = await world()
  const id = setDeadline(db, { clientId: null, kind: 'other', title: 'Miete', due: '2026-12-31', ref: 'x' })
  expect(() => db.remove('deadlines', id)).toThrow('festgeschrieben')
  expect(() => db.run('DELETE FROM deadlineLog')).toThrow('festgeschrieben')
})
