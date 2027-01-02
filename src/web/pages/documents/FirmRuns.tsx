import { useState } from 'react'
import { Pencil, Plus, Route, Trash2 } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate, localDay, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Card, confirm, cx, Empty, Segmented, Spacer, Table, Toolbar } from '../../kit/index.ts'
import { FlowDialog } from './FlowDialog.tsx'
import { atTime, kinds, useParam } from './parts.tsx'
import { runWords } from './RunPanel.tsx'
import { Substitutes } from '../account/Substitutes.tsx'

type Row = Out<'documents', 'documentRuns'>[number]
const views = { mine: 'Für mich', open: 'Offen', finished: 'Fertig', ablaeufe: 'Abläufe', vertretung: 'Vertretung' } as const
type View = keyof typeof views

/** Everything that is being passed round, for all clients. */
export function FirmRuns() {
  const [wanted, setView] = useParam('ansicht')
  const view: View = wanted && wanted in views ? (wanted as View) : 'mine'
  const [editing, setEditing] = useState<number | 'new' | null>(null)
  const maySetUp = useCan('kanzlei:write')
  return (
    <>
      <Toolbar>
        <Segmented label="Ansicht" value={view} onChange={setView} items={(Object.entries(views) as [View, string][]).map(([value, label]) => ({ value, label }))} />
        <Spacer />
        {view === 'ablaeufe' && maySetUp && <Button look="primary" icon={Plus} onClick={() => setEditing('new')}>Ablauf anlegen</Button>}
      </Toolbar>
      {view === 'ablaeufe' ? <Flows onEdit={maySetUp ? setEditing : undefined} /> : view === 'vertretung' ? <Substitutes /> : <Runs view={view} onSetUp={maySetUp ? () => setView('ablaeufe') : undefined} />}
      {editing !== null && <FlowDialog id={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function Runs({ view, onSetUp }: { view: 'mine' | 'open' | 'finished'; onSetUp?: () => void }) {
  const [, go] = useLocation()
  const { data } = api.documents.documentRuns.use({ state: view === 'finished' ? 'finished' : 'open' })
  const titles = { mine: 'Nichts wartet auf Sie', open: 'Kein Dokument ist im Umlauf', finished: 'Noch kein Umlauf abgeschlossen' }
  return (
    <Card flush>
      <Table<Row> rows={data?.filter((r) => view !== 'mine' || r.mine)} rowKey={(r) => r.id} onRow={(r) => go(`/m/${r.clientId}/dokumente?dokument=${r.documentId}`)}
        empty={<Empty icon={Route} title={titles[view]} action={onSetUp && view !== 'mine' && <Button onClick={onSetUp}>Abläufe ansehen</Button>}>Verträge, Lohnunterlagen und Briefe lassen sich nacheinander bearbeiten und abzeichnen. Einen Umlauf starten Sie am Dokument.</Empty>}
        columns={[
          { key: 'title', label: 'Dokument', render: (r) => <span className="block min-w-0 py-1.5"><span className="block truncate max-w-[clamp(180px,24vw,420px)]">{r.title}</span><span className="block text-sm text-muted truncate max-w-[clamp(180px,24vw,420px)]">{r.clientName}, {kinds[r.kind]}</span></span> },
          { key: 'name', label: 'Ablauf', wide: true, width: 220 },
          view === 'finished' ? { key: 'status', label: 'Ergebnis', width: 130, render: (r) => <Badge tone={runWords[r.status][0]}>{runWords[r.status][1]}</Badge> } : { key: 'stepName', label: 'Stufe', wide: true, width: 170, render: (r) => <span className="flex items-center gap-2 whitespace-nowrap">{r.stepName}{r.mode === 'sign' && <Badge>abzeichnen</Badge>}</span> },
          view === 'finished' ? { key: 'finishedAt', label: 'Fertig am', width: 150, wide: true, render: (r) => r.finishedAt && atTime(r.finishedAt) } : { key: 'people', label: 'Wartet auf', wide: true, value: (r) => r.people.join(', '), render: (r) => <span className="block truncate max-w-[220px]">{r.people.join(', ')}</span> },
          view === 'finished' ? { key: 'startedAt', label: 'Gestartet', width: 120, wide: true, type: 'date', value: (r) => localDay(r.startedAt) } : { key: 'due', label: 'Frist', width: 120, render: (r) => <span className={cx(r.due && r.due < today() && 'text-bad')}>{formatDate(r.due)}</span> },
        ]} />
    </Card>
  )
}

function Flows({ onEdit }: { onEdit?: (id: number) => void }) {
  const { data } = api.documents.documentFlows.use()
  const { data: types } = api.documents.documentTypes.use()
  const remove = api.documents.removeDocumentFlow.useMutation({ success: 'Ablauf entfernt' })
  if (data?.length === 0) return <Card flush><Empty icon={Route} title="Noch kein Ablauf angelegt">Ein Ablauf legt fest, wer ein Dokument nacheinander bearbeitet oder abzeichnet, bis wann, und für welche Arten er gilt. Zum Beispiel: Vertrag prüfen, dann zu zweit unterschreiben.</Empty></Card>
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {data?.map((f) => (
        <Card key={f.id} title={f.name} actions={onEdit && (
          <>
            <Button size="sm" look="quiet" icon={Pencil} aria-label={`${f.name} ändern`} onClick={() => onEdit(f.id)} />
            <Button size="sm" look="quiet" icon={Trash2} aria-label={`${f.name} entfernen`} onClick={async () => (await confirm({ title: `„${f.name}“ entfernen?`, text: 'Laufende Umläufe gehen zu Ende. Neue lassen sich nicht mehr starten.', action: 'Entfernen', danger: true })) && remove.mutate({ id: f.id })} />
          </>
        )}>
          <p className="text-muted">{[f.clientName ?? 'Alle Mandanten', [...f.kinds.map((k) => kinds[k]), ...f.typeIds.map((id) => types?.find((t) => t.id === id)?.name)].filter(Boolean).join(', ') || 'alle Arten außer Eingangsrechnungen', f.auto && 'startet von selbst'].filter(Boolean).join(' · ')}</p>
          <ol className="mt-3 flex flex-col gap-1.5">
            {f.stages.map((s, i) => <li key={i} className="flex flex-wrap items-center gap-x-2"><span className="text-muted tabular-nums">{i + 1}.</span>{s.name}{s.mode === 'sign' && <Badge>abzeichnen</Badge>}<span className="text-sm text-muted">{[s.who.join(', '), s.needed === 0 ? 'alle' : s.needed > 1 && `${s.needed} Personen`, s.days !== null && (s.days === 0 ? 'am selben Tag' : s.days === 1 ? '1 Tag' : `${s.days} Tage`)].filter(Boolean).join(', ')}</span></li>)}
          </ol>
        </Card>
      ))}
    </div>
  )
}
