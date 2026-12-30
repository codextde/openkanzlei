import { describe, expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { testClient, world } from '../helpers.ts'
import { town } from './town.ts'

const w = await world()
/** Amounts below are in thousands of euro. */
const k = (n: number) => Math.round(n * 1000_00)
const plain = (cents: number) => Math.round(cents / 100) / 1000
type Entry = [date: string, debit: string, credit: string, amount: number]
const book = (clientId: number, list: Entry[], more: Partial<EntryInput> = {}) => post(w.db, clientId, list.map(([date, account, contra, amount]): EntryInput => ({ date, account, contra, side: 'S', amount: k(amount), text: 'Test', ...more })), { userId: null })

/** A town with a works company (80 %, full), a transport company (25 %, at equity, only figures) and a small holding at cost. */
const { clientId, chief } = await town(w, { start: '2025-01-01', opening: { '0451': k(10_000), '1011': k(900), '1111': k(250), '1891': k(500), '2011': k(-9_000), '2041': k(-650), '3271': k(-2_000) } })
addFiscalYear(w.db, clientId, '2026-01-01')
const company = (name: string) => testClient(w.db, { name, vatMethod: 'none', vatPeriod: 'none', fiscalYearStart: '2025-01-01', state: 'NW' }).id
const [works, transport, small] = [company('Stadtwerke Musterau GmbH'), company('Verkehrsgesellschaft Region mbH'), company('Wohnungsbau Kreis GmbH')]
for (const id of [works, transport, small]) addFiscalYear(w.db, id, '2026-01-01')

// Works: 1,200 = machines 1,000, bank 200; capital 500, profits kept 300, loan 400.
book(works, [['2025-01-01', '0210', '9000', 1_000], ['2025-01-01', '1200', '9000', 200], ['2025-01-01', '9000', '0800', 500], ['2025-01-01', '9000', '0860', 300], ['2025-01-01', '9000', '0630', 400]], { phase: 'open' })
book(works, [
  // 100 of the 600 for the town, which still owes 30; others owe 10. Result 140.
  ['2025-06-30', '1594', '8200', 100], ['2025-07-15', '1200', '1594', 70], ['2025-06-30', '1200', '8200', 490], ['2025-12-01', '1410', '8200', 10],
  ['2025-06-30', '3200', '1200', 150], ['2025-06-30', '4120', '1200', 200], ['2025-12-31', '4830', '0210', 100], ['2025-12-31', '2120', '1200', 10], ['2025-12-31', '0630', '1200', 50],
  // 150 of the 700 for the town, which owes 45 then. 50 paid out, 120 invested. Result 202.
  ['2026-06-30', '1594', '8200', 150], ['2026-07-15', '1200', '1594', 135], ['2026-06-30', '1200', '8200', 550],
  ['2026-06-30', '3200', '1200', 180], ['2026-06-30', '4120', '1200', 210], ['2026-12-31', '4830', '0210', 100], ['2026-12-31', '2120', '1200', 8], ['2026-12-31', '0630', '1200', 50], ['2026-05-31', '0860', '1200', 50], ['2026-12-01', '0210', '1200', 120],
])
const product = { cost1: '111' }
book(clientId, [
  ['2025-06-30', '1891', '4021', 3_000], ['2025-06-30', '5012', '1891', 1_200], ['2025-06-30', '5281', '1891', 700], ['2025-06-30', '5281', '3711', 100], ['2025-07-15', '3711', '1891', 70],
  ['2025-12-31', '5711', '0451', 400], ['2025-06-30', '5374', '1891', 300], ['2025-12-31', '5517', '1891', 60], ['2025-12-31', '3271', '1891', 100],
], product)

const body = (input: object) => w.call('public.saveBody', { clientId, kind: 'company', texts: {}, ...input })
const report = (year: number) => w.call('public.groupAccounts', { clientId, year })
type Report = Awaited<ReturnType<typeof report>>
const at = (r: Report, key: string, column: 'group' | 'previous' | 'total' = 'group') => plain(r.rows.find((x: { key: string }) => x.key === key)?.[column] ?? 0)
const cash = (r: Report, id: string) => plain(r.cash.find((x: { id: string }) => x.id === id).amount)
const equity = (r: Report, row: string, column: string) => plain(r.equity.rows.find((x: { id: string }) => x.id === row)?.values[column] ?? 0)
const open = (r: Report) => r.checks.filter((c: { ok: boolean }) => !c.ok).map((c: { id: string; detail: string }) => `${c.id}: ${c.detail}`)

describe('Gesamtabschluss über zwei Jahre, von Hand gerechnet', () => {
  test('Aufgabenträger: Anpassung zum ersten Tag, Kapital zum Erwerb, Abstimmkonten', async () => {
    await body({ bodyId: works, name: 'Stadtwerke Musterau GmbH', influence: 'control', share: 80, price: k(900), member: { acquired: '2025-01-01', equity: k(800), reserves: k(200), reserveYears: 10, goodwillYears: 10 } })
    // The works wrote off 100 more than the town would have; put back on the first day and written off over ten years.
    await w.call('public.saveValuation', { clientId, bodyId: works, day: '2025-01-01', text: 'Sonderabschreibung zurückgenommen', debit: 'a:1.2.6', credit: 'p:1.1', amount: k(100), years: 10, wear: 'r:14' })
    const { equity: found } = await w.call('public.bodyEquity', { clientId, bodyId: works, day: '2025-01-01' })
    expect(plain(found)).toBe(900)
    const { bodies: [first] } = await w.call('public.groupBodies', { clientId, year: 2025 })
    await body({ id: first.id, bodyId: works, name: 'Stadtwerke Musterau GmbH', influence: 'control', share: 80, price: k(900), member: { acquired: '2025-01-01', equity: k(900), reserves: k(200), reserveYears: 10, goodwillYears: 10 } })
    await body({ bodyId: transport, name: 'Verkehrsgesellschaft Region mbH', influence: 'significant', share: 25, price: k(200), member: { acquired: '2025-01-01', equity: k(600), goodwillYears: 10, figures: [{ year: '2025-12-31', equity: k(680), result: k(80), paid: 0 }, { year: '2026-12-31', equity: k(700), result: k(60), paid: k(40) }] } })
    await body({ bodyId: small, name: 'Wohnungsbau Kreis GmbH', influence: 'none', share: 10, price: k(50), member: { acquired: '2025-01-01', equity: 0 } })
    const { groupId } = await w.call('public.groupLinks', { clientId, year: 2025 })
    await w.call('costing.saveLink', { groupId, clientId, account: '3711', otherId: works })
    await w.call('costing.saveLink', { groupId, clientId: works, account: '1594', otherId: clientId })
  })

  test('2025', async () => {
    const r = await report(2025)
    expect(open(r)).toEqual([])
    // Goodwill 900 - 80 % of (900 + 200) = 20, a tenth written off. Machines 900 + 90 + 180. At equity 200 + 20 - 5.
    expect(['a:x.goodwill', 'a:1.2.3.5', 'a:1.2.6', 'a:x.equity', 'a:1.3.1', 'a:1.3.2', 'a:2.2.2', 'a:2.4'].map((key) => at(r, key))).toEqual([18, 9_600, 1_170, 215, 0, 50, 10, 1_420])
    // Minority 20 % of 1,100 and of 110. Result 240 + 130 - 20 - 2 + 15 = 363, 22 of it for others.
    expect(['p:1.1', 'p:1.3', 'p:1.5', 'p:x.minority', 'p:4.2.5', 'p:4.7'].map((key) => at(r, key))).toEqual([9_000, 650, 341, 242, 2_250, 0])
    expect(['r:1', 'r:5', 'r:11', 'r:13', 'r:14', 'r:15', 'r:20', 'r:x.equity', 'r:26', 'r:x.minority', 'r:x.town'].map((key) => at(r, key))).toEqual([3_000, 500, 1_400, 850, 532, 300, 70, 15, 363, 22, 341])
    expect(at(r, 'r:5', 'total')).toBe(600)
    // 363 + 532 - 15 - 10 claims + 70 interest = 940; loans 150 and interest 70 paid.
    expect(['result', 'depreciation', 'operating', 'investing', 'loansRepaid', 'interestPaid', 'financing', 'scopeEffect', 'opening', 'closing'].map((id) => cash(r, id))).toEqual([363, 532, 940, 0, -150, -70, -220, 200, 500, 1_420])
    expect(['reserves', 'result', 'town', 'minority', 'total'].map((c) => equity(r, 'closing', c))).toEqual([9_650, 341, 9_991, 242, 10_233])
    // Cost at the start, scope, written off in the year, book value. The works came with 1,000 + 100 + 200, the shares in them went.
    expect(r.assets.map((x: { values: number[] }) => [0, 1, 8, 11].map((n) => plain(x.values[n]!)))).toEqual([[0, 20, 2, 18], [10_000, 1_300, 530, 10_770], [1_150, -900, 0, 265], [11_150, 420, 532, 11_053]])
  })

  test('2026: fortgeschrieben, mit Ausschüttung, Zwischengewinn und Beschluss über das Ergebnis', async () => {
    await w.call('public.carryForward', { clientId, year: 2025 })
    await chief.call('public.useResult', { clientId, date: '2026-03-01', equalisation: k(240), general: 0, lossCarried: 0 })
    book(clientId, [
      ['2026-06-30', '1891', '4021', 3_100], ['2026-06-30', '5012', '1891', 1_250], ['2026-06-30', '5281', '1891', 700], ['2026-06-30', '5281', '3711', 130], ['2026-06-30', '1511', '3711', 20], ['2026-07-15', '3711', '1891', 135],
      ['2026-12-31', '5711', '0451', 400], ['2026-06-30', '5374', '1891', 320], ['2026-12-31', '5517', '1891', 55], ['2026-12-31', '3271', '1891', 100], ['2026-09-30', '0451', '1891', 200],
      ['2026-05-31', '1891', '4651', 40], ['2026-06-15', '1891', '4651', 10], ['2026-06-20', '1891', '4651', 5],
    ], product)
    const { groupId } = await w.call('public.groupLinks', { clientId, year: 2026 })
    // The goods of 20 the town keeps had cost the works 15.
    await w.call('costing.saveStock', { groupId, year: '2026-12-31', sellerId: works, buyerId: clientId, position: 'aktiva.B.I.1', amount: k(20), margin: 25 })
    const r = await report(2026)
    expect(open(r)).toEqual([])
    // A road the works built: its profit leaves the fixed assets, in the balance sheet and in the overview.
    const { id } = await w.call('costing.saveStock', { groupId, year: '2026-12-31', sellerId: works, buyerId: clientId, position: 'aktiva.A.II.1.k:a:1.2.3.5', amount: k(100), margin: 10 })
    const built = await report(2026)
    expect([open(built), at(built, 'a:1.2.3.5'), at(built, 'r:26')]).toEqual([[], 9_390, 415])
    await w.call('costing.removeStock', { groupId, id })
    expect(['a:x.goodwill', 'a:1.2.3.5', 'a:1.2.6', 'a:x.equity', 'a:1.3.2', 'a:2.1.1', 'a:2.2.2', 'a:2.4'].map((key) => at(r, key))).toEqual([16, 9_400, 1_160, 215, 50, 15, 10, 1_882])
    // Reserve 9,000 + 101 the group earned beyond the town in 2025. Result 250 + 170 + 10 - 5 = 425, for others 20 % of 172.
    expect(['p:1.1', 'p:1.3', 'p:1.5', 'p:x.minority', 'p:4.2.5', 'p:4.7'].map((key) => at(r, key))).toEqual([9_101, 890, 390.6, 266.4, 2_100, 0])
    expect(['r:5', 'r:19', 'r:x.equity', 'r:26', 'r:x.minority', 'r:x.town'].map((key) => at(r, key))).toEqual([550, 5, 10, 425, 34.4, 390.6])
    expect([at(r, 'p:1.5', 'previous'), at(r, 'r:26', 'previous')]).toEqual([341, 363])
    // Roads 200 and machines 120 built; 10 paid out to the other owners.
    expect(['investTangible', 'dividendsParent', 'dividendsMinority', 'loansRepaid', 'opening', 'closing'].map((id) => cash(r, id))).toEqual([-320, 0, -10, -150, 1_420, 1_882])
    expect(['opening', 'transfer', 'result', 'closing'].map((row) => equity(r, row, 'town'))).toEqual([9_991, 0, 390.6, 10_381.6])
    expect(['opening', 'transfer', 'closing'].map((row) => equity(r, row, 'reserves'))).toEqual([9_650, 240, 9_890])
  })
})

describe('Berichte', () => {
  test('Anhang und Lagebericht: Zahlen im Text, Lücken und eigene Fassung', async () => {
    const texts = () => w.call('public.groupTexts', { clientId, year: 2026 })
    const first = await texts()
    const text = (list: { id: string; text: string }[], id: string) => list.find((t) => t.id === id)!.text
    expect(text(first.notes, 'notes.circle')).toContain('Stadtwerke Musterau GmbH (80 %)')
    expect(text(first.notes, 'notes.methods')).toContain('20.000,00 € stehen als Geschäfts- oder Firmenwert')
    expect(text(first.notes, 'notes.values')).toContain('Sonderabschreibung zurückgenommen, 100.000,00 €')
    expect(text(first.report, 'report.result')).toContain('Das Gesamtergebnis beträgt 425.000,00 €, 62.000,00 € mehr als im Vorjahr')
    expect(first.open).toEqual(['Weitere Angaben', 'Vorgänge nach dem Stichtag', 'Chancen, Risiken und Ausblick'])
    await expect(pdf('gesamtabschluss', '&final=1')).rejects.toThrow('noch offen: Weitere Angaben')
    for (const id of ['notes.other', 'report.events', 'report.outlook']) await w.call('public.saveGroupText', { clientId, year: 2026, id, text: 'Es gab keine.' })
    expect((await texts()).open).toEqual([])
    await w.call('public.saveGroupText', { clientId, year: 2026, id: 'notes.base', text: 'Eigene Fassung.' })
    expect(text((await texts()).notes, 'notes.base')).toBe('Eigene Fassung.')
    await w.call('public.saveGroupText', { clientId, year: 2026, id: 'notes.base', text: null })
    expect(text((await texts()).notes, 'notes.base')).toContain('§ 116 GO NRW')
    expect((await pdf('gesamtabschluss', '&final=1')).slice(0, 4)).toBe('%PDF')
    expect((await pdf('gesamtabschluss', '&format=xlsx')).slice(0, 2)).toBe('PK')
  })

  test('Beteiligungsbericht: Kennzahlen aus den Büchern, eingetragene Zahlen, Änderungen', async () => {
    const { bodies } = await w.call('public.groupBodies', { clientId, year: 2025 })
    const by = (name: string) => bodies.find((x: { name: string }) => x.name.startsWith(name))
    // Works 2025: 1,290 of assets, equity 940, result 140 on sales of 600.
    expect([by('Stadt').figures.assets, by('Stadt').figures.equity, by('Stadt').figures.result, by('Stadt').figures.sales].map(plain)).toEqual([1_290, 940, 140, 600])
    expect([by('Stadt').relation.debts, by('Stadt').relation.expense].map(plain)).toEqual([30, 100])
    const zero = { fixed: 0, current: 0, prepaid: 0, equity: 0, special: 0, provisions: 0, debts: 0, deferred: 0, sales: 0, otherIncome: 0, financialIncome: 0, materials: 0, staffCosts: 0, depreciation: 0, otherCosts: 0, interest: 0, taxes: 0, loans: 0, long: 0 }
    const save = (figures: object) => w.call('public.saveBodyYear', { clientId, id: by('Verkehr').id, year: 2025, staff: 40, figures: { ...zero, ...figures } })
    await expect(save({ fixed: k(700), equity: k(680) })).rejects.toThrow('nicht dieselbe Summe')
    await save({ fixed: k(700), equity: k(680), debts: k(20), sales: k(500), otherCosts: k(420) })
    await w.call('public.saveBody', { clientId, id: by('Stadt').id, bodyId: works, name: 'Stadtwerke Musterau GmbH', kind: 'company', influence: 'control', share: 80, price: k(900), nominal: k(500), texts: { purpose: 'Versorgung mit Strom, Gas und Wasser.', aim: 'Sichere Versorgung.', organs: 'Geschäftsführung: Kim Muster.' }, member: { acquired: '2025-01-01', equity: k(900), reserves: k(200) } })
    await w.call('public.saveBodyYear', { clientId, id: by('Stadt').id, year: 2025, texts: { change: 'Anteil am 1. Januar 2025 erworben.' } })
    const r = await w.call('public.holdings', { clientId, year: 2025 })
    expect(r.table.map((x: { name: string; share: number; part: number | null; result: number | null }) => [x.name.slice(0, 5), x.share, x.part && plain(x.part), x.result && plain(x.result)])).toEqual([['Stadt', 80, 400, 140], ['Verke', 25, null, 80], ['Wohnu', 10, null, null]])
    const [sheet] = r.sheets
    // 940 / 1,290; 140 / 940; (940 + 0) / 900; 350 / 940; 140 / 600.
    expect(sheet.ratios.map(([label, n]: [string, number]) => [label, Math.round(n * 10) / 10])).toEqual([['Eigenkapitalquote', 72.9], ['Eigenkapitalrentabilität', 14.9], ['Anlagendeckungsgrad 2', 104.4], ['Verschuldungsgrad', 37.2], ['Umsatzrentabilität', 23.3]])
    expect(r.texts.at(-1).text).toBe('Stadtwerke Musterau GmbH: Anteil am 1. Januar 2025 erworben.')
    expect(r.missing).toContain('Wohnungsbau Kreis GmbH: Bilanz und Ergebnis')
    await expect(pdf('beteiligungsbericht', '&final=1')).rejects.toThrow('fehlt noch')
    expect((await pdf('beteiligungsbericht', '')).slice(0, 4)).toBe('%PDF')
    expect((await w.call('public.holdings', { clientId, year: 2026 })).payouts.map((x: { amount: number }) => plain(x.amount))).toEqual([40])
  })

  test('ein Träger bleibt draußen und kommt mit allem zurück, was zu ihm eingetragen war', async () => {
    const read = () => w.call('public.groupAccounts', { clientId, year: 2026 })
    const before = await read()
    const { bodies, figures } = await w.call('public.groupBodies', { clientId, year: 2026 })
    for (const x of bodies.filter((b: { member: object | null }) => b.member)) {
      const { id, bodyId, name, kind, influence, share, price, nominal, via } = x
      const same = { id, bodyId, name, kind, influence, share, price, nominal, via }
      await body({ ...same, outside: 'Von untergeordneter Bedeutung' })
      expect((await read()).companies.map((c: { id: number }) => c.id)).not.toContain(bodyId)
      const links = await w.call('public.groupLinks', { clientId, year: 2026 })
      expect(links.valuations.filter((v: { bodyId: number }) => v.bodyId === bodyId)).toEqual([])
      const now = (await w.call('public.groupBodies', { clientId, year: 2026 })).bodies.find((b: { id: number }) => b.id === id)
      expect([now.method, now.member.acquired]).toEqual([null, x.member.acquired])
      const { method, reason, acquired, equity, reserves, reserveYears, goodwillYears } = now.member
      await body({ ...same, member: { method, reason, acquired, equity, reserves, reserveYears, goodwillYears, figures: figures.filter((f: { clientId: number }) => f.clientId === bodyId).map(({ year, equity, result, paid }: Record<string, unknown>) => ({ year, equity, result, paid })) } })
      expect(await read()).toEqual(before)
    }
  })

  test('der Gesamtabschluss steht bei der Kommune, nicht unter den Konzernen der Kanzlei', async () => {
    expect((await w.call('costing.groups', {})).filter((g: { parentId: number }) => g.parentId === clientId)).toEqual([])
    // One a firm had set up by the HGB before stays with the groups of the firm and apart from the accounts of the town.
    const own = await w.call('public.groupAccounts', { clientId, year: 2026 })
    const id = w.db.insert('consolidationGroups', { name: 'Konzern der Stadt', parentId: clientId, taxRate: 0, createdAt: '2026-01-01' })
    expect((await w.call('costing.groups', {})).filter((g: { parentId: number }) => g.parentId === clientId).map((g: { id: number }) => g.id)).toEqual([id])
    await w.call('costing.saveGroup', { id, name: 'Konzern Stadt, alt', parentId: clientId, taxRate: 0 })
    expect(await w.call('public.groupAccounts', { clientId, year: 2026 })).toEqual(own)
    await expect(w.call('costing.saveGroup', { name: 'Konzern Stadt', parentId: clientId, taxRate: 0 })).rejects.toThrow('unter Kommunal, Gesamtabschluss')
  })
})
async function pdf(name: string, query: string): Promise<string> {
  const response = await w.fetch(`public/${clientId}/${name}?year=2026${query}`)
  if (!response.ok) throw new Error(((await response.json()) as { error: string }).error)
  return new TextDecoder('latin1').decode(await response.arrayBuffer())
}
