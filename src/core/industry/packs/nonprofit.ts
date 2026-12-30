import rates from '../../../data/industry/nonprofit.json' with { type: 'json' }
import type { ChartName } from '../../ledger/types.ts'
import type { CustomDefinition, CustomRow } from '../../reports/custom.ts'
import { nonprofitAccounts, rangeOf } from '../nonprofit/accounts.ts'
import type { Pack, Rate } from '../types.ts'

const both = (from: number, to: number): Record<ChartName, string> => ({ skr03: rangeOf('skr03', from, to), skr04: rangeOf('skr04', from, to) })
const report = (chart: ChartName): CustomDefinition => {
  const part = (id: string, label: string, income: [number, number], costs: [number, number]): CustomRow[] => [
    { id: `${id}In`, kind: 'accounts', label: `${label}: Einnahmen`, ranges: rangeOf(chart, ...income), side: 'H' },
    { id: `${id}Out`, kind: 'accounts', label: `${label}: Ausgaben`, ranges: rangeOf(chart, ...costs), side: 'S' },
    { id, kind: 'sum', label, parts: [{ row: `${id}In`, sign: 1 }, { row: `${id}Out`, sign: -1 }] },
  ]
  return {
    columns: [{ id: 'm', kind: 'month' }, { id: 'y', kind: 'year' }, { id: 'l', kind: 'yearLastYear' }, { id: 'd', kind: 'difference' }],
    rows: [
      ...part('ideell', 'Ideeller Bereich', [0, 12], [60, 68]),
      ...part('vermoegen', 'Vermögensverwaltung', [20, 22], [75, 76]),
      ...part('zweck', 'Zweckbetrieb', [30, 36], [80, 84]),
      ...part('geschaeft', 'Geschäftsbetrieb', [40, 48], [90, 95]),
      { id: 'all', kind: 'sum', label: 'Ergebnis der Vereinskonten', parts: ['ideell', 'vermoegen', 'zweck', 'geschaeft'].map((row) => ({ row, sign: 1 as const })) },
    ],
  }
}

export const nonprofit: Pack = {
  id: 'nonprofit',
  name: 'Verein und Gemeinnützigkeit',
  text: 'Vier Bereiche, Mittelverwendung, Spenden, Mitglieder und Beiträge für Vereine, gGmbH und Stiftungen.',
  words: /verein|gemeinnützig|ggmbh/i,
  legalForms: ['verein', 'stiftung'],
  accounts: { skr03: nonprofitAccounts('skr03'), skr04: nonprofitAccounts('skr04') },
  bwa: [{
    key: 'nonprofit', name: 'Verein',
    detail: {
      umsatz: [
        { id: 'dues', label: 'Beiträge', ranges: both(0, 2) },
        { id: 'gifts', label: 'Spenden', ranges: both(5, 9) },
        { id: 'grants', label: 'Zuschüsse', ranges: both(10, 12) },
        { id: 'assets', label: 'Vermögensverwaltung', ranges: both(21, 22) },
        { id: 'purpose', label: 'Zweckbetrieb', ranges: both(30, 36) },
        { id: 'business', label: 'Geschäftsbetrieb', ranges: both(40, 48) },
      ],
      sonstige: [
        { id: 'people', label: 'Übungsleiter und Ehrenamt', ranges: both(60, 61) },
        { id: 'club', label: 'Vereinsarbeit', ranges: both(63, 68) },
        { id: 'events', label: 'Kurse und Veranstaltungen', ranges: both(80, 84) },
      ],
    },
  }],
  reports: [{ name: 'Verein: vier Bereiche', definition: { skr03: report('skr03'), skr04: report('skr04') } }],
  rates: rates as Rate[],
}
