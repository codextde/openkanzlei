import { Days } from './Days.tsx'
import { Enforcement } from './Enforcement.tsx'
import { Items } from './Items.tsx'
import { Orders } from './Orders.tsx'
import { Payments } from './Payments.tsx'
import { Reliefs } from './Reliefs.tsx'
import { Reminders } from './Reminders.tsx'
import { Services } from './Services.tsx'
import { PaymentRuns } from './PaymentRuns.tsx'
import { TownPage } from './shared.tsx'

type Tab = 'anordnungen' | 'eingang' | 'ausgang' | 'posten' | 'mahnung' | 'vollstreckung' | 'zustellung' | 'stundung' | 'tag'
export default function Cash() {
  return (
    <TownPage<Tab> title="Gemeindekasse" tabs={[{ value: 'anordnungen', label: 'Anordnungen' }, { value: 'eingang', label: 'Zahlungseingang' }, { value: 'ausgang', label: 'Zahlungsläufe' }, { value: 'posten', label: 'Offene Posten' }, { value: 'mahnung', label: 'Mahnung' }, { value: 'vollstreckung', label: 'Vollstreckung' }, { value: 'zustellung', label: 'Zustellung' }, { value: 'stundung', label: 'Stundung und Erlass' }, { value: 'tag', label: 'Tagesabschluss' }]}>
      {(tab, scope) => (tab === 'anordnungen' ? <Orders {...scope} /> : tab === 'eingang' ? <Payments {...scope} /> : tab === 'ausgang' ? <PaymentRuns {...scope} /> : tab === 'posten' ? <Items {...scope} /> : tab === 'mahnung' ? <Reminders {...scope} /> : tab === 'vollstreckung' ? <Enforcement {...scope} /> : tab === 'zustellung' ? <Services {...scope} /> : tab === 'stundung' ? <Reliefs {...scope} /> : <Days {...scope} />)}
    </TownPage>
  )
}
