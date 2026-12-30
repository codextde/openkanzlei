import { expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { compare, comparisonTitle, parseComparison, quartiles } from '../../src/core/reports/comparison.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { printReport } from '../../src/server/modules/reports/print.ts'
import { testClient, world } from '../helpers.ts'

const { db, call, fetch } = await world()
const at = (date: string, account: string, contra: string, amount: number, extra: Partial<EntryInput> = {}): EntryInput => ({ date, amount: amount * 100, side: 'S', account, contra, ...extra })
/** Turnover 100,000; goods and wages differ, so the shares are the amounts in thousands. */
function shop(name: string, goods: number, wages: number, year = '2025') {
  const c = testClient(db, { name, fiscalYearStart: `${year}-01-01` })
  post(db, c.id, [at(`${year}-02-01`, '1200', '8200', 100_000, { taxKey: '40' }), at(`${year}-03-01`, '3200', '1200', goods * 1000, { taxKey: '40' }), at(`${year}-12-01`, '4120', '1200', wages * 1000)])
  return c
}

test('quartiles as in a spreadsheet', () => {
  // Example of the function QUARTILE.INC in the Excel help: 1, 2, 4, 7, 8, 9, 10, 12 gives 3.5 for the first quarter.
  expect(quartiles([12, 1, 9, 2, 8, 4, 10, 7])).toEqual({ low: 3.5, mid: 7.5, high: 9.25 })
  expect(quartiles([5, 1, 3])).toEqual({ low: 2, mid: 3, high: 4 })
})

test('where the client stands, and whether that is good', () => {
  const group = { margin: { low: 2, mid: 5, high: 9, count: 8 }, staffShare: { low: 20, mid: 25, high: 31, count: 8 }, dso: { low: null, mid: 30, high: null, count: null } }
  const rows = compare({ margin: 12, staffShare: 40, dso: 28, equityRatio: 30 }, group)
  expect(rows.map((r) => [r.id, r.place, r.verdict])).toEqual([['staffShare', 'above', 'bad'], ['margin', 'above', 'good'], ['dso', 'within', 'even']])
})

test('the headline counts both sides and leaves out what is equal', () => {
  const row = (value: number | null, mid: number) => compare({ margin: value }, { margin: { low: null, mid, high: null, count: null } })[0]!
  expect(comparisonTitle([row(8, 5), row(3, 5)])).toBe('1 Kennzahl besser als die Mitte, 1 schlechter')
  // 5.04 is shown as 5.0.
  expect(comparisonTitle([row(8, 5), row(5.04, 5), row(null, 5)])).toBe('1 Kennzahl besser als die Mitte')
  expect(comparisonTitle([row(3, 5), row(2, 5)])).toBe('2 Kennzahlen schlechter als die Mitte')
  expect(comparisonTitle([row(5, 5)])).toBe('So wie die Mitte')
  expect(comparisonTitle([row(null, 5)])).toBe('Für diesen Mandanten fehlen die Zahlen')
})

test('file with external figures: German numbers, own headings, errors by line', () => {
  const read = parseComparison('Kennzahl;Unteres Viertel;Mitte;Oberes Viertel\nPersonalquote;24,5;"31,0 %";38\nUmsatzrendite;;6,2;\nUmsatz je Sitzplatz;1;2;3\nRohertragsquote;x;60;70\nKunden zahlen nach (DSO);40;30;20\n')
  expect(read.figures).toEqual({ staffShare: { low: 24.5, mid: 31, high: 38 }, margin: { low: null, mid: 6.2, high: null } })
  expect(read.problems).toEqual(['Zeile 4: Die Kennzahl „Umsatz je Sitzplatz“ gibt es hier nicht.', 'Zeile 5: „x“ ist keine Zahl.', 'Zeile 6: Die drei Werte müssen vom kleinsten zum größten gehen.'])
  expect(parseComparison('Mitte,Kennzahl\n61.5,Rohertragsquote').figures).toEqual({ grossMargin: { low: null, mid: 61.5, high: null } })
  expect(parseComparison('').problems).toEqual(['Die Datei ist leer.'])
})

const shops = [shop('Eins', 40, 10), shop('Zwei', 45, 15), shop('Drei', 50, 20), shop('Vier', 55, 25)]
const own = fiscalYearAt(db, shops[0]!.id, '2025-12-31')!
const input = { clientId: shops[0]!.id, fiscalYearId: own.id }

test('a group speaks from five clients on, and never names one', async () => {
  const { id } = await call('reports.saveGroup', { name: 'Läden', members: shops.map((c) => c.id) })
  const few = await call('reports.comparison', { ...input, groupId: id })
  expect(few).toMatchObject({ month: '2025-12', group: { name: 'Läden', members: 4 }, rows: [] })

  shops.push(shop('Fünf', 60, 30))
  // This one stopped in 2024: it has no figures for the year and does not count.
  const gone = shop('Sechs', 90, 90, '2024')
  await call('reports.saveGroup', { id, name: 'Läden', members: [...shops, gone].map((c) => c.id) })
  const { rows, group } = await call('reports.comparison', input)
  expect(group).toMatchObject({ name: 'Läden', members: 6 })
  // Goods 40, 45, 50, 55, 60 %; wages 10, 15, 20, 25, 30 %.
  expect(rows.find((r: { id: string }) => r.id === 'goodsShare')).toMatchObject({ value: 40, low: 45, mid: 50, high: 55, count: 5, place: 'below', verdict: 'good' })
  expect(rows.find((r: { id: string }) => r.id === 'staffShare')).toMatchObject({ value: 10, low: 15, mid: 20, high: 25 })
  expect(JSON.stringify(await call('reports.comparison', input))).not.toMatch(/Zwei|Drei|Vier|Fünf|Sechs/)
  expect(printReport(db, shops[0]!, own, 'industry').sections[0]!.rows!.length).toBeGreaterThan(3)
})

test('external figures belong to a year and a source', async () => {
  const { id } = await call('reports.saveGroupFigures', { name: 'Einzelhandel', year: 2024, source: 'Verband, Betriebsvergleich 2024', figures: { staffShare: { low: 12, mid: 18, high: 24 } } })
  const { rows, group } = await call('reports.comparison', { ...input, groupId: id })
  expect(group).toMatchObject({ kind: 'import', year: 2024, source: 'Verband, Betriebsvergleich 2024' })
  expect(rows.map((r: { id: string; mid: number; count: number | null }) => [r.id, r.mid, r.count])).toEqual([['staffShare', 18, null]])
  await call('reports.chooseGroup', { clientId: input.clientId, groupId: id })
  expect((await call('reports.comparison', input)).group.id).toBe(id)
  await call('reports.removeGroup', { id })
  expect((await call('reports.comparison', input)).group.name).toBe('Läden')
})

async function signIn(kind: 'staff' | 'client', perms: object, clients: number[]) {
  const { invite } = await call('system.saveUser', { email: `${kind}@test.example`, name: kind, kind, role: kind, ...(kind === 'staff' ? { perms } : {}), clients: clients.map((clientId) => ({ clientId, perms: kind === 'staff' ? {} : perms })) })
  const post = (name: string, input: object, cookie = '') => fetch(name, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(input) })
  const cookie = (await post('system.acceptInvite', { token: invite, password: 'noch-geheimer-2' })).headers.get('set-cookie')!.split(';')[0]!
  return { cookie, call: async (name: string, input: object) => { const r = await post(name, input, cookie); const body = await r.json() as any; if (!r.ok) throw new Error(body.error); return body } }
}

test('nobody adds or sees clients without the right to them', async () => {
  const { call: clerk } = await signIn('staff', { kanzlei: 'write', rewe: 'read' }, [shops[0]!.id])
  const [group] = (await clerk('reports.groups', {})).groups
  expect(group.members.map((m: { name: string }) => m.name)).toEqual(['Eins'])
  expect(group.hidden).toBe(5)
  await expect(clerk('reports.saveGroup', { name: 'Neu', members: [shops[1]!.id] })).rejects.toThrow('Recht')
  const { call: guest, cookie } = await signIn('client', { rewe: 'read' }, [shops[0]!.id])
  await expect(guest('reports.comparison', input)).rejects.toThrow('Kanzlei')
  expect((await fetch(`reports/${input.clientId}/${own.id}/industry`)).status).toBe(200)
  expect((await fetch(`reports/${input.clientId}/${own.id}/industry`, { headers: { cookie } })).status).toBe(403)
  // Those he cannot see stay in the group when he saves it.
  await clerk('reports.saveGroup', { id: group.id, name: 'Läden Süd', members: [] })
  expect((await call('reports.groups', {})).groups[0].members.length).toBe(5)
})
