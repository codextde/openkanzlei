import { Plus, Settings2 } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'wouter'
import { sum } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Page, Tabs } from '../../kit/index.ts'
import { MandatesTab } from './MandatesTab.tsx'
import { PaymentList } from './PaymentList.tsx'
import { PaymentSheet } from './PaymentSheet.tsx'
import { ProposalTab } from './ProposalTab.tsx'
import { ReturnsTab } from './ReturnsTab.tsx'
import { RunsTab } from './RunsTab.tsx'
import { SettingsDialog } from './SettingsDialog.tsx'

const views = ['liste', 'vorschlag', 'dateien', 'rueckgaben', 'mandate'] as const
type View = (typeof views)[number]

export default function Payments() {
  const client = useClient()
  const mayWrite = useCan('bank:write')
  const mayCommit = useCan('bank:commit')
  const [params, setParams] = useSearchParams()
  const view = views.find((v) => v === params.get('ansicht')) ?? 'liste'
  const show = (v: View) => setParams(v === 'liste' ? {} : { ansicht: v }, { replace: true })
  const [panel, setPanel] = useState<'new' | 'settings' | null>(null)
  const { data: list } = api.bank.payments.use({ clientId: client.id })
  const { data: returns } = api.bank.returns.use({ clientId: client.id })
  const { data: mandates } = api.bank.mandates.use({ clientId: client.id })
  return (
    <Page title="Zahlungen" actions={<>
      {mayCommit && <Button icon={Settings2} aria-label="Einstellungen für Zahlungen" onClick={() => setPanel('settings')} />}
      {mayWrite && <Button icon={Plus} onClick={() => setPanel('new')}>Überweisung</Button>}
    </>}>
      <Tabs value={view} onChange={show} items={[
        { value: 'liste', label: 'Zahlungsliste', count: list ? list.rows.length + sum(list.wages.map((w) => w.count)) || undefined : undefined }, { value: 'vorschlag', label: 'Fällige Rechnungen' }, { value: 'dateien', label: 'Dateien für die Bank' }, { value: 'rueckgaben', label: 'Rückgaben', count: returns?.rows.filter((r) => r.open).length || undefined }, { value: 'mandate', label: 'Mandate', count: mandates?.length || undefined },
      ]} />
      {view === 'liste' && <PaymentList list={list?.rows} wages={list?.wages ?? []} onPropose={() => show('vorschlag')} onNew={() => setPanel('new')} onExported={() => show('dateien')} />}
      {view === 'vorschlag' && <ProposalTab onAdded={() => show('liste')} />}
      {view === 'dateien' && <RunsTab />}
      {view === 'rueckgaben' && <ReturnsTab data={returns} onAgain={() => show('liste')} />}
      {view === 'mandate' && <MandatesTab list={mandates} />}
      {panel === 'new' && <PaymentSheet payment={null} onClose={() => setPanel(null)} />}
      {panel === 'settings' && <SettingsDialog onClose={() => setPanel(null)} />}
    </Page>
  )
}
