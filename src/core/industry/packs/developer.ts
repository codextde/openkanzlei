import type { ChartName } from '../../ledger/types.ts'
import { developerRates } from '../developer/plan.ts'
import type { Pack, PackAccount } from '../types.ts'

const list: [skr03: string, skr04: string, name: string, like03: string, like04: string, props?: PackAccount['props']][] = [
  ['6450', '8750', 'Grundstücke für Bauvorhaben mit Nebenkosten', '3200', '5200'],
  ['6451', '8751', 'Grundstücke und unfertige Bauten zum Verkauf', '7050', '1050'],
  ['6452', '8752', 'Fertige Bauten zum Verkauf', '7110', '1110'],
  ['6453', '8753', 'Bestandsveränderung Bauten zum Verkauf', '8960', '4810'],
  ['6454', '8754', 'Rückstellung für Verluste aus verkauften Einheiten', '0976', '3092'],
  ['6455', '8755', 'Aufwand für Verluste aus verkauften Einheiten', '4900', '6300', { eur: 'none' }],
  ['6456', '8756', 'Forderungen aus übergebenen, noch nicht berechneten Einheiten', '1410', '1210'],
]
const accounts = (chart: ChartName): PackAccount[] => list.map(([skr03, skr04, name, like03, like04, props]) => ({ nr: chart === 'skr03' ? skr03 : skr04, name, like: chart === 'skr03' ? like03 : like04, ...(props ? { props } : {}) }))

export const developer: Pack = {
  id: 'developer',
  name: 'Bauträger',
  text: 'Raten nach § 3 MaBV, Kundengelder, unfertige Bauten, Übergaben und Vorsteuer beim Verkauf von Wohnungen und Häusern.',
  words: /bautr(ä|ae)ger|projektentwickl|wohnbau/i,
  accounts: { skr03: accounts('skr03'), skr04: accounts('skr04') },
  rates: developerRates,
}
