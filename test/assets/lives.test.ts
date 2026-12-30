import { beforeAll, expect, test } from 'bun:test'
import { type LifeTableInput, lifeTables, saveLifeTable } from '../../src/server/modules/assets/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))

// Two lines of the table for municipalities in North Rhine-Westphalia (Anlage 18 VV Muster zur GO NRW und KomHVO NRW)
const nkf: LifeTableInput = {
  name: 'NKF-Rahmentabelle', source: '§ 36 Abs. 4 KomHVO NRW',
  items: [
    { no: '032.1', group: 'Schulen', item: 'Schulgebäude', years: 40, yearsTo: 80, type: 'building', account: '032' },
    { no: '081.9', group: 'Betriebs- und Geschäftsausstattung', item: 'Computer (Desktop, Laptop, Tablet) und Zubehör', years: 3, yearsTo: 5 },
  ],
}
const lives = (clientId: number, query: string) => w.call('assets.lives', { clientId, query })

test('§ 36 Abs. 4 KomHVO NRW: the own table of a client comes before the official one', async () => {
  const c = testClient(w.db)
  const other = testClient(w.db)
  const id = saveLifeTable(w.db, c.id, nkf)
  const { items } = await lives(c.id, 'Laptop')
  expect(items[0]).toMatchObject({ no: '081.9', years: 3, yearsTo: 5, table: 'NKF-Rahmentabelle' })
  expect(items.some((i: any) => i.no === '6.14.3.2' && i.yearsTo === null)).toBe(true)
  expect((await lives(c.id, 'Schule')).items[0]).toMatchObject({ key: `${id}/032.1`, type: 'building', account: '032' })
  expect((await lives(other.id, 'Schulgebäude')).items.some((i: any) => i.no === '032.1')).toBe(false)
  expect(lifeTables(w.db, other.id)).toEqual([])
})

test('a card keeps its line of the own table, also after the table was changed', async () => {
  const c = testClient(w.db)
  const { id } = await w.call('assets.saveLifeTable', { clientId: c.id, table: nkf })
  const { id: assetId } = await w.call('assets.save', { clientId: c.id, asset: { name: 'Grundschule', account: '0090', type: 'building', acquired: '2026-03-01', cost: 500_000_000, afaNo: `${id}/032.1`, plans: { hgb: { method: { kind: 'linear', months: 720 } } } } })
  await w.call('assets.saveLifeTable', { clientId: c.id, id, table: { ...nkf, items: [{ ...nkf.items[0]!, years: 50 }] } })
  const card = await w.call('assets.asset', { clientId: c.id, id: assetId, fiscalYearId: c.id && w.db.value('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id]) })
  expect(card.life).toMatchObject({ no: '032.1', years: 50, yearsTo: 80, table: 'NKF-Rahmentabelle' })
  await expect(w.call('assets.removeLifeTable', { clientId: c.id, id })).rejects.toThrow('verwendet diese Tabelle')
})

test('a table comes from a file with number, group, name, years and account', async () => {
  const c = testClient(w.db)
  const { items, problems } = await w.call('assets.readLifeTable', { clientId: c.id, text: 'Nummer;Gruppe;Bezeichnung;Jahre von;Jahre bis;Konto\n045.1;Straßen;Hauptverkehrsstraße;30;60;045\n;Straßen;Radweg;25;;\n9;;Ohne Jahre;;;' })
  expect(items).toEqual([
    { no: '045.1', group: 'Straßen', item: 'Hauptverkehrsstraße', years: 30, yearsTo: 60, type: null, account: '045' },
    { no: '2', group: 'Straßen', item: 'Radweg', years: 25, yearsTo: null, type: null, account: null },
  ])
  expect(problems).toEqual(['Zeile 4: Die Jahre fehlen.'])
})

test('rights: another client cannot change or delete the table; numbers are unique', async () => {
  const [mine, other] = [testClient(w.db), testClient(w.db)]
  const id = saveLifeTable(w.db, mine.id, nkf)
  await expect(w.call('assets.saveLifeTable', { clientId: other.id, id, table: nkf })).rejects.toThrow('gibt es nicht')
  await expect(w.call('assets.removeLifeTable', { clientId: other.id, id })).rejects.toThrow('gibt es nicht')
  expect(() => saveLifeTable(w.db, mine.id, { ...nkf, items: [nkf.items[0]!, nkf.items[0]!] })).toThrow('032.1')
})
