import type { ReactNode } from 'react'
import { useSearchParams } from 'wouter'
import { api } from '../../../api.ts'
import { useClient } from '../../../context.tsx'
import { Segmented, Select, Toolbar } from '../../../kit/index.ts'

export const file = (clientId: number, path: string): string => `/api/industry/estate/${clientId}/${path}`
export const areaText = (n: number): string => `${n.toLocaleString('de-DE', { maximumFractionDigits: 2 })} m²`
/** Two lines in one cell. */
export const Lines = ({ main, sub }: { main: ReactNode; sub?: ReactNode }) => <span className="block py-1.5">{main}{sub && <span className="block text-sm text-muted">{sub}</span>}</span>

/** The object the page is about; it stays in the address and holds for all tabs that need one. */
export function useObject(kind?: 'house' | 'weg') {
  const { data } = api.industry.estateObjects.use({ clientId: useClient().id })
  const [params, setParams] = useSearchParams()
  const list = data?.filter((o) => !kind || o.kind === kind)
  const object = list?.find((o) => o.id === Number(params.get('objekt'))) ?? list?.[0]
  const choose = (id: number) => { const next = new URLSearchParams(params); next.set('objekt', String(id)); setParams(next, { replace: true }) }
  return { ready: data !== undefined, list: list ?? [], object, choose }
}
export function ObjectPicker({ list, value, onChange }: { list: { id: number; name: string }[]; value: number; onChange: (id: number) => void }) {
  if (list.length < 2) return null
  return (
    <Toolbar>
      {list.length <= 3
        ? <Segmented label="Objekt" value={String(value)} onChange={(v) => onChange(Number(v))} items={list.map((o) => ({ value: String(o.id), label: o.name }))} />
        : <div className="w-64"><Select aria-label="Objekt" value={value} onChange={(v) => onChange(Number(v))} options={list.map((o) => ({ value: o.id, label: o.name }))} /></div>}
    </Toolbar>
  )
}
