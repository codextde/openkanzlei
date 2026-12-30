import { useState } from 'react'
import { Check, Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Callout, DateInput, Field, Form, Segmented, TextArea } from '../../kit/index.ts'

type Question = Out<'booking', 'entryNotes'>['questions'][number]
type Kind = 'note' | 'todo' | 'question'
const day = (iso: string) => formatDate(iso.slice(0, 10))
export const questionState = { open: <Badge tone="warn">Wartet auf Antwort</Badge>, answered: <Badge tone="accent">Beantwortet</Badge>, done: <Badge tone="good">Erledigt</Badge> }

/** What the firm noted on a posting, and what it asked the client. */
export function EntryNotes({ entryId }: { entryId: number }) {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const mayWrite = useCan('rewe:write') && staff
  const [adding, setAdding] = useState<Kind | null>(null)
  const { data } = api.booking.entryNotes.use({ clientId: client.id, entryId }, { keepPrevious: false })
  const finish = api.booking.finishNote.useMutation()
  const remove = api.booking.removeNote.useMutation({ success: 'Notiz gelöscht' })
  if (!data || (!mayWrite && !data.notes.length && !data.questions.length)) return null
  return (
    <section>
      <div className="flex items-center justify-between gap-3 mb-2">
        <h3 className="font-semibold">{staff ? 'Notizen und Fragen' : 'Fragen der Kanzlei'}</h3>
        {mayWrite && !adding && <div className="flex gap-1.5"><Button size="sm" onClick={() => setAdding('note')}>Notiz</Button><Button size="sm" onClick={() => setAdding('question')}>Mandant fragen</Button></div>}
      </div>
      {adding && <NoteForm entryId={entryId} kind={adding} onKind={setAdding} onClose={() => setAdding(null)} />}
      <ul className="grid gap-3">
        {data.questions.map((q) => <QuestionItem key={q.id} question={q} mayWrite={mayWrite} />)}
        {data.notes.map((n) => (
          <li key={`n${n.id}`} className="grid gap-0.5">
            <div className="flex items-start gap-2">
              <p className={n.doneAt ? 'flex-1 min-w-0 whitespace-pre-line text-muted line-through' : 'flex-1 min-w-0 whitespace-pre-line'}>{n.text}</p>
              {n.todo && mayWrite && <Button size="sm" icon={n.doneAt ? undefined : Check} onClick={() => finish.mutate({ clientId: client.id, id: n.id, done: !n.doneAt })}>{n.doneAt ? 'Wieder öffnen' : 'Erledigt'}</Button>}
              {mayWrite && <Button size="sm" look="quiet" icon={Trash2} aria-label="Notiz löschen" onClick={() => remove.mutate({ clientId: client.id, id: n.id })} />}
            </div>
            <span className="text-sm text-muted">{n.todo ? 'Aufgabe' : 'Notiz'}{n.by ? ` von ${n.by}` : ''}, {day(n.at)}{n.doneAt ? `, erledigt am ${day(n.doneAt)}` : ''}</span>
          </li>
        ))}
      </ul>
      {!adding && !data.notes.length && !data.questions.length && <p className="text-sm text-muted">Notizen sieht nur die Kanzlei. Fragen beantwortet der Mandant unter „Fragen und Unterlagen“.</p>}
    </section>
  )
}

function QuestionItem({ question: q, mayWrite }: { question: Question; mayWrite: boolean }) {
  const client = useClient()
  const [again, setAgain] = useState<string | null>(null)
  const settle = api.booking.settleQuestion.useMutation({ onSuccess: () => setAgain(null) })
  return (
    <li className="grid gap-1 rounded-lg border border-line p-3">
      <div className="flex items-start gap-2"><p className="flex-1 min-w-0 font-medium">{q.text}</p>{questionState[q.status]}</div>
      {q.answer && <p className="whitespace-pre-line">{q.answer}</p>}
      {q.files.length > 0 && <p className="text-sm">{q.files.map((f, i) => <span key={f.documentId}>{i > 0 && ', '}<a className="text-accent hover:underline" href={documentUrl(client.id, f.documentId)} target="_blank" rel="noreferrer">{f.name}</a></span>)}</p>}
      <span className="text-sm text-muted">{q.answer ? `${q.answeredBy ?? 'Mandant'}, ${day(q.answeredAt!)}` : `Gefragt${q.by ? ` von ${q.by}` : ''} am ${day(q.at)}${q.due ? `, Antwort bis ${formatDate(q.due)}` : ''}`}</span>
      {mayWrite && q.status !== 'done' && again === null && (
        <div className="flex gap-1.5 mt-1">
          <Button size="sm" icon={Check} busy={settle.isPending} onClick={() => settle.mutate({ clientId: client.id, id: q.id })}>Erledigt</Button>
          {q.status === 'answered' && <Button size="sm" onClick={() => setAgain('')}>Nachfragen</Button>}
        </div>
      )}
      {again !== null && (
        <Form className="grid gap-2 mt-1" onSubmit={() => settle.mutate({ clientId: client.id, id: q.id, again })}>
          <TextArea autoFocus rows={2} aria-label="Nachfrage" placeholder="Was fehlt noch?" value={again} onChange={setAgain} />
          <div className="flex justify-end gap-1.5"><Button size="sm" onClick={() => setAgain(null)}>Abbrechen</Button><Button size="sm" look="primary" type="submit" busy={settle.isPending} disabled={again.trim().length < 2}>Senden</Button></div>
        </Form>
      )}
    </li>
  )
}

function NoteForm({ entryId, kind, onKind, onClose }: { entryId: number; kind: Kind; onKind: (kind: Kind) => void; onClose: () => void }) {
  const client = useClient()
  const [text, setText] = useState('')
  const [due, setDue] = useState<string | null>(null)
  const [error, setError] = useState('')
  const failed = (e: Error) => (setError(e.message), true)
  const add = api.booking.addNote.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: failed })
  const ask = api.booking.askAboutEntry.useMutation({ success: 'Die Frage steht beim Mandanten', onSuccess: onClose, onError: failed })
  const submit = () => (kind === 'question' ? ask.mutate({ clientId: client.id, entryId, text, due }) : add.mutate({ clientId: client.id, entryId, text, todo: kind === 'todo' }))
  return (
    <Form className="grid gap-3 rounded-lg border border-line p-3 mb-3" onSubmit={submit}>
      <div className="flex"><Segmented label="Art" value={kind} onChange={onKind} items={[{ value: 'note', label: 'Notiz' }, { value: 'todo', label: 'Aufgabe' }, { value: 'question', label: 'Frage' }]} /></div>
      {error && <Callout tone="bad">{error}</Callout>}
      <Field label={kind === 'question' ? 'Frage an den Mandanten' : 'Text'} hint={kind === 'question' ? 'Datum, Betrag und Text der Buchung gehen mit.' : 'Sieht nur die Kanzlei.'}><TextArea autoFocus rows={3} maxLength={kind === 'question' ? 300 : 2000} value={text} onChange={setText} /></Field>
      {kind === 'question' && <Field label="Antwort bis"><DateInput value={due} onChange={setDue} /></Field>}
      <div className="flex justify-end gap-2"><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" busy={add.isPending || ask.isPending} disabled={!text.trim()}>{kind === 'question' ? 'Fragen' : 'Speichern'}</Button></div>
    </Form>
  )
}
