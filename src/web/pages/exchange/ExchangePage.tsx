import { Truck } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Page, Tabs } from '../../kit/index.ts'
import { ConnectTab } from './ConnectTab.tsx'
import { ExportTab } from './ExportTab.tsx'
import { ImportTab } from './ImportTab.tsx'
import { SettingsTab } from './SettingsTab.tsx'

const tabs = { out: 'uebergeben', in: 'einlesen', connect: 'schnittstelle', numbers: 'nummern' } as const
type Tab = keyof typeof tabs

export default function ExchangePage() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [params, setParams] = useSearchParams()
  const tab = (Object.keys(tabs) as Tab[]).find((t) => tabs[t] === params.get('ansicht')) ?? 'out'
  const { data: waiting } = api.exchange.proposals.use({ clientId: client.id, status: 'open' })
  return (
    <Page title="Import und Export" hint="Buchungen, Stammdaten und Belege im DATEV-Format oder als Tabelle" actions={mayWrite && <Button icon={Truck} href="/umzug">Umzug</Button>}>
      <Tabs value={tab} onChange={(t: Tab) => setParams(t === 'out' ? {} : { ansicht: tabs[t] }, { replace: true })} items={[{ value: 'out', label: 'Übergeben' }, { value: 'in', label: 'Einlesen' }, { value: 'connect', label: 'Schnittstelle', count: waiting?.count || undefined }, { value: 'numbers', label: 'Nummern' }]} />
      {tab === 'out' ? <ExportTab /> : tab === 'in' ? <ImportTab /> : tab === 'connect' ? <ConnectTab /> : <SettingsTab />}
      <p className="text-sm text-faint">DATEV ist eine Marke der DATEV eG. OpenKanzlei steht mit ihr in keiner Verbindung, der Name bezeichnet hier nur das Dateiformat.</p>
    </Page>
  )
}
