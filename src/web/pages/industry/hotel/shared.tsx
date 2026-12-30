import { useState } from 'react'
import { Settings2 } from 'lucide-react'
import { formatMonth } from '~/core/dates.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient, usePeriod } from '../../../context.tsx'
import { Button } from '../../../kit/index.ts'
import { ExportMenu } from '../../costing/shared.tsx'
import { SettingsDialog } from './SettingsDialog.tsx'

export type Settings = Out<'industry', 'hotelSettings'>

export function useHotel() {
  const client = useClient()
  const { data } = api.industry.hotelSettings.use({ clientId: client.id })
  return { data, lodging: data?.settings.scope === 'hotel' }
}

/** Files of a tab and the settings of the pack, at the end of its toolbar. */
export function Tools({ report }: { report?: 'kennzahlen' | 'steuersaetze' }) {
  const client = useClient()
  const { year, month } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const { data } = useHotel()
  const [open, setOpen] = useState(false)
  return (
    <>
      {report && <ExportMenu base={`industry/hotel/${client.id}/${report}`} params={{ fy: year.id, ...(month ? { month } : {}) }} />}
      {data && mayWrite && <Button icon={Settings2} onClick={() => setOpen(true)}>Einstellungen</Button>}
      {data && open && <SettingsDialog data={data} onClose={() => setOpen(false)} />}
    </>
  )
}

/** Short on phones, where the figures need the room. */
export const MonthName = ({ month }: { month: string }) => <><span className="sm:hidden">{formatMonth(month).slice(0, 3)}</span><span className="hidden sm:inline">{formatMonth(month)}</span></>
