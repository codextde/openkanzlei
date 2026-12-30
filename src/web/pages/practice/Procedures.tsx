import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { addMonths, today } from '~/core/dates.ts'
import type { ProcedureStep } from '~/core/practice/procedures.ts'
import { engagementKinds, repeats, roles } from '~/server/modules/practice/kinds.ts'
import { api, type Out } from '../../api.ts'
import { legalForms } from '../admin/legal.ts'
import { useCan, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, DateInput, Dialog, Field, Fields, Select, Sheet, Spinner, Table, TextArea, TextInput } from '../../kit/index.ts'
import { formatDate } from '~/core/dates.ts'
import { StaffSelect } from './parts.tsx'

type Procedure = Out<'practice', 'procedures'>[number]
const areas: Record<string, string> = { ...engagementKinds, other: 'Kanzlei' }

export function Procedures({ open, onOpen: setOpen, onStart }: { open: string | null; onOpen: (key: string | null) => void; onStart: () => void }) {
  const me = useMe()
  const { data } = api.practice.procedures.use()
  const [adding, setAdding] = useState(false)
  const current = data?.find((p) => p.key === open)
  return (
    <>
      <Card flush title="Abläufe" actions={me.chief && <Button size="sm" icon={Plus} onClick={() => setAdding(true)}>Eigener Ablauf</Button>}>
        <Table rows={data} rowKey={(p) => p.key} onRow={(p) => setOpen(p.key)} rowClass={(p) => (p.archived ? 'opacity-50' : undefined)}
          columns={[{ key: 'name', label: 'Ablauf' }, { key: 'area', label: 'Bereich', value: (p) => areas[p.area] ?? p.area, wide: true }, { key: 'steps', label: 'Schritte', type: 'number', value: (p) => p.steps.length, width: 90 }, { key: 'version', label: 'Version', type: 'number', width: 90, wide: true }, { key: 'changedAt', label: 'Stand', wide: true, width: 200, value: (p) => (p.archived ? 'Stillgelegt' : p.own ? `Angepasst am ${formatDate(p.changedAt?.slice(0, 10))}` : 'Vorlage') }]} />
      </Card>
      {current && <ProcedureSheet key={current.key} procedure={current} onClose={() => setOpen(null)} onStart={onStart} />}
      {adding && <ProcedureEditor onClose={() => setAdding(false)} />}
    </>
  )
}

function ProcedureSheet({ procedure: p, onClose, onStart }: { procedure: Procedure; onClose: () => void; onStart: () => void }) {
  const me = useMe()
  const mayWrite = useCan('kanzlei:write')
  const [editing, setEditing] = useState(false)
  const archive = api.practice.archiveProcedure.useMutation({ success: (_, i) => (i.archived ? 'Ablauf stillgelegt.' : 'Ablauf ist wieder aktiv.') })
  return (
    <>
      <Sheet open onClose={onClose} size="lg" title={p.name} hint={p.description} footer={<>{me.chief && <Button onClick={() => archive.mutate({ key: p.key, archived: !p.archived })}>{p.archived ? 'Wieder aktivieren' : 'Stilllegen'}</Button>}{me.chief && <Button onClick={() => setEditing(true)}>Anpassen</Button>}{mayWrite && !p.archived && <Button look="primary" onClick={() => (onClose(), onStart())}>Starten</Button>}</>}>
        <ol className="grid">
          {p.steps.map((s, n) => (
            <li key={n} className="flex gap-3 py-2 border-b border-line last:border-0">
              <span className="w-6 text-right text-faint shrink-0">{n + 1}</span>
              <span className="min-w-0 flex-1">{s.title}{s.required === false && <span className="text-sm text-faint ml-2">falls nötig</span>}{s.forms && s.forms.length < 9 && <span className="text-sm text-faint ml-2">nur {s.forms.map((f) => legalForms[f]).join(', ')}</span>}{s.hint && <span className="block text-sm text-muted">{s.hint}</span>}</span>
              {s.role && roles[s.role as keyof typeof roles] && <span><Badge>{roles[s.role as keyof typeof roles]}</Badge></span>}
            </li>
          ))}
        </ol>
      </Sheet>
      {editing && <ProcedureEditor procedure={p} onClose={() => setEditing(false)} />}
    </>
  )
}

function ProcedureEditor({ procedure, onClose }: { procedure?: Procedure; onClose: () => void }) {
  const [form, setForm] = useState({ name: procedure?.name ?? '', area: procedure?.area ?? 'other', description: procedure?.description ?? '' })
  const [steps, setSteps] = useState<ProcedureStep[]>(procedure?.steps ?? [{ title: '' }])
  const [error, setError] = useState('')
  const save = api.practice.saveProcedure.useMutation({ success: procedure ? 'Neue Version gespeichert.' : 'Ablauf angelegt.', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  const change = (n: number, next: Partial<ProcedureStep>) => setSteps(steps.map((s, i) => (i === n ? { ...s, ...next } : s)))
  const move = (n: number, by: number) => {
    const next = [...steps]
    const [step] = next.splice(n, 1)
    next.splice(n + by, 0, step!)
    setSteps(next)
  }
  return (
    <Dialog open size="xl" onClose={onClose} title={procedure ? `${procedure.name} anpassen` : 'Eigener Ablauf'} hint="Laufende Aufgaben behalten ihre Schritte. Neue bekommen die neue Version."
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} onClick={() => save.mutate({ key: procedure?.key, ...form, steps: steps.filter((s) => s.title.trim()).map((s) => ({ ...s, hint: s.hint || undefined, link: s.link || undefined, role: s.role || undefined })) })}>Speichern</Button></>}>
      <div className="grid gap-3.5">
        {error && <Callout tone="bad">{error}</Callout>}
        <Fields><Field label="Name"><TextInput value={form.name} onChange={(name) => setForm({ ...form, name })} /></Field><Field label="Bereich"><Select value={form.area} onChange={(area) => setForm({ ...form, area })} options={areas} /></Field></Fields>
        <Field label="Beschreibung"><TextInput value={form.description} onChange={(description) => setForm({ ...form, description })} /></Field>
        <div className="grid gap-2">
          {steps.map((s, n) => (
            <div key={n} className="grid gap-2 md:grid-cols-[24px_minmax(0,1fr)_150px_170px_auto] items-start border-t border-line pt-2">
              <span className="text-faint text-right pt-1.5 max-md:hidden">{n + 1}</span>
              <div className="grid gap-1.5"><TextInput aria-label="Schritt" value={s.title} onChange={(title) => change(n, { title })} placeholder="Schritt" /><TextArea aria-label="Hinweis" rows={1} value={s.hint} onChange={(hint) => change(n, { hint })} placeholder="Hinweis" /></div>
              <Select aria-label="Rolle" value={s.role ?? undefined} empty="Alle" options={roles} onChange={(role) => change(n, { role: role || undefined })} />
              <div><TextInput aria-label="Seite" value={s.link} onChange={(link) => change(n, { link })} placeholder="/fristen" /><Checkbox label="Pflicht" checked={s.required !== false} onChange={(required) => change(n, { required })} /></div>
              <div className="flex"><Button look="quiet" size="sm" icon={ArrowUp} aria-label="Nach oben" disabled={n === 0} onClick={() => move(n, -1)} /><Button look="quiet" size="sm" icon={ArrowDown} aria-label="Nach unten" disabled={n === steps.length - 1} onClick={() => move(n, 1)} /><Button look="quiet" size="sm" icon={Trash2} aria-label="Schritt entfernen" onClick={() => setSteps(steps.filter((_, i) => i !== n))} /></div>
            </div>
          ))}
          <div><Button size="sm" icon={Plus} onClick={() => setSteps([...steps, { title: '' }])}>Schritt</Button></div>
        </div>
      </div>
    </Dialog>
  )
}

/** One procedure for many clients: every month, or once a year. */
export function StartDialog({ onClose, onStarted }: { onClose: () => void; onStarted: (id: number | null) => void }) {
  const me = useMe()
  const procedures = api.practice.procedures.use()
  const active = procedures.data?.filter((p) => !p.archived)
  const [key, setKey] = useState('buchfuehrung')
  const current = active?.find((p) => p.key === key)
  const monthly = current?.area === 'bookkeeping' || current?.area === 'payroll'
  const now = today()
  const periods = monthly ? [-2, -1, 0, 1].map((n) => addMonths(`${now.slice(0, 7)}-01`, n).slice(0, 7)) : [-2, -1, 0, 1].map((n) => String(Number(now.slice(0, 4)) + n))
  const [period, setPeriod] = useState<string | null>(null)
  const chosen = period && periods.includes(period) ? period : periods[1]!
  const [due, setDue] = useState<string | null>(null)
  const [userId, setUserId] = useState<number | null>(me.id)
  const [repeat, setRepeat] = useState<keyof typeof repeats | null>(null)
  const clients = api.practice.clientList.use({})
  const engagements = api.practice.engagements.use({ year: Number(chosen.slice(0, 4)) })
  const [selected, setSelected] = useState(new Set<string | number>())
  const [error, setError] = useState('')
  const fitting = useMemo(() => new Set((engagements.data ?? []).filter((e) => e.kind === current?.area).map((e) => e.clientId)), [engagements.data, current])
  const rows = useMemo(() => [...(clients.data ?? [])].sort((a, b) => Number(fitting.has(b.id)) - Number(fitting.has(a.id))), [clients.data, fitting])
  const start = api.practice.startProcedures.useMutation({ success: (o) => `${o.created === 1 ? 'Ein Ablauf' : `${o.created} Abläufe`} gestartet${o.skipped ? `, ${o.skipped} liefen schon` : ''}.`, onSuccess: (o) => onStarted(o.created === 1 ? o.id : null), onError: (e) => (setError(e.message), true) })
  if (!active) return <Dialog open onClose={onClose} title="Ablauf starten"><Spinner /></Dialog>
  return (
    <Dialog open size="lg" onClose={onClose} title="Ablauf starten" hint={current?.description} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={start.isPending} disabled={selected.size === 0} onClick={() => start.mutate({ key, clientIds: [...selected].map(Number), period: chosen, due, userId, repeat })}>{selected.size > 1 ? `Für ${selected.size} Mandanten starten` : 'Starten'}</Button></>}>
      <div className="grid gap-4">
        {error && <Callout tone="bad">{error}</Callout>}
        <Fields columns={3}>
          <Field label="Ablauf"><Select value={key} onChange={(k) => (setKey(k), setSelected(new Set()))} options={active.map((p) => ({ value: p.key, label: p.name }))} /></Field>
          <Field label="Zeitraum"><Select value={chosen} onChange={setPeriod} options={periods.map((p) => ({ value: p, label: p.length === 7 ? `${p.slice(5)}/${p.slice(0, 4)}` : p }))} /></Field>
          <Field label="Fertig bis"><DateInput value={due} onChange={setDue} /></Field>
          <Field label="Zuständig"><StaffSelect value={userId} onChange={setUserId} /></Field>
          <Field label="Wiederholung"><Select value={repeat ?? undefined} empty="Einmalig" onChange={(r) => setRepeat(r || null)} options={Object.entries(repeats).map(([value, label]) => ({ value: value as keyof typeof repeats, label }))} /></Field>
        </Fields>
        <Table rows={rows} rowKey={(c) => c.id} height="38vh" selection={{ selected, onChange: setSelected }} columns={[{ key: 'name', label: 'Mandant', render: (c) => <><span className="text-muted mr-2">{c.number}</span>{c.name}</> }, { key: 'fit', label: 'Auftrag', wide: true, value: (c) => (fitting.has(c.id) ? 'vorhanden' : ''), className: 'text-muted' }]} />
      </div>
    </Dialog>
  )
}
