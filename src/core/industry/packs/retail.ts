import rates from '../../../data/industry/retail.json' with { type: 'json' }
import type { ChartName } from '../../ledger/types.ts'
import type { Pack, PackAccount, Rate } from '../types.ts'

/** Offset inside our block, name, and the standard account it behaves like. Money of the platforms never waits for a payment, so none of it is an open item account. */
const list: [offset: number, name: string, skr03: string, skr04: string, props?: PackAccount['props']][] = [
  [0, 'Verrechnung Amazon', '1360', '1460', { openItem: false }],
  [1, 'Verrechnung eBay', '1360', '1460', { openItem: false }],
  [2, 'Guthaben bei PayPal', '1360', '1460', { openItem: false }],
  [3, 'Verrechnung Shopify Payments', '1360', '1460', { openItem: false }],
  [4, 'Verrechnung weitere Marktplätze', '1360', '1460', { openItem: false }],
  [5, 'Einbehalte der Marktplätze', '1500', '1300', { openItem: false }],
  [6, 'Vom Marktplatz abgeführte Umsatzsteuer', '1590', '1370', { openItem: false }],
  [10, 'Verkäufe an Marktplätze, die die Steuer schulden (§ 4 Nr. 4c UStG)', '8150', '4150'],
  [20, 'Verkaufsgebühren der Marktplätze (EU, § 13b)', '4760', '6770', { auto: 'RC13BEU19' }],
  [21, 'Versand über Marktplätze (EU, § 13b)', '4730', '6740', { auto: 'RC13BEU19' }],
  [22, 'Werbung auf Marktplätzen (EU, § 13b)', '4600', '6600', { auto: 'RC13BEU19' }],
  [23, 'Zahlungsgebühren ohne Umsatzsteuer', '4970', '6855'],
  [26, 'Verkaufsgebühren der Marktplätze (19 % Vorsteuer)', '4760', '6770', { auto: 'VST19' }],
  [27, 'Versand über Marktplätze (19 % Vorsteuer)', '4730', '6740', { auto: 'VST19' }],
  [28, 'Werbung auf Marktplätzen (19 % Vorsteuer)', '4600', '6600', { auto: 'VST19' }],
  [29, 'Zahlungsgebühren (EU, § 13b)', '4970', '6855', { auto: 'RC13BEU19' }],
  [24, 'Verpackung für den Versand', '4710', '6710'],
  [25, 'Entschädigungen der Marktplätze für Ware', '2742', '4970'],
]
const accounts = (chart: ChartName): PackAccount[] => list.map(([offset, name, skr03, skr04, props]) => ({ nr: String((chart === 'skr03' ? 6750 : 8875) + offset), name, like: chart === 'skr03' ? skr03 : skr04, ...(props ? { props } : {}) }))

export const retail: Pack = {
  id: 'retail',
  name: 'Handel und Onlineshop',
  text: 'Abrechnungen von Marktplätzen einlesen, Lagerkennzahlen und Rohertrag.',
  words: /handel|shop|versand|commerce|laden/i,
  accounts: { skr03: accounts('skr03'), skr04: accounts('skr04') },
  bwa: [{
    key: 'retail', name: 'Handel und Onlineshop',
    detail: { warenabgabe: [{ id: 'platforms', label: 'Gebühren und Versand der Marktplätze', ranges: { skr03: '6770-6771, 6776-6777', skr04: '8895-8896, 8901-8902' } }] },
  }],
  rates: rates as Rate[],
}
