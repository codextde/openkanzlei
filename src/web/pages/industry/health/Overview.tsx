import { type ComponentType, useState } from 'react'
import { Settings2 } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { type House, houses } from '~/core/industry/health/kinds.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient } from '../../../context.tsx'
import { Button, Segmented, Spacer, Spinner, Toolbar } from '../../../kit/index.ts'
import { ExportMenu, useRange } from '../../costing/shared.tsx'
import { Annex } from './Annex.tsx'
import { Care } from './Care.tsx'
import { CareCosting } from './CareCosting.tsx'
import { Days } from './Days.tsx'
import { Doctors } from './Doctors.tsx'
import { Income } from './Income.tsx'
import { Pbv } from './Pbv.tsx'
import { Pharmacy } from './Pharmacy.tsx'
import { Prescriptions } from './Prescriptions.tsx'
import { Rules } from './Rules.tsx'
import { SettingsDialog } from './SettingsDialog.tsx'
import { Vat } from './Vat.tsx'

export type HealthSettings = Out<'industry', 'healthSettings'>
type View = { id: string; label: string; component: ComponentType<{ settings: HealthSettings }>; report?: string }

const income: View = { id: 'einnahmen', label: 'Einnahmen', component: Income, report: 'einnahmen' }
const vat: View = { id: 'umsatzsteuer', label: 'Umsatzsteuer', component: Vat }
const practice: View[] = [income, vat, { id: 'behandler', label: 'Behandler', component: Doctors, report: 'behandler' }, { id: 'zuordnung', label: 'Zuordnung', component: Rules }]
const views: Record<House, View[]> = {
  arzt: practice, zahnarzt: practice, andere: practice,
  pflege: [{ id: 'ertraege', label: 'Pflegeerträge', component: Care, report: 'pflege' }, { id: 'belegung', label: 'Belegung', component: Days, report: 'pflege' }, { id: 'pbv', label: 'Bilanz und GuV', component: Pbv, report: 'pbv' }, { id: 'nachweis', label: 'Anlagen und Förderung', component: Annex, report: 'nachweis' }, { id: 'kosten', label: 'Kostenrechnung', component: CareCosting, report: 'kosten' }],
  apotheke: [{ id: 'rohertrag', label: 'Rohertrag', component: Pharmacy, report: 'rezepte' }, { id: 'rezepte', label: 'Rezeptabrechnung', component: Prescriptions, report: 'rezepte' }],
}

/** The kind of house decides which views there are. */
export default function Overview() {
  const client = useClient()
  const range = useRange()
  const mayWrite = useCan('rewe:write')
  const [params, setParams] = useSearchParams()
  const [editing, setEditing] = useState(false)
  const { data: settings } = api.industry.healthSettings.use({ clientId: client.id })
  if (!settings) return <Spinner />
  const list = views[settings.house]
  const view = list.find((v) => v.id === params.get('teil')) ?? list[0]!
  const Body = view.component
  const open = (teil: string) => setParams((old) => (old.set('teil', teil), old), { replace: true })
  return (
    <>
      <Toolbar>
        <div className="max-w-full overflow-x-auto"><Segmented label="Auswertung" value={view.id} onChange={open} items={list.map((v) => ({ value: v.id, label: v.label }))} /></div>
        <Spacer />
        {view.report && <ExportMenu base={`industry/health/${client.id}/${view.report}`} params={{ fy: range.fiscalYearId, from: range.from, to: range.to }} />}
        {mayWrite && <Button icon={Settings2} onClick={() => setEditing(true)}>{houses[settings.house]}</Button>}
      </Toolbar>
      <Body settings={settings} />
      {editing && <SettingsDialog settings={settings} onClose={() => setEditing(false)} />}
    </>
  )
}
