import { useState } from 'react'
import { formatDate, localDay } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Dialog, Empty, SearchInput, Table } from '../../kit/index.ts'
import { type Item, kinds, titleOf } from '../documents/parts.tsx'

/** Chooses the document a question or letter is about. */
export function PickDocument({ onPick, onClose }: { onPick: (id: number) => void; onClose: () => void }) {
  const client = useClient()
  const [search, setSearch] = useState('')
  const { data } = api.documents.list.use({ clientId: client.id, tab: 'all', search: search || undefined, limit: 60 })
  return (
    <Dialog open size="lg" onClose={onClose} title="Dokument wählen" footer={<Button onClick={onClose}>Abbrechen</Button>}>
      <SearchInput className="max-w-none! mb-3" value={search} onChange={setSearch} placeholder="Suche im ganzen Text" />
      <Table<Item> height={360} rows={data?.rows} rowKey={(d) => d.id} onRow={(d) => onPick(d.id)} empty={<Empty title="Nichts gefunden" />} columns={[
        { key: 'date', label: 'Datum', width: 104, render: (d) => formatDate(d.date ?? localDay(d.createdAt)) },
        { key: 'name', label: 'Dokument', value: titleOf, render: (d) => <span className="block truncate max-w-[340px]">{d.title ?? titleOf(d)}</span> },
        { key: 'kind', label: 'Art', width: 150, render: (d) => kinds[d.kind] },
        { key: 'number', label: 'Nummer', width: 130, wide: true, className: 'whitespace-nowrap' },
      ]} />
    </Dialog>
  )
}

/** The chosen document as a line that can be taken away again. */
export function useDocument(id: number | null) {
  const client = useClient()
  const { data } = api.documents.get.use(id ? { clientId: client.id, id } : false, { keepPrevious: false })
  return id ? data : undefined
}
