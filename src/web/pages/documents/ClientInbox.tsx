import { useState } from 'react'
import { FileUp } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Empty, Page, SearchInput, Segmented, Spacer, Spinner, Toolbar } from '../../kit/index.ts'
import { amountOf, isOpen, type Item, StatusBadge, titleOf } from './parts.tsx'
import { MyOfflineQueue } from '../../shell/OfflineQueue.tsx'
import { UploadBox } from './upload.tsx'

/** Main page for the people of the client: hand in, see what happened, answer. */
export function ClientInbox() {
  const client = useClient()
  const mayWrite = useCan('belege:write')
  const [search, setSearch] = useState('')
  const [show, setShow] = useState<'open' | 'all'>('all')
  const [limit, setLimit] = useState(50)
  const { data: counts } = api.documents.counts.use({ clientId: client.id }, { refetchInterval: 20_000 })
  const { data } = api.documents.list.use({ clientId: client.id, tab: 'vouchers', search: search || undefined, limit: 500 }, { refetchInterval: counts?.reading ? 2500 : undefined })
  const { data: work } = api.documents.clientWork.use({ clientId: client.id })
  const helps = mayWrite && work !== undefined && work.depth !== 'upload'
  const todo = helps ? (data?.rows.filter(isOpen) ?? []) : []
  const asked = data?.rows.filter((d) => d.asked > 0) ?? []
  const newest = [...(data?.rows ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id).filter((d) => show === 'all' || d.status !== 'booked')
  return (
    <Page title="Belege" hint={helps ? 'Fotografieren, kurz prüfen, übergeben.' : 'Fotografieren oder hochladen, um den Rest kümmert sich Ihre Kanzlei.'}>
      {mayWrite && <UploadBox>Rechnungen und Quittungen hierher ziehen oder auswählen</UploadBox>}
      <MyOfflineQueue />
      {asked.length > 0 && (
        <Card title={asked.length === 1 ? 'Eine Frage Ihrer Kanzlei' : `${asked.length} Fragen Ihrer Kanzlei`} flush><List rows={asked} answer helps={helps} /></Card>
      )}
      {(counts?.mine ?? 0) > 0 && <Callout title={counts!.mine === 1 ? 'Eine Rechnung wartet auf Ihre Freigabe' : `${counts!.mine} Rechnungen warten auf Ihre Freigabe`} actions={<Button size="sm" href="/rechnungsfreigabe">Ansehen</Button>} />}
      {todo.length > 0 && !search && <Callout title={todo.length === 1 ? 'Ein Beleg wartet auf Ihre Angaben' : `${todo.length} Belege warten auf Ihre Angaben`} actions={<Button size="sm" href={`/belege/${todo[0]!.id}`}>Prüfen</Button>}>Name, Datum, Betrag und Zahlung ansehen, dann an die Kanzlei übergeben.</Callout>}
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Name, Nummer oder Betrag" />
        <Spacer />
        <Segmented label="Anzeigen" value={show} onChange={setShow} items={[{ value: 'all', label: 'Alle' }, { value: 'open', label: 'In Arbeit' }]} />
      </Toolbar>
      <Card flush>
        {!data ? <Spinner /> : newest.length === 0 ? <Empty icon={FileUp} title={search ? 'Nichts gefunden' : 'Hier erscheinen Ihre Belege'}>{search ? 'Versuchen Sie einen anderen Namen oder den Betrag.' : 'Nach dem Hochladen sehen Sie, wann ein Beleg gebucht ist.'}</Empty> : <List rows={newest.slice(0, limit)} helps={helps} />}
        {newest.length > limit && <div className="p-3 text-center border-t border-line"><Button size="sm" onClick={() => setLimit(limit + 100)}>Weitere anzeigen</Button></div>}
      </Card>
    </Page>
  )
}

function List({ rows, answer, helps }: { rows: Item[]; answer?: boolean; helps: boolean }) {
  const [, go] = useLocation()
  return (
    <ul className="divide-y divide-line">
      {rows.map((d) => (
        <li key={d.id}>
          <button type="button" onClick={() => go(`/belege/${d.id}`)} className="w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-hover">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{titleOf(d)}</span>
              <span className="block text-sm text-muted truncate">{[d.date && formatDate(d.date), d.number].filter(Boolean).join(', ') || `Hochgeladen am ${formatDate(d.createdAt.slice(0, 10))}`}</span>
            </span>
            <span className="tabular-nums whitespace-nowrap">{amountOf(d)}</span>
            <span className="w-[122px] text-right max-sm:hidden">{d.readState === 'waiting' ? <Badge>wird gelesen</Badge> : helps && isOpen(d) ? <Badge tone="warn">bitte prüfen</Badge> : <StatusBadge status={d.status} />}</span>
            {answer && <span className="text-accent text-sm font-medium">Antworten</span>}
          </button>
        </li>
      ))}
    </ul>
  )
}
