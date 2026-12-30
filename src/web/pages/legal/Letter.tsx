import { type ReactNode, useRef, useState } from 'react'
import { partyRoles } from '~/core/legal/labels.ts'
import { gapIn } from '~/core/legal/textBlocks.ts'
import { api, documentUrl } from '../../api.ts'
import { Button, Field, Form, Select, Sheet, TextArea, TextInput } from '../../kit/index.ts'
import type { MatterData } from './Matter.tsx'
import { useTextBlocks } from './TextBlocks.tsx'

type To = 'client' | 'opponent' | 'opponentLawyer' | 'insurer' | 'court'
interface Draft {
  to: To
  subject: string
  body: string
}
export const emptyLetter: Draft = { to: 'client', subject: '', body: 'Sehr geehrte Damen und Herren,\n\n' }

export function LetterSheet({ matter, kind, onClose }: { matter: MatterData; kind: string; onClose: () => void }) {
  const draft = api.legal.letterDraft.use(kind ? { matterId: matter.id, kind } : false)
  if (kind && !draft.data) return null
  return <LetterForm matter={matter} initial={draft.data ?? emptyLetter} onClose={onClose} />
}

/** `top` stands above the text: the recording of a dictation, with a way to put its words in. */
export function LetterForm({ matter, initial, dictationId, title = 'Schreiben', top, onKey, onClose }: { matter: MatterData; initial: Draft; dictationId?: number; title?: string; top?: (put: (text: string) => void) => ReactNode; onKey?: (e: React.KeyboardEvent) => void; onClose: () => void }) {
  const [to, setTo] = useState<To>(initial.to)
  const [subject, setSubject] = useState(initial.subject)
  const [body, setBody] = useState(initial.body)
  const [error, setError] = useState<string | null>(null)
  const text = useRef<HTMLTextAreaElement>(null)
  const blocks = useTextBlocks(matter, text, setBody)
  const targets = [{ value: 'client' as To, label: `Mandant: ${matter.clientName}` }, ...(['opponent', 'opponentLawyer', 'insurer', 'court'] as const).flatMap((role) => {
    const name = matter.parties.find((p) => p.role === role)?.name ?? (role === 'insurer' ? matter.insurer : null)
    return name ? [{ value: role as To, label: `${partyRoles[role]}: ${name}` }] : []
  })]
  const write = api.legal.writeLetter.useMutation({
    success: 'Schreiben liegt als PDF in der Akte', onError: (e) => (setError(e.field === 'to' ? e.message : null), e.field === 'to'),
    onSuccess: (r) => {
      window.open(documentUrl(r.clientId, r.documentId), '_blank')
      onClose()
    },
  })
  const known = targets.some((t) => t.value === to)
  const gap = gapIn(body)
  return (
    <Sheet open size="lg" onClose={onClose} title={title} hint="Entsteht auf dem Briefbogen der Kanzlei, mit Gruß und Ihrem Namen am Ende" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="letter" busy={write.isPending} disabled={!known || !subject.trim() || !body.trim() || gap !== null}>PDF erstellen</Button></>}>
      <Form id="letter" onSubmit={() => write.mutate({ matterId: matter.id, to, subject, body, dictationId })} className="grid gap-4">
        {top?.(setBody)}
        <Field label="An" error={error ?? (known ? undefined : `${partyRoles[to as 'insurer']} steht noch nicht in der Akte. Bitte in der Übersicht eintragen.`)}><Select value={known ? to : undefined} onChange={setTo} options={targets} /></Field>
        <Field label="Betreff"><TextInput value={subject} onChange={setSubject} /></Field>
        <Field label="Text" hint={gap && <span className="text-warn">Noch eine Lücke: {gap}</span>}><TextArea ref={text} rows={18} value={body} onChange={setBody} onKeyDown={onKey} /></Field>
        {blocks.button}
      </Form>
      {blocks.dialog}
    </Sheet>
  )
}
