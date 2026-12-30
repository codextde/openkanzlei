import { expect, test } from 'bun:test'
import { Db } from '../../src/server/db.ts'

test('a kept read is new after a write and after a rollback', () => {
  const db = new Db(':memory:')
  db.run('CREATE TABLE t (n INTEGER)')
  db.run('INSERT INTO t VALUES (1)')
  let reads = 0
  const sum = () => db.memo('sum', () => (reads++, db.value('SELECT SUM(n) FROM t')))
  expect([sum(), sum(), reads]).toEqual([1, 1, 1])
  db.run('INSERT INTO t VALUES (2)')
  expect(sum()).toBe(3)
  expect(() =>
    db.tx(() => {
      db.run('INSERT INTO t VALUES (4)')
      expect(sum()).toBe(7)
      throw new Error('back')
    }),
  ).toThrow('back')
  expect(sum()).toBe(3)
})
