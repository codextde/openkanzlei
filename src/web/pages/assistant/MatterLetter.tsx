import { useState } from 'react'
import { partyRoles } from '~/core/legal/labels.ts'
import { api, type Out } from '../../api.ts'
import { Button, Checkbox, Details, Field, Form, Select, Sheet, Spinner, TextArea } from '../../kit/index.ts'
import { LetterForm } from '../legal/Letter.tsx'
import type { MatterData } from '../legal/Matter.tsx'
import { sentTo } from './sentTo.ts'

type Block = Out<'assistant', 'matterBlocks'>[number]
type To = 'client' | 'opponent' | 'opponentLawyer' | 'insurer' | 'court'

/** Blocks and a short order become a draft; from there it is a letter of the file like every other. */
export function MatterLetter({ matter, state, onClose }: { matter: MatterData; state: Out<'assistant', 'matterState'>; onClose: () => void }) {
  const { data: blocks } = api.assistant.matterBlocks.use({ matterId: matter.id })
  const [to, setTo] = useState<To>('client')
  const [chosen, setChosen] = useState<Block[]>([])
  const [papers, setPapers] = useState<number[]>([])
  const [task, setTask] = useState('')
  const [draft, setDraft] = useState<{ subject: string; body: string } | null>(null)
  const [error, setError] = useState('')
  const write = api.assistant.matterLetter.useMutation({ onSuccess: setDraft, onError: (e) => (setError(e.message), true) })
  if (draft) return <LetterForm matter={matter} initial={{ to, ...draft }} title="Entwurf prüfen" onClose={onClose} />
  const targets = [{ value: 'client' as To, label: `Mandant: ${matter.clientName}` }, ...(['opponent', 'opponentLawyer', 'insurer', 'court'] as const).flatMap((role) => {
    const name = matter.parties.find((p) => p.role === role)?.name ?? (role === 'insurer' ? matter.insurer : null)
    return name ? [{ value: role as To, label: `${partyRoles[role]}: ${name}` }] : []
  })]
  const compose = () => {
    setError('')
    if (state.blocked) return setDraft({ subject: `${matter.title}, ${matter.number}`, body: chosen.map((b) => b.text).join('\n\n') })
    write.mutate({ matterId: matter.id, to, blocks: chosen.map(({ title, text }) => ({ title, text })), task, documentIds: papers })
  }
  const group = (title: string, list: Block[]) => list.length > 0 && (
    <section>
      <h3 className="font-semibold mb-1">{title}</h3>
      {list.map((b) => {
        const place = chosen.findIndex((x) => x.key === b.key) + 1
        return (
          <div key={b.key} className="border-b border-line last:border-0 py-1.5">
            <Checkbox checked={place > 0} onChange={(on) => setChosen(on ? [...chosen, b] : chosen.filter((x) => x.key !== b.key))} label={place > 0 && chosen.length > 1 ? `${b.title} (an ${place}. Stelle)` : b.title} />
            <div className="pl-6 text-sm"><Details label="Text ansehen"><p className="whitespace-pre-line text-muted">{b.text}</p></Details></div>
          </div>
        )
      })}
    </section>
  )
  return (
    <Sheet open size="lg" onClose={onClose} title="Schreiben aus Textbausteinen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="matter-letter" busy={write.isPending} disabled={!chosen.length && (Boolean(state.blocked) || task.trim().length < 5)}>{state.blocked ? 'Bausteine einsetzen' : 'Entwurf schreiben'}</Button></>}>
      {!blocks ? <Spinner /> : (
        <Form id="matter-letter" className="grid gap-4" onSubmit={compose}>
          <Field label="An"><Select value={to} options={targets} onChange={setTo} /></Field>
          {group('Ihre Bausteine', blocks.filter((b) => b.own))}
          {!blocks.some((b) => b.own) && <p className="text-sm text-muted">Eigene Bausteine legen Sie beim Schreiben an, mit „Textbaustein einfügen“ unter dem Text.</p>}
          {group('Fertige Schreiben', blocks.filter((b) => !b.own))}
          {!state.blocked && (
            <>
              <Field label="Was soll hinein?" hint="Kann leer bleiben, wenn die Bausteine genügen."><TextArea rows={4} value={task} onChange={setTask} placeholder="Zum Beispiel: Nachlass von 500 € anbieten, wenn bis Monatsende gezahlt wird" /></Field>
              {matter.documents.length > 0 && <section><h3 className="font-semibold mb-1">Dokumente, die dazugehören</h3>{matter.documents.map((d) => <Checkbox key={d.id} checked={papers.includes(d.id)} onChange={(on) => setPapers(on ? [...papers, d.id] : papers.filter((x) => x !== d.id))} label={d.title ?? d.name} />)}</section>}
              <p className="text-sm text-muted">{sentTo(state, 'Angaben der Akte, Bausteine und gewählte Dokumente')}</p>
            </>
          )}
          {error && <p className="text-bad">{error}</p>}
        </Form>
      )}
    </Sheet>
  )
}
