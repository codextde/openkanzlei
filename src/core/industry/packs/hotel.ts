import rates from '../../../data/industry/hotel.json' with { type: 'json' }
import type { ChartName } from '../../ledger/types.ts'
import type { CustomDefinition } from '../../reports/custom.ts'
import type { Pack, PackAccount, Rate } from '../types.ts'

/** Offset inside our block, name, and the standard account it behaves like in each chart. */
const list: [offset: number, name: string, skr03: string, skr04: string, props?: PackAccount['props']][] = [
  [0, 'Erlöse Übernachtung 7 %', '8300', '4300'],
  [1, 'Erlöse Speisen im Haus 7 %', '8300', '4300'],
  [2, 'Erlöse Speisen im Haus 19 % (bis 2025)', '8400', '4400'],
  [3, 'Erlöse Speisen zum Mitnehmen 7 %', '8300', '4300'],
  [4, 'Erlöse Getränke 19 %', '8400', '4400'],
  [5, 'Erlöse Frühstück 7 %', '8300', '4300'],
  [6, 'Erlöse Frühstück 19 %', '8400', '4400'],
  [7, 'Erlöse weitere Hotelleistungen 19 %', '8400', '4400'],
  [8, 'Erlöse Tagungen und Feiern 19 %', '8400', '4400'],
  [9, 'Erlöse Minibar und Verkauf 19 %', '8400', '4400'],
]
const costs: [skr03: string, skr04: string, name: string, like03: string, like04: string, props?: PackAccount['props']][] = [
  ['5950', '8480', 'Wareneinsatz Küche 7 %', '3300', '5300'],
  ['5951', '8481', 'Wareneinsatz Küche 19 %', '3400', '5400'],
  ['5952', '8482', 'Wareneinsatz Getränke 19 %', '3400', '5400'],
  ['5953', '8483', 'Wareneinsatz Getränke 7 % (Kaffee, Milch)', '3300', '5300'],
  ['5955', '8485', 'Gästebedarf für Zimmer', '4980', '6850'],
  ['5956', '8486', 'Wäsche und Zimmerreinigung', '4250', '6330'],
  ['5957', '8487', 'Provisionen der Buchungsportale', '4760', '6770'],
  ['5960', '8490', 'Löhne Küche', '4110', '6010'],
  ['5961', '8491', 'Löhne Service', '4110', '6010'],
  ['5962', '8492', 'Löhne Empfang und Etage', '4110', '6010'],
  ['5965', '8495', 'Beherbergungssteuer des Betriebs', '4340', '7650'],
  // Not an open item account: moving it out of the revenue must not wait for a payment (Ist-Versteuerung).
  ['5970', '8500', 'Kurtaxe und Gästesteuer für die Gemeinde', '1590', '1370', { openItem: false }],
  ['5971', '8501', 'Gutscheine für Speisen und Getränke, noch nicht eingelöst', '1700', '3500', { openItem: false }],
  ['5972', '8502', 'Trinkgeld für das Personal', '1590', '1370', { openItem: false }],
]
const accounts = (chart: ChartName): PackAccount[] => [
  ...list.map(([offset, name, skr03, skr04, props]) => ({ nr: String((chart === 'skr03' ? 5900 : 8450) + offset), name, like: chart === 'skr03' ? skr03 : skr04, ...(props ? { props } : {}) })),
  ...costs.map(([skr03, skr04, name, like03, like04, props]) => ({ nr: chart === 'skr03' ? skr03 : skr04, name, like: chart === 'skr03' ? like03 : like04, ...(props ? { props } : {}) })),
]

const report = (r: Record<'lodging' | 'food' | 'drinks' | 'other' | 'kitchen' | 'bar' | 'staff', string>): CustomDefinition => ({
  columns: [{ id: 'm', kind: 'month' }, { id: 'y', kind: 'year' }, { id: 'l', kind: 'yearLastYear' }, { id: 'd', kind: 'differencePercent' }],
  rows: [
    { id: 'lodging', kind: 'accounts', label: 'Übernachtung', ranges: r.lodging, side: 'H' },
    { id: 'food', kind: 'accounts', label: 'Speisen', ranges: r.food, side: 'H' },
    { id: 'drinks', kind: 'accounts', label: 'Getränke', ranges: r.drinks, side: 'H' },
    { id: 'other', kind: 'accounts', label: 'Weitere Leistungen', ranges: r.other, side: 'H' },
    { id: 'sales', kind: 'sum', label: 'Umsatz', parts: ['lodging', 'food', 'drinks', 'other'].map((row) => ({ row, sign: 1 as const })) },
    { id: 'kitchen', kind: 'accounts', label: 'Wareneinsatz Küche', ranges: r.kitchen, side: 'S' },
    { id: 'kitchenShare', kind: 'percent', label: 'in % der Speisen', of: ['kitchen', 'food'] },
    { id: 'bar', kind: 'accounts', label: 'Wareneinsatz Getränke', ranges: r.bar, side: 'S' },
    { id: 'barShare', kind: 'percent', label: 'in % der Getränke', of: ['bar', 'drinks'] },
    { id: 'staff', kind: 'accounts', label: 'Personal', ranges: r.staff, side: 'S' },
    { id: 'staffShare', kind: 'percent', label: 'in % des Umsatzes', of: ['staff', 'sales'] },
    { id: 'left', kind: 'sum', label: 'Nach Waren und Personal', parts: [{ row: 'sales', sign: 1 }, { row: 'kitchen', sign: -1 }, { row: 'bar', sign: -1 }, { row: 'staff', sign: -1 }] },
    { id: 'leftShare', kind: 'percent', label: 'in % des Umsatzes', of: ['left', 'sales'] },
  ],
})

export const hotel: Pack = {
  id: 'hotel',
  name: 'Hotel und Gastronomie',
  text: 'Speisen und Getränke, Steuersätze nach Datum, Belegung und Wareneinsatz.',
  words: /hotel|gasthof|gastro|restaurant|café|cafe|pension|imbiss/i,
  accounts: { skr03: accounts('skr03'), skr04: accounts('skr04') },
  bwa: [{
    key: 'hotel', name: 'Gastronomie',
    detail: {
      umsatz: [
        { id: 'lodging', label: 'Übernachtung', ranges: { skr03: '5900', skr04: '8450' } },
        { id: 'food', label: 'Speisen', ranges: { skr03: '5901-5903, 5905, 8300', skr04: '8451-8453, 8455, 4300, 4410' } },
        { id: 'drinks', label: 'Getränke', ranges: { skr03: '5904, 5906, 8400', skr04: '8454, 8456, 4400' } },
      ],
      material: [
        { id: 'kitchen', label: 'Waren Küche', ranges: { skr03: '5950-5951, 3300', skr04: '8480-8481, 5300' } },
        { id: 'bar', label: 'Waren Getränke', ranges: { skr03: '5952-5953, 3400', skr04: '8482-8483, 5400' } },
      ],
    },
  }],
  reports: [{
    name: 'Gastronomie: Umsatz, Waren, Personal',
    definition: {
      skr03: report({ lodging: '5900', food: '5901-5903, 5905, 8300', drinks: '5904, 5906, 8400', other: '5907-5909', kitchen: '5950-5951, 3300', bar: '5952-5953, 3400', staff: '4110-4199, 5960-5962' }),
      skr04: report({ lodging: '8450', food: '8451-8453, 8455, 4300, 4410', drinks: '8454, 8456, 4400', other: '8457-8459', kitchen: '8480-8481, 5300', bar: '8482-8483, 5400', staff: '6000-6199, 8490-8492' }),
    },
  }],
  rates: rates as Rate[],
}
