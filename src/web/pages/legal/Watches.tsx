import { Eye, Trash2 } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Card, Empty, Table } from '../../kit/index.ts'
import { lawHref } from './lawPlace.ts'

type Row = Out<'legal', 'lawWatches'>[number]
/** What this person wants to hear about. */
export function Watches() {
  const [, navigate] = useLocation()
  const { data } = api.legal.lawWatches.use()
  const stop = api.legal.watchLaw.useMutation({ success: 'Nicht mehr beobachtet' })
  const placeOf = (r: Row) => lawHref(r.slug, r.path)
  return (
    <Card flush>
      <Table<Row>
        rows={data} rowKey={(r) => r.id} onRow={(r) => navigate(r.change ? `${placeOf(r)}?aenderung=${r.change.version}` : placeOf(r))}
        empty={<Empty icon={Eye} title="Sie beobachten noch nichts">Öffnen Sie einen Paragrafen, einen Abschnitt oder ein Schreiben und wählen Sie „Beobachten“. Ändert sich der Text, steht das in Ihren Mitteilungen.</Empty>}
        columns={[
          { key: 'label', label: 'Stelle', render: (r) => <span className="block min-w-0 py-1"><span className="font-medium">{r.label}</span><span className="block text-sm text-muted">{r.title}</span></span> },
          { key: 'change', label: 'Letzte Änderung', width: 190, value: (r) => r.change?.seen ?? '', render: (r) => (r.change ? <Badge tone="warn">gesehen am {formatDate(r.change.seen)}</Badge> : <span className="text-muted">keine</span>) },
          { key: 'createdAt', label: 'Beobachtet seit', width: 130, wide: true, render: (r) => formatDate(r.createdAt.slice(0, 10)) },
          { key: 'actions', label: '', sortable: false, width: 50, render: (r) => <span className="flex justify-end" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><Button size="sm" look="quiet" icon={Trash2} aria-label={`${r.label} nicht mehr beobachten`} onClick={() => stop.mutate({ slug: r.slug, path: r.path, on: false })} /></span> },
        ]}
      />
    </Card>
  )
}
