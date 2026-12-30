import { Assets } from './Assets.tsx'
import { FeeCalcs } from './FeeCalcs.tsx'
import { Lives } from './Lives.tsx'
import { TownPage } from './shared.tsx'

type Tab = 'anlagen' | 'nutzungsdauern' | 'gebuehren'
export default function Property() {
  return (
    <TownPage<Tab> title="Vermögen und Gebühren" tabs={[{ value: 'anlagen', label: 'Anlagen und Sonderposten' }, { value: 'nutzungsdauern', label: 'Nutzungsdauern' }, { value: 'gebuehren', label: 'Gebührenkalkulation' }]}>
      {(tab, scope) => (tab === 'anlagen' ? <Assets {...scope} /> : tab === 'nutzungsdauern' ? <Lives {...scope} /> : <FeeCalcs {...scope} />)}
    </TownPage>
  )
}
