import type { ChartName } from '../../ledger/types.ts'
import type { CustomDefinition } from '../../reports/custom.ts'
import { constructionRates } from '../construction/rates.ts'
import type { Pack, PackAccount } from '../types.ts'

const list: [skr03: string, skr04: string, name: string, like03: string, like04: string, props?: PackAccount['props']][] = [
  ['6400', '8700', 'Einbehalte von Kunden bis zur Abnahme', '1451', '1221', { openItem: true }],
  ['6401', '8701', 'Einbehalte von Kunden für die Gewährleistung', '1455', '1225', { openItem: true }],
  ['6405', '8705', 'Einbehalte bei Nachunternehmern bis zur Abnahme', '1625', '3335', { openItem: true }],
  ['6406', '8706', 'Einbehalte bei Nachunternehmern für die Gewährleistung', '1626', '3337', { openItem: true }],
  ['6410', '8710', 'Unfertige Projekte', '7080', '1080'],
  ['6411', '8711', 'Bestandsveränderung unfertige Projekte', '8975', '4816'],
  ['6415', '8715', 'Rückstellung für Verluste aus laufenden Projekten', '0976', '3092'],
  ['6416', '8716', 'Aufwand für Verluste aus laufenden Projekten', '4900', '6300', { eur: 'none' }],
]
const accounts = (chart: ChartName): PackAccount[] => list.map(([skr03, skr04, name, like03, like04, props]) => ({ nr: chart === 'skr03' ? skr03 : skr04, name, like: chart === 'skr03' ? like03 : like04, ...(props ? { props } : {}) }))

const output = (r: Record<'billed' | 'stock' | 'material' | 'subcontractors' | 'staff', string>): CustomDefinition => ({
  columns: [{ id: 'm', kind: 'month' }, { id: 'y', kind: 'year' }, { id: 'l', kind: 'yearLastYear' }, { id: 'd', kind: 'differencePercent' }],
  rows: [
    { id: 'billed', kind: 'accounts', label: 'Abgerechnete Leistung', ranges: r.billed, side: 'H' },
    { id: 'stock', kind: 'accounts', label: 'Veränderung unfertiger Projekte', ranges: r.stock, side: 'H' },
    { id: 'output', kind: 'sum', label: 'Bauleistung', parts: [{ row: 'billed', sign: 1 }, { row: 'stock', sign: 1 }] },
    { id: 'material', kind: 'accounts', label: 'Material', ranges: r.material, side: 'S' },
    { id: 'materialShare', kind: 'percent', label: 'in % der Bauleistung', of: ['material', 'output'] },
    { id: 'subcontractors', kind: 'accounts', label: 'Nachunternehmer', ranges: r.subcontractors, side: 'S' },
    { id: 'subShare', kind: 'percent', label: 'in % der Bauleistung', of: ['subcontractors', 'output'] },
    { id: 'staff', kind: 'accounts', label: 'Personal', ranges: r.staff, side: 'S' },
    { id: 'staffShare', kind: 'percent', label: 'in % der Bauleistung', of: ['staff', 'output'] },
    { id: 'left', kind: 'sum', label: 'Nach Material, Nachunternehmern und Personal', parts: [{ row: 'output', sign: 1 }, { row: 'material', sign: -1 }, { row: 'subcontractors', sign: -1 }, { row: 'staff', sign: -1 }] },
    { id: 'leftShare', kind: 'percent', label: 'in % der Bauleistung', of: ['left', 'output'] },
  ],
})

export const construction: Pack = {
  id: 'construction',
  name: 'Bau und Handwerk',
  text: 'Projekte, Abschläge, Einbehalte, unfertige Leistungen und Bescheinigungen für Kunden.',
  words: /\bbau|handwerk|tischler|schreiner|maler|dachdeck|elektro|installat|zimmer|maurer/i,
  accounts: { skr03: accounts('skr03'), skr04: accounts('skr04') },
  bwa: [{
    key: 'construction', name: 'Bau und Handwerk',
    detail: { material: [{ id: 'subcontractors', label: 'Nachunternehmer', ranges: { skr03: '3100-3199', skr04: '5900-5999' } }] },
  }],
  reports: [{
    name: 'Bauleistung und Ergebnis',
    definition: {
      skr03: output({ billed: '8000-8799', stock: '6411, 8960-8999', material: '3000-3099, 3200-3999', subcontractors: '3100-3199', staff: '4100-4199' }),
      skr04: output({ billed: '4000-4799', stock: '4800-4819, 8711', material: '5000-5899', subcontractors: '5900-5999', staff: '6000-6199' }),
    },
  }],
  rates: constructionRates,
}
