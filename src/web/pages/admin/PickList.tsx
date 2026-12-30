import { useState } from 'react'
import { Button, Checkbox, SearchInput } from '../../kit/index.ts'

export interface PickItem {
  id: number
  label: string
  note?: string
}

/** Many out of many: search, tick, see how many are ticked. */
export function PickList({ items, picked, onChange, placeholder }: { items: PickItem[]; picked: Set<number>; onChange: (picked: Set<number>) => void; placeholder: string }) {
  const [text, setText] = useState('')
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = items.filter((x) => words.every((w) => `${x.label} ${x.note ?? ''}`.toLowerCase().includes(w)))
  const all = shown.length > 0 && shown.every((x) => picked.has(x.id))
  const flip = (id: number) => onChange(new Set(picked.has(id) ? [...picked].filter((x) => x !== id) : [...picked, id]))
  return (
    <div className="grid grid-cols-1 gap-2">
      <div className="flex items-center gap-2">
        <SearchInput value={text} onChange={setText} placeholder={placeholder} className="flex-1" />
        <Button size="sm" disabled={!shown.length} onClick={() => onChange(new Set(all ? [...picked].filter((id) => !shown.some((x) => x.id === id)) : [...picked, ...shown.map((x) => x.id)]))}>{all ? 'Keine' : 'Alle'}</Button>
      </div>
      <div className="max-h-64 overflow-y-auto rounded-lg border border-line divide-y divide-line">
        {shown.map((x) => <div key={x.id} className="px-3 py-1.5"><Checkbox checked={picked.has(x.id)} onChange={() => flip(x.id)} label={<span>{x.label}{x.note && <span className="text-muted">, {x.note}</span>}</span>} /></div>)}
        {shown.length === 0 && <p className="px-3 py-3 text-muted">Nichts gefunden.</p>}
      </div>
      <p className="text-sm text-muted">{picked.size === 1 ? 'Einer gewählt' : `${picked.size} gewählt`}</p>
    </div>
  )
}
