import { useState } from 'react'
import { Settings2 } from 'lucide-react'
import { isSphere, sphereIds, spheres, type Target } from '~/core/industry/nonprofit/spheres.ts'
import { api, type Out } from '../../../api.ts'
import { useCan } from '../../../context.tsx'
import { Badge, Button, Select } from '../../../kit/index.ts'
import { ExportMenu, useRange } from '../../costing/shared.tsx'
import { SettingsDialog } from './SettingsDialog.tsx'

export type Settings = Out<'industry', 'npSettings'>

/** What the program has to know about the body: notice of the tax office, choices, amounts from earlier years. */
export function SettingsButton({ label = 'Einstellungen', size }: { label?: string; size?: 'sm' }) {
  const { clientId } = useRange()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.npSettings.use({ clientId })
  const [open, setOpen] = useState(false)
  if (!data || !mayWrite) return null
  return (
    <>
      <Button size={size} icon={size ? undefined : Settings2} onClick={() => setOpen(true)}>{label}</Button>
      {open && <SettingsDialog data={data} onClose={() => setOpen(false)} />}
    </>
  )
}
/** Files of a tab and the settings, at the end of its toolbar. */
export function Tools({ report }: { report?: string }) {
  const { clientId, fiscalYearId } = useRange()
  return (
    <>
      {report && <ExportMenu base={`industry/nonprofit/${clientId}/${report}`} params={{ fy: fiscalYearId }} />}
      <SettingsButton />
    </>
  )
}

export type Key = Out<'industry', 'npRules'>['keys'][number]
export const targetName = (target: Target | null, keys: Key[]): string => (target === null ? 'Kein Bereich' : isSphere(target) ? spheres[target].short : (keys.find((k) => `key:${k.id}` === target)?.name ?? 'Schlüssel'))
export const targetOptions = (keys: Key[]) => [...sphereIds.map((s) => ({ value: s as string, label: spheres[s].label })), ...keys.map((k) => ({ value: `key:${k.id}`, label: `Schlüssel: ${k.name}` }))]
export const TargetBadge = ({ target, keys }: { target: Target | null; keys: Key[] }) => <Badge tone={target === null ? 'warn' : isSphere(target) ? 'plain' : 'accent'}>{targetName(target, keys)}</Badge>
export function TargetSelect({ value, keys, onChange, empty = 'Kein Bereich', label }: { value: Target | null; keys: Key[]; onChange: (target: Target | null) => void; empty?: string; label: string }) {
  return <Select<string> aria-label={label} value={value ?? ''} onChange={(v) => onChange((v || null) as Target | null)} options={[{ value: '', label: empty }, ...targetOptions(keys)]} />
}
