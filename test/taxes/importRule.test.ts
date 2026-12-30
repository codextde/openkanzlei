import { beforeAll, expect, test } from 'bun:test'
import { migrate } from '../../src/server/app.ts'
import { Db } from '../../src/server/db.ts'
import { modules } from '../../src/server/modules/index.ts'
import { columnsOf, translate } from '../../src/server/modules/system/importRows.ts'

let db: Db
beforeAll(() => {
  db = new Db(':memory:')
  migrate(db, modules)
})
/** The number of every row grows by 100; client 99 stays behind. */
const find = (table: string, id: number) => (table === 'clients' && id === 99 ? null : id + 100)
const moved = (table: string, row: Record<string, unknown>) => translate(table, columnsOf(db, table), { row, find, peek: () => null })
const data = (values: object) => JSON.parse(String(moved('taxReturns', { data: JSON.stringify(values) }).data))

test('Organschaft: die Mutter zeigt nach dem Einlesen auf den neuen Mandanten', () => {
  const control = (parent: number) => ({ control: [{ id: '1', values: { controlled: true, parent, parentName: 'Mutter GmbH' } }] })
  expect(data(control(15))).toEqual(control(115))
  expect(moved('taxReturns', { filedData: JSON.stringify(control(15)) }).filedData).toBe(JSON.stringify(control(115)))
  // The parent did not come along: its name stays, the link goes.
  expect(data(control(99)).control[0].values).toEqual({ controlled: true, parent: null, parentName: 'Mutter GmbH' })
})
test('Einträge, die einem anderen Mandanten folgen, behalten ihren Bezug', () => {
  expect(data({ member: [{ id: 'buch-org-16', values: { income: 5 } }], municipality: [{ id: 'buch-ort-15', values: {} }, { id: 'buch-ort-16-0', values: {} }], 'partnership:A': [{ id: 'p13', values: { client: 13 } }, { id: 'p13-rent', values: {} }] })).toEqual({
    member: [{ id: 'buch-org-116', values: { income: 5 } }], municipality: [{ id: 'buch-ort-115', values: {} }, { id: 'buch-ort-116-0', values: {} }], 'partnership:A': [{ id: 'p113', values: { client: 113 } }, { id: 'p113-rent', values: {} }],
  })
  expect(data({ partner: [{ id: 's7', values: {} }], special: [{ id: 'buch-7-4100', values: { partner: 's7' } }], donation: [{ id: 'tafel', values: {} }, { id: '3f2a9c11', values: {} }] })).toEqual({ partner: [{ id: 's107', values: {} }], special: [{ id: 'buch-107-4100', values: { partner: 's107' } }], donation: [{ id: 'tafel', values: {} }, { id: '3f2a9c11', values: {} }] })
})
test('Belege an einem Wert und angeforderte Unterlagen folgen dem Eintrag', () => {
  const path = (p: string) => moved('taxFieldDocuments', { path: p }).path
  expect(['member/buch-org-16/income', 'special/buch-7-4100/amount', 'partnership:A/p13/profit', 'partner/s7/advance', 'job:A/3f2a/gross', 'paper:insurance'].map(path)).toEqual(['member/buch-org-116/income', 'special/buch-107-4100/amount', 'partnership:A/p113/profit', 'partner/s107/advance', 'job:A/3f2a/gross', 'paper:insurance'])
  expect(moved('taxItems', { key: 'special:s7' }).key).toBe('special:s107')
  expect(moved('portalRequests', { ref: 'tax:4:special:s7' }).ref).toBe('tax:104:special:s107')
  expect(moved('portalRequests', { ref: 'tax:4:job:A:x' }).ref).toBe('tax:104:job:A:x')
})
