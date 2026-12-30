import { useState } from 'react'
import { FileDown, Inbox, Plus, Send } from 'lucide-react'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { channels } from '~/server/modules/practice/kinds.ts'
import { api, fileUrl, type Out, upload } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Card, confirm, DropZone, Empty, Menu, Page, SearchInput, Segmented, Table, Tabs, toast, Toolbar } from '../../kit/index.ts'
import { IncomingSheet } from './IncomingSheet.tsx'
import { LetterSheet, NewLetter } from './LetterSheet.tsx'
import { ClientName, Initials, relative, useParam } from './parts.tsx'
import { RequestForm, Requests } from './Requests.tsx'
import { Templates } from './Templates.tsx'

type Row = Out<'practice', 'post'>[number]
type Tab = 'eingang' | 'ausgang' | 'anforderungen' | 'vorlagen'

export default function Post() {
  const mayWrite = useCan('kanzlei:write')
  const [param, setTab] = useParam('ansicht')
  const tab = (param ?? 'eingang') as Tab
  const [open, setOpen] = useParam('id')
  const [adding, setAdding] = useState(false)
  const label = { eingang: 'Eingang eintragen', ausgang: 'Brief schreiben', anforderungen: 'Unterlagen anfordern', vorlagen: 'Neue Vorlage' }[tab]
  return (
    <Page title="Post" actions={mayWrite && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>{label}</Button>}>
      <Tabs value={tab} onChange={(t) => (setOpen(null), setTab(t === 'eingang' ? null : t))} items={[{ value: 'eingang', label: 'Eingang' }, { value: 'ausgang', label: 'Ausgang' }, { value: 'anforderungen', label: 'Fehlende Unterlagen' }, { value: 'vorlagen', label: 'Vorlagen' }]} />
      {tab === 'eingang' ? <Incoming onOpen={(id) => setOpen(String(id))} /> : tab === 'ausgang' ? <Outgoing onOpen={(id) => setOpen(String(id))} /> : tab === 'anforderungen' ? <Requests /> : <Templates adding={adding} onClose={() => setAdding(false)} />}
      {open && <Item id={Number(open)} onClose={() => setOpen(null)} />}
      {adding && tab === 'eingang' && <IncomingSheet onClose={() => setAdding(false)} />}
      {adding && tab === 'ausgang' && <NewLetter onClose={() => setAdding(false)} />}
      {adding && tab === 'anforderungen' && <RequestForm onClose={() => setAdding(false)} />}
    </Page>
  )
}

/** Links lead here without knowing the direction. */
function Item({ id, onClose }: { id: number; onClose: () => void }) {
  const { data } = api.practice.postItem.use({ id }, { keepPrevious: false })
  if (!data) return null
  return data.direction === 'in' ? <IncomingSheet key={id} item={data} onClose={onClose} /> : <LetterSheet key={id} item={data} onClose={onClose} />
}

function Incoming({ onOpen }: { onOpen: (id: number) => void }) {
  const mayWrite = useCan('kanzlei:write')
  const [state, setState] = useState<'open' | 'all'>('open')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState(new Set<string | number>())
  const { data } = api.practice.post.use({ direction: 'in', state, search: search || undefined })
  const finish = api.practice.finishPost.useMutation({ success: 'Erledigt.', onSuccess: () => setSelected(new Set()) })
  const scans = async (files: File[]) => {
    setBusy(true)
    try {
      const { ids } = await upload<{ ids: number[] }>('/practice/post', files)
      toast(`${ids.length} Schreiben im Eingang.`)
      if (ids.length === 1) onOpen(ids[0]!)
    } catch (e) {
      toast((e as Error).message, 'bad')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {mayWrite && <DropZone compact accept=".pdf,image/*" busy={busy} onFiles={scans}>Scans hierher ziehen oder auswählen</DropZone>}
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Absender, Betreff, Mandant" />
        <Segmented label="Stand" value={state} onChange={setState} items={[{ value: 'open', label: 'Offen' }, { value: 'all', label: 'Alle' }]} />
      </Toolbar>
      <Card flush>
        <Table rows={data} rowKey={(r) => r.id} onRow={(r) => onOpen(r.id)} height="calc(100dvh - 330px)" selection={mayWrite && state === 'open' ? { selected, onChange: setSelected } : undefined}
          empty={<Empty icon={Inbox} title={search ? 'Nichts gefunden' : 'Der Eingang ist leer'}>{search ? null : 'Das Postbuch hält fest, was wann kam und wer es bearbeitet. Bescheide bekommen hier ihre Einspruchsfrist.'}</Empty>}
          columns={[
            { key: 'date', label: 'Eingang', type: 'date', width: 105, wide: true },
            { key: 'subject', label: 'Schreiben', render: (r) => <><span className="block truncate max-w-[min(46ch,42vw)]">{r.subject}</span><span className="md:hidden block text-sm text-muted truncate max-w-[42vw] pb-1">{formatDate(r.date)}, {r.clientName ?? r.partner}</span></> },
            { key: 'partner', label: 'Von', wide: true, render: (r) => <span className="block truncate max-w-[22ch]">{r.partner}</span> },
            { key: 'clientNumber', label: 'Mandant', wide: true, render: (r) => <span className="block truncate max-w-[28ch]"><ClientName name={r.clientName} number={r.clientNumber} none="Nicht zugeordnet" /></span> },
            { key: 'userName', label: 'Wer', width: 60, wide: true, render: (r) => <Initials name={r.userName} /> },
            { key: 'state', label: '', sortable: false, className: 'text-right', render: (r) => <PostState row={r} /> },
          ]} />
      </Card>
      {selected.size > 0 && <div className="sticky bottom-3 pop flex items-center gap-3 px-4 py-2.5 self-center"><span>{selected.size} gewählt</span><Button look="primary" busy={finish.isPending} onClick={() => finish.mutate({ ids: [...selected].map(Number) })}>Erledigt</Button><Button look="quiet" onClick={() => setSelected(new Set())}>Aufheben</Button></div>}
    </>
  )
}
const PostState = ({ row: r }: { row: Row }) =>
  r.deadlineDue && r.deadlineStatus === 'open' ? <Badge tone={r.deadlineDue <= addDays(today(), 7) ? 'bad' : 'warn'}>Frist {relative(r.deadlineDue)}</Badge> : r.status === 'done' ? <Badge tone="good">Erledigt</Badge> : null

function Outgoing({ onOpen }: { onOpen: (id: number) => void }) {
  const mayWrite = useCan('kanzlei:write')
  const [state, setState] = useState<'open' | 'all'>('all')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(new Set<string | number>())
  const { data } = api.practice.post.use({ direction: 'out', state, search: search || undefined })
  const clear = { onSuccess: () => setSelected(new Set()) }
  const issue = api.practice.issueLetters.useMutation({ success: (o) => `${o.count} ${o.count === 1 ? 'Brief' : 'Briefe'} als verschickt abgelegt.`, ...clear })
  const remove = api.practice.removeLetter.useMutation({ success: 'Gelöscht.', ...clear })
  const ids = [...selected].map(Number)
  return (
    <>
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Empfänger, Betreff, Mandant" />
        <Segmented label="Stand" value={state} onChange={setState} items={[{ value: 'open', label: 'Entwürfe' }, { value: 'all', label: 'Alle' }]} />
      </Toolbar>
      <Card flush>
        <Table rows={data} rowKey={(r) => r.id} onRow={(r) => onOpen(r.id)} height="calc(100dvh - 270px)" selection={mayWrite ? { selected, onChange: setSelected } : undefined}
          empty={<Empty icon={Send} title={search ? 'Nichts gefunden' : 'Noch keine Briefe'}>{search ? null : 'Anschreiben, Vollmachten und Anträge entstehen aus Vorlagen und bleiben hier als PDF abgelegt.'}</Empty>}
          columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 105, wide: true },
            { key: 'subject', label: 'Brief', render: (r) => <><span className="block truncate max-w-[min(42ch,42vw)]">{r.subject.split('\n')[0]}</span><span className="md:hidden block text-sm text-muted truncate max-w-[42vw] pb-1">{formatDate(r.date)}, {r.partner}</span></> },
            { key: 'partner', label: 'An', wide: true, render: (r) => <span className="block truncate max-w-[28ch]">{r.partner}</span> },
            { key: 'clientNumber', label: 'Mandant', wide: true, render: (r) => <span className="block truncate max-w-[28ch]"><ClientName name={r.clientName} number={r.clientNumber} /></span> },
            { key: 'channel', label: 'Weg', wide: true, className: 'text-muted', value: (r) => (r.status === 'done' ? channels[r.channel] : '') },
            { key: 'status', label: '', sortable: false, className: 'text-right', render: (r) => (r.status === 'draft' ? <Badge>Entwurf</Badge> : <Badge tone="good">Verschickt</Badge>) },
          ]} />
      </Card>
      {selected.size > 0 && (
        <div className="sticky bottom-3 pop flex items-center gap-3 px-4 py-2.5 self-center">
          <span>{selected.size} gewählt</span>
          <Button icon={FileDown} href={fileUrl(`/practice/letters.zip?ids=${ids.join(',')}`)}>Zum Drucken laden</Button>
          <Button look="primary" busy={issue.isPending} onClick={async () => (await confirm({ title: `${ids.length} ${ids.length === 1 ? 'Brief' : 'Briefe'} als verschickt ablegen?`, text: 'Der Text ist danach fest und liegt als PDF in der Akte.', action: 'Ablegen' })) && issue.mutate({ ids, channel: 'post' })}>Verschickt</Button>
          <Menu trigger={(p) => <Button look="quiet" {...p}>Mehr</Button>} items={[{ label: 'Entwürfe löschen', danger: true, onSelect: async () => (await confirm({ title: 'Entwürfe löschen?', text: 'Verschickte Briefe bleiben immer im Postbuch.', action: 'Löschen', danger: true })) && remove.mutate({ ids }) }, { label: 'Auswahl aufheben', onSelect: () => setSelected(new Set()) }]} />
        </div>
      )}
    </>
  )
}
