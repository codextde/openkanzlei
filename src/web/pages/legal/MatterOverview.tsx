import { useState } from 'react'
import { PenLine, Plus, Trash2 } from 'lucide-react'
import { diffDays, formatDate, today } from '~/core/dates.ts'
import { covers, matterAreas, type NoteKind, noteKinds, partyRoles, sides } from '~/core/legal/labels.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Button, Callout, Card, DateInput, Facts, Field, Form, Select, TextArea } from '../../kit/index.ts'
import { relative, when } from '../practice/parts.tsx'
import type { MatterData, TabProps } from './Matter.tsx'
import { PartySheet } from './MatterEdit.tsx'
import { time } from './Matters.tsx'

type Party = MatterData['parties'][number]
const address = (p: Party) => [p.street, [p.zip, p.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')

export function MatterOverview({ matter, mayWrite, onEdit }: TabProps & { onEdit: () => void }) {
  const [party, setParty] = useState<Party | 'new' | null>(null)
  const next = matter.deadlines.find((d) => d.status === 'open')
  const hearing = matter.hearings.find((h) => h.state === 'planned' && h.at >= today())
  const open = matter.tasks.filter((t) => t.status !== 'done')
  return (
    <div className="grid gap-4 items-start lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="grid gap-4 min-w-0">
        {matter.summary && <Card title="Worum es geht"><p className="whitespace-pre-line max-w-[75ch]">{matter.summary}</p></Card>}
        <Notes matter={matter} mayWrite={mayWrite} />
      </div>
      <div className="grid gap-4 min-w-0">
        <Card title="Akte" actions={mayWrite && <Button size="sm" look="quiet" icon={PenLine} aria-label="Akte bearbeiten" onClick={onEdit} />}>
          <Facts items={[
            ['Nächste Frist', next ? <span key="f" className={next.due < today() ? 'text-bad font-medium' : ''}>{relative(next.due)}, {next.title.replace(`, ${matter.number} ${matter.title}`, '')}</span> : 'keine'],
            ['Nächster Termin', hearing ? time(hearing.at) : 'keiner'],
            ...(open.length ? [['Aufgaben', open.map((t) => <span key={t.id} className="block">{t.title.replace(` (${matter.number})`, '')}{t.due && `, bis ${formatDate(t.due)}`}</span>)] as [string, React.ReactNode]] : []),
            ['Rechtsgebiet', matterAreas[matter.area]], ['Mandant ist', sides[matter.side]], ['Gegenstandswert', matter.value === null ? 'offen' : formatEuro(matter.value)],
            ['Gericht', matter.court ? <span key="g">{matter.court}<span className="block">{matter.courtRef}</span></span> : 'nicht anhängig'], ['Zuständig', matter.userName ?? 'niemand'], ['Angelegt', formatDate(matter.opened)],
            ...(matter.insurer || matter.cover !== 'none' ? [['Rechtsschutz', `${matter.insurer ?? 'ohne Namen'}, Deckung ${covers[matter.cover]}`] as [string, string]] : []),
          ]} />
        </Card>
        <Card title="Beteiligte" actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setParty('new')}>Beteiligter</Button>}>
          {matter.parties.length === 0 && <p className="text-muted">Noch niemand eingetragen.</p>}
          <ul className="grid gap-3">
            {matter.parties.map((p) => (
              <li key={p.id} className="flex items-start justify-between gap-2">
                <span className="min-w-0"><span className="block text-sm text-muted">{partyRoles[p.role]}</span><span className="font-medium">{p.name}</span>{p.represented && <span className="block text-sm">vertreten durch {p.represented}</span>}<span className="block text-sm text-muted">{address(p)}</span>{(p.phone || p.email || p.ref) && <span className="block text-sm text-muted break-words">{[p.phone, p.email, p.ref && `Zeichen ${p.ref}`].filter(Boolean).join(', ')}</span>}</span>
                {mayWrite && <Button size="sm" look="quiet" icon={PenLine} aria-label={`${p.name} bearbeiten`} onClick={() => setParty(p)} />}
              </li>
            ))}
          </ul>
        </Card>
        {matter.conflictList.length > 0 && <Callout tone="warn" title="Kollision beim Anlegen geprüft">{matter.conflictList.join('; ')}.{matter.conflictNote && <span className="block mt-1">Ergebnis: {matter.conflictNote}</span>}</Callout>}
      </div>
      {party && <PartySheet matterId={matter.id} party={party === 'new' ? null : party} onClose={() => setParty(null)} />}
    </div>
  )
}

function Notes({ matter, mayWrite }: TabProps) {
  const me = useMe()
  const [kind, setKind] = useState<NoteKind>('note')
  const [text, setText] = useState('')
  const [day, setDay] = useState<string>(today())
  const add = api.legal.addNote.useMutation({ onSuccess: () => (setText(''), setDay(today())) })
  const remove = api.legal.removeNote.useMutation({ success: 'Gelöscht' })
  return (
    <Card title="Verlauf">
      {mayWrite && (
        <Form onSubmit={() => text.trim() && add.mutate({ matterId: matter.id, kind, text, day })} className="grid gap-2 mb-5">
          <Field label="Vermerk"><TextArea rows={2} value={text} onChange={setText} /></Field>
          <div className="flex flex-wrap gap-2 items-center"><Select aria-label="Art" className="w-40!" value={kind} onChange={setKind} options={noteKinds} /><DateInput aria-label="Tag" className="w-32!" value={day} onChange={(d) => setDay(d ?? today())} /><Button type="submit" busy={add.isPending} disabled={!text.trim()}>Eintragen</Button></div>
        </Form>
      )}
      {matter.notes.length === 0 && <p className="text-muted">Noch nichts vermerkt.</p>}
      <ol className="grid gap-3.5">
        {matter.notes.map((n) => (
          <li key={n.id} className="grid sm:grid-cols-[130px_minmax(0,1fr)_28px] gap-x-3">
            <span className="text-sm text-muted">{n.at.endsWith('T12:00:00.000Z') ? formatDate(n.at.slice(0, 10)) : when(n.at)}</span>
            <span className="min-w-0"><span className="font-medium">{noteKinds[n.kind]}</span><span className="text-muted">{n.userName && `, ${n.userName}`}</span><span className="block whitespace-pre-line break-words">{n.text}</span></span>
            {mayWrite && n.userId === me.id && diffDays(n.at.slice(0, 10), today()) <= 1 && <Button size="sm" look="quiet" icon={Trash2} aria-label="Vermerk löschen" onClick={() => remove.mutate({ id: n.id })} />}
          </li>
        ))}
      </ol>
    </Card>
  )
}
