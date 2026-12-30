/** What an import brings along may be anything: broken content of a notice must not take down the page of a client. */
import { beforeAll, expect, test } from 'bun:test'
import { refreshNotices } from '../../src/server/modules/payroll/notices.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
const make = () => {
  const p = person(w.db, { settings: { companyNumber: '12345671', since: '2026-01' }, record: { svNumber: '15070685C108', birthDate: '1985-06-07', start: '2026-01-01' } })
  p.lock('2026-01')
  refreshNotices(w.db, p.client)
  const row = w.db.one<{ id: number }>("SELECT id FROM payNotices WHERE clientId = ? AND reason = '10'", [p.client.id])!
  const review = (text: string | null) => w.db.update('payNotices', row.id, { state: 'submitted', submittedAt: '2026-02-01', review: text })
  const call = (proc: string) => w.call(`payroll.${proc}`, { clientId: p.client.id })
  return { ...p, review, call, stored: () => w.db.value<string>('SELECT review FROM payNotices WHERE id = ?', [row.id]) }
}
test.each(['{}', '7', 'null', '{kaputt', '{"drafts":[{}],"kept":false}', '{"drafts":[{"reason":"zz","start":"2026-01-01","end":null}],"kept":false}'])('a broken comparison (%s) is none', async (text) => {
  const p = make()
  p.review(text)
  expect(await p.call('noticeReviews')).toEqual([])
  expect((await p.call('notices')).length).toBeGreaterThan(0)
  // The notice says what the program would say, so nothing is left to compare.
  expect(p.stored()).toBeNull()
})
test('a notice that is out without the day it went out', async () => {
  const p = make()
  const data = w.db.value<string>("SELECT data FROM payNotices WHERE clientId = ? AND reason = '10'", [p.client.id])!
  w.db.insert('payNotices', { clientId: p.client.id, employeeId: p.employeeId, key: 'x', reason: '10', start: '2026-01-01', due: '2026-02-01', data, state: 'submitted', review: '{}', source: 'x', createdAt: '2026-02-01T08:00:00Z' })
  expect(await p.call('noticeReviews')).toEqual([])
  expect((await p.call('notices')).length).toBeGreaterThan(0)
})
