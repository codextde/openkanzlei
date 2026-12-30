import { expect, test } from 'bun:test'
import { todoOf } from '../../src/web/pages/portal/todo.ts'

const start = {
  mayApprove: true,
  approvals: [{ id: 1, title: 'Vergütung 2027', due: '2027-01-07' }, { id: 2, title: 'Vollmacht', due: null }],
  questions: [{ id: 3, title: 'Geschenke?', due: '2027-01-04' }, { id: 4, title: 'Wer war dabei?', due: null }],
  documents: [{ id: 'm5', title: 'Inventurliste', due: '2026-12-20' }],
  messages: [{ id: 6, subject: 'Neue Mitarbeiterin', lastBy: 'Clara Neumann', lastAt: 'x', unread: 1 }],
}
const list = (receipts?: Parameters<typeof todoOf>[1]) => todoOf(start, receipts, '2026-12-29', () => 'heute')

test('late and due things first, then receipts, then what has time', () => {
  const todo = list({ questions: 1, mine: 0, toCheck: 7 })
  expect(todo.map((t) => t.title)).toEqual(['Inventurliste', 'Geschenke?', 'Vergütung 2027', 'Eine Frage zu einem Beleg', '7 Belege warten auf Ihre Angaben', 'Vollmacht', 'Wer war dabei?', 'Neue Mitarbeiterin'])
  expect(todo[0]).toMatchObject({ late: true, note: 'Unterlage fehlt, war fällig am 20.12.2026', href: '/anfragen' })
  expect(todo[2]).toMatchObject({ late: false, note: 'Prüfen und freigeben, bitte bis 07.01.2027', href: '/freigaben/1' })
  expect(new Set(todo.map((t) => t.key)).size).toBe(todo.length)
})
test('without a right to the receipts, nothing about them; nothing to do is an empty list', () => {
  expect(list().filter((t) => t.href === '/belege')).toEqual([])
  expect(todoOf({ mayApprove: false, approvals: [], questions: [], documents: [], messages: [] }, { questions: 0, mine: 0, toCheck: 0 }, '2026-12-29', () => '')).toEqual([])
})
