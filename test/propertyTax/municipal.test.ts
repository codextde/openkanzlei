import { beforeAll, describe, expect, test } from 'bun:test'
import { emptyBuilding, emptyFacts } from '../../src/core/tax/property/types.ts'
import { propertyRate, readMunicipalRates } from '../../src/core/tax/property/municipal.ts'
import { person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

const lines = (text: string) => text.trim().split('\n').map((l) => l.split(';'))

describe('Hebesätze der Gemeinden', () => {
  test('file of the Statistisches Bundesamt: one line of headings', () => {
    const { rates, year } = readMunicipalRates(lines(`AGS;Name;Grundsteuer A;Grundsteuer B;Gewerbesteuer;Bevölkerung zum 30.06.2024
01001000;Flensburg, kreisfreie Stadt;600;690;410;96081
09162000;München, Landeshauptstadt;535;535;490;1512491`))
    expect(year).toBe(2024)
    expect(rates[0]).toEqual({ ags: '01001000', name: 'Flensburg, kreisfreie Stadt', a: 60_000, b: 69_000, homes: null, other: null, c: null, trade: 41_000 })
  })
  test('file of the regional statistics: headings in several lines, revenue beside the rates, cities with five digits', () => {
    const { rates, year } = readMunicipalRates(lines(`Realsteuervergleich - Jahressumme;;;;;;
Stichtag 31.12.2025;;;;;;
;;Istaufkommen;;Hebesätze;;
;;Grundsteuer A;Gewerbesteuer;Grundsteuer A;Grundsteuer B;Gewerbesteuer
05112;Duisburg, kreisfreie Stadt;11;300000;260;886;520
05154;Kleve, Kreis;900;100000;250;500;420
05154004;Bedburg-Hau;50;4000;250;-;418`))
    expect(year).toBe(2025)
    expect(rates.map((r) => [r.ags, r.a, r.b, r.trade])).toEqual([['05112000', 26_000, 88_600, 52_000], ['05154004', 25_000, null, 41_800]])
  })
  test('§ 25 GrStG and state law: own rates for homes, other property and building land', () => {
    const [r] = readMunicipalRates(lines(`Gemeindeschlüssel;Gemeinde;Hebesatz Grundsteuer A;Hebesatz Grundsteuer B Wohngrundstücke;Hebesatz Grundsteuer B Nichtwohngrundstücke;Hebesatz Grundsteuer C;Hebesatz Gewerbesteuer
05113000;Essen, Stadt;255;655;1290;;480`)).rates
    expect(r).toMatchObject({ b: null, homes: 65_500, other: 129_000, c: null, trade: 48_000 })
    expect(['farm', 'single', 'business', 'vacant'].map((k) => propertyRate(r!, k as 'farm'))).toEqual([25_500, 65_500, 129_000, 129_000])
  })
  test('thousands with a point: 1.290 is 1290 %, not 1,29 %', () => {
    const { rates, doubts } = readMunicipalRates(lines(`AGS;Name;Hebesatz Grundsteuer B Wohngrundstücke;Hebesatz Grundsteuer B Nichtwohngrundstücke;Hebesatz Gewerbesteuer
05113000;Essen, Stadt;655;1.290;480
05112000;Duisburg, Stadt;886;1.469,5;520,0`))
    expect(rates.map((r) => [r.homes, r.other, r.trade])).toEqual([[65_500, 129_000, 48_000], [88_600, 146_950, 52_000]])
    expect(doubts).toEqual([])
  })
  test('rates nobody has are left out and named; no tax at all is a rate', () => {
    const { rates, doubts } = readMunicipalRates(lines(`AGS;Name;Hebesatz Grundsteuer A;Hebesatz Grundsteuer B;Hebesatz Gewerbesteuer
05113000;Essen, Stadt;1.29;1290;480
05112000;Duisburg, Stadt;0;88600;-`))
    expect(rates.map((r) => [r.a, r.b, r.trade])).toEqual([[null, 129_000, 48_000], [0, null, null]])
    expect(doubts).toEqual(['Essen, Stadt: Grundsteuer A 1,29 %', 'Duisburg, Stadt: Grundsteuer B 88.600 %'])
  })
  test('a list saved by Excel: the zero in front of the states 01 to 09 is gone', () => {
    const { rates } = readMunicipalRates(lines(`AGS;Name;Hebesatz Grundsteuer A;Hebesatz Gewerbesteuer
2;Hamburg;225;470
5112;Duisburg, kreisfreie Stadt;260;520
5113000;Essen, Stadt;255;480
5154;Kleve, Kreis;250;420
5154004;Bedburg-Hau;250;418
11;Berlin;150;410
14511000;Chemnitz, Stadt;350;450`))
    expect(rates.map((r) => r.ags)).toEqual(['02000000', '05112000', '05113000', '05154004', '11000000', '14511000'])
  })
  test('the key column is the one full of keys, not an amount with as many digits', () => {
    const { rates } = readMunicipalRates(lines(`Schlüssel;Gemeinde;Istaufkommen Gewerbesteuer;Hebesatz Gewerbesteuer
DG;Deutschland;75265000;407
05113000;Essen, Stadt;421;480
05112000;Duisburg, Stadt;30912;520`))
    expect(rates.map((r) => [r.ags, r.trade])).toEqual([['05113000', 48_000], ['05112000', 52_000]])
  })
  test('refuses a file without municipalities', () => {
    expect(() => readMunicipalRates(lines('Konto;Betrag\n1200;5'))).toThrow('Gemeindeschlüssel')
  })
})

let w: World
let clientId: number
beforeAll(async () => {
  w = await world()
  clientId = testClient(w.db, { state: 'NW' }).id
})
const upload = (text: string, year: number, more: Record<string, string> = {}) => {
  const form = new FormData()
  form.set('file', new File([text], 'hebesaetze.csv'))
  form.set('year', String(year))
  for (const [k, v] of Object.entries(more)) form.set(k, v)
  return w.fetch('propertyTax/municipal', { method: 'POST', body: form })
}
test('kept per year: the firm reads a file in, its properties follow with one click', async () => {
  const facts = { ...emptyFacts('single'), zones: [{ area: 400, price: 25_000, stage: 'ready', separate: false }], buildings: [{ ...emptyBuilding('Haus'), year: 1995, homes: [{ count: 0, area: 0 }, { count: 0, area: 0 }, { count: 1, area: 120 }] }] }
  const place = { name: 'Haus', state: 'NW', street: '', zip: '', place: 'Essen', taxOffice: '', fileNumber: '', usage: '', ownership: 0, soldOn: null, note: null, parcels: [], owners: [] }
  const { id } = await w.call('propertyTax.save', { clientId, ...place, facts, rate: 60_000 })
  // Without a file only the open data of 2024 is known; its property tax rates ended with the reform.
  expect((await w.call('propertyTax.municipal', { clientId, state: 'NW', place: 'essen', year: 2026 }))[0]).toMatchObject({ ags: '05113000', year: 2024, trade: 48_000 })
  const file = 'AGS;Name;Grundsteuer A;Grundsteuer B Wohngrundstücke;Grundsteuer B Nichtwohngrundstücke;Gewerbesteuer\n05113000;Essen, Stadt;255;655;1290;480\n05112000;Duisburg, Stadt;260;886;1469;520\n'
  expect((await upload(file, 2026)).status).toBe(200)
  expect(await w.call('propertyTax.municipalYears', {})).toMatchObject([{ year: 2026, count: 2 }])
  const row = async (year: number) => (await w.call('propertyTax.list', { clientId, year })).rows.find((r: any) => r.id === id)
  expect(await row(2025)).toMatchObject({ rate: 60_000, offered: null })
  expect(await row(2026)).toMatchObject({ rate: 60_000, offered: 65_500 })
  expect(await w.call('propertyTax.takeRates', { clientId, year: 2026 })).toEqual({ count: 1 })
  expect(await row(2026)).toMatchObject({ rate: 65_500, offered: null })
  expect(await row(2025)).toMatchObject({ rate: 60_000 })
  // The same file again changes nothing.
  await upload(file, 2026)
  expect(await w.call('propertyTax.municipalYears', {})).toMatchObject([{ year: 2026, count: 2 }])
})
test('asks before it reads a list with rates nobody has', async () => {
  const file = 'AGS;Name;Grundsteuer B;Gewerbesteuer\n5315000;Köln, Stadt;4.75;475\n5314000;Bonn, Stadt;1.200;530\n'
  expect(await (await upload(file, 2027)).json()).toEqual({ count: 0, year: 2027, doubts: ['Köln, Stadt: Grundsteuer B 4,75 %'] })
  expect((await w.call('propertyTax.municipalYears', {})).some((y: { year: number }) => y.year === 2027)).toBe(false)
  expect(await (await upload(file, 2027, { without: '1' })).json()).toEqual({ count: 2, year: 2027, doubts: [] })
  const rate = async (place: string) => (await w.call('propertyTax.municipal', { clientId, state: 'NW', place, year: 2027 }))[0]
  expect(await rate('Köln')).toMatchObject({ ags: '05315000', b: null, trade: 47_500 })
  expect(await rate('Bonn')).toMatchObject({ ags: '05314000', b: 120_000 })
})
test('the lists belong to the whole firm: staff and administration of one site only read them', async () => {
  const site = w.db.insert('sites', { name: 'Süd', createdAt: '2026-01-01' })
  const perms = { stammdaten: 'read', steuern: 'write' }
  const count = () => w.db.value<number>('SELECT COUNT(*) FROM municipalRates WHERE year = 2028')
  const form = () => {
    const f = new FormData()
    f.set('file', new File(['AGS;Name;Grundsteuer B;Gewerbesteuer\n05113000;Essen, Stadt;700;480\n'], 'a.csv'))
    f.set('year', '2028')
    return { method: 'POST', body: f }
  }
  const south = await person(w, { email: 'sued@firm.example', kind: 'staff', role: 'staff', siteId: site, perms, clients: [] })
  const lead = await person(w, { email: 'leitung@firm.example', kind: 'staff', role: 'admin', siteId: site, perms, clients: [] })
  const whole = await person(w, { email: 'alle@firm.example', kind: 'staff', role: 'staff', perms, clients: [] })
  expect((await whole.fetch('propertyTax/municipal', form())).status).toBe(200)
  for (const one of [south, lead]) {
    expect((await one.fetch('propertyTax/municipal', form())).status).toBe(403)
    await expect(one.call('propertyTax.removeMunicipal', { year: 2028 })).rejects.toThrow('ganze Kanzlei')
    expect(await one.call('propertyTax.municipalYears', {})).toContainEqual(expect.objectContaining({ year: 2028 }))
  }
  expect(count()).toBe(1)
  await whole.call('propertyTax.removeMunicipal', { year: 2028 })
  expect(count()).toBe(0)
})
