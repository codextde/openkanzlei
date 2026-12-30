import { AFA_TABLE, type AfaItem, searchAfa } from '../../../core/assets/depreciation.ts'
import { standardNr } from '../../../core/ledger/types.ts'
import type { Chart } from '../ledger/chart.ts'
import type { AssetType } from './types.ts'

/** A line of the official table or of a table the client brought along. */
export interface Life extends AfaItem {
  /** What a card keeps: the number, for an own table with its id in front. */
  key: string
  /** Longest life when the table gives a range from `years` on. */
  yearsTo: number | null
  type: AssetType | null
  account: string | null
  table: string
}

export const afaSource = 'AfA-Tabelle für allgemein verwendbare Anlagegüter, BMF 15.12.2000, BStBl. I S. 1532'

/** Everyday words and the number they have in the official table. */
const words: Record<string, string> = {
  transporter: '4.2.1', kombi: '4.2.1', pkw: '4.2.1', auto: '4.2.1', fahrzeug: '4.2.1', firmenwagen: '4.2.1', kastenwagen: '4.2.1', sprinter: '4.2.1', elektroauto: '4.2.1', 'e-auto': '4.2.1',
  lkw: '4.2.3', lastwagen: '4.2.3', pritsche: '4.2.3', anhänger: '4.2.6', traktor: '4.2.4', schlepper: '4.2.4', wohnmobil: '4.2.9', fahrrad: '4.2.2', 'e-bike': '4.2.2', lastenrad: '4.2.2', roller: '4.2.2',
  stapler: '4.5', gabelstapler: '4.5', hubwagen: '4.5', elektrokarre: '4.5',
  notebook: '6.14.3.2', laptop: '6.14.3.2', computer: '6.14.3.2', pc: '6.14.3.2', tablet: '6.14.3.2', drucker: '6.14.3.2', scanner: '6.14.3.2', server: '6.14.3.2', monitor: '6.14.3.2', bildschirm: '6.14.3.2', workstation: '6.14.3.2',
  handy: '6.13.2.2', smartphone: '6.13.2.2', mobiltelefon: '6.13.2.2', telefon: '6.13.2.1', telefonanlage: '6.13.1', fax: '6.13.3', kamera: '6.14.4', fernseher: '6.14.4', beamer: '6.14.6', kasse: '6.14.7', registrierkasse: '6.14.7', kopierer: '6.14.10', kartenterminal: '6.14.14', aktenvernichter: '6.14.13',
  schreibtisch: '6.15', bürostuhl: '6.15', stuhl: '6.15', regal: '6.15', schrank: '6.15', möbel: '6.15', büromöbel: '6.15', besprechungstisch: '6.15', empfangstheke: '6.16', theke: '6.16', tresor: '6.19.2', teppich: '6.19.4.1', kunst: '6.19.5', bild: '6.19.5',
  ladeneinrichtung: '6.2', ausstellung: '6.2', messestand: '6.3', kühltheke: '6.4', kühlschrank: '7.7', klimagerät: '6.5', spülmaschine: '7.2.3', waschmaschine: '7.2.10', kaffeemaschine: '7.4.1', kaffeeautomat: '7.4.1', getränkeautomat: '7.4.1', mikrowelle: '7.9', rasenmäher: '7.10', hochdruckreiniger: '7.2.4', staubsauger: '7.2.5', kehrmaschine: '7.2.6',
  photovoltaik: '3.1.6', pv: '3.1.6', solaranlage: '3.1.7', wallbox: '3.1.2', notstrom: '3.1.2', blockheizkraftwerk: '3.1.4', kompressor: '3.1.8', druckluft: '3.1.13', absauganlage: '3.10.5', entstaubung: '3.10.5', abzug: '3.10.5', alarmanlage: '3.10.6', videoüberwachung: '3.10.6',
  aufzug: '3.4.4.1', hebebühne: '3.4.4.1', hebegerät: '3.4.4.2', gerüst: '3.4.4.2', arbeitsbühne: '3.4.4.2', kran: '3.4.3.2', förderband: '3.4.1', container: '3.6', hochregal: '3.5',
  säge: '5.14.1', kreissäge: '5.14.1', formatkreissäge: '5.14.1', plattensäge: '5.14.1', kappsäge: '5.14.2', handkreissäge: '5.14.2', hobelmaschine: '5.9.1', abrichte: '5.1', fräsmaschine: '5.7.1', fräse: '5.7.1', cnc: '5.7.1', bearbeitungszentrum: '5.7.1', oberfräse: '5.7.2', drehbank: '5.6', bohrmaschine: '5.3.2', standbohrmaschine: '5.3.1',
  akkuschrauber: '5.3.2', schleifmaschine: '5.17.1', bandschleifer: '5.17.2', kantenanleimmaschine: '5.27', kantenleimer: '5.27', presse: '5.11', schweißgerät: '5.20', lackieranlage: '5.27', spritzkabine: '5.27', verpackungsmaschine: '5.23', '3d-drucker': '5.27', lasercutter: '5.18.1',
  werkbank: '6.1', werkstatteinrichtung: '6.1', werkzeugschrank: '6.1', lagerregal: '6.1', hofbefestigung: '2.1.1', parkplatz: '2.1.1', zaun: '2.3.2', markise: '6.12', schild: '3.8', leuchtreklame: '3.8', halle: '1.1', schuppen: '1.5',
}
const official = (x: AfaItem): Life => ({ ...x, key: x.no, yearsTo: null, type: null, account: null, table: 'Amtliche AfA-Tabelle' })
const byNumber = new Map(AFA_TABLE.map((x) => [x.no, official(x)]))

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}-]+/gu, ' ').trim()

/** Table lines for what somebody types: the client's own table first, then everyday words and the official table. */
export function searchLives(query: string, own: Life[] = []): Life[] {
  const text = plain(query)
  if (!text) return []
  const hits: Life[] = []
  const add = (item: Life | undefined) => void (item && !hits.includes(item) && hits.push(item))
  const find = (part: string) => searchAfa(part).forEach((x) => add(byNumber.get(x.no)))
  const parts = text.split(' ').map((part) => (part.length > 5 ? part.replace(/e?[ns]?$/, '') : part))
  own.filter((x) => parts.every((part) => plain(`${x.no} ${x.item} ${x.group}`).includes(part))).forEach(add)
  for (const part of text.split(' ')) for (const [word, no] of Object.entries(words)) if (part === word) add(byNumber.get(no))
  find(query)
  for (const part of text.split(' ')) {
    if (part.length < 4) continue
    for (const [word, no] of Object.entries(words)) if (word.length > 3 && (part.includes(word) || word.startsWith(part))) add(byNumber.get(no))
  }
  if (!hits.length) for (const part of text.split(' ')) if (part.length > 3) find(part)
  return hits.slice(0, 40)
}
export const lifeByNumber = (key: string | null, own: Life[] = []): Life | null => (key ? (byNumber.get(key) ?? own.find((x) => x.key === key) ?? null) : null)

/** Usual line of the table for an account, when the name says nothing. */
const byAccount = {
  skr03: { '0320': '4.2.1', '0350': '4.2.3', '0380': '4.5', '0420': '6.15', '0430': '6.2', '0210': '5.27' },
  skr04: { '0520': '4.2.1', '0540': '4.2.3', '0560': '4.5', '0650': '6.15', '0640': '6.2', '0440': '5.27' },
} as const
export const lifeForAccount = (chart: Chart, account: string): Life | null => lifeByNumber((byAccount[chart.name] as Record<string, string>)[standardNr(chart.get(account) ?? { nr: account })] ?? null)

/** Computers, peripherals and software may be written off within the year (BMF 22.02.2022). */
export const isDigital = (name: string, item: Pick<Life, 'key'> | null): boolean => item?.key === '6.14.3.2' || /\b(software|lizenz|notebook|laptop|computer|pc|server|drucker|tablet|monitor|bildschirm)/i.test(name)
