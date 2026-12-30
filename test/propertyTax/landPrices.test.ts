import { describe, expect, test } from 'bun:test'
import { insideOf, landServices, matches, pricesAt } from '../../src/core/tax/property/landPrices.ts'
import type { State } from '../../src/core/tax/est.ts'
import { landPrices } from '../../src/server/modules/propertyTax/landPrices.ts'

/** Shortened answers of the services as of 30 December 2026. */
const parcel = (id: string, from: [number, number], prefix = '') => `<wfs:FeatureCollection xmlns:wfs="w" xmlns:gml="g" xmlns:ave="a" xmlns="a"><wfs:member><${prefix}Flurstueck gml:id="x"><${prefix}flstkennz>${id}</${prefix}flstkennz><${prefix}gemeinde>Musterstadt</${prefix}gemeinde><${prefix}lagebeztxt>Marktplatz 1; Am Tor 2</${prefix}lagebeztxt><${prefix}flaeche>400.0</${prefix}flaeche><gml:Polygon><gml:exterior><gml:LinearRing><gml:posList>${[[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]].map(([e, n]) => `${from[0] + e!} ${from[1] + n!}`).join(' ')}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></${prefix}Flurstueck></wfs:member></wfs:FeatureCollection>`
const answers: Record<string, [state: State, id: string, values: string | string[], price: number, use: string]> = {
  Berlin: ['BE', '11000181900564____', JSON.stringify({ features: [{ properties: { brw: 15000, nutzung: 'M1 - Kerngebiet', stichtag: '2022-01-01', brwid: '1095', gfz: 4.5 }, geometry: null }] }), 1_500_000, 'M1 - Kerngebiet, GFZ 4,5'],
  Brandenburg: ['BB', '12050100600720______', JSON.stringify({ features: [{ properties: { bodenrichtwert: 0.7, bodenrichtwertNummer: '00407501', bodenrichtwertzoneName: 'Forst', stichtag: '2022-01-01', nutzung: { art: '2800' } } }, { properties: { bodenrichtwert: 1200, bodenrichtwertNummer: '00402051', bodenrichtwertzoneName: 'Potsdamer Mitte', stichtag: '2022-01-01', nutzung: { art: '1230' } } }] }), 120_000, 'Mischgebiet, Potsdamer Mitte'],
  Hamburg: ['HH', '020101___01658______', ['<c xmlns:app="a"><app:jahrgang>2022</app:jahrgang><app:nutzungsart>{ "nutzungen": [ { "richtwertnummer":"01510239", "nutzungsart":"BH" } ] }</app:nutzungsart></c>', '<c xmlns:app="a"><m><app:lgv_brw_zoniert_alle><app:jahrgang>2022</app:jahrgang><app:richtwertnummer>01510239</app:richtwertnummer><app:richtwert_euro>10577.60</app:richtwert_euro><app:nutzung_kombiniert>BH Bürohäuser</app:nutzung_kombiniert></app:lgv_brw_zoniert_alle></m></c>'], 1_057_760, 'Bürohäuser'],
  Niedersachsen: ['NI', '034880048000120005__', '<c xmlns:boris="b"><m><boris:BR_BodenrichtwertZonal><boris:bodenrichtwertNummer>04305007</boris:bodenrichtwertNummer><boris:bodenrichtwert>1100.0</boris:bodenrichtwert><boris:stichtag>2022-01-01</boris:stichtag><boris:bodenrichtwertArt>1</boris:bodenrichtwertArt><boris:nutzung><boris:BR_Nutzung><boris:art>MK</boris:art></boris:BR_Nutzung></boris:nutzung></boris:BR_BodenrichtwertZonal></m></c>', 110_000, 'Kerngebiet'],
  'Nordrhein-Westfalen': ['NW', '05346804000522______', JSON.stringify({ features: [{ properties: { BRW: '5800', STAG: '2026-01-01', HBRW: '7300,50', HTAG: '2022-01-01', WNUM: '31370', NUTA: 'MK', ORTST: 'Hafen' } }] }), 730_050, 'Kerngebiet, Hafen'],
  Sachsen: ['SN', '140208___02321000102', '<msGMLOutput><brw_bauland_2022_layer><brw_bauland_2022_feature><BODENRICHTWERT_TEXT>1.050</BODENRICHTWERT_TEXT><BODENRICHTWERTNUMMER>61270150</BODENRICHTWERTNUMMER><NUTZUNG_TEXT>gemischte Baufläche</NUTZUNG_TEXT><STICHTAG_TXT>01.01.2022</STICHTAG_TXT></brw_bauland_2022_feature></brw_bauland_2022_layer></msGMLOutput>', 105_000, 'gemischte Baufläche'],
  Thüringen: ['TH', '16010300500233______', '<c xmlns:boris="b"><m><boris:bodenrichtwertzone><boris:BODENRICHTWERT>105</boris:BODENRICHTWERT><boris:BODENRICHTWERTNUMMER>186022</boris:BODENRICHTWERTNUMMER><boris:STICHTAG>2022-01-01</boris:STICHTAG><boris:NUTZUNG_ART>Gewerbegebiet (GE)</boris:NUTZUNG_ART></boris:bodenrichtwertzone><boris:bodenrichtwertzone><boris:BODENRICHTWERT>120</boris:BODENRICHTWERT><boris:BODENRICHTWERTNUMMER>186022</boris:BODENRICHTWERTNUMMER><boris:STICHTAG>2024-01-01</boris:STICHTAG><boris:NUTZUNG_ART>Gewerbegebiet (GE)</boris:NUTZUNG_ART></boris:bodenrichtwertzone></m></c>', 10_500, 'Gewerbegebiet'],
}
const keyOf = (id: string) => ({ district: "Muster 'Stadt'", field: id.slice(6, 9).replace(/_/g, ''), parcel: [id.slice(9, 14), id.slice(14, 18)].map((s) => s.replace(/_/g, '').replace(/^0+/, '')).filter(Boolean).join('/') })

describe('Bodenrichtwerte (§ 196 BauGB)', () => {
  test.each(Object.entries(answers))('%s: parcel, place, value of 1 January 2022', async (_, [state, id, values, price, use]) => {
    const asked: string[] = []
    const list = [state === 'BE' ? JSON.stringify({ features: [{ properties: { fsko: id, afl: 400, namgem: 'Mitte' }, geometry: { coordinates: [[[[390000, 5800000], [390020, 5800000], [390020, 5800020], [390000, 5800020]]]] } }] }) : parcel(id, [390_000, 5_800_000], state === 'HH' ? 'ave:' : ''), ...[values].flat()]
    const r = await landPrices(state, keyOf(id), '2022-01-01', async (address) => (asked.push(address), list.shift() ?? null))
    expect(r.parcel).toMatchObject({ id, area: 400 })
    expect(r.prices[0]).toMatchObject({ price, use, date: '2022-01-01' })
    // Only the parcel and the middle of its area leave the house.
    expect(asked.every((a) => new URL(a).protocol === 'https:')).toBe(true)
    expect(decodeURIComponent(asked[0]!)).toContain(state === 'BE' ? "namgmk='Muster ''Stadt'''" : 'Muster &#39;Stadt&#39;')
    expect(decodeURIComponent(asked[1]!)).toMatch(/3900(00|09|10)/)
  })
  test('§ 179 Satz 3 BewG: the last value before the day, from an earlier year when the year has none', async () => {
    const one = (date: string, price: number) => ({ date, price, zone: '1', use: '' })
    expect(pricesAt([one('2022-01-01', 100), one('2024-01-01', 120), one('2026-01-01', 150)], '2025-06-30')).toEqual([one('2024-01-01', 120)])
    const [, id, values] = answers['Brandenburg']!
    const asked: string[] = []
    const list = [parcel(id, [390_000, 5_800_000]), null, values as string]
    await landPrices('BB', keyOf(id), '2023-05-01', async (address) => (asked.push(address), list.shift() ?? null))
    expect(asked.slice(1).map((a) => new URL(a).searchParams.get('datetime'))).toEqual(['2023-01-01', '2022-01-01'])
  })
  test('says what is missing', async () => {
    const [, id] = answers['Brandenburg']!
    const none = async () => null
    await expect(landPrices('HE', keyOf(id), '2022-01-01', none)).rejects.toThrow('keinen freien Dienst')
    await expect(landPrices('BB', { ...keyOf(id), parcel: '' }, '2022-01-01', none)).rejects.toThrow('Gemarkung und Flurstück')
    await expect(landPrices('BB', { ...keyOf(id), parcel: '721' }, '2022-01-01', async () => parcel(id, [0, 0]))).rejects.toThrow('kein Flurstück 721')
    await expect(landPrices('BB', keyOf(id), '2022-01-01', async () => '<html>')).rejects.toThrow('antwortet gerade nicht')
  })
  test('Flurstückskennzeichen: numerator, denominator and Flur', () => {
    const key = { district: 'x', field: '48', parcel: '12/5' }
    expect([matches('034880048000120005__', key), matches('034880048000120006__', key), matches('034880047000120005__', key), matches('034880047000120005__', { ...key, field: '' }), matches('03488004800012______', key)]).toEqual([true, false, false, true, false])
  })
  test('a place inside, also for an area whose centre lies outside', () => {
    // A horseshoe, open to the right: the centre (5, 5) is in the gap.
    const at = insideOf([[[0, 0], [10, 0], [10, 2], [2, 2], [2, 8], [10, 8], [10, 10], [0, 10]]])!
    expect(at[0]).toBeCloseTo(1, 1)
    // A yard in the middle does not count.
    const [east] = insideOf([[[0, 0], [30, 0], [30, 10], [0, 10]], [[10, 1], [20, 1], [20, 9], [10, 9]]])!
    expect(east < 10 || east > 20).toBe(true)
  })
  test('seven states', () => expect(Object.keys(landServices).sort()).toEqual(['BB', 'BE', 'HH', 'NI', 'NW', 'SN', 'TH']))
})
