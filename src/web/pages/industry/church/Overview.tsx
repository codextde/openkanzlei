import { type ComponentType, useState } from 'react'
import { Settings2 } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient } from '../../../context.tsx'
import { Button, Segmented, Spacer, Spinner, Toolbar } from '../../../kit/index.ts'
import { ExportMenu, useRange } from '../../costing/shared.tsx'
import { Activities } from './Activities.tsx'
import { Assets } from './Assets.tsx'
import { Capital } from './Capital.tsx'
import { SettingsDialog } from './SettingsDialog.tsx'
import { Shifts } from './Shifts.tsx'

export type ChurchSettings = Out<'industry', 'churchSettings'>
export const bodyNames: Record<ChurchSettings['body'], string> = { stiftung: 'Stiftung', verbrauch: 'Verbrauchsstiftung', kirche: 'Kirchliche Körperschaft' }
type View = { id: string; label: string; report: string; component: ComponentType<{ settings: ChurchSettings; openSettings: () => void }> }
const foundation: View[] = [
  { id: 'grundstock', label: 'Grundstock', report: 'kapital', component: Capital },
  { id: 'umschichtungen', label: 'Umschichtungen', report: 'umschichtungen', component: Shifts },
  { id: 'uebersicht', label: 'Vermögensübersicht', report: 'vermoegen', component: Assets },
]
const views: Record<ChurchSettings['body'], View[]> = { stiftung: foundation, verbrauch: foundation, kirche: [{ id: 'betriebe', label: 'Betriebe gewerblicher Art', report: 'betriebe', component: Activities }] }

/** A foundation looks after its capital, a church body after its taxed businesses. */
export default function Overview() {
  const client = useClient()
  const { fiscalYearId } = useRange()
  const mayWrite = useCan('rewe:write')
  const [params, setParams] = useSearchParams()
  const [editing, setEditing] = useState(false)
  const { data: settings } = api.industry.churchSettings.use({ clientId: client.id })
  if (!settings) return <Spinner />
  const list = views[settings.body]
  const view = list.find((v) => v.id === params.get('teil')) ?? list[0]!
  const Body = view.component
  return (
    <>
      <Toolbar>
        {list.length > 1 && <div className="max-w-full overflow-x-auto"><Segmented label="Auswertung" value={view.id} onChange={(teil) => setParams((old) => (old.set('teil', teil), old), { replace: true })} items={list.map((v) => ({ value: v.id, label: v.label }))} /></div>}
        <Spacer />
        <ExportMenu base={`industry/church/${client.id}/${view.report}`} params={{ fy: fiscalYearId }} />
        {mayWrite && <Button icon={Settings2} onClick={() => setEditing(true)}>{bodyNames[settings.body]}</Button>}
      </Toolbar>
      <Body settings={settings} openSettings={() => setEditing(true)} />
      {settings.body !== 'kirche' && <p className="text-sm text-muted">Sphären, Zuwendungen und Rücklagen nach § 62 Abs. 1 AO stehen im Paket „Verein und Gemeinnützigkeit“.</p>}
      {editing && <SettingsDialog settings={settings} onClose={() => setEditing(false)} />}
    </>
  )
}
