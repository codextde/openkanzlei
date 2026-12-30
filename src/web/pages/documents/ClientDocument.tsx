import { useRef, useState } from 'react'
import { ArrowLeft, MoreHorizontal, Trash2 } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { api, documentUrl } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Card, Empty, Facts, Menu, Page, Spinner, Split } from '../../kit/index.ts'
import { ClientProposal } from './ClientProposal.tsx'
import { DocumentFields } from './DocumentFields.tsx'
import { amountOf, atTime, isOpen, kinds, StatusBadge, Steps, Thread, titleOf, vouchers } from './parts.tsx'
import { RemoveDialog } from './RemoveDialog.tsx'
import { Viewer } from './Viewer.tsx'
import { VoteBox } from './VoteBox.tsx'

/** One document as the client sees it: the picture, its state, and the talk with the firm. */
export function ClientDocument({ id }: { id: number }) {
  const client = useClient()
  const me = useMe()
  const [, go] = useLocation()
  const mayWrite = useCan('belege:write')
  const [removing, setRemoving] = useState(false)
  const { data: work } = api.documents.clientWork.use({ clientId: client.id })
  const { data: waiting } = api.documents.list.use({ clientId: client.id, tab: 'inbox', limit: 500 })
  const rest = waiting?.rows.filter((d) => d.id !== id && isOpen(d)) ?? []
  const saving = useRef(false)
  const done = api.documents.handOver.useMutation({
    success: 'An Ihre Kanzlei übergeben',
    onSuccess: () => go(rest[0] ? `/belege/${rest[0].id}` : '/belege'),
  })
  const { data: doc, error } = api.documents.get.use({ clientId: client.id, id }, { keepPrevious: false, refetchInterval: 15_000 })
  if (error) return <Empty title={error.message} action={<Button href="/belege">Zu Ihren Belegen</Button>} />
  if (!doc) return <Spinner />
  const mine = mayWrite && doc.status === 'new' && doc.createdBy === me.id
  const edits = mayWrite && doc.mayEdit
  return (
    <Page title={<span className="flex items-center gap-2"><Button look="quiet" icon={ArrowLeft} aria-label="Zurück" href="/belege" /><span className="truncate">{titleOf(doc)}</span></span>}
      actions={mine && <Menu trigger={(p) => <Button {...p} icon={MoreHorizontal} aria-label="Weitere Funktionen" />} items={[{ label: 'Löschen', icon: Trash2, danger: true, onSelect: () => setRemoving(true) }]} />}>
      <Split side={
        <>
          {edits && <Card title="Angaben"><DocumentFields key={doc.readState} basic doc={doc} disabled={false} onFocus={() => {}} saving={saving} /></Card>}
          {work?.depth === 'proposal' && vouchers.includes(doc.kind) && doc.status !== 'booked' && doc.readState !== 'waiting' && <ClientProposal key={`${doc.id}:${doc.amount}`} id={doc.id} />}
          {edits && (
            <div className="grid gap-1.5 text-center">
              <Button look="primary" className="w-full h-11!" busy={done.isPending} onClick={() => done.mutate({ clientId: client.id, ids: [id] })}>{doc.handedOver ? 'Erneut übergeben' : 'An die Kanzlei übergeben'}</Button>
              {rest.length > 0 && <p className="text-sm text-muted">{rest.length === 1 ? 'Danach wartet noch ein Beleg.' : `Danach warten noch ${rest.length} Belege.`}</p>}
            </div>
          )}
          <Card title="Stand" actions={doc.readState === 'waiting' ? <Badge>wird gelesen</Badge> : <StatusBadge status={doc.status} />}>
            <Facts items={edits ? [['Eingegangen', atTime(doc.createdAt)], ['Von', doc.by], ['Übergeben', doc.handedOver && atTime(doc.handedOver)]] : [['Art', kinds[doc.kind]], ['Betrag', amountOf(doc)], ['Nummer', doc.number], ['Belegdatum', formatDate(doc.date)], ['Fällig', formatDate(doc.dueDate)], ['Eingegangen', atTime(doc.createdAt)], ['Von', doc.by], ['Gebucht am', doc.bookedAt && formatDate(doc.bookedAt.slice(0, 10))]]} />
          </Card>
          {doc.steps.length > 0 && <Card title="Freigabe"><div className="flex flex-col gap-3"><Steps steps={doc.steps} />{doc.status === 'approval' && <VoteBox doc={doc} />}</div></Card>}
          {mayWrite && <Card title="Fragen und Antworten"><Thread doc={doc} /></Card>}
        </>
      }>
        <Viewer url={documentUrl(client.id, doc.id)} mime={doc.mime} name={doc.name} className="h-[56vh] lg:h-[calc(100dvh-150px)]" />
      </Split>
      {removing && <RemoveDialog ids={[doc.id]} onClose={() => setRemoving(false)} onDone={() => go('/belege')} />}
    </Page>
  )
}
