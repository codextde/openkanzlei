import { useState } from 'react'
import { SquarePen } from 'lucide-react'
import { useLocation, useSearchParams } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { Badge, Button, Combobox, Dialog, Empty, Field, Page, SearchInput, Segmented, Spacer, Table, Tabs, Toolbar } from '../../kit/index.ts'
import { Conversation } from './Conversation.tsx'
import { NewThread, Panes, type Thread, ThreadList } from './Messages.tsx'
import { when } from './parts.tsx'

const states = [{ value: 'waiting', label: 'Unbeantwortet' }, { value: 'mine', label: 'Mir zugewiesen' }, { value: 'open', label: 'Offen' }, { value: 'done', label: 'Erledigt' }] as const
type State = (typeof states)[number]['value']

/** What came in from all clients, for the firm. */
export default function Inbox() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('ansicht') === 'offen' ? 'offen' : 'nachrichten'
  const [state, setState] = useState<State>('waiting')
  const [text, setText] = useState('')
  const [current, setCurrent] = useState<Pick<Thread, 'id' | 'clientId'> | null>(null)
  const [writing, setWriting] = useState(false)
  const inbox = api.portal.inbox.use({ state }, { refetchInterval: 30_000 })
  const waiting = api.portal.waiting.use()
  const words = text.toLowerCase()
  const rows = inbox.data?.rows.filter((t) => !words || `${t.clientNumber} ${t.clientName} ${t.subject} ${t.lastText ?? ''}`.toLowerCase().includes(words))
  return (
    <Page title="Nachrichten" fill={tab === 'nachrichten'} actions={<Button look="primary" icon={SquarePen} onClick={() => setWriting(true)}>Neue Nachricht</Button>}>
      <Tabs value={tab} onChange={(v) => setParams(v === 'offen' ? { ansicht: 'offen' } : {})} items={[{ value: 'nachrichten', label: 'Unterhaltungen', count: inbox.data?.counts.open }, { value: 'offen', label: 'Anfragen und Freigaben', count: waiting.data?.length }]} />
      {tab === 'nachrichten' ? (
        <>
          <Toolbar>
            <Segmented label="Anzeigen" value={state} onChange={(s) => (setState(s), setCurrent(null))} items={states.map((s) => ({ value: s.value, label: s.value !== 'done' && inbox.data ? `${s.label} ${inbox.data.counts[s.value]}` : s.label }))} />
            <Spacer />
            <SearchInput value={text} onChange={setText} placeholder="Mandant oder Text" />
          </Toolbar>
          <Panes open={current !== null} list={<ThreadList withClient rows={rows} current={current?.id ?? null} onOpen={setCurrent} empty={state === 'waiting' ? 'Alles beantwortet' : 'Keine Unterhaltungen'} />}>
            {current && <Conversation clientId={current.clientId} id={current.id} onBack={() => setCurrent(null)} />}
          </Panes>
        </>
      ) : <Waiting rows={waiting.data} />}
      {writing && <WriteTo onClose={() => setWriting(false)} onDone={(clientId, id) => (setWriting(false), setState('open'), setCurrent({ clientId, id }))} />}
    </Page>
  )
}

function Waiting({ rows }: { rows: NonNullable<ReturnType<typeof api.portal.waiting.use>['data']> | undefined }) {
  const [, navigate] = useLocation()
  const names = { question: 'Frage', document: 'Unterlage', approval: 'Freigabe' }
  return (
    <div className="bg-surface border border-line rounded-lg">
      <Table rows={rows} rowKey={(r) => `${r.kind}${r.id}`} onRow={(r) => navigate(r.kind === 'approval' ? `/m/${r.clientId}/freigaben/${r.id}` : `/m/${r.clientId}/anfragen`)}
        empty={<Empty title="Bei keinem Mandanten ist etwas offen">Fragen, fehlende Unterlagen und Freigaben aller Mandanten stehen hier, bis sie erledigt sind.</Empty>}
        columns={[
          { key: 'clientName', label: 'Mandant', width: 250, render: (r) => <span className="block truncate"><span className="text-muted">{r.clientNumber}</span> {r.clientName}</span> },
          { key: 'kind', label: 'Art', width: 100, render: (r) => names[r.kind] },
          { key: 'title', label: 'Worum geht es' },
          { key: 'status', label: 'Stand', width: 150, render: (r) => (r.status === 'answered' ? <Badge tone="accent">Antwort ansehen</Badge> : r.due && r.due < today() ? <Badge tone="bad">überfällig</Badge> : <Badge>beim Mandanten</Badge>) },
          { key: 'due', label: 'Bis', width: 110, wide: true, render: (r) => formatDate(r.due) },
          { key: 'at', label: 'Seit', width: 110, wide: true, render: (r) => when(r.at) },
        ]} />
    </div>
  )
}

function WriteTo({ onClose, onDone }: { onClose: () => void; onDone: (clientId: number, id: number) => void }) {
  const clients = api.clients.list.use()
  const [chosen, setChosen] = useState<number | null>(null)
  if (chosen) return <NewThread clientId={chosen} onClose={onClose} onDone={(id) => onDone(chosen, id)} />
  return (
    <Dialog open size="sm" title="Neue Nachricht" onClose={onClose}>
      <div className="min-h-72">
        <Field label="An welchen Mandanten?"><Combobox value={null} onChange={(nr) => setChosen(clients.data?.find((c) => String(c.number) === nr)?.id ?? null)} options={(clients.data ?? []).map((c) => ({ value: String(c.number), label: c.name }))} placeholder="Nummer oder Name" /></Field>
      </div>
    </Dialog>
  )
}
