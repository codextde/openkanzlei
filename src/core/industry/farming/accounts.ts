import type { ChartName } from '../../ledger/types.ts'
import type { PackAccount } from '../types.ts'
import type { FlatGroup } from './vat.ts'

type Numbers = Record<ChartName, string>
interface Entry {
  nr: Numbers
  name: string
  like: Numbers
  props?: PackAccount['props']
}
const n = (skr03: string, skr04: string): Numbers => ({ skr03, skr04 })

/** Sales under § 24 UStG, booked with the full price: the tax in it stays with the farm. `regularRate` is the one of normal taxation (§ 12, Anlage 2 UStG). */
export interface FlatAccount extends Entry {
  group: FlatGroup
  regularRate: 7 | 19
}
const flatLike = n('8190', '4180')
const flat = (nr: Numbers, name: string, group: FlatGroup, regularRate: 7 | 19): FlatAccount => ({ nr, name: `${name} (§ 24)`, like: flatLike, group, regularRate })
export const flatAccounts: FlatAccount[] = [
  flat(n('6110', '8550'), 'Getreide und Ölfrüchte', 'other', 7),
  flat(n('6111', '8551'), 'Kartoffeln, Rüben und Gemüse', 'other', 7),
  flat(n('6112', '8552'), 'Obst', 'other', 7),
  flat(n('6113', '8553'), 'Milch', 'other', 7),
  flat(n('6114', '8554'), 'Eier und Geflügel', 'other', 7),
  flat(n('6115', '8555'), 'Rinder', 'other', 7),
  flat(n('6116', '8556'), 'Schweine', 'other', 7),
  flat(n('6117', '8557'), 'Schafe, Ziegen und andere Tiere', 'other', 7),
  flat(n('6118', '8558'), 'Futter, Stroh und übrige Erzeugnisse', 'other', 7),
  flat(n('6119', '8559'), 'Dienste für andere Landwirte', 'other', 19),
  flat(n('6125', '8563'), 'Holz und Forsterzeugnisse', 'forest', 19),
  flat(n('6130', '8565'), 'Getränke und alkoholische Erzeugnisse', 'drinks', 19),
  flat(n('6131', '8566'), 'Sägewerkserzeugnisse', 'drinks', 19),
]
/** The account the standard chart has for such sales. */
export const flatStandard: Pick<FlatAccount, 'nr' | 'group' | 'regularRate'> = { nr: flatLike, group: 'other', regularRate: 7 }

const regular = (nr: Numbers, name: string, group: FlatGroup, regularRate: 7 | 19): FlatAccount => ({ nr, name: `${name} ${regularRate} %`, like: regularRate === 7 ? n('8300', '4300') : n('8400', '4400'), group, regularRate })
/** The same sales under normal taxation. */
export const regularAccounts: FlatAccount[] = [
  regular(n('6150', '8570'), 'Getreide, Kartoffeln und andere Feldfrüchte', 'other', 7),
  regular(n('6151', '8571'), 'Milch, Eier und Tiere', 'other', 7),
  regular(n('6152', '8572'), 'Getränke aus eigener Erzeugung', 'drinks', 19),
  regular(n('6153', '8573'), 'Holz und Forsterzeugnisse', 'forest', 19),
  regular(n('6154', '8574'), 'Dienste für andere Landwirte', 'other', 19),
]

/** Costs, booked gross under § 24. `rate`: the input tax usually in the price, for the comparison. */
export interface CostAccount extends Entry {
  branch: 'crops' | 'animals' | 'general'
  rate: 0 | 7 | 19
}
const goods = n('3200', '5200')
const cost = (nr: Numbers, name: string, branch: CostAccount['branch'], rate: CostAccount['rate'], like = goods): CostAccount => ({ nr, name, branch, rate, like })
export const costAccounts: CostAccount[] = [
  cost(n('6200', '8590'), 'Saatgut und Pflanzgut', 'crops', 7),
  cost(n('6201', '8591'), 'Dünger', 'crops', 19),
  cost(n('6202', '8592'), 'Pflanzenschutz', 'crops', 19),
  cost(n('6203', '8593'), 'Übrige Kosten des Pflanzenbaus', 'crops', 19),
  cost(n('6210', '8600'), 'Futter', 'animals', 7),
  cost(n('6211', '8601'), 'Zukauf von Tieren', 'animals', 7),
  cost(n('6212', '8602'), 'Tierarzt und Medikamente', 'animals', 19),
  cost(n('6213', '8603'), 'Zucht und Besamung', 'animals', 7),
  cost(n('6214', '8604'), 'Übrige Kosten der Tierhaltung', 'animals', 19),
  cost(n('6220', '8610'), 'Lohnunternehmer und Maschinenring', 'general', 19, n('3100', '5900')),
  cost(n('6221', '8611'), 'Kraftstoff für Schlepper und Maschinen', 'general', 19),
  cost(n('6222', '8612'), 'Landpacht', 'general', 0, n('4220', '6315')),
]
export const leaseAccounts: Numbers[] = [n('6222', '8612'), n('4220', '6315')]

const other = n('8605', '4835')
export const supportAccounts = {
  direct: { nr: n('6170', '8580'), name: 'Direktzahlungen der EU', like: other, props: { eur: 'ein.103' } },
  further: { nr: n('6171', '8581'), name: 'Weitere Agrarförderung', like: other, props: { eur: 'ein.103' } },
  diesel: { nr: n('6172', '8582'), name: 'Entlastung für Agrardiesel', like: other, props: { eur: 'ein.103' } },
} satisfies Record<string, Entry>

export const stockKinds = {
  animals: { label: 'Tiere', stock: { nr: n('6300', '8640'), name: 'Tiere im Umlaufvermögen (Bestand)', like: n('7050', '1050') }, change: { nr: n('6320', '8660'), name: 'Bestandsveränderung Tiere', like: n('8960', '4810') } },
  field: { label: 'Feldinventar und stehende Ernte', stock: { nr: n('6301', '8641'), name: 'Feldinventar und stehende Ernte (Bestand)', like: n('7050', '1050') }, change: { nr: n('6321', '8661'), name: 'Bestandsveränderung Feldinventar', like: n('8960', '4810') } },
  goods: { label: 'Ernte und Futtervorräte', stock: { nr: n('6302', '8642'), name: 'Ernte und Futtervorräte (Bestand)', like: n('7100', '1100') }, change: { nr: n('6322', '8662'), name: 'Bestandsveränderung Ernte und Futter', like: n('8980', '4800') } },
} satisfies Record<string, { label: string; stock: Entry; change: Entry }>
export type StockKind = keyof typeof stockKinds

/** Field 80 of the advance return; field 76 follows from its rate. */
const field80 = { ustva: '80', eur: 'ein.140' }
export const drinksTax: Entry = { nr: n('6390', '8690'), name: 'Umsatzsteuer § 24, Getränke und Sägewerk', like: n('1776', '3806'), props: field80 }

const breeding: Entry = { nr: n('6310', '8650'), name: 'Zuchttiere (Anlagevermögen)', like: n('0490', '0690') }

const all: Entry[] = [...flatAccounts, ...regularAccounts, ...Object.values(supportAccounts), ...costAccounts, ...Object.values(stockKinds).flatMap((k) => [k.stock, k.change]), breeding, drinksTax]
export const farmAccounts = (chart: ChartName): PackAccount[] => all.map((a) => ({ nr: a.nr[chart], name: a.name, like: a.like[chart], ...(a.props ? { props: a.props } : {}) }))
