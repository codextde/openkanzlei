import { LevyRuns } from './LevyRuns.tsx'
import { Notices } from './Notices.tsx'
import { Objects } from './Objects.tsx'
import { Rates } from './Rates.tsx'
import { TownPage } from './shared.tsx'

type Tab = 'objekte' | 'laeufe' | 'bescheide' | 'saetze'
export default function Levies() {
  return (
    <TownPage<Tab> title="Veranlagung" tabs={[{ value: 'objekte', label: 'Objekte' }, { value: 'laeufe', label: 'Läufe' }, { value: 'bescheide', label: 'Bescheide' }, { value: 'saetze', label: 'Hebesätze und Gebühren' }]}>
      {(tab, scope) => (tab === 'objekte' ? <Objects {...scope} /> : tab === 'laeufe' ? <LevyRuns {...scope} /> : tab === 'bescheide' ? <Notices {...scope} /> : <Rates {...scope} />)}
    </TownPage>
  )
}
