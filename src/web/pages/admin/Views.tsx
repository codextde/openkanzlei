import { useState } from 'react'
import { Eye } from 'lucide-react'
import { api } from '../../api.ts'
import { Button, Card, DateInput, Empty, Output, SearchInput, Select, Spacer, Table, Toolbar } from '../../kit/index.ts'
import { when } from '../portal/parts.tsx'

const kinds = { document: 'Dokument', payslip: 'Lohn und Personal', report: 'Auswertung' }
interface Filter {
  userId?: number
  clientId?: number
  kind?: keyof typeof kinds
  from?: string
  to?: string
}

/** Who has looked at what. */
export function Views() {
  const [filter, setFilter] = useState<Filter>({})
  const [text, setText] = useState('')
  const [limit, setLimit] = useState(100)
  const query = { ...filter, text: text.trim() || undefined }
  const rows = api.system.views.use({ ...query, limit })
  const people = api.system.viewPeople.use()
  const clients = api.clients.list.use({ archived: false })
  const set = (change: Filter) => (setLimit(100), setFilter({ ...filter, ...change }))
  const params = new URLSearchParams(Object.entries(query).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])))
  return (
    <>
      <Toolbar>
        <SearchInput value={text} onChange={(v) => (setLimit(100), setText(v))} placeholder="Dokument oder Name" className="w-52!" />
        <Select aria-label="Person" className="w-40!" value={filter.userId ?? 0} onChange={(v) => set({ userId: v || undefined })} options={[{ value: 0, label: 'Alle Personen' }, ...(people.data ?? []).map((p) => ({ value: p.id, label: p.name }))]} />
        <Select aria-label="Mandant" className="w-44!" value={filter.clientId ?? 0} onChange={(v) => set({ clientId: v || undefined })} options={[{ value: 0, label: 'Alle Mandanten' }, ...(clients.data ?? []).map((c) => ({ value: c.id, label: `${c.number} ${c.name}` }))]} />
        <Select aria-label="Art" className="w-40!" value={filter.kind ?? ''} onChange={(v) => set({ kind: (v || undefined) as Filter['kind'] })} options={[{ value: '', label: 'Alles' }, ...Object.entries(kinds).map(([value, label]) => ({ value, label }))]} />
        <DateInput aria-label="Von" className="w-27!" placeholder="von" value={filter.from} onChange={(v) => set({ from: v ?? undefined })} />
        <DateInput aria-label="Bis" className="w-27!" placeholder="bis" value={filter.to} onChange={(v) => set({ to: v ?? undefined })} />
        <Spacer />
        <Output files={[{ label: 'CSV', href: `/api/system/views.csv?${params}` }]} />
      </Toolbar>
      <Card flush>
        <Table rows={rows.data} all={() => api.system.views.call({ ...query, limit: 1000 })} rowKey={(r) => r.id} empty={<Empty icon={Eye} title="Niemand passt zu diesen Filtern">Hier steht, wer welches Dokument, welche Lohnabrechnung und welche Auswertung geöffnet hat, eine Zeile je Person und Tag.</Empty>} columns={[
          { key: 'lastAt', label: 'Zuletzt', width: 195, render: (r) => when(r.lastAt, true) },
          { key: 'user', label: 'Person', width: 180, render: (r) => <span>{r.user ?? 'gelöscht'}{r.userKind === 'client' && <span className="text-muted">, Mandant</span>}{r.userKind === 'employee' && <span className="text-muted">, Beschäftigte</span>}</span> },
          { key: 'title', label: 'Was' },
          { key: 'kind', label: 'Art', width: 150, wide: true, value: (r) => kinds[r.kind] },
          { key: 'client', label: 'Mandant', width: 220, wide: true },
          { key: 'count', label: 'Mal', width: 60, type: 'number', wide: true },
        ]} />
      </Card>
      {rows.data && rows.data.length >= limit && limit < 1000 && <div className="flex justify-center"><Button onClick={() => setLimit(1000)}>Mehr anzeigen</Button></div>}
      <p className="text-sm text-muted">Festgehalten wird das Öffnen, nicht wie lange jemand liest. Nach einem Jahr werden die Zeilen gelöscht.</p>
    </>
  )
}
