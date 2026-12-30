import { expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { explainBwa } from '../../src/core/reports/explain.ts'
import { type BwaScheme, schemeProblems, schemeRemarks, standardScheme } from '../../src/core/reports/scheme.ts'
import { getClient } from '../../src/server/access.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { printReport } from '../../src/server/modules/reports/print.ts'
import { offerScheme, schemeFor, useScheme } from '../../src/server/modules/reports/schemes.ts'
import { bwa, bwaRow } from '../../src/server/modules/reports/service.ts'
import { testClient, world } from '../helpers.ts'

const { db, call, fetch } = await world()
const at = (date: string, account: string, contra: string, amount: number, extra: Partial<EntryInput> = {}): EntryInput => ({ date, amount: amount * 100, side: 'S', account, contra, ...extra })
const net = { taxKey: '40' }
const c = testClient(db)
post(db, c.id, [
  at('2026-01-05', '1200', '8200', 60_000, net), at('2026-01-06', '1200', '8400', 40_000, net), at('2026-01-07', '3200', '1200', 30_000, net), at('2026-01-08', '4120', '1200', 20_000), at('2026-01-09', '4210', '1200', 10_000), at('2026-01-10', '4500', '1200', 5_000), at('2026-01-11', '2120', '1200', 1_000),
])
const fy = fiscalYearAt(db, c.id, '2026-01-01')!
const all = standardScheme.rows.filter((r) => r.kind === 'accounts').map((r) => r.id)
/** Two kinds of turnover, everything else in two rows. */
const kitchen: BwaScheme = {
  rows: [
    { id: 'h', kind: 'heading', label: 'Einnahmen' },
    { id: 'food', kind: 'accounts', label: 'Speisen', side: 'H', ranges: { skr03: '8200-8299', skr04: '4200-4299' } },
    { id: 'rest', kind: 'accounts', label: 'Übrige Einnahmen', side: 'H', takes: ['umsatz', 'bestand', 'eigenleistungen', 'sonst_erloese', 'zinsertrag', 'neutr_ertrag', 'verr_kalk', 'unbesetzt'] },
    { id: 'in', kind: 'sum', label: 'Leistung', parts: [{ row: 'food', sign: 1 }, { row: 'rest', sign: 1 }] },
    { id: 'goods', kind: 'accounts', label: 'Wareneinsatz', side: 'S', takes: ['material'] },
    { id: 'gross', kind: 'sum', label: 'Rohertrag', parts: [{ row: 'in', sign: 1 }, { row: 'goods', sign: -1 }] },
    { id: 'staff', kind: 'accounts', label: 'Personal', side: 'S', takes: ['personal'] },
    { id: 'other', kind: 'accounts', label: 'Alles Übrige', side: 'S', takes: ['raum', 'betr_steuern', 'versicherung', 'besondere', 'kfz', 'werbung_reise', 'warenabgabe', 'abschreibung', 'reparatur', 'sonstige', 'zinsaufwand', 'neutr_aufwand', 'steuern_ee'] },
    { id: 'out', kind: 'sum', label: 'Kosten', cost: true, parts: [{ row: 'staff', sign: 1 }, { row: 'other', sign: 1 }] },
    { id: 'end', kind: 'sum', label: 'Ergebnis', parts: [{ row: 'gross', sign: 1 }, { row: 'out', sign: -1 }] },
  ],
  base: { output: 'in', costs: 'out', personnel: 'staff', goods: 'goods', result: 'end' },
}

test('own rows, own shares, the same result', () => {
  const b = bwa(db, c.id, fy, { month: '2026-01', scheme: kitchen })
  expect(Object.fromEntries(b.rows.map((r) => [r.id, r.month / 100]))).toEqual({ h: 0, food: 60_000, rest: 40_000, in: 100_000, goods: 30_000, gross: 70_000, staff: 20_000, other: 16_000, out: 36_000, end: 34_000 })
  expect(bwaRow(b, 'end').month).toBe(bwaRow(bwa(db, c.id, fy, { month: '2026-01' }), 'vorl_ergebnis').month)
  expect(b).toMatchObject({ gap: 0, unassigned: [] })
  // 20,000 of 100,000; of 36,000 costs; gross profit on 30,000 goods.
  expect(bwaRow(b, 'staff').share.month).toEqual({ output: 20, costs: 55.56, personnel: 100, markup: null })
  expect(bwaRow(b, 'gross').share.month.markup).toBe(233.33)
  expect(bwaRow(b, 'end').share.month.markup).toBeNull()
  expect(bwaRow(b, 'goods').cost).toBe(true)
  expect(bwaRow(b, 'out').cost).toBe(true)
})

test('what is missing in a scheme is named with its amount', () => {
  const short: BwaScheme = { ...kitchen, rows: kitchen.rows.map((r) => (r.id === 'other' ? { ...r, takes: r.takes!.filter((t) => t !== 'raum' && t !== 'zinsaufwand') } : r)) }
  const b = bwa(db, c.id, fy, { month: '2026-01', scheme: short })
  expect(b.unassigned.map((a) => [a.nr, a.cumulated / 100])).toEqual([['2120', 1_000], ['4210', 10_000]])
  expect(b.gap).toBe(1_100_000)
  expect(schemeRemarks(short)).toEqual(['Ohne Zeile sind: Raumkosten, Zinsaufwand.'])
  // A cost that is added instead of taken off, and a row nobody counts.
  const odd: BwaScheme = { ...kitchen, rows: kitchen.rows.map((r) => (r.id === 'end' ? { ...r, parts: [{ row: 'in', sign: 1 as const }, { row: 'out', sign: 1 as const }] } : r)) }
  expect(schemeRemarks(odd)).toEqual(['„Wareneinsatz“ zählt nicht zum Ergebnis.', '„Personal“ zählt mit falschem Vorzeichen zum Ergebnis.', '„Alles Übrige“ zählt mit falschem Vorzeichen zum Ergebnis.'])
  expect(bwa(db, c.id, fy, { month: '2026-01', scheme: odd }).gap).toBe((136_000 - 34_000) * 100)
})

test('a scheme that cannot be calculated is refused', () => {
  const change = (id: string, part: object): BwaScheme => ({ ...kitchen, rows: kitchen.rows.map((r) => (r.id === id ? { ...r, ...part } : r)) })
  expect(schemeProblems(standardScheme)).toEqual([])
  expect(schemeRemarks(standardScheme)).toEqual([])
  expect(schemeProblems(kitchen)).toEqual([])
  // 33 rows, 10 of them sums.
  expect(all).toHaveLength(23)
  expect(schemeProblems(change('in', { parts: [{ row: 'end', sign: 1 }] }))).toEqual(['Zeile 4: Rechnen geht nur mit Zeilen, die weiter oben stehen.'])
  expect(schemeProblems(change('food', { ranges: { skr03: '82' } }))).toEqual(['Zeile 2: Die Konten bitte so angeben: 8000-8999, 2700.'])
  expect(schemeProblems(change('staff', { takes: ['personal', 'raum'] }))).toEqual(['„Raumkosten“ steht in zwei Zeilen: „Personal“ und „Alles Übrige“.'])
  expect(schemeProblems({ ...kitchen, base: { ...kitchen.base, result: 'weg' } })).toEqual(['Welche Zeile zeigt das Ergebnis?'])
})

test('own schemes of the firm: copied, chosen per client, used in print, back to the standard when deleted', async () => {
  const { id } = await call('reports.saveScheme', { name: 'Küche', scheme: kitchen })
  const key = `own:${id}`
  const listed: { key: string; name: string; own: boolean }[] = await call('reports.schemes', {})
  expect(listed[0]).toMatchObject({ key: 'standard', name: 'Standard', own: false })
  expect(listed.filter((s) => s.own)).toMatchObject([{ key, name: 'Küche' }])
  await expect(call('reports.saveScheme', { name: 'Falsch', scheme: { ...kitchen, base: { ...kitchen.base, output: 'weg' } } })).rejects.toThrow('100 %')
  await call('reports.chooseScheme', { clientId: c.id, key })
  const seen = await call('reports.bwa', { clientId: c.id, fiscalYearId: fy.id, month: '2026-01' })
  expect(seen).toMatchObject({ scheme: { key, name: 'Küche' } })
  expect(seen.rows.map((r: { label: string }) => r.label)).toContain('Speisen')
  // The words still come from the standard rows.
  expect(seen.explain.month).toEqual(explainBwa(bwa(db, c.id, fy, { month: '2026-01' })))
  const printed = printReport(db, getClient(db, c.id), fy, 'bwa', { month: '2026-01' })
  expect(printed.sections[0]!.rows!.map((r) => r.cells[0])).toContain('Speisen')
  expect(printReport(db, getClient(db, c.id), fy, 'bwa', { month: '2026-01', scheme: 'standard' }).sections[0]!.rows!.map((r) => r.cells[0])).toContain('Umsatzerlöse')
  await call('reports.removeScheme', { id })
  expect(schemeFor(db, getClient(db, c.id)).key).toBe('standard')
})

test('a module offers a scheme and chooses it for a client', async () => {
  offerScheme('test', { name: 'BWA Küche', scheme: kitchen })
  useScheme(db, c.id, 'test')
  expect(schemeFor(db, getClient(db, c.id))).toMatchObject({ key: 'test', name: 'BWA Küche' })
  expect(() => useScheme(db, c.id, 'unbekannt')).toThrow('gibt es nicht')
  expect(() => offerScheme('kaputt', { name: 'Kaputt', scheme: { ...kitchen, rows: [] } })).toThrow('Kaputt')
  useScheme(db, c.id, 'standard')
})

test('only the firm chooses and changes schemes', async () => {
  const { invite } = await call('system.saveUser', { email: 'gast@test.example', name: 'Gast', kind: 'client', role: 'client', clients: [{ clientId: c.id, perms: { rewe: 'write' } }] })
  const post = (name: string, input: object, cookie = '') => fetch(name, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(input) })
  const cookie = (await post('system.acceptInvite', { token: invite, password: 'noch-geheimer-2' })).headers.get('set-cookie')!.split(';')[0]!
  expect((await post('reports.chooseScheme', { clientId: c.id, key: 'standard' }, cookie)).status).toBe(403)
  expect((await post('reports.saveScheme', { name: 'Meine', scheme: kitchen }, cookie)).status).toBe(403)
  expect((await post('reports.bwa', { clientId: c.id, fiscalYearId: fy.id }, cookie)).status).toBe(200)
})
