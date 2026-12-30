import { MailPlus, StickyNote } from 'lucide-react'
import { useState } from 'react'
import { useLocation } from 'wouter'
import { api } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Button, Dialog, Field, Form, TextInput } from '../../kit/index.ts'

/** Turns an answer into a note in the client's documents or into a letter to go on with. */
export function KeepAnswer({ id, title, letter }: { id: number; title: string; letter: boolean }) {
  const client = useClient()
  const [, go] = useLocation()
  const may = useCan('belege:write')
  const staff = useMe().kind === 'staff'
  const [naming, setNaming] = useState<string | null>(null)
  const note = api.assistant.saveNote.useMutation({ success: 'Als Notiz abgelegt, im Ordner „Notizen“ der Dokumente', onSuccess: () => setNaming(null) })
  const draft = api.assistant.draftFromAnswer.useMutation({ onSuccess: (d) => go(`/briefe?entwurf=${d.id}`) })
  if (!may || !staff) return null
  const first = title.split('\n')[0]!.slice(0, 100)
  return (
    <>
      <Button size="sm" look={letter ? 'plain' : 'quiet'} icon={MailPlus} busy={draft.isPending} onClick={() => draft.mutate({ clientId: client.id, messageId: id })}>Als Brief weiterschreiben</Button>
      <Button size="sm" look="quiet" icon={StickyNote} onClick={() => setNaming(first)}>Als Notiz ablegen</Button>
      {naming !== null && (
        <Dialog open size="sm" onClose={() => setNaming(null)} title="Als Notiz ablegen" hint="Ein PDF unter „Dokumente“. Der Mandant sieht es nicht." footer={<><Button onClick={() => setNaming(null)}>Abbrechen</Button><Button look="primary" type="submit" form="note" busy={note.isPending} disabled={naming.trim().length < 3}>Ablegen</Button></>}>
          <Form id="note" onSubmit={() => note.mutate({ clientId: client.id, messageId: id, title: naming })}><Field label="Titel"><TextInput value={naming} onChange={setNaming} /></Field></Form>
        </Dialog>
      )}
    </>
  )
}
