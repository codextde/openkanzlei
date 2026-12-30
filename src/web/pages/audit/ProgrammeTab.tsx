import { useState } from 'react'
import { Check, CheckCheck, MessageSquare, MoreHorizontal, PenLine, Plus, RotateCcw, SkipForward, Trash2 } from 'lucide-react'
import { riskLevel } from '~/core/audit/materiality.ts'
import { api } from '../../api.ts'
import { useClient, useMe } from '../../context.tsx'
import { Badge, Button, Card, Checkbox, Dialog, Field, Form, Menu, Progress, Saldo, Table, TextArea, TextInput } from '../../kit/index.ts'
import { Papers, SignOff } from './AreaParts.tsx'
import type { FileData, TabProps } from './AuditPage.tsx'
import { dayOf } from '../exchange/shared.tsx'
import { Weight } from './shared.tsx'

type Step = FileData['positions'][number]['steps'][number]

/** Positions on the left with what is left to do, the steps of one of them on the right. */
export function ProgrammeTab({ file, edit }: TabProps) {
  const client = useClient()
  const [key, setKey] = useState(() => (file.positions.find((p) => p.steps.some((s) => s.state === 'open')) ?? file.positions[0]!).key)
  const [noting, setNoting] = useState<{ step: Step; state: Step['state'] } | null>(null)
  const save = api.audit.saveStep.useMutation()
  const remove = api.audit.removeStep.useMutation()
  const current = file.positions.find((p) => p.key === key) ?? file.positions[0]!
  const left = (p: (typeof file.positions)[number]) => p.steps.filter((s) => s.state === 'open').length
  const risks = file.risks.filter((r) => r.position === current.key)
  const at = file.positions.indexOf(current)
  const me = useMe()
  const signAll = api.audit.signAll.useMutation({ success: (n) => `${n} ${n === 1 ? 'Bereich' : 'Bereiche'} abgezeichnet` })
  const ready = file.positions.filter((p) => !left(p) && !p.signs.preparer).length
  const unread = file.positions.filter((p) => p.signs.preparer && !p.signs.reviewer && p.signs.preparer.name !== me.name).length
  const open = edit && !current.signs.preparer
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] items-start">
      <Card flush title={edit && (ready > 1 || unread > 1) && 'Bereiche'} actions={edit && (ready > 1 || unread > 1) && <Button size="sm" icon={PenLine} busy={signAll.isPending} onClick={() => signAll.mutate({ clientId: client.id, fileId: file.id, role: ready > 1 ? 'preparer' : 'reviewer' })}>{ready > 1 ? `${ready} fertige abzeichnen` : `Durchsicht von ${unread} abzeichnen`}</Button>}>
        <Table rows={file.positions} rowKey={(p) => p.key} current={current.key} onRow={(p) => setKey(p.key)} columns={[
          { key: 'title', label: 'Bereich', sortable: false },
          { key: 'now', label: 'Saldo', type: 'money', width: 120, wide: true, sortable: false, render: (p) => (p.whole ? null : <Saldo cents={p.now} />) },
          { key: 'left', label: 'Stand', width: 90, sortable: false, render: (p) => (left(p) ? <div className="grid gap-1"><span className="text-sm text-muted">{p.steps.length - left(p)} von {p.steps.length}</span><Progress value={1 - left(p) / p.steps.length} /></div> : !p.signs.preparer ? <span className="text-sm text-muted">fertig</span> : p.signs.reviewer ? <CheckCheck size={16} className="text-good" aria-label="Bearbeitet und durchgesehen" /> : <Check size={16} className="text-good" aria-label="Abgezeichnet" />) },
        ]} />
      </Card>
      <Card title={current.title} actions={file.positions[at + 1] && <Button size="sm" onClick={() => setKey(file.positions[at + 1]!.key)}>Weiter</Button>}>
        <p className="text-muted">{current.aim}</p>
        {!current.whole && <p className="text-sm text-muted mt-1">Saldo <Saldo cents={current.now} />{file.before && <>, Vorjahr <Saldo cents={current.before} /></>}{Math.abs(current.now) < file.measure.performance && Math.abs(current.now) > 0 && '. Liegt unter der Wesentlichkeit für einzelne Posten.'}</p>}
        {risks.map((r) => <div key={r.id} className="flex gap-2 mt-3 text-sm"><span className="shrink-0"><Weight value={riskLevel(r.likelihood, r.impact)} /></span><span>{r.title}{r.response && <span className="text-muted">. {r.response}</span>}</span></div>)}
        <ul className="mt-3 -mx-4 border-t border-line">
          {current.steps.map((s) => (
            <li key={s.id} className="flex gap-1 items-start px-4 py-2 border-b border-line">
              <div className="flex-1 min-w-0">
                <Checkbox disabled={!open || s.state === 'skipped'} checked={s.state === 'done'} onChange={(on) => save.mutate({ clientId: client.id, id: s.id, state: on ? 'done' : 'open', note: s.note })} label={<span className={s.state === 'skipped' ? 'text-faint line-through' : ''}>{s.text}</span>} />
                {(s.note || s.state !== 'open') && <div className="text-sm text-muted ml-[22px]">{[s.note, s.at && `${s.by ?? ''}, ${dayOf(s.at)}`].filter(Boolean).join(' · ')}</div>}
              </div>
              {s.state === 'skipped' && <Badge>Entfällt</Badge>}
              {open && <Button look="quiet" size="sm" icon={MessageSquare} aria-label="Vermerk" onClick={() => setNoting({ step: s, state: s.state })} />}
              {open && <Menu trigger={(p) => <Button look="quiet" size="sm" icon={MoreHorizontal} aria-label="Aktionen" {...p} />} items={[
                s.state === 'skipped' ? { label: 'Doch prüfen', icon: RotateCcw, onSelect: () => save.mutate({ clientId: client.id, id: s.id, state: 'open', note: s.note }) } : { label: 'Entfällt', icon: SkipForward, onSelect: () => setNoting({ step: s, state: 'skipped' }) },
                s.own === 1 && { label: 'Löschen', icon: Trash2, danger: true, onSelect: () => remove.mutate({ clientId: client.id, id: s.id }) },
              ]} />}
            </li>
          ))}
        </ul>
        {open && <NewStep key={current.key} fileId={file.id} position={current.key} />}
        <Papers key={`p${current.key}`} fileId={file.id} area={current} edit={edit} />
        <SignOff fileId={file.id} area={current} edit={edit} />
      </Card>
      {noting && <NoteDialog {...noting} onClose={() => setNoting(null)} />}
    </div>
  )
}

function NewStep({ fileId, position }: { fileId: number; position: string }) {
  const client = useClient()
  const [text, setText] = useState('')
  const add = api.audit.addStep.useMutation({ onSuccess: () => setText('') })
  return (
    <Form className="flex gap-2 mt-3" onSubmit={() => text.trim() && add.mutate({ clientId: client.id, fileId, position, text })}>
      <TextInput aria-label="Eigener Schritt" placeholder="Eigenen Schritt ergänzen" value={text} onChange={setText} />
      <Button type="submit" icon={Plus} aria-label="Hinzufügen" disabled={!text.trim()} busy={add.isPending} />
    </Form>
  )
}
function NoteDialog({ step, state, onClose }: { step: Step; state: Step['state']; onClose: () => void }) {
  const client = useClient()
  const [note, setNote] = useState(step.note ?? '')
  const save = api.audit.saveStep.useMutation({ onSuccess: onClose })
  const skipping = state === 'skipped' && step.state !== 'skipped'
  const send = (next: Step['state']) => save.mutate({ clientId: client.id, id: step.id, state: next, note })
  return (
    <Dialog open onClose={onClose} title={skipping ? 'Schritt entfällt' : 'Vermerk'} hint={step.text} footer={<><Button onClick={onClose}>Abbrechen</Button>{state === 'open' && <Button onClick={() => send('open')}>Nur speichern</Button>}<Button look="primary" type="submit" form="note" disabled={skipping && !note.trim()} busy={save.isPending}>{state === 'open' ? 'Erledigt' : 'Speichern'}</Button></>}>
      <Form id="note" onSubmit={() => send(state === 'open' ? 'done' : state)}>
        <Field label={skipping ? 'Warum?' : 'Was wurde geprüft, mit welchem Ergebnis?'}><TextArea rows={5} autoFocus value={note} onChange={setNote} /></Field>
      </Form>
    </Dialog>
  )
}
