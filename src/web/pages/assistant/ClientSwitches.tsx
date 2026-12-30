import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Card, confirm, Empty, SearchInput, Table } from '../../kit/index.ts'

/** Each client is released on its own; nobody is by default. */
export function ClientSwitches({ clients }: { clients: Out<'assistant', 'settings'>['clients'] }) {
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(new Set<string | number>())
  const change = api.assistant.setClients.useMutation({ success: (n, i) => `${n === 1 ? 'Ein Mandant' : `${n} Mandanten`} ${i.active ? 'freigegeben' : 'gesperrt'}`, onSuccess: () => setSelected(new Set()) })
  const rows = clients.filter((c) => `${c.number} ${c.name}`.toLowerCase().includes(search.trim().toLowerCase()))
  const ids = [...selected] as number[]
  const allow = async () => (await confirm({ title: `KI für ${ids.length === 1 ? 'einen Mandanten' : `${ids.length} Mandanten`} freigeben?`, text: 'Ab dann dürfen die oben genannten Daten dieser Mandanten an den Anbieter gehen.', action: 'Freigeben' })) && change.mutate({ ids, active: true })
  return (
    <Card title={`Freigegebene Mandanten: ${clients.filter((c) => c.active).length} von ${clients.length}`} flush>
      <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
        <SearchInput value={search} onChange={setSearch} placeholder="Mandant suchen" />
        <div className="flex-1" />
        <Button size="sm" disabled={!ids.length} busy={change.isPending} onClick={allow}>Freigeben</Button>
        <Button size="sm" disabled={!ids.length} busy={change.isPending} onClick={() => change.mutate({ ids, active: false })}>Sperren</Button>
      </div>
      <Table rows={rows} rowKey={(c) => c.id} height={rows.length > 12 ? 420 : undefined} selection={{ selected, onChange: setSelected }} empty={<Empty title="Kein Mandant gefunden" />} columns={[
        { key: 'number', label: 'Nummer', width: 100 },
        { key: 'name', label: 'Mandant' },
        { key: 'active', label: 'KI', width: 130, value: (c) => Number(c.active), render: (c) => (c.active ? <Badge tone="good">freigegeben</Badge> : <Badge>gesperrt</Badge>) },
      ]} />
    </Card>
  )
}
