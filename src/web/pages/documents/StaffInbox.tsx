import { useMemo, useState } from 'react'
import { Archive, Check, Ellipsis, Inbox as InboxIcon, Mail, MessageCircleQuestion, RotateCw, Trash2, Undo2, UserCheck, Users } from 'lucide-react'
import { useLocation, useSearch } from 'wouter'
import { formatDate, localDay } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, type Column, Empty, Menu, Page, SearchInput, Spacer, Table, Tabs, toast, Toolbar } from '../../kit/index.ts'
import { ApprovalSettings } from './ApprovalSettings.tsx'
import { ClientWorkDialog } from './ClientWorkDialog.tsx'
import { MailboxDialog } from './MailboxDialog.tsx'
import { amountOf, EuroAmount, type Item, LightBadge, StatusBadge, titleOf, vouchers } from './parts.tsx'
import { setQueue } from './queue.ts'
import { RemoveDialog } from './RemoveDialog.tsx'
import { MyOfflineQueue } from '../../shell/OfflineQueue.tsx'
import { UploadBox } from './upload.tsx'

const lists = { eingang: 'inbox', pruefen: 'inbox', freigabe: 'approval', gebucht: 'booked', alle: 'vouchers' } as const
type List = keyof typeof lists

export function StaffInbox() {
  const client = useClient()
  const [, go] = useLocation()
  const wanted = new URLSearchParams(useSearch()).get('liste')
  const list: List = wanted && wanted in lists ? (wanted as List) : 'eingang'
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(new Set<string | number>())
  const [open, setOpen] = useState<'mailbox' | 'approval' | 'clientWork' | 'remove' | null>(null)
  const mayWrite = useCan('belege:write')
  const mayBook = useCan('rewe:write')
  const maySeeBooks = useCan('rewe:read')

  const { data: counts } = api.documents.counts.use({ clientId: client.id }, { refetchInterval: 20_000 })
  const reading = (counts?.reading ?? 0) > 0
  const { data } = api.documents.list.use({ clientId: client.id, tab: lists[list], search: search || undefined, limit: 500 }, { refetchInterval: reading ? 2500 : undefined })
  const { data: inbox } = api.documents.list.use({ clientId: client.id, tab: 'inbox', limit: 500 }, { refetchInterval: reading ? 2500 : undefined })
  const { data: hints } = api.documents.suggestions.use(maySeeBooks ? { clientId: client.id } : false, { refetchInterval: reading ? 2500 : undefined })
  const { data: mailbox } = api.documents.mailbox.use(mayWrite ? { clientId: client.id } : false)

  const needsLook = (d: Item) => d.readState === 'failed' || d.toFirm > 0 || (hints?.[d.id] ? hints[d.id]!.light !== 'green' : d.readState !== 'waiting')
  const rows = useMemo(() => (list === 'pruefen' ? data?.rows.filter(needsLook) : data?.rows), [data, hints, list]) // eslint-disable-line react-hooks/exhaustive-deps
  const green = (list === 'eingang' ? (rows ?? []) : []).filter((d) => hints?.[d.id]?.light === 'green').map((d) => d.id)
  const ids = [...selected] as number[]
  const chosenGreen = ids.length ? green.filter((id) => selected.has(id)) : green

  const done = { onSuccess: () => setSelected(new Set()) }
  const undo = api.documents.unbook.useMutation({ ...done, success: 'Buchung zurückgenommen' })
  const book = api.documents.bookGreen.useMutation({
    onSuccess: ({ booked, left }) => {
      setSelected(new Set())
      if (booked.length) toast(`${booked.length === 1 ? 'Ein Beleg' : `${booked.length} Belege`} gebucht`, 'plain', { label: 'Rückgängig', run: () => undo.mutate({ clientId: client.id, ids: booked }) })
      if (left.length) toast(`${left.length} nicht gebucht: ${left[0]!.reason}`, 'bad')
    },
  })
  const file = api.documents.file.useMutation({ ...done, success: 'Abgelegt unter „Dokumente“' })
  const approve = api.documents.startApproval.useMutation({ ...done, success: 'Zur Freigabe gegeben' })
  const reread = api.documents.reread.useMutation({ ...done, success: 'Wird neu gelesen' })

  const columns: Column<Item>[] = [
    { key: 'light', label: 'Stand', width: 104, value: (d) => (d.status === 'booked' || d.status === 'approval' || d.status === 'filed' ? d.status : (hints?.[d.id]?.light ?? 'z')), render: (d) => <State item={d} light={hints?.[d.id]?.light} /> },
    { key: 'date', label: 'Datum', type: 'date', wide: true, width: 104, value: (d) => d.date ?? localDay(d.createdAt) },
    { key: 'partnerName', label: 'Von oder an', value: titleOf, render: (d) => (
      <span className="flex items-center gap-2 min-w-0">
        <span className="min-w-0 max-w-[min(280px,36vw)] max-md:py-1" title={d.name}>
          <span className="block truncate">{titleOf(d)}</span>
          <span className="block text-sm text-muted md:hidden">{[formatDate(d.date), amountOf(d)].filter(Boolean).join(', ')}</span>
        </span>
        {d.toFirm > 0 && <Badge tone="accent">Frage</Badge>}
        {d.asked > 0 && <MessageCircleQuestion size={15} className="text-faint shrink-0" aria-label="Antwort des Mandanten steht aus" />}
      </span>
    ) },
    { key: 'number', label: 'Nummer', wide: true, width: 130, className: 'whitespace-nowrap' },
    ...(list === 'gebucht' || !maySeeBooks ? [] : [
      { key: 'account', label: 'Konto', wide: true, width: 90, value: (d) => hints?.[d.id]?.accounts.join(', ') ?? '' },
      { key: 'why', label: 'Hinweis', wide: true, sortable: false, render: (d) => <span className="block truncate max-w-[clamp(140px,18vw,420px)] text-muted" title={hints?.[d.id]?.why}>{hints?.[d.id]?.why}</span> },
    ] satisfies Column<Item>[]),
    { key: 'amount', label: 'Betrag', wide: true, width: 120, align: 'right', value: (d) => d.amount, render: (d) => <EuroAmount doc={d} /> },
  ]
  const show = (d: Item) => {
    setQueue(client.id, (rows ?? []).map((r) => r.id))
    go(`/belege/${d.id}`)
  }

  return (
    <Page title="Belege"
      actions={mayWrite && (
        <>
          <Menu trigger={(p) => <Button {...p} icon={Ellipsis} aria-label="Einrichten" />} items={[
            { label: mailbox ? 'E-Mail-Postfach' : 'E-Mail-Postfach verbinden', icon: Mail, onSelect: () => setOpen('mailbox') },
            { label: 'Rechnungsfreigabe einrichten', icon: UserCheck, onSelect: () => setOpen('approval') },
            { label: 'Mitarbeit des Mandanten', icon: Users, onSelect: () => setOpen('clientWork') },
          ]} />
          {mayBook && chosenGreen.length > 0 && <Button look="primary" icon={Check} busy={book.isPending} onClick={() => book.mutate({ clientId: client.id, ids: chosenGreen })}>{chosenGreen.length === 1 ? 'Einen bereiten Beleg buchen' : `${chosenGreen.length} bereite Belege buchen`}</Button>}
        </>
      )}>
      {mailbox?.lastError && <Callout tone="warn" title="Das Postfach lässt sich nicht abrufen" actions={<Button size="sm" onClick={() => setOpen('mailbox')}>Ansehen</Button>}>{mailbox.lastError}</Callout>}
      {mayWrite && <UploadBox compact>Belege hierher ziehen, einfügen oder auswählen. PDF, Foto, E-Rechnung, ZIP oder E-Mail</UploadBox>}
      <MyOfflineQueue />
      <Tabs value={list} onChange={(value) => (setSelected(new Set()), go(value === 'eingang' ? '/belege' : `/belege?liste=${value}`))} items={[
        { value: 'eingang', label: 'Eingang', count: counts?.inbox }, { value: 'pruefen', label: 'Zu prüfen', count: inbox?.rows.filter(needsLook).length },
        { value: 'freigabe', label: 'Freigabe', count: counts?.approval }, { value: 'gebucht', label: 'Gebucht', count: counts?.booked }, { value: 'alle', label: 'Alle' },
      ]} />
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Name, Nummer, Betrag oder Text" />
        {reading && <span className="text-sm text-muted">{counts!.reading === 1 ? 'Ein Beleg wird' : `${counts!.reading} Belege werden`} gelesen</span>}
        <Spacer />
        {mayWrite && ids.length > 0 && (
          <>
            <span className="text-sm text-muted">{ids.length} ausgewählt</span>
            {list === 'gebucht' ? mayBook && <Button size="sm" icon={Undo2} busy={undo.isPending} onClick={() => undo.mutate({ clientId: client.id, ids })}>Buchung zurücknehmen</Button> : (
              <>
                <Button size="sm" icon={Archive} onClick={() => file.mutate({ clientId: client.id, ids })}>Ablegen</Button>
                <Button size="sm" icon={UserCheck} onClick={() => approve.mutate({ clientId: client.id, ids })}>Zur Freigabe</Button>
                <Button size="sm" icon={RotateCw} onClick={() => reread.mutate({ clientId: client.id, ids })}>Neu lesen</Button>
                <Button size="sm" look="danger" icon={Trash2} onClick={() => setOpen('remove')}>Löschen</Button>
              </>
            )}
          </>
        )}
      </Toolbar>
      <Card flush>
        <Table rows={rows} rowKey={(d) => d.id} onRow={show} columns={columns} selection={mayWrite ? { selected, onChange: setSelected } : undefined} height="calc(100dvh - 330px)"
          empty={search ? <Empty title="Nichts gefunden">Die Suche geht über Namen, Nummern, Beträge und den Text der Belege.</Empty> : <Empty icon={InboxIcon} title={empty[list][0]}>{empty[list][1]}</Empty>} />
      </Card>
      {open === 'mailbox' && <MailboxDialog onClose={() => setOpen(null)} />}
      {open === 'approval' && <ApprovalSettings onClose={() => setOpen(null)} />}
      {open === 'clientWork' && <ClientWorkDialog onClose={() => setOpen(null)} />}
      {open === 'remove' && <RemoveDialog ids={ids} onClose={() => setOpen(null)} onDone={() => setSelected(new Set())} />}
    </Page>
  )
}

const empty: Record<List, [string, string]> = {
  eingang: ['Der Eingang ist leer', 'Neue Belege kommen durch Hochladen, aus dem Postfach oder vom Mandanten. Sie werden gelesen und mit einem Buchungsvorschlag versehen.'],
  pruefen: ['Nichts zu prüfen', 'Alle Belege im Eingang sind bereit zum Buchen.'],
  freigabe: ['Keine Rechnung in der Freigabe', 'Rechnungen, die jemand freigeben muss, warten hier.'],
  gebucht: ['Noch kein Beleg gebucht', 'Gebuchte Belege bleiben mit ihrer Buchung verbunden.'],
  alle: ['Noch keine Belege', 'Laden Sie die ersten Belege hoch.'],
}

function State({ item, light }: { item: Item; light?: 'green' | 'yellow' | 'red' }) {
  if (item.readState === 'waiting') return <Badge>wird gelesen</Badge>
  if (['booked', 'approval', 'filed', 'rejected'].includes(item.status)) return <StatusBadge status={item.status} />
  if (item.readState === 'failed') return <Badge tone="bad">nicht lesbar</Badge>
  if (light) return <LightBadge light={light} />
  return vouchers.includes(item.kind) ? <StatusBadge status={item.status} /> : <Badge>zuordnen</Badge>
}
