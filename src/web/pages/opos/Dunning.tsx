import { useSearchParams } from 'wouter'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Page, Tabs } from '../../kit/index.ts'
import { DunningHandover } from './DunningHandover.tsx'
import { DunningInterest } from './DunningInterest.tsx'
import { DunningProposal } from './DunningProposal.tsx'
import { DunningRuns } from './DunningRuns.tsx'
import { DunningSettings } from './DunningSettings.tsx'

type Tab = 'vorschlag' | 'verlauf' | 'zinsen' | 'uebergabe' | 'einstellungen'

export default function Dunning() {
  const client = useClient()
  const [params, setParams] = useSearchParams()
  const tab = (params.get('ansicht') ?? 'vorschlag') as Tab
  const runId = Number(params.get('lauf')) || null
  const runs = api.opos.runs.use({ clientId: client.id }).data
  const go = (ansicht: Tab, lauf?: number) => setParams({ ansicht, ...(lauf ? { lauf: String(lauf) } : {}) }, { replace: true })
  return (
    <Page title="Mahnungen" hint="Briefe an Kunden, die nicht pünktlich zahlen, im Namen des Mandanten">
      <Tabs<Tab> value={tab} onChange={(t) => go(t)} items={[{ value: 'vorschlag', label: 'Vorschlag' }, { value: 'verlauf', label: 'Verlauf', count: runs?.length }, { value: 'zinsen', label: 'Zinsabrechnung' }, { value: 'uebergabe', label: 'Inkasso und Anwalt' }, { value: 'einstellungen', label: 'Einstellungen' }]} />
      {tab === 'vorschlag' && <DunningProposal onCreated={(id) => go('verlauf', id)} onHistory={() => go('verlauf')} />}
      {tab === 'verlauf' && <DunningRuns runs={runs} current={runId} onOpen={(id) => go('verlauf', id ?? undefined)} />}
      {tab === 'zinsen' && <DunningInterest />}
      {tab === 'uebergabe' && <DunningHandover />}
      {tab === 'einstellungen' && <DunningSettings />}
    </Page>
  )
}
