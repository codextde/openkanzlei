import { FileText } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, documentUrl } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Empty, Money, SearchInput, Sheet, Table } from '../../kit/index.ts'
import type { Transaction } from './parts.tsx'

const hint = (t: Transaction) => `${formatDate(t.date)}, ${t.name ?? t.type}, ${formatEuro(t.amount)}`

/** Bookings on the bank account no statement line stands behind yet; several may add up to one line. */
export function LinkSheet({ t, onLink, onClose }: { t: Transaction; onLink: (entryIds: number[]) => void; onClose: () => void }) {
  const client = useClient()
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(new Set<string | number>())
  const { data } = api.bank.candidates.use({ clientId: client.id, id: t.id, search: search || undefined })
  const total = sum((data ?? []).filter((e) => selected.has(e.id)).map((e) => e.amount))
  return (
    <Sheet open size="lg" onClose={onClose} title="Mit vorhandener Buchung verknüpfen" hint={hint(t)}
      footer={<><span className="mr-auto self-center text-muted">{selected.size > 0 && (total === t.amount ? 'Summe stimmt' : `Summe ${formatEuro(total)}, es fehlen ${formatEuro(t.amount - total)}`)}</span><Button look="primary" disabled={selected.size === 0 || total !== t.amount} onClick={() => onLink([...selected].map(Number))}>Verknüpfen</Button></>}>
      <div className="grid gap-3">
        <SearchInput value={search} onChange={setSearch} placeholder="Text oder Belegnummer" />
        <Table rows={data} rowKey={(e) => e.id} selection={{ selected, onChange: setSelected }} onRow={(e) => setSelected(new Set(selected.has(e.id) ? [...selected].filter((x) => x !== e.id) : [...selected, e.id]))}
          empty={<Empty title="Keine passende Buchung">Auf dem Bankkonto gibt es keine Buchung, zu der ein Umsatz fehlt.</Empty>} columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 96 },
            { key: 'text', label: 'Buchung', render: (e) => <span className="flex gap-2 min-w-0"><span className="font-medium">{e.contra}</span><span className="truncate">{[e.doc1, e.text].filter(Boolean).join(', ')}</span></span> },
            { key: 'amount', label: 'Betrag', type: 'money', width: 120, render: (e) => <span className="inline-flex items-center gap-2">{e.amount === t.amount && <Badge tone="good">passt</Badge>}<Money cents={e.amount} /></span> },
          ]} />
      </div>
    </Sheet>
  )
}

export function ReceiptSheet({ t, onPick, onClose }: { t: Transaction; onPick: (documentId: number | null) => void; onClose: () => void }) {
  const client = useClient()
  const [search, setSearch] = useState('')
  const { data } = api.bank.documentsFor.use({ clientId: client.id, id: t.id, search: search || undefined })
  return (
    <Sheet open size="lg" onClose={onClose} title="Beleg zuordnen" hint={hint(t)} footer={t.documentId ? <Button onClick={() => onPick(null)}>Zuordnung lösen</Button> : undefined}>
      <div className="grid gap-3">
        <SearchInput value={search} onChange={setSearch} placeholder="Name, Nummer oder Titel" />
        <Table rows={data} rowKey={(d) => d.id} onRow={(d) => onPick(d.id)} current={t.documentId}
          empty={<Empty icon={FileText} title="Kein passender Beleg">{search ? 'Bitte anders suchen.' : 'Kein Beleg passt nach Betrag, Nummer oder Name. Über die Suche finden Sie alle.'}</Empty>} columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 96 },
            { key: 'partnerName', label: 'Beleg', value: (d) => d.partnerName ?? d.title ?? d.name, render: (d) => <div className="py-1 min-w-0"><div className="truncate">{d.partnerName ?? d.title ?? d.name}</div><div className="text-sm text-muted truncate">{d.number}</div></div> },
            { key: 'amount', label: 'Betrag', type: 'money', width: 110 },
            { key: 'open', label: '', width: 80, sortable: false, render: (d) => <Button size="sm" look="quiet" href={documentUrl(client.id, d.id)}>Ansehen</Button> },
          ]} />
      </div>
    </Sheet>
  )
}
