import { useState } from 'react'
import { Check, X } from 'lucide-react'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Field, TextInput } from '../../kit/index.ts'
import type { Detail } from './parts.tsx'

/** Yes or no of the person whose turn it is; nothing for everybody else. */
export function VoteBox({ doc, onDone }: { doc: Pick<Detail, 'id' | 'steps'>; onDone?: () => void }) {
  const client = useClient()
  const [comment, setComment] = useState('')
  const [error, setError] = useState<string>()
  const vote = api.documents.vote.useMutation({ success: (_, i) => (i.yes ? 'Freigegeben' : 'Abgelehnt'), onSuccess: () => (setComment(''), onDone?.()), onError: (e) => (setError(e.message), e.field === 'comment') })
  const step = doc.steps.find((s) => s.status === 'open')
  if (!step?.mine) return null
  const send = (yes: boolean) => vote.mutate({ clientId: client.id, id: doc.id, yes, comment: comment.trim() || null })
  return (
    <section className="rounded-lg border border-line p-3 flex flex-col gap-3">
      {step.mine.for && <p>Sie entscheiden in Vertretung für {step.mine.for}.</p>}
      <Field label="Bemerkung" error={error}><TextInput value={comment} onChange={(v) => (setComment(v), setError(undefined))} placeholder="Bei einer Ablehnung nötig" /></Field>
      <div className="flex justify-end gap-2">
        <Button look="danger" icon={X} disabled={vote.isPending} onClick={() => send(false)}>Ablehnen</Button>
        <Button look="primary" icon={Check} busy={vote.isPending} onClick={() => send(true)}>Freigeben</Button>
      </div>
    </section>
  )
}
