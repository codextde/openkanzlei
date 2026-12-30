import { BudgetPlan } from './BudgetPlan.tsx'
import { Changes } from './Changes.tsx'
import { Funds } from './Funds.tsx'
import { Measures } from './Measures.tsx'
import { Reservations } from './Reservations.tsx'
import { TownPage } from './shared.tsx'

type Tab = 'plan' | 'mittel' | 'vormerkungen' | 'aenderungen' | 'massnahmen'
export default function Budget() {
  return (
    <TownPage<Tab> title="Haushalt" tabs={[{ value: 'plan', label: 'Haushaltsplan' }, { value: 'mittel', label: 'Verfügbare Mittel' }, { value: 'vormerkungen', label: 'Vormerkungen und Aufträge' }, { value: 'aenderungen', label: 'Änderungen' }, { value: 'massnahmen', label: 'Investitionen' }]}>
      {(tab, scope) => (tab === 'plan' ? <BudgetPlan {...scope} /> : tab === 'mittel' ? <Funds {...scope} /> : tab === 'vormerkungen' ? <Reservations {...scope} /> : tab === 'aenderungen' ? <Changes {...scope} /> : <Measures {...scope} />)}
    </TownPage>
  )
}
