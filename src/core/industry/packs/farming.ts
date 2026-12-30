import type { ChartName } from '../../ledger/types.ts'
import type { CustomDefinition } from '../../reports/custom.ts'
import { costAccounts, farmAccounts, flatAccounts, regularAccounts, supportAccounts } from '../farming/accounts.ts'
import { farmRates } from '../farming/data.ts'
import type { Pack } from '../types.ts'

/** Income and direct costs of crops and animals, then what both have in common. */
function branches(chart: ChartName): CustomDefinition {
  const costs = (branch: 'crops' | 'animals' | 'general') => costAccounts.filter((a) => a.branch === branch).map((a) => a.nr[chart]).join(', ')
  const flat = (from: number, to: number) => `${flatAccounts[from]!.nr[chart]}-${flatAccounts[to]!.nr[chart]}`
  const regular = regularAccounts.map((a) => a.nr[chart])
  const support = Object.values(supportAccounts).map((a) => a.nr[chart])
  return {
    columns: [{ id: 'month', kind: 'month' }, { id: 'year', kind: 'year' }, { id: 'before', kind: 'yearLastYear' }, { id: 'diff', kind: 'difference' }],
    rows: [
      { id: 'cropIncome', kind: 'accounts', label: 'Erlöse Pflanzenbau', ranges: `${flat(0, 2)}, ${flatAccounts[8]!.nr[chart]}, ${regular[0]}`, side: 'H' },
      { id: 'cropCosts', kind: 'accounts', label: 'Direkte Kosten Pflanzenbau', ranges: costs('crops'), side: 'S' },
      { id: 'crops', kind: 'sum', label: 'Pflanzenbau nach direkten Kosten', parts: [{ row: 'cropIncome', sign: 1 }, { row: 'cropCosts', sign: -1 }] },
      { id: 'animalIncome', kind: 'accounts', label: 'Erlöse Tierhaltung', ranges: `${flat(3, 7)}, ${regular[1]}`, side: 'H' },
      { id: 'animalCosts', kind: 'accounts', label: 'Direkte Kosten Tierhaltung', ranges: costs('animals'), side: 'S' },
      { id: 'animals', kind: 'sum', label: 'Tierhaltung nach direkten Kosten', parts: [{ row: 'animalIncome', sign: 1 }, { row: 'animalCosts', sign: -1 }] },
      { id: 'otherIncome', kind: 'accounts', label: 'Dienste, Forst und Getränke', ranges: `${flat(9, 12)}, ${regular[2]}-${regular[4]}`, side: 'H' },
      { id: 'support', kind: 'accounts', label: 'Förderung', ranges: support.join(', '), side: 'H' },
      { id: 'general', kind: 'accounts', label: 'Lohnunternehmer, Kraftstoff, Landpacht', ranges: costs('general'), side: 'S' },
      { id: 'result', kind: 'sum', label: 'Beitrag des landwirtschaftlichen Betriebs', parts: [{ row: 'crops', sign: 1 }, { row: 'animals', sign: 1 }, { row: 'otherIncome', sign: 1 }, { row: 'support', sign: 1 }, { row: 'general', sign: -1 }] },
    ],
  }
}

export const farming: Pack = {
  id: 'farming',
  name: 'Landwirtschaft',
  text: 'Durchschnittssätze, Vieheinheiten, Flächen und Inventur, auch für das Wirtschaftsjahr ab Juli.',
  words: /landwirt|hofladen|winzer|weinbau|forst|gartenbau|imker|gärtner/i,
  accounts: { skr03: farmAccounts('skr03'), skr04: farmAccounts('skr04') },
  bwa: [{
    key: 'farming', name: 'Landwirtschaft',
    detail: {
      umsatz: [
        { id: 'crops', label: 'Pflanzenbau', ranges: { skr03: '6110-6112, 6118, 6150', skr04: '8550-8552, 8558, 8570' } },
        { id: 'animals', label: 'Tierhaltung', ranges: { skr03: '6113-6117, 6151', skr04: '8553-8557, 8571' } },
      ],
      material: [
        { id: 'crops', label: 'Saatgut, Dünger, Pflanzenschutz', ranges: { skr03: '6200-6203', skr04: '8590-8593' } },
        { id: 'animals', label: 'Futter, Tiere, Tierarzt', ranges: { skr03: '6210-6214', skr04: '8600-8604' } },
      ],
    },
  }],
  reports: [{ name: 'Landwirtschaft: Betriebszweige', definition: { skr03: branches('skr03'), skr04: branches('skr04') } }],
  rates: farmRates,
}
