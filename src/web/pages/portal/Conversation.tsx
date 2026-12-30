import { useEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, Lock, RotateCcw, Send } from 'lucide-react'
import { api } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Button, Checkbox, cx, Empty, Select, Spinner, TextArea } from '../../kit/index.ts'
import { Attach, type Attached, FileLink, fileSize, when } from './parts.tsx'

/** One thread: messages, files, answer box. Used by the client and, in the inbox, by the firm. */
export function Conversation({ clientId, id, onBack }: { clientId: number; id: number; onBack: () => void }) {
  const staff = useMe().kind === 'staff'
  const thread = api.portal.thread.use({ clientId, id }, { refetchInterval: 20_000, keepPrevious: false })
  const read = api.portal.readThread.useMutation()
  const set = api.portal.setThread.useMutation()
  const end = useRef<HTMLDivElement>(null)
  const count = thread.data?.messages.length ?? 0
  const unread = thread.data?.unread ?? 0
  useEffect(() => {
    if (unread > 0 && document.visibilityState === 'visible') read.mutate({ clientId, id })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unread, clientId, id])
  useEffect(() => void end.current?.scrollIntoView({ block: 'end' }), [count, id])

  if (thread.error) return <Empty title={thread.error.message} action={<Button onClick={onBack}>Zur Übersicht</Button>} />
  if (!thread.data) return <Spinner />
  const t = thread.data
  const lastMine = t.messages.findLast((m) => m.side === (staff ? 'firm' : 'client') && !m.internal)
  return (
    <section className="h-full min-h-0 flex flex-col bg-surface border border-line rounded-lg overflow-hidden">
      <header className="flex items-center gap-2 px-3 py-2.5 border-b border-line">
        <Button look="quiet" size="sm" icon={ChevronLeft} aria-label="Zurück" className="lg:hidden" onClick={onBack} />
        <div className="min-w-0 flex-1 px-1">
          <h2 className="font-semibold truncate">{t.subject}</h2>
          <div className="text-sm text-muted truncate">{[t.area !== 'stammdaten' && t.areaName, t.status === 'done' && 'Erledigt'].filter(Boolean).join(', ') || 'Allgemein'}</div>
        </div>
        {staff && (
          <>
            <Assign clientId={clientId} value={t.assignedTo} onChange={(assignedTo) => set.mutate({ clientId, id, assignedTo })} />
            {t.status === 'open' ? <Button size="sm" icon={Check} onClick={() => set.mutate({ clientId, id, status: 'done' })}>Erledigt</Button> : <Button size="sm" icon={RotateCcw} onClick={() => set.mutate({ clientId, id, status: 'open' })}>Wieder öffnen</Button>}
          </>
        )}
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 flex flex-col gap-3">
        {t.messages.map((m) => (
          <article key={m.id} className={cx('max-w-[min(640px,88%)] flex flex-col gap-1', m.mine ? 'self-end items-end' : 'self-start items-start')}>
            <div className="text-xs text-faint px-1">{m.internal && 'Interne Notiz · '}{m.mine ? 'Sie' : m.name} · {when(m.at)}</div>
            {m.text && <div className={cx('rounded-lg px-3.5 py-2 whitespace-pre-wrap break-words', m.internal ? 'bg-warn-soft' : m.mine ? 'bg-accent-soft' : 'bg-sunken')}>{m.text}</div>}
            {m.files.map((f) => <FileLink key={f.documentId} clientId={clientId} id={f.documentId} name={f.name} note={fileSize(f.size)} />)}
            {m.id === lastMine?.id && t.readUpTo >= m.id && <div className="text-xs text-faint px-1">Gelesen {when(t.readAt)}</div>}
          </article>
        ))}
        <div ref={end} />
      </div>
      <Reply key={id} clientId={clientId} id={id} staff={staff} />
    </section>
  )
}

function Assign({ clientId, value, onChange }: { clientId: number; value: number | null; onChange: (id: number | null) => void }) {
  const people = api.portal.colleagues.use({ clientId })
  return <Select aria-label="Zuständig" className="h-7! w-40! text-sm max-sm:hidden" value={value ?? 0} onChange={(v) => onChange(v || null)} options={[{ value: 0, label: 'Niemand zugewiesen' }, ...(people.data ?? []).map((p) => ({ value: p.id, label: p.name }))]} />
}

function Reply({ clientId, id, staff }: { clientId: number; id: number; staff: boolean }) {
  const [text, setText] = useState('')
  const [files, setFiles] = useState<Attached[]>([])
  const [internal, setInternal] = useState(false)
  const reply = api.portal.reply.useMutation({ onSuccess: () => (setText(''), setFiles([]), setInternal(false)) })
  const send = () => (text.trim() || files.length > 0) && !reply.isPending && reply.mutate({ clientId, id, text, documentIds: files.map((f) => f.id), internal })
  return (
    <div className={cx('border-t border-line p-3 grid gap-2', internal && 'bg-warn-soft')}>
      <TextArea aria-label="Antwort" rows={3} placeholder={internal ? 'Notiz für die Kanzlei, der Mandant sieht sie nicht' : 'Ihre Antwort'} value={text} onChange={setText} onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && (e.preventDefault(), send())} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 justify-between">
        <Attach clientId={clientId} files={files} onChange={setFiles} />
        <div className="flex items-center gap-4 ml-auto">
          {staff && <Checkbox checked={internal} onChange={setInternal} label="Interne Notiz" />}
          <Button look="primary" icon={internal ? Lock : Send} busy={reply.isPending} disabled={!text.trim() && files.length === 0} onClick={send}>{internal ? 'Notieren' : 'Senden'}</Button>
        </div>
      </div>
    </div>
  )
}
