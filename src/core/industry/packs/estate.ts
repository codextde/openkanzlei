import type { ChartName } from '../../ledger/types.ts'
import type { CustomDefinition } from '../../reports/custom.ts'
import { costKinds } from '../estate/costs.ts'
import { estateRates } from '../estate/rates.ts'
import type { Pack, PackAccount } from '../types.ts'

type Row = [offset: number, name: string, like03: string, like04: string, props?: PackAccount['props']]
const income: Row[] = [
  [0, 'Kaltmieten', '8105', '4105'],
  [1, 'Mieten für Stellplätze und Garagen', '8105', '4105'],
  [2, 'Vorauszahlungen auf Betriebskosten', '8105', '4105'],
  [3, 'Vorauszahlungen auf Heizkosten', '8105', '4105'],
  [4, 'Nachzahlungen und Guthaben aus Abrechnungen', '8105', '4105'],
  [6, 'Hausgeld der Eigentümer', '8105', '4105'],
  [7, 'Beiträge zur Erhaltungsrücklage', '8105', '4105'],
]
/** All running costs of a let house go to the line for property costs of the profit statement. */
const property = { eur: 'aus.151' }
const like: Record<number, [string, string]> = { 1: ['2375', '7680'], 8: ['4250', '6330'], 9: ['4250', '6330'], 13: ['4360', '6400'], 17: ['4980', '6850'] }
const costs: Row[] = [
  ...costKinds.map((k): Row => [20 + k.nr, k.name, ...(like[k.nr] ?? (['4240', '6325'] as [string, string])), property]),
  [40, 'Verwaltungskosten der Objekte', '4900', '6300', property],
  [41, 'Instandhaltung der Objekte', '4260', '6335'],
  [42, 'Kontoführung der Hauskonten', '4970', '6855', property],
  [43, 'Übrige Kosten, nicht umlegbar', '4900', '6300', property],
]
const start = { skr03: 6550, skr04: 8775 } as const
const accounts = (chart: ChartName): PackAccount[] => [...income, ...costs].map(([offset, name, like03, like04, props]) => ({ nr: String(start[chart] + offset), name, like: chart === 'skr03' ? like03 : like04, ...(props ? { props } : {}) }))

const range = (chart: ChartName, from: number, to: number) => `${start[chart] + from}-${start[chart] + to}`
const report = (chart: ChartName): CustomDefinition => ({
  columns: [{ id: 'm', kind: 'month' }, { id: 'y', kind: 'year' }, { id: 'l', kind: 'yearLastYear' }, { id: 'd', kind: 'difference' }],
  rows: [
    { id: 'rent', kind: 'accounts', label: 'Mieten', ranges: range(chart, 0, 1), side: 'H' },
    { id: 'advances', kind: 'accounts', label: 'Vorauszahlungen und Abrechnungen', ranges: range(chart, 2, 5), side: 'H' },
    { id: 'owners', kind: 'accounts', label: 'Hausgeld und Rücklage', ranges: range(chart, 6, 7), side: 'H' },
    { id: 'income', kind: 'sum', label: 'Einnahmen', parts: [{ row: 'rent', sign: 1 }, { row: 'advances', sign: 1 }, { row: 'owners', sign: 1 }] },
    { id: 'running', kind: 'accounts', label: 'Betriebskosten', ranges: range(chart, 21, 37), side: 'S' },
    { id: 'repairs', kind: 'accounts', label: 'Instandhaltung', ranges: range(chart, 41, 41), side: 'S' },
    { id: 'administration', kind: 'accounts', label: 'Verwaltung und Übriges', ranges: `${range(chart, 40, 40)}, ${range(chart, 42, 43)}`, side: 'S' },
    { id: 'left', kind: 'sum', label: 'Überschuss der Objekte', parts: [{ row: 'income', sign: 1 }, { row: 'running', sign: -1 }, { row: 'repairs', sign: -1 }, { row: 'administration', sign: -1 }] },
    { id: 'share', kind: 'percent', label: 'in % der Einnahmen', of: ['left', 'income'] },
  ],
})

export const estate: Pack = {
  id: 'estate',
  name: 'Hausverwaltung',
  text: 'Objekte, Mieten, Hausgeld und die Abrechnung der Betriebskosten.',
  words: /verwaltung|immobil|vermiet|wohnbau|wohnung/i,
  accounts: { skr03: accounts('skr03'), skr04: accounts('skr04') },
  bwa: [{
    key: 'estate', name: 'Hausverwaltung',
    detail: {
      umsatz: [
        { id: 'rent', label: 'Mieten', ranges: { skr03: '6550-6551', skr04: '8775-8776' } },
        { id: 'advances', label: 'Vorauszahlungen und Abrechnungen', ranges: { skr03: '6552-6554', skr04: '8777-8779' } },
        { id: 'owners', label: 'Hausgeld und Rücklage', ranges: { skr03: '6556-6557', skr04: '8781-8782' } },
      ],
    },
  }],
  reports: [{ name: 'Ergebnis der Objekte', definition: { skr03: report('skr03'), skr04: report('skr04') } }],
  rates: estateRates,
}
