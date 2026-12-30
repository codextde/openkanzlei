import { useState } from 'react'
import { MessageSquare, SquarePen } from 'lucide-react'
import { useLocation, useParams } from 'wouter'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, cx, Dialog, Empty, Field, Page, Select, Spinner, TextArea, TextInput } from '../../kit/index.ts'
import { Conversation } from './Conversation.tsx'
import { Attach, type Attached, when } from './parts.tsx'

export type Thread = Out<'portal', 'threads'>[number]

/** Threads of one client; the same page for the client and the firm. */
export default function Messages() {
  const client = useClient()
  const { id } = useParams<{ id?: string }>()
  const [, navigate] = useLocation()
  const [writing, setWriting] = useState(false)
  const threads = api.portal.threads.use({ clientId: client.id }, { refetchInterval: 30_000 })
  const current = id ? Number(id) : null
  return (
    <Page title="Nachrichten" fill actions={<Button look="primary" icon={SquarePen} onClick={() => setWriting(true)}>Neue Nachricht</Button>}>
      <Panes list={<ThreadList rows={threads.data} current={current} onOpen={(t) => navigate(`/nachrichten/${t.id}`)} />} open={current !== null}>
        {current !== null && <Conversation clientId={client.id} id={current} onBack={() => navigate('/nachrichten')} />}
      </Panes>
      {writing && <NewThread clientId={client.id} onClose={() => setWriting(false)} onDone={(newId) => (setWriting(false), navigate(`/nachrichten/${newId}`))} />}
    </Page>
  )
}

/** List and conversation side by side; on small screens one of them. */
export const Panes = ({ list, open, children }: { list: React.ReactNode; open: boolean; children: React.ReactNode }) => (
  <div className="flex-1 min-h-0 grid gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
    <div className={cx('min-h-0 overflow-y-auto bg-surface border border-line rounded-lg', open && 'max-lg:hidden')}>{list}</div>
    <div className={cx('min-h-0', !open && 'max-lg:hidden')}>{open ? children : <div className="h-full grid place-items-center rounded-lg border border-line text-muted">Wählen Sie links eine Unterhaltung.</div>}</div>
  </div>
)

export function ThreadList({ rows, current, onOpen, withClient, empty = 'Noch keine Nachrichten' }: { rows: Thread[] | undefined; current: number | null; onOpen: (t: Thread) => void; withClient?: boolean; empty?: string }) {
  if (!rows) return <Spinner />
  if (rows.length === 0) return <Empty icon={MessageSquare} title={empty}>Nachrichten bleiben hier im Portal und gehen nicht als offene E-Mail durch das Netz.</Empty>
  return (
    <ul>
      {rows.map((t) => (
        <li key={t.id} className="border-b border-line last:border-0">
          <button type="button" aria-current={t.id === current || undefined} onClick={() => onOpen(t)} className={cx('w-full text-left px-4 py-3 grid grid-cols-[minmax(0,1fr)] gap-0.5', t.id === current ? 'bg-accent-soft' : 'hover:bg-hover')}>
            <span className="flex items-baseline gap-2">
              {t.unread > 0 && <i aria-label="Ungelesen" className="size-2 rounded-full bg-accent shrink-0 self-center" />}
              <span className={cx('truncate flex-1', t.unread > 0 && 'font-semibold')}>{t.subject}</span>
              <span className="text-xs text-faint shrink-0">{when(t.lastAt)}</span>
            </span>
            {withClient && <span className="text-sm truncate">{t.clientName}</span>}
            <span className="text-sm text-muted truncate">{t.lastBy && `${t.lastBy}: `}{t.lastText || 'Datei'}</span>
            {(t.assignedName || t.status === 'done') && <span className="text-xs text-faint">{t.status === 'done' ? 'Erledigt' : t.assignedName}</span>}
          </button>
        </li>
      ))}
    </ul>
  )
}

export function NewThread({ clientId, onClose, onDone, subject: firstSubject = '', text: firstText = '' }: { clientId: number; onClose: () => void; onDone: (id: number) => void; subject?: string; text?: string }) {
  const areas = api.portal.areas.use({ clientId })
  const [subject, setSubject] = useState(firstSubject)
  const [area, setArea] = useState<Thread['area']>('stammdaten')
  const [text, setText] = useState(firstText)
  const [files, setFiles] = useState<Attached[]>([])
  const [error, setError] = useState<{ field?: string; text: string }>()
  const start = api.portal.startThread.useMutation({ success: 'Nachricht gesendet', onSuccess: (r) => onDone(r.id), onError: (e) => (setError({ field: e.field, text: e.message }), true) })
  return (
    <Dialog open title="Neue Nachricht" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={start.isPending} onClick={() => (setError(undefined), start.mutate({ clientId, subject, area, text, documentIds: files.map((f) => f.id) }))}>Senden</Button></>}>
      <div className="grid gap-3.5">
        <Field label="Betreff" error={error?.field === 'subject' && error.text}><TextInput autoFocus value={subject} onChange={setSubject} /></Field>
        <Field label="Thema" hint="Lesen können die Nachricht alle, die dieses Thema sehen dürfen."><Select value={area} onChange={setArea} options={(areas.data ?? []).map((a) => (a.value === 'stammdaten' ? { ...a, label: 'Allgemeines' } : a))} /></Field>
        <Field label="Nachricht" error={error && error.field !== 'subject' && error.text}><TextArea rows={7} value={text} onChange={setText} /></Field>
        <Attach clientId={clientId} files={files} onChange={setFiles} />
      </div>
    </Dialog>
  )
}
