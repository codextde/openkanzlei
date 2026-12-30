import { useState } from 'react'
import { Check, Route, X } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, confirm, cx, Empty, Field, TextInput } from '../../kit/index.ts'
import { atTime, type Detail } from './parts.tsx'

type Run = Detail['runs'][number]
export const runWords = { open: ['warn', 'läuft'], done: ['good', 'fertig'], rejected: ['bad', 'zurückgegeben'], cancelled: ['plain', 'abgebrochen'] } as const
const stepWords = { waiting: ['plain', 'folgt'], open: ['warn', 'offen'], done: ['good', 'erledigt'], rejected: ['bad', 'zurückgegeben'], cancelled: ['plain', 'entfallen'] } as const

export const openStepOf = (doc: Pick<Detail, 'runs'>) => doc.runs.find((r) => r.status === 'open')?.steps.find((s) => s.status === 'open' && s.mine)

/** The step that waits for the person who looks: done or signed, or back with a reason. */
export function RunDecision({ doc, onDone }: { doc: Pick<Detail, 'id' | 'runs'>; onDone?: () => void }) {
  const client = useClient()
  const [comment, setComment] = useState('')
  const [error, setError] = useState<string>()
  const step = openStepOf(doc)
  const decide = api.documents.decideRun.useMutation({ success: (_, i) => (!i.yes ? 'Zurückgegeben' : step?.mode === 'sign' ? 'Abgezeichnet' : 'Erledigt'), onSuccess: () => (setComment(''), onDone?.()), onError: (e) => (setError(e.message), e.field === 'comment') })
  if (!step) return null
  const note = doc.runs.find((r) => r.status === 'open')?.note
  const send = (yes: boolean) => decide.mutate({ id: doc.id, clientId: client.id, stepId: step.id, yes, comment: comment.trim() || null })
  return (
    <section className="rounded-lg border border-line p-3 flex flex-col gap-3">
      <div>
        <h3 className="font-semibold">{step.name}</h3>
        <p className="text-sm text-muted">{[step.mode === 'sign' ? 'Mit dem Abzeichnen stehen Sie mit Namen und Uhrzeit für genau diese Fassung.' : 'Bitte erledigen und weitergeben.', step.due && `Frist ${formatDate(step.due)}.`, step.mine!.for && `In Vertretung für ${step.mine!.for}.`].filter(Boolean).join(' ')}</p>
        {note && <p className="mt-1">{note}</p>}
      </div>
      <Field label="Bemerkung" error={error}><TextInput value={comment} onChange={(v) => (setComment(v), setError(undefined))} placeholder="Beim Zurückgeben nötig" /></Field>
      <div className="flex justify-end gap-2">
        <Button look="danger" icon={X} disabled={decide.isPending} onClick={() => send(false)}>Zurückgeben</Button>
        <Button look="primary" icon={Check} busy={decide.isPending} onClick={() => send(true)}>{step.mode === 'sign' ? 'Abzeichnen' : 'Erledigt'}</Button>
      </div>
    </section>
  )
}

function Stage({ step }: { step: Run['steps'][number] }) {
  const missing = step.people.filter((p) => !step.votes.some((v) => v.userId === p.id || v.forName === p.name))
  const late = step.status === 'open' && step.due !== null && step.due < today()
  return (
    <li>
      <div className="flex items-center justify-between gap-2"><span className="font-medium">{step.name}</span><Badge tone={stepWords[step.status][0]}>{step.mode === 'sign' && step.status === 'done' ? 'abgezeichnet' : stepWords[step.status][1]}</Badge></div>
      {step.votes.map((v) => (
        <p key={v.userId} className="text-sm text-muted">
          {v.name}{v.forName && ` für ${v.forName}`} {v.vote === 'no' ? 'gab am' : step.mode === 'sign' ? 'zeichnete am' : 'erledigte es am'} {atTime(v.at)}{v.vote === 'no' ? ' zurück' : step.mode === 'sign' ? ' ab' : ''}{v.comment && <span className="text-text">: {v.comment}</span>}
          {v.outdated && <span className="text-warn"> Seither gibt es eine neue Fassung.</span>}
        </p>
      ))}
      {['open', 'waiting'].includes(step.status) && missing.length > 0 && <p className="text-sm text-muted">{step.status === 'open' ? 'Wartet auf' : 'Danach'} {missing.map((p) => p.name).join(step.needed === 0 ? ' und ' : ' oder ')}{step.due && <span className={cx(late && 'text-bad')}>, bis {formatDate(step.due)}</span>}</p>}
    </li>
  )
}

/** Round trips of a document with every stage and who signed what. */
export function RunPanel({ doc, mayWrite, onStart }: { doc: Detail; mayWrite: boolean; onStart: () => void }) {
  const client = useClient()
  const cancel = api.documents.cancelRun.useMutation({ success: 'Umlauf abgebrochen' })
  const open = doc.runs.some((r) => r.status === 'open')
  const start = mayWrite && !open && !doc.deletedAt && doc.kind !== 'invoice_in' && <Button size="sm" icon={Route} onClick={onStart}>In Umlauf geben</Button>
  if (doc.runs.length === 0) return <Empty icon={Route} title="Noch nicht im Umlauf" action={start}>{doc.kind === 'invoice_in' ? 'Eingangsrechnungen gehen über die Rechnungsfreigabe.' : 'Ein Umlauf bringt das Dokument nacheinander zu den Personen, die es bearbeiten oder abzeichnen.'}</Empty>
  return (
    <div className="flex flex-col gap-5">
      {start && <div>{start}</div>}
      {doc.runs.map((r) => (
        <section key={r.id} className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2"><h3 className="font-semibold">{r.name}</h3><Badge tone={runWords[r.status][0]}>{runWords[r.status][1]}</Badge></div>
          <p className="text-sm text-muted">{[`Gestartet am ${atTime(r.startedAt)}${r.by ? ` von ${r.by}` : ''}`, r.note].filter(Boolean).join(': ')}</p>
          <ol className="flex flex-col gap-2.5">{r.steps.map((s) => <Stage key={s.id} step={s} />)}</ol>
          {r.status === 'open' && mayWrite && <Button className="self-start" size="sm" look="quiet" onClick={async () => (await confirm({ title: 'Umlauf abbrechen?', text: 'Was schon erledigt oder abgezeichnet ist, bleibt im Verlauf stehen.', action: 'Abbrechen', danger: true })) && cancel.mutate({ clientId: client.id, id: doc.id })}>Umlauf abbrechen</Button>}
        </section>
      ))}
    </div>
  )
}
