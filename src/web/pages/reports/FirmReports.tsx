import { useSearchParams } from 'wouter'
import { Page, Tabs } from '../../kit/index.ts'
import { FirmFigures } from './FirmFigures.tsx'
import { FirmWarnings } from './FirmWarnings.tsx'
import { Groups } from './Groups.tsx'
import { Schemes } from './Schemes.tsx'
import { TillDuty } from './TillDuty.tsx'

const tabs = { zahlen: 'Zahlen', fruehwarnung: 'Frühwarnung', kassenpflicht: 'Kassenpflicht', gruppen: 'Vergleichsgruppen', aufbau: 'BWA-Aufbau' } as const
type Tab = keyof typeof tabs

export default function FirmReports() {
  const [params, setParams] = useSearchParams()
  const wanted = params.get('ansicht') ?? ''
  const tab: Tab = Object.hasOwn(tabs, wanted) ? (wanted as Tab) : 'zahlen'
  return (
    <Page title="Auswertungen aller Mandanten">
      <Tabs value={tab} onChange={(value) => setParams(value === 'zahlen' ? {} : { ansicht: value }, { replace: true })} items={Object.entries(tabs).map(([value, label]) => ({ value: value as Tab, label }))} />
      {tab === 'zahlen' ? <FirmFigures /> : tab === 'fruehwarnung' ? <FirmWarnings /> : tab === 'kassenpflicht' ? <TillDuty /> : tab === 'gruppen' ? <Groups /> : <Schemes />}
    </Page>
  )
}
