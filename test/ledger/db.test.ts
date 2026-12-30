import { expect, test } from 'bun:test'
import { Db } from '../../src/server/db.ts'

const open = () => {
  const db = new Db(':memory:')
  db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT UNIQUE)')
  return db
}

test('an error that ends the transaction by itself keeps its text, as with a full disk', () => {
  const db = open()
  db.insert('t', { name: 'a' })
  const fail = () => db.run("INSERT OR ROLLBACK INTO t (name) VALUES ('a')")
  expect(() => db.tx(fail)).toThrow('UNIQUE constraint failed')
  expect(() => db.tx(() => (db.insert('t', { name: 'b' }), db.tx(fail)))).toThrow('UNIQUE constraint failed')
  db.tx(() => db.insert('t', { name: 'c' }))
  expect(db.all('SELECT name FROM t ORDER BY id')).toEqual([{ name: 'a' }, { name: 'c' }])
})

test('a failed COMMIT rolls back and leaves the next transaction alone', () => {
  const db = open()
  db.run('CREATE TABLE child (t INTEGER REFERENCES t(id) DEFERRABLE INITIALLY DEFERRED)')
  expect(() => db.tx(() => db.insert('child', { t: 99 }))).toThrow('FOREIGN KEY constraint failed')
  expect(db.value('SELECT COUNT(*) FROM child')).toBe(0)
  expect(() => db.tx(() => { db.insert('t', { name: 'x' }); throw new Error('stop') })).toThrow('stop')
  expect(db.value('SELECT COUNT(*) FROM t')).toBe(0)
})

test('the inner part of a transaction can fail alone', () => {
  const db = open()
  db.tx(() => {
    db.insert('t', { name: 'a' })
    expect(() => db.tx(() => { db.insert('t', { name: 'b' }); throw new Error('stop') })).toThrow('stop')
  })
  expect(db.all('SELECT name FROM t')).toEqual([{ name: 'a' }])
})
