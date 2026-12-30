import { useSearchParams } from 'wouter'
import { useMe } from '../../context.tsx'
import { Page, Tabs } from '../../kit/index.ts'
import { Comparison } from './Comparison.tsx'
import { Ratios } from './Ratios.tsx'
import { Warnings } from './Warnings.tsx'

const tabs = { zahlen: 'Kennzahlen', fruehwarnung: 'Frühwarnung', vergleich: 'Branchenvergleich' } as const
type Tab = keyof typeof tabs

export default function RatiosPage() {
  const staff = useMe().kind === 'staff'
  const [params, setParams] = useSearchParams()
  const wanted = params.get('ansicht') ?? ''
  const tab: Tab = Object.hasOwn(tabs, wanted) && (staff || wanted !== 'vergleich') ? (wanted as Tab) : 'zahlen'
  return (
    <Page title="Kennzahlen">
      <Tabs value={tab} onChange={(value) => setParams(value === 'zahlen' ? {} : { ansicht: value }, { replace: true })} items={Object.entries(tabs).filter(([value]) => staff || value !== 'vergleich').map(([value, label]) => ({ value: value as Tab, label }))} />
      {tab === 'zahlen' ? <Ratios /> : tab === 'vergleich' ? <Comparison /> : <Warnings />}
    </Page>
  )
}
