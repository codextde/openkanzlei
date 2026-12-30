import { useState } from 'react'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Dialog, Empty, SearchInput, Table } from '../../kit/index.ts'
import type { Template } from './line.ts'

/** Type a few letters, Enter takes the first template. */
export function TemplatePicker({ onPick, onClose }: { onPick: (t: Template) => void; onClose: () => void }) {
  const client = useClient()
  const list = api.booking.templates.use({ clientId: client.id })
  const [search, setSearch] = useState('')
  const rows = list.data?.filter((t) => `${t.code ?? ''} ${t.name} ${t.entry.text ?? ''} ${t.entry.contra ?? ''}`.toLowerCase().includes(search.toLowerCase()))
  return (
    <Dialog open onClose={onClose} title="Vorlage" hint="Füllt die Zeile. Was schon darin steht und in der Vorlage fehlt, bleibt.">
      <div onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && rows?.[0] && (e.preventDefault(), onPick(rows[0]))}>
        <SearchInput value={search} onChange={setSearch} placeholder="Vorlage suchen" className="max-w-none mb-2" />
      </div>
      <Table rows={rows} rowKey={(t) => t.id} onRow={onPick} height="50vh"
        empty={<Empty title={search ? 'Keine Vorlage gefunden' : 'Noch keine Vorlagen'} action={<Button href="/vorlagen">Vorlagen verwalten</Button>} />}
        columns={[
          { key: 'name', label: 'Vorlage' },
          { key: 'code', label: 'Kürzel', width: 80, wide: true },
          { key: 'contra', label: 'Gegenkonto', value: (t) => t.entry.contra },
          { key: 'text', label: 'Buchungstext', value: (t) => t.entry.text, wide: true },
          { key: 'clientId', label: '', width: 110, render: (t) => t.clientId === null && <Badge>Kanzlei</Badge> },
        ]} />
    </Dialog>
  )
}
