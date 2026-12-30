import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { formOf } from '../../src/server/modules/taxes/forms/index.ts'
import { allGroups, annexOf } from '../../src/server/modules/taxes/forms/types.ts'
import { notAsked, officialLines, type SheetKind } from '../../src/server/modules/taxes/officialLines.ts'
import { getReturn } from '../../src/server/modules/taxes/store.ts'
import { figuresOf } from '../../src/server/modules/taxes/figures.ts'
import { officialSheet } from '../../src/server/modules/taxes/officialSheet.ts'
import { saveShareholder, type ShareholderInput } from '../../src/server/modules/closing/shareholders.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const open = async (c: Client, year: number, kind: string): Promise<number> => (await w.call('taxes.open', { clientId: c.id, year, kind })).id
const save = (c: Client, id: number, values: Record<string, unknown>) => w.call('taxes.save', { clientId: c.id, id, changes: Object.entries(values).map(([path, value]) => ({ path, value })) })
const add = async (c: Client, id: number, key: string, values: Record<string, unknown>): Promise<void> => {
  const { item } = await w.call('taxes.addEntry', { clientId: c.id, id, key })
  await save(c, id, Object.fromEntries(Object.entries(values).map(([field, value]) => [`${key}/${item}/${field}`, value])))
}
const sheet = (c: Client, id: number) => {
  const row = getReturn(w.db, c.id, id)
  return officialSheet(w.db, c, row, figuresOf(w.db, c, row))
}
/** "Anlage GK 90": "1.234,00", the first one of a line. */
const lines = (s: ReturnType<typeof sheet>) => s.forms.flatMap((f) => f.sections.flatMap((x) => x.rows.map((r) => [`${f.title.replace('Anlage ', '')} ${r.line ?? r.label}`, r.text] as const)))
const at = (s: ReturnType<typeof sheet>, place: string) => lines(s).filter(([p]) => p === place).map(([, text]) => text)

describe('line numbers of the official returns', () => {
  // Hilfe zu den Formularen in Mein ELSTER, help_kst_2025, help_gewst_ufa_20_2025, help_fein_2024 to 2026
  test('as the ELSTER help names them', () => {
    const line = (kind: SheetKind, year: number, id: string) => { const l = officialLines(kind, year).find((x) => x.id === id)!; return [l.form, l.line, l.share] }
    expect(line('kst', 2025, 'gk.hiddenContributions')).toEqual(['GK', '93', null])
    expect(line('kst', 2025, 'f.paidIn')).toEqual(['KSt1F', '95', null])
    expect(line('gewst', 2025, 'profit')).toEqual(['GewSt1A', '39', null])
    expect([line('fest', 2024, 'trade.special'), line('fest', 2025, 'trade.special'), line('fest', 2026, 'trade.special')]).toEqual([['FE1', '21', '83'], ['FE-G', '7', '106'], ['FE-G', '7', '106']])
    expect([line('fest', 2025, 'trade.base'), line('fest', 2026, 'trade.base')]).toEqual([['FE-G', '27', '124'], ['FE-G', '34', '131']])
  })
  test('a year without a form shows no line, only what it was before', () => {
    const profit = officialLines('kst', 2026).find((l) => l.id === 'gk.profit')!
    expect([profit.line, profit.near]).toEqual([null, '2025 war es Zeile 11'])
  })
  test('every field belongs to a line, is not asked, or is listed without one', () => {
    for (const kind of ['kst', 'gewst'] as const) {
      const form = formOf({ kind, form: null })
      const fields = new Map<string, string>(allGroups(form).flatMap((g) => g.fields.map((f) => [`${g.id}.${f.id}`, annexOf(g, f, {})] as const)))
      for (const l of [2024, 2025].flatMap((y) => officialLines(kind, y))) for (const f of l.fields) expect([f, fields.get(f)]).toEqual([f, l.form])
      for (const f of Object.keys(notAsked(kind))) expect([f, fields.has(f)]).toEqual([f, true])
    }
  })
})

test('Körperschaftsteuer: jede Zahl steht in ihrer Zeile, Summen ergeben das Einkommen', async () => {
  const c = testClient(w.db, { name: 'Zeilen GmbH', legalForm: 'gmbh', city: 'Hall' })
  saveShareholder(w.db, c, { name: 'Zeile', firstName: 'Ina', role: 'shareholder', person: 'natural', manager: true, numerator: 1, denominator: 1, nominal: 25_000_00, advance: 0, interest: 0, capitalAccount: null, privateAccounts: [], loanAccount: null, taxNumber: null, taxId: null, street: null, zip: null, city: null, since: null, until: null })
  const id = await open(c, 2025, 'kst')
  await save(c, id, {
    'result/1/profit': 80_000_00, 'result/1/taxAdjustments': 2_000_00, 'taxes/1/corporateTax': 15_000_00, 'taxes/1/soli': 825_00, 'taxes/1/tradeTax': 14_000_00,
    'refused/1/entertainment': 1_000_00, 'refused/1/fines': 200_00, 'refused/1/supervisoryBoard': 3_000_00, 'donations/1/amount': 500_00, 'loss/1/forward': 10_000_00,
    'contribution/1/opening': 5_000_00, 'contribution/1/paidIn': 1_000_00, 'withheld/1/capitalTax': 250_00, 'prepaid/1/corporateTax': 9_000_00, 'control/1/since': '2020-01-01',
  })
  await add(c, id, 'participation', { name: 'Tochter AG', kind: 'dividend', amount: 10_000_00, share: 25 })
  await add(c, id, 'participation', { name: 'Streubesitz AG', kind: 'dividend', amount: 400_00, share: 2 })
  const s = sheet(c, id)
  expect([at(s, 'Hauptvordruck KSt 1 1'), at(s, 'Hauptvordruck KSt 1 6'), at(s, 'Hauptvordruck KSt 1 22–25')]).toEqual([['Zeilen GmbH'], ['Hall'], ['Ina Zeile, 100 %']])
  expect([at(s, 'GK 11'), at(s, 'GK 81'), at(s, 'GK 82'), at(s, 'GK 84')]).toEqual([['82.000,00'], ['15.000,00'], ['825,00'], ['14.000,00']])
  // § 4 Abs. 5 Nr. 2 EStG: 30 % of 1,000 and the fine in one line; § 10 Nr. 4 KStG: half
  expect([at(s, 'GK 90'), at(s, 'GK 89'), at(s, 'GK 92')]).toEqual([['500,00'], ['1.500,00'], ['500,00']])
  expect([at(s, 'GK 156'), at(s, 'GK 160')]).toEqual([['10.000,00'], ['500,00']])
  // 82,000 + 15,000 + 825 + 14,000 + 500 + 1,500 + 500 - 9,500
  expect([at(s, 'GK 300'), at(s, 'ZVE 2')]).toEqual([['104.825,00'], ['104.825,00']])
  expect([at(s, 'ZVE 34'), at(s, 'ZVE 53'), at(s, 'ZVE 56'), at(s, 'ZVE 70')]).toEqual([['500,00'], ['104.325,00'], ['10.000,00'], ['94.325,00']])
  expect([at(s, 'Verluste 11'), at(s, 'Verluste 28'), at(s, 'KSt 1 F 42'), at(s, 'KSt 1 F Einlagekonto, Schlussbestand')]).toEqual([['10.000,00'], ['0,00'], ['5.000,00'], ['6.000,00']])
  expect(at(s, 'WA 2')).toEqual(['250,00'])
  expect(s.notes).toContain('Vorauszahlungen rechnet das Finanzamt selbst an.')
  expect(s.notes.some((n) => n.includes('Streubesitz AG') && n.includes('steuerpflichtig'))).toBe(true)
  // A figure without a line is not lost.
  await save(c, id, { 'loss/1/acquired': true, 'loss/1/percent': 60, 'loss/1/changedOn': '2025-03-01', 'loss/1/rescue': 'reserves', 'loss/1/equity': 50_000_00 })
  expect(sheet(c, id).loose.map((r) => r.label)).toContain('Eigenkapital laut Steuerbilanz')
})

test('Gewerbesteuer: Zeilen nach Jahr, volle Beträge in der Vorspalte', async () => {
  const c = testClient(w.db, { name: 'Zeilen OHG', legalForm: 'gmbh', city: 'Hall', tradeTaxRate: 400 })
  for (const [year, turnover, donation] of [[2024, '95', '92'], [2025, '94', '92a–92c']] as const) {
    const id = await open(c, year, 'gewst')
    await save(c, id, { 'profit/1/amount': 90_000_00, 'financing/1/interest': 12_000_00, 'financing/1/immovableRent': 40_000_00, 'donations/1/amount': 300_00, 'donations/1/turnoverAndWages': 900_000_00, 'reductions/1/property': 700_00 })
    const s = sheet(c, id)
    const front = 'Hauptvordruck GewSt 1 A'
    expect([at(s, `${front} 39`), at(s, `${front} 50`), at(s, `${front} 55`), at(s, `${front} ${turnover}`), at(s, `${front} ${donation}`)]).toEqual([['90.000,00'], ['12.000,00'], ['40.000,00'], ['900.000,00'], ['300,00']])
    expect(at(s, year === 2025 ? `${front} 87` : `${front} Kürzung für betrieblichen Grundbesitz`)).toEqual(['700,00'])
  }
})

test('Feststellung: Gesellschaft und jede beteiligte Person mit den Zeilen des Jahres', async () => {
  const c = testClient(w.db, { name: 'Zeilen GbR', legalForm: 'gbr', tradeTaxRate: 400 })
  const holder = (name: string): ShareholderInput => ({ name, firstName: null, role: 'unlimited', person: 'natural', manager: false, numerator: 1, denominator: 2, nominal: null, advance: 0, interest: 0, capitalAccount: null, privateAccounts: [], loanAccount: null, taxNumber: '1/2', taxId: null, street: null, zip: null, city: null, since: null, until: null })
  const [ina] = ['Ina', 'Udo'].map((name) => saveShareholder(w.db, c, holder(name)))
  const id = await open(c, 2025, 'fest')
  await save(c, id, { 'result/1/kind': 'trade', 'result/1/profit': 100_000_00, [`partner/s${ina}/advance`]: 20_000_00, 'trade/1/base': 1_400_00, 'trade/1/paid': 5_600_00, 'credits/1/donations': 200_00 })
  await add(c, id, 'special', { partner: `s${ina}`, kind: 'pay', what: 'Tätigkeit', amount: 12_000_00 })
  const s = sheet(c, id)
  expect([at(s, 'FE-G 3–4'), at(s, 'FE-G 6'), at(s, 'FE-G 7'), at(s, 'FE-G 27')]).toEqual([['80.000,00'], ['20.000,00'], ['12.000,00'], ['1.400,00']])
  expect([at(s, 'FE-G 103'), at(s, 'FE-G 105'), at(s, 'FE-G 106'), at(s, 'FE-G 124')]).toEqual([['40.000,00', '40.000,00'], ['20.000,00'], ['12.000,00'], ['700,00', '700,00']])
  expect([at(s, 'FE-Sonstiges 4–10'), at(s, 'FE-Sonstiges 49–55')]).toEqual([['200,00'], ['100,00', '100,00']])
  expect([at(s, 'FB 3'), at(s, 'FB 18')]).toEqual([['1', '2'], ['1/2', '1/2']])
  expect(s.loose).toEqual([])
  // Until 2024 the same figures stood on the annexes FE 1 and FE 3.
  const before = await open(c, 2024, 'fest')
  await save(c, before, { 'result/1/kind': 'free', 'result/1/profit': 10_000_00 })
  expect([at(sheet(c, before), 'FE 1 42–43'), at(sheet(c, before), 'FE 1 104')]).toEqual([['10.000,00'], ['5.000,00', '5.000,00']])
})

test('Eingabehilfe als PDF und Tabelle folgt dem amtlichen Blatt', async () => {
  const c = testClient(w.db, { name: 'Tabelle GmbH', legalForm: 'gmbh', city: 'Hall' })
  const id = await open(c, 2025, 'kst')
  await save(c, id, { 'result/1/profit': 1_000_00, 'refused/1/entertainment': 100_00 })
  const text = await (await w.fetch(`taxes/${c.id}/${id}/entry-aid.csv`)).text()
  expect(text).toContain('"Anlage GK";;"90";;')
  expect(text).toContain('"30,00"')
  expect(new TextDecoder().decode((await (await w.fetch(`taxes/${c.id}/${id}/entry-aid.pdf`)).arrayBuffer()).slice(0, 5))).toBe('%PDF-')
})
