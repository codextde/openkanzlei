import { useSearchParams } from 'wouter'
import { year } from '~/core/dates.ts'
import { usePeriod } from '../../context.tsx'
import { Page, Tabs } from '../../kit/index.ts'
import { OrgChart } from './OrgChart.tsx'
import { StaffPlan } from './StaffPlan.tsx'
import { Talks } from './Talks.tsx'

const tabs = [{ value: 'stellen', label: 'Stellenplan' }, { value: 'organigramm', label: 'Organigramm' }, { value: 'gespraeche', label: 'Gespräche und Ziele' }] as const
type Tab = (typeof tabs)[number]['value']

/** Positions against people and cost, who reports to whom, talks and targets. */
export default function Planning() {
  const [params, setParams] = useSearchParams()
  const at = year(usePeriod().to)
  const tab = tabs.find((t) => t.value === params.get('tab'))?.value ?? 'stellen'
  return (
    <Page title="Personalplanung" hint={tab === 'organigramm' ? 'Stand heute' : String(at)}>
      <Tabs<Tab> value={tab} onChange={(t) => setParams(t === 'stellen' ? {} : { tab: t }, { replace: true })} items={[...tabs]} />
      {tab === 'stellen' ? <StaffPlan year={at} /> : tab === 'organigramm' ? <OrgChart /> : <Talks year={at} />}
    </Page>
  )
}
