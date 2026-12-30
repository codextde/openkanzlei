import { useSearchParams } from 'wouter'
import { useMe } from '../../context.tsx'
import { Page, Tabs } from '../../kit/index.ts'
import { MonthlyPackage, Runs } from './MonthlyPackage.tsx'
import { Talk } from './Talk.tsx'
import { Templates } from './Templates.tsx'

const tabs = { monat: 'Monatsbericht', eigene: 'Eigene Berichte', praesentation: 'Jahresgespräch' } as const
type Tab = keyof typeof tabs

export default function ReportsPage() {
  const staff = useMe().kind === 'staff'
  const [params, setParams] = useSearchParams()
  const wanted = params.get('ansicht') ?? ''
  const tab: Tab = Object.hasOwn(tabs, wanted) && (staff || wanted !== 'praesentation') ? (wanted as Tab) : 'monat'
  return (
    <Page title="Berichte" hint={staff ? 'Monatsbericht, eigene Auswertungen und Folien für das Jahresgespräch' : 'Auswertungen Ihrer Kanzlei'}>
      <Tabs value={tab} onChange={(value) => setParams(value === 'monat' ? {} : { ansicht: value }, { replace: true })} items={(Object.entries(tabs) as [Tab, string][]).filter(([value]) => staff || value !== 'praesentation').map(([value, label]) => ({ value, label }))} />
      {tab === 'eigene' ? <Templates /> : tab === 'praesentation' ? <Talk /> : staff ? <MonthlyPackage /> : <Runs />}
    </Page>
  )
}
