import type { IsoDate } from '../../dates.ts'
import { type XmlElement, parseXml } from '../../einvoice/rules/xml.ts'
import { type Cents, parseDecimal } from '../../money.ts'
import type { State } from '../est.ts'
import type { Parcel } from './form.ts'

/**
 * Bodenrichtwerte (§ 196 BauGB, § 179 BewG) from the open services of the states: the land register gives the place of a parcel, the second service the zones at that place.
 * Checked on 30 December 2026: open licence, no access limits and no ban in robots.txt. Hesse forbids programs, Rhineland-Palatinate refuses them; for the others no open service with values is known.
 */
export type ParcelKey = Pick<Parcel, 'district' | 'field' | 'parcel'>
type Point = [east: number, north: number]
export interface FoundParcel { id: string; area: number; where: string; at: Point }
export interface LandPrice { price: Cents; date: IsoDate; zone: string; use: string }
interface Service {
  source: string
  licence: string
  page: string
  parcels: (key: ParcelKey) => string
  readParcels: (text: string) => FoundParcel[]
  /** Addresses in the order to ask them; the first with an answer counts. */
  prices: (at: Point, date: IsoDate) => string[]
  /** Hamburg names the zones first and their values in a second answer. */
  values?: (text: string) => string | null
  readPrices: (text: string, date: IsoDate) => LandPrice[]
}

const enc = encodeURIComponent
const query = (base: string, values: Record<string, string>) => `${base}?${Object.entries(values).map(([k, v]) => `${k}=${enc(v)}`).join('&')}`
const text = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`)
/** Values are found for every year or for every second year (§ 196 Abs. 1 Satz 5 BauGB). */
const yearsBefore = (date: IsoDate) => [0, 1, 2].map((n) => Number(date.slice(0, 4)) - n)
const cents = (value: string | undefined): Cents => Math.round((parseDecimal(value ?? '') ?? 0) * 100)
const amount = (value: string | undefined): Cents => Math.round(Number(value ?? 0) * 100)

/** Numerator and denominator of a parcel such as 12/5. */
const numbers = (parcel: string): [string, string] => { const [a = '', b = ''] = parcel.replace(/\s/g, '').split('/'); return [a.replace(/^0+/, ''), b.replace(/^0+/, '')] }
export const isParcel = (key: ParcelKey): boolean => Boolean(key.district.trim()) && /^\d+$/.test(numbers(key.parcel)[0]) && /^\d*$/.test(numbers(key.parcel)[1])

const deep = (e: XmlElement, name: string): XmlElement[] => e.children.flatMap((c) => (c.name === name ? [c] : deep(c, name)))
const value = (e: XmlElement, name: string): string => deep(e, name)[0]?.text.trim() ?? ''

/** A place inside the area: the middle of the widest stretch on a line through it. The centre itself can lie outside. */
export function insideOf(rings: Point[][]): Point | null {
  const norths = rings.flatMap((r) => r.map((p) => p[1]))
  if (!norths.length) return null
  const [low, high] = [Math.min(...norths), Math.max(...norths)]
  let best: { at: Point; width: number } | null = null
  for (const part of [0.5, 0.3, 0.7]) {
    // Off the round figure, so that the line meets no corner.
    const north = low + (high - low) * (part + 0.0013)
    const cuts = rings.flatMap((r) => r.flatMap((a, i) => {
      const b = r[(i + 1) % r.length]!
      return a[1] > north === b[1] > north ? [] : [a[0] + ((north - a[1]) / (b[1] - a[1])) * (b[0] - a[0])]
    })).sort((a, b) => a - b)
    for (let i = 0; i + 1 < cuts.length; i += 2) if (!best || cuts[i + 1]! - cuts[i]! > best.width) best = { at: [(cuts[i]! + cuts[i + 1]!) / 2, north], width: cuts[i + 1]! - cuts[i]! }
  }
  return best && [Math.round(best.at[0] * 100) / 100, Math.round(best.at[1] * 100) / 100]
}

const pairs = (list: number[]): Point[] => Array.from({ length: list.length >> 1 }, (_, i) => [list[2 * i]!, list[2 * i + 1]!])
const simple = 'http://repository.gdi-de.org/schemas/adv/produkt/alkis-vereinfacht'
const deegree = 'xmlns(app,http://www.deegree.org/app)'
/** Parcels in the simplified schema all states share (ALKIS-vereinfacht); its first version has the number only inside the key of the parcel. */
const register = (base: string, version: '1.0' | '2.0' = '2.0') => ({
  parcels: (key: ParcelKey) => {
    const [numerator, denominator] = numbers(key.parcel)
    const name = `<fes:PropertyIsEqualTo><fes:ValueReference>ave:gemarkung</fes:ValueReference><fes:Literal>${text(key.district.trim())}</fes:Literal></fes:PropertyIsEqualTo>`
    const number = version === '2.0' ? `<fes:PropertyIsEqualTo><fes:ValueReference>ave:flstnrzae</fes:ValueReference><fes:Literal>${numerator}</fes:Literal></fes:PropertyIsEqualTo>`
      : `<fes:PropertyIsLike wildCard="*" singleChar="?" escapeChar="!"><fes:ValueReference>ave:flstkennz</fes:ValueReference><fes:Literal>?????????${numerator.padStart(5, '0')}${denominator ? denominator.padStart(4, '0') : '____'}*</fes:Literal></fes:PropertyIsLike>`
    return query(base, { SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: 'ave:Flurstueck', NAMESPACES: `xmlns(ave,${simple}/${version})`, COUNT: '500', FILTER: `<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0" xmlns:ave="${simple}/${version}"><fes:And>${name}${number}</fes:And></fes:Filter>` })
  },
  readParcels: (answer: string): FoundParcel[] => deep(parseXml(answer), 'Flurstueck').flatMap((f) => {
    const at = insideOf(deep(f, 'posList').map((p) => pairs(p.text.trim().split(/\s+/).map(Number))))
    return at ? [{ id: value(f, 'flstkennz'), area: Math.round(Number(value(f, 'flaeche'))), where: [value(f, 'lagebeztxt').split(';')[0], value(f, 'gemeinde')].filter(Boolean).join(', '), at }] : []
  }),
})
/** Flurstückskennzeichen: state 2, Gemarkung 4, Flur 3, numerator 5, denominator 4 digits. */
export function matches(id: string, key: ParcelKey): boolean {
  const part = (from: number, to: number) => id.slice(from, to).replace(/_/g, '').replace(/^0+/, '')
  const [numerator, denominator] = numbers(key.parcel)
  const field = key.field.replace(/\D/g, '').replace(/^0+/, '')
  return part(9, 14) === numerator && part(14, 18) === denominator && (!field || part(6, 9) === field)
}

/** Anlage 5 ImmoWertV: kinds of use, with the number AAA 7 gives them. */
const uses: [number: string, code: string, label: string][] = [
  ['1100', 'W', 'Wohnbaufläche'], ['1110', 'WS', 'Kleinsiedlungsgebiet'], ['1120', 'WR', 'reines Wohngebiet'], ['1130', 'WA', 'allgemeines Wohngebiet'], ['1140', 'WB', 'besonderes Wohngebiet'], ['1200', 'M', 'gemischte Baufläche'], ['1210', 'MD', 'Dorfgebiet'], ['1220', 'MDW', 'dörfliches Wohngebiet'], ['1230', 'MI', 'Mischgebiet'], ['1240', 'MK', 'Kerngebiet'], ['1250', 'MU', 'urbanes Gebiet'],
  ['1300', 'G', 'gewerbliche Baufläche'], ['1310', 'GE', 'Gewerbegebiet'], ['1320', 'GI', 'Industriegebiet'], ['1400', 'S', 'Sonderbaufläche'], ['1410', 'SE', 'Sondergebiet für Erholung'], ['1420', 'SO', 'sonstiges Sondergebiet'], ['1500', 'GB', 'Baufläche für Gemeinbedarf'], ['2000', 'L', 'landwirtschaftliche Fläche'], ['2100', 'A', 'Acker'], ['2200', 'GR', 'Grünland'], ['2300', 'EGA', 'Erwerbsgartenbau'], ['2400', 'SK', 'Sonderkulturen'],
  ['2500', 'WG', 'Weingarten'], ['2600', 'KUP', 'Kurzumtriebsplantage, Agroforst'], ['2700', 'UN', 'Unland, Geringstland, Bergweide, Moor'], ['2800', 'F', 'Forst'], ['3010', 'PG', 'private Grünfläche'], ['3020', 'KGA', 'Kleingarten'], ['3030', 'FGA', 'Freizeitgarten'], ['3040', 'CA', 'Campingplatz'], ['3050', 'SPO', 'Sportfläche'], ['3060', 'SG', 'sonstige private Fläche'], ['3070', 'FH', 'Friedhof'], ['3080', 'WF', 'Wasserfläche'],
  ['3090', 'FP', 'Flugplatz'], ['3100', 'PP', 'privater Parkplatz'], ['3110', 'LG', 'Lagerfläche'], ['3120', 'AB', 'Abbauland'], ['3130', 'GF', 'Gemeinbedarf, kein Bauland'], ['3140', 'SN', 'Sondernutzung'],
]
const useOf = (key: string) => uses.find(([number, code]) => number === key || code === key)?.[2] ?? key

interface Collection<T> { features: { properties: T; geometry: { coordinates: number[][][][] } | null }[] }
const around = ([e, n]: Point, by = 0.2) => [e - by, n - by, e + by, n + by].map((x) => x.toFixed(2)).join(',')
/** Question to a map service: what lies under the middle of a small picture? */
const under = (base: string, layers: string, crs: string, at: Point, format: string) => query(base, { SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetFeatureInfo', LAYERS: layers, QUERY_LAYERS: layers, STYLES: '', FORMAT: 'image/png', INFO_FORMAT: format, FEATURE_COUNT: '20', CRS: crs, BBOX: around(at, 10), WIDTH: '101', HEIGHT: '101', I: '50', J: '50' })

export const landServices: Partial<Record<State, Service>> = {
  BE: {
    source: 'Geoportal Berlin, Bodenrichtwerte und ALKIS', licence: 'dl-de/zero-2-0', page: 'https://fbinter.stadt-berlin.de/boris/',
    parcels: (key) => query('https://gdi.berlin.de/services/wfs/alkis_flurstuecke', { SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: 'alkis_flurstuecke:flurstuecke', OUTPUTFORMAT: 'application/json', COUNT: '500', CQL_FILTER: `namgmk='${key.district.trim().replaceAll("'", "''")}' AND zae='${numbers(key.parcel)[0]}'` }),
    readParcels: (answer) => (JSON.parse(answer) as Collection<{ fsko: string; afl: number; namgem: string }>).features.flatMap(({ properties: p, geometry }) => {
      const at = insideOf((geometry?.coordinates ?? []).flat().map((ring) => ring as Point[]))
      return at ? [{ id: p.fsko, area: Math.round(p.afl), where: `Berlin-${p.namgem}`, at }] : []
    }),
    prices: (at, date) => yearsBefore(date).map((y) => query(`https://gdi.berlin.de/services/wfs/brw${y}`, { SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: `brw${y}:${y > 2025 ? `brw${y}` : `brw_${y}`}_vector`, OUTPUTFORMAT: 'application/json', PROPERTYNAME: 'brw,nutzung,stichtag,brwid,gfz', CQL_FILTER: `INTERSECTS(geom,POINT(${at.join(' ')}))` })),
    readPrices: (answer) => (JSON.parse(answer) as Collection<{ brw: number; nutzung: string; stichtag: string; brwid: string; gfz: number | null }>).features.map(({ properties: p }) => ({ price: amount(String(p.brw)), date: p.stichtag.slice(0, 10), zone: p.brwid, use: `${p.nutzung}${p.gfz ? `, GFZ ${String(p.gfz).replace('.', ',')}` : ''}` })),
  },
  BB: {
    source: '© GeoBasis-DE/LGB', licence: 'dl-de/by-2-0', page: 'https://www.boris-brandenburg.de/', ...register('https://isk.geobasis-bb.de/ows/alkis_vereinf_wfs'),
    prices: (at, date) => yearsBefore(date).map((y) => query('https://ogc-api.geobasis-bb.de/boris/collections/br_bodenrichtwert/items', { f: 'json', limit: '50', bbox: around(at), 'bbox-crs': 'http://www.opengis.net/def/crs/EPSG/0/25833', datetime: `${y}-01-01` })),
    readPrices: (answer) => (JSON.parse(answer) as Collection<{ bodenrichtwert: number; bodenrichtwertNummer: string; bodenrichtwertzoneName?: string; stichtag: string; nutzung?: { art?: string } }>).features.map(({ properties: p }) => ({ price: amount(String(p.bodenrichtwert)), date: p.stichtag, zone: p.bodenrichtwertNummer, use: [useOf(p.nutzung?.art ?? ''), p.bodenrichtwertzoneName].filter(Boolean).join(', ') })),
  },
  HH: {
    source: 'Freie und Hansestadt Hamburg, Landesbetrieb Geoinformation und Vermessung', licence: 'dl-de/by-2-0', page: 'https://geoportal-hamburg.de/boris/', ...register('https://geodienste.hamburg.de/WFS_HH_ALKIS_vereinfacht'),
    prices: (at, date) => yearsBefore(date).map((y) => query('https://geodienste.hamburg.de/HH_WFS_Bodenrichtwerte', { SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: `app:v_brw_zonen_geom_flaeche_${y}`, NAMESPACES: deegree, COUNT: '10', BBOX: `${around(at)},EPSG:25832` })),
    values: (answer) => {
      const found = parseXml(answer)
      const zones = deep(found, 'nutzungsart').flatMap((n) => (JSON.parse(n.text) as { nutzungen: { richtwertnummer: string }[] }).nutzungen.map((u) => u.richtwertnummer))
      const equal = (name: string, wanted: string) => `<fes:PropertyIsEqualTo><fes:ValueReference>app:${name}</fes:ValueReference><fes:Literal>${text(wanted)}</fes:Literal></fes:PropertyIsEqualTo>`
      const any = zones.map((z) => equal('richtwertnummer', z)).join('')
      return zones.length ? query('https://geodienste.hamburg.de/HH_WFS_Bodenrichtwerte', { SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: 'app:lgv_brw_zoniert_alle', NAMESPACES: deegree, COUNT: '50', FILTER: `<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0" xmlns:app="http://www.deegree.org/app"><fes:And>${equal('jahrgang', value(found, 'jahrgang'))}${zones.length > 1 ? `<fes:Or>${any}</fes:Or>` : any}</fes:And></fes:Filter>` }) : null
    },
    readPrices: (answer) => deep(parseXml(answer), 'lgv_brw_zoniert_alle').map((f) => ({ price: amount(value(f, 'richtwert_euro')), date: `${value(f, 'jahrgang')}-01-01`, zone: value(f, 'richtwertnummer'), use: value(f, 'nutzung_kombiniert').replace(/^[A-Z ]+ /, '') })),
  },
  NI: {
    source: '© GDI-NI, LGLN', licence: 'dl-de/by-2-0, CC BY 4.0', page: 'https://immobilienmarkt.niedersachsen.de/bodenrichtwerte', ...register('https://opendata.lgln.niedersachsen.de/doorman/noauth/alkis_wfs_einfach'),
    prices: (at, date) => yearsBefore(date).map((y) => query(`https://opendata.lgln.niedersachsen.de/doorman/noauth/boris_${y}_wfs`, { SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: 'boris:BR_BodenrichtwertZonal', COUNT: '50', BBOX: `${around(at)},urn:ogc:def:crs:EPSG::25832` })),
    readPrices: (answer) => deep(parseXml(answer), 'BR_BodenrichtwertZonal').map((f) => ({ price: amount(value(f, 'bodenrichtwert')), date: value(f, 'stichtag'), zone: value(f, 'bodenrichtwertNummer'), use: [useOf(value(deep(f, 'nutzung')[0] ?? f, 'art')), value(f, 'bodenrichtwertzoneName')].filter(Boolean).join(', ') })),
  },
  NW: {
    source: 'Geobasis NRW, BORIS-NRW', licence: 'dl-de/zero-2-0', page: 'https://www.boris.nrw.de/', ...register('https://www.wfs.nrw.de/geobasis/wfs_nw_alkis_vereinfacht'),
    prices: (at) => [under('https://www.wms.nrw.de/boris/wms_nw_brw', '2,5,8,11,14,17,20', 'EPSG:25832', at, 'application/geo+json')],
    // The service knows this year and the main assessment (HBRW), nothing between.
    readPrices: (answer, date) => (JSON.parse(answer) as Collection<Record<string, string>>).features.flatMap(({ properties: p }) => {
      const use = [useOf(p.NUTA!.trim()), p.ORTST?.trim()].filter(Boolean).join(', ')
      return [{ price: cents(p.BRW), date: p.STAG!, zone: p.WNUM!, use }, ...(date.startsWith('2022') && p.HBRW?.trim() ? [{ price: cents(p.HBRW), date: '2022-01-01', zone: p.WNUM!, use }] : [])]
    }),
  },
  SN: {
    source: 'Landesamt für Geobasisinformation Sachsen (GeoSN)', licence: 'frei mit Quellenangabe', page: 'https://www.boris.sachsen.de/', ...register('https://geodienste.sachsen.de/aaa/public_alkis/vereinf/wfs'),
    prices: (at, date) => yearsBefore(date).map((y) => under(`https://www.landesvermessung.sachsen.de/fp/httpproxy/svcdep/wms/boris_${y}`, ['bauland', 'land_acker', 'land_gruenland', 'land_forst', 'land_weitere', 'sonstige'].map((l) => `brw_${l}_${y}`).join(','), 'EPSG:25833', at, 'application/vnd.ogc.gml')),
    readPrices: (answer) => parseXml(answer).children.flatMap((layer) => layer.children.filter((f) => f.name.endsWith('_feature'))).map((f) => ({ price: cents(value(f, 'BODENRICHTWERT_TEXT')), date: value(f, 'STICHTAG_TXT').split('.').reverse().join('-'), zone: value(f, 'BODENRICHTWERTNUMMER'), use: [value(f, 'NUTZUNG_TEXT'), value(f, 'ERGAENZENDENUTZUNG_TEXT')].filter(Boolean).join(', ') })),
  },
  TH: {
    source: '© GDI-Th', licence: 'CC BY 4.0', page: 'https://thueringenviewer.thueringen.de/thviewer/boris.html', ...register('https://www.geoproxy.geoportal-th.de/geoproxy/services/adv_alkis_wfs', '1.0'),
    prices: (at) => [query('https://www.geoproxy.geoportal-th.de/geoproxy/services/boris/boris_wfs', { SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: 'boris:bodenrichtwertzone', NAMESPACES: 'xmlns(boris,http://www.geoproxy.geoportal-th.de/boris)', COUNT: '100', BBOX: `${around(at)},urn:ogc:def:crs:EPSG::25832` })],
    readPrices: (answer) => deep(parseXml(answer), 'bodenrichtwertzone').map((f) => ({ price: amount(value(f, 'BODENRICHTWERT')), date: value(f, 'STICHTAG'), zone: value(f, 'BODENRICHTWERTNUMMER'), use: [value(f, 'NUTZUNG_ART').replace(/ \([A-Z]+\)$/, ''), value(f, 'BODENRICHTWERTZONENAME')].filter(Boolean).join(', ') })),
  },
}

/** The last values up to the day, building land first; several when zones lie on each other. */
export function pricesAt(list: LandPrice[], date: IsoDate): LandPrice[] {
  const known = list.filter((p) => p.price > 0 && p.date <= date)
  const last = known.map((p) => p.date).sort().at(-1)
  const seen = new Set<string>()
  return known.filter((p) => p.date === last && !seen.has(`${p.zone}-${p.price}`) && seen.add(`${p.zone}-${p.price}`)).sort((a, b) => b.price - a.price)
}
