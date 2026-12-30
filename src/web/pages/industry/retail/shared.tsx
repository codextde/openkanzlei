import { useState } from 'react'
import { Settings2 } from 'lucide-react'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient, usePeriod } from '../../../context.tsx'
import { Button } from '../../../kit/index.ts'
import { ExportMenu } from '../../costing/shared.tsx'
import { SettingsDialog } from './SettingsDialog.tsx'

export type Shop = Out<'industry', 'retailSettings'>
export type Head = Out<'industry', 'retailSettlements'>[number]
export type Detail = Out<'industry', 'retailSettlement'>

export function useShop() {
  const client = useClient()
  return api.industry.retailSettings.use({ clientId: client.id }).data
}
export const ProfitExport = () => {
  const client = useClient()
  const { year, month } = usePeriod()
  return <ExportMenu base={`industry/retail/${client.id}/rohertrag`} params={{ fy: year.id, ...(month ? { month } : {}) }} />
}
export function SettingsButton({ part }: { part: 'accounts' | 'groups' }) {
  const mayWrite = useCan('rewe:write')
  const shop = useShop()
  const [open, setOpen] = useState(false)
  if (!shop || !mayWrite) return null
  return (
    <>
      <Button icon={Settings2} onClick={() => setOpen(true)}>{part === 'groups' ? 'Warengruppen' : 'Einstellungen'}</Button>
      {open && <SettingsDialog shop={shop} part={part} onClose={() => setOpen(false)} />}
    </>
  )
}
