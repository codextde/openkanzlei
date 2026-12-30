import { Annexes } from './Annexes.tsx'
import { BalanceSheet } from './BalanceSheet.tsx'
import { Closing } from './Closing.tsx'
import { Parts } from './Parts.tsx'
import { Report } from './Report.tsx'
import { TownPage } from './shared.tsx'

type Tab = 'ergebnis' | 'finanz' | 'bilanz' | 'produkte' | 'anlagen' | 'abschluss'
export default function Statements() {
  return (
    <TownPage<Tab> title="Jahresrechnung" tabs={[{ value: 'ergebnis', label: 'Ergebnisrechnung' }, { value: 'finanz', label: 'Finanzrechnung' }, { value: 'bilanz', label: 'Bilanz' }, { value: 'produkte', label: 'Produkte' }, { value: 'anlagen', label: 'Anlagen zum Abschluss' }, { value: 'abschluss', label: 'Jahresabschluss' }]}>
      {(tab, scope) => (tab === 'ergebnis' ? <Report key="r" {...scope} kind="result" /> : tab === 'finanz' ? <Report key="f" {...scope} kind="finance" /> : tab === 'bilanz' ? <BalanceSheet {...scope} /> : tab === 'produkte' ? <Parts {...scope} /> : tab === 'anlagen' ? <Annexes {...scope} /> : <Closing {...scope} />)}
    </TownPage>
  )
}
