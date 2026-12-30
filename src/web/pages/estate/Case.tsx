import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, ChevronLeft, Copy, FileText, FolderDown, LockOpen, MoreHorizontal, PenLine, Trash2 } from 'lucide-react'
import { useLocation, useParams } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { assessEstate } from '~/core/tax/estate/assess.ts'
import type { Estate } from '~/core/tax/estate/types.ts'
import { api, ApiError, fileUrl, type Out, queryClient } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Button, Callout, Card, confirm, DateInput, Dialog, Empty, Field, Form, Menu, Page, Spinner, Stat, Stats, Tabs, TextInput, toast } from '../../kit/index.ts'
import { whole } from '../advisory/shared.tsx'
import { useParam } from '../taxes/shared.tsx'
import { Assets } from './Assets.tsx'
import { Deadlines } from './Deadlines.tsx'
import { Debts } from './Debts.tsx'
import { Forms } from './Forms.tsx'
import { Later } from './Later.tsx'
import { People } from './People.tsx'
import type { Editing } from './shared.tsx'
import { TaxView } from './TaxView.tsx'
import { Valuation } from './Valuation.tsx'

const LIST = '/weitere-steuern?ansicht=erbschaft'
type Row = Out<'estate', 'case'>
type View = 'beteiligte' | 'vermoegen' | 'schulden' | 'bewertung' | 'steuer' | 'formular' | 'fristen' | 'spaeter'

export default function CasePage() {
  const client = useClient()
  const { id } = useParams<{ id: string }>()
  const { data, error } = api.estate.case.use({ clientId: client.id, id: Number(id) }, { keepPrevious: false })
  if (error) return <Empty title={error.message} action={<Button href={LIST}>Zu den Fällen</Button>} />
  if (!data) return <Spinner />
  return <Opened key={`${data.id}:${data.filedOn}`} row={data} />
}

function Opened({ row }: { row: Row }) {
  const client = useClient()
  const [, go] = useLocation()
  const staff = useMe().kind === 'staff'
  const mayWrite = useCan('steuern:write') && staff
  const mayFile = useCan('steuern:commit') && staff
  const locked = !mayWrite || row.filedOn !== null
  const [view, setView] = useParam<View>('teil', 'beteiligte')
  const [e, setE] = useState(row.input as Estate)
  const [state, setState] = useState<'saved' | 'dirty' | 'failed'>('saved')
  const [dialog, setDialog] = useState<'rename' | 'file' | null>(null)
  const live = useRef({ input: row.input as Estate, version: row.version, dirty: false, running: null as Promise<boolean> | null })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const r = useMemo(() => assessEstate(e), [e])

  const flush = useCallback(async (): Promise<boolean> => {
    clearTimeout(timer.current)
    const now = live.current
    if (now.running) await now.running
    if (!now.dirty) return true
    now.dirty = false
    now.running = api.estate.saveCase.call({ clientId: client.id, id: row.id, version: now.version, input: now.input }).then(
      (saved) => {
        now.version = saved.version
        if (!now.dirty) setState('saved')
        void queryClient.invalidateQueries({ queryKey: ['estate', 'cases'] })
        queryClient.removeQueries({ queryKey: ['estate', 'case', { clientId: client.id, id: row.id }], type: 'inactive' })
        return true
      },
      (problem: unknown) => {
        now.dirty = true
        setState('failed')
        toast(problem instanceof ApiError ? problem.message : 'Das hat nicht geklappt.', 'bad')
        return false
      },
    )
    const ok = await now.running
    now.running = null
    return ok
  }, [client.id, row.id])
  useEffect(() => () => void flush(), [flush])
  const set = (change: Partial<Estate>) => {
    if (locked) return
    live.current.input = { ...live.current.input, ...change }
    setE(live.current.input)
    live.current.dirty = true
    setState('dirty')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void flush(), 900)
  }
  const open = (path: string) => {
    const tab = window.open('', '_blank')
    void flush().then((ok) => (ok ? tab?.location.replace(fileUrl(`estate/${client.id}/${row.id}/${path}`)) : tab?.close()))
  }
  const copy = api.estate.copyCase.useMutation({ success: 'Kopiert', onSuccess: (x) => go(`/weitere-steuern/erbschaft/${x.id}`) })
  const remove = api.estate.removeCase.useMutation({ success: 'Gelöscht', onSuccess: () => go(LIST) })
  const archive = api.estate.archiveCase.useMutation({ success: 'Als PDF in den Belegen abgelegt' })
  const reopen = api.estate.reopenCase.useMutation({ success: 'Der Fall lässt sich wieder bearbeiten' })
  const drop = async () => {
    if (!(await confirm({ title: `„${row.title}“ löschen?`, text: 'Eingaben und Fristen gehen verloren. Abgelegte PDFs bleiben.', action: 'Löschen', danger: true }))) return
    live.current.dirty = false
    remove.mutate({ clientId: client.id, id: row.id })
  }
  const editing: Editing = { id: row.id, e, r, set, locked, place: row.place, open }
  const death = e.kind === 'death'
  return (
    <Page
      title={<span className="flex items-center gap-1"><Button look="quiet" size="sm" icon={ChevronLeft} aria-label="Zu den Fällen" href={LIST} />{row.title}</span>}
      hint={`${e.periodic ? 'Ersatzerbschaftsteuer' : death ? 'Erbfall' : 'Schenkung'} vom ${formatDate(e.date)}`}
      actions={
        <>
          <span className={state === 'saved' ? 'sr-only' : 'text-sm text-faint'} role="status">{state === 'saved' ? '' : state === 'dirty' ? 'Speichert' : 'Nicht gespeichert'}</span>
          <Menu trigger={(p) => <Button {...p} icon={MoreHorizontal} aria-label="Weitere Aktionen" />} items={[
            mayFile && row.filedOn === null && { label: 'Abgabe eintragen', icon: CheckCircle2, onSelect: () => setDialog('file') },
            mayWrite && { label: 'Berechnung bei den Belegen ablegen', icon: FolderDown, onSelect: () => void flush().then((ok) => ok && archive.mutate({ clientId: client.id, id: row.id, paper: 'calculation' })) },
            mayWrite && { label: 'Kopieren', icon: Copy, onSelect: () => void flush().then((ok) => ok && copy.mutate({ clientId: client.id, id: row.id })) },
            !locked && { label: 'Umbenennen', icon: PenLine, onSelect: () => setDialog('rename') },
            mayFile && row.filedOn !== null && { label: 'Wieder öffnen', icon: LockOpen, onSelect: () => reopen.mutate({ clientId: client.id, id: row.id }) },
            !locked && { label: 'Löschen', icon: Trash2, danger: true, onSelect: () => void drop() },
          ]} />
          <Button look="primary" icon={FileText} onClick={() => open('calculation.pdf')}>Berechnung</Button>
        </>
      }
    >
      {row.filedOn && <Callout tone="good" title={`Abgegeben am ${formatDate(row.filedOn)}`}>Der Fall ist geschlossen. Berechnung und Eingabehilfe liegen bei den Belegen.</Callout>}
      {r.missing.length > 0 && <Callout tone="warn" title="Es fehlt noch">{r.missing.length > 1 ? <ul className="list-disc pl-4">{r.missing.map((m) => <li key={m}>{m}</li>)}</ul> : r.missing[0]}</Callout>}
      <Stats>
        <Stat label={e.periodic ? 'Vermögen der Stiftung' : death ? 'Vermögen im Erbfall' : 'Zugewendetes Vermögen'} value={whole(r.gross)} />
        <Stat label={death ? 'Schulden, ohne Erbfallkosten' : 'Schulden und Lasten, ohne Kosten'} value={whole(r.owed)} />
        <Stat label={e.periodic ? 'Steuer' : 'Steuer aller Erwerber'} value={whole(r.tax)} />
      </Stats>
      <Tabs<View> value={view} onChange={setView} items={[
        { value: 'beteiligte', label: 'Beteiligte' }, { value: 'vermoegen', label: 'Vermögen', count: e.assets.length }, { value: 'schulden', label: 'Schulden', count: e.debts.length }, { value: 'bewertung', label: 'Bewertung', count: e.properties.length + e.farms.length },
        { value: 'steuer', label: 'Steuer' }, { value: 'formular', label: 'Eingabehilfe' }, { value: 'fristen', label: 'Fristen' }, { value: 'spaeter', label: 'Nach dem Erwerb', count: row.later.length || undefined },
      ]} />
      {view === 'beteiligte' ? <People {...editing} /> : view === 'vermoegen' ? <Assets {...editing} /> : view === 'schulden' ? <Debts {...editing} /> : view === 'bewertung' ? <Valuation {...editing} /> : view === 'steuer' ? <TaxView {...editing} /> : view === 'formular' ? <Forms {...editing} /> : view === 'spaeter' ? <Later {...editing} later={row.later} /> : <Deadlines {...editing} later={row.later} tracked={row.tracked} flush={flush} />}
      {dialog === 'rename' && <Rename title={row.title} onClose={() => setDialog(null)} onSave={async (title) => {
        if (!(await flush())) return
        const saved = await api.estate.saveCase.call({ clientId: client.id, id: row.id, version: live.current.version, title }).catch((x: Error) => (toast(x.message, 'bad'), null))
        if (!saved) return
        live.current.version = saved.version
        setDialog(null)
        void queryClient.invalidateQueries({ queryKey: ['estate'] })
      }} />}
      {dialog === 'file' && <FileDialog id={row.id} flush={flush} missing={r.missing.length} onClose={() => setDialog(null)} />}
    </Page>
  )
}

function Rename({ title, onClose, onSave }: { title: string; onClose: () => void; onSave: (title: string) => void }) {
  const [name, setName] = useState(title)
  return (
    <Dialog open size="sm" onClose={onClose} title="Umbenennen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="rename-case" disabled={!name.trim()}>Speichern</Button></>}>
      <Form id="rename-case" onSubmit={() => onSave(name)}><Field label="Name des Falls"><TextInput value={name} onChange={setName} autoFocus /></Field></Form>
    </Dialog>
  )
}

function FileDialog({ id, flush, missing, onClose }: { id: number; flush: () => Promise<boolean>; missing: number; onClose: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(today())
  const file = api.estate.fileCase.useMutation({ success: 'Fall abgeschlossen', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Abgabe eintragen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="file-case" busy={file.isPending} disabled={!date}>Abschließen</Button></>}>
      <Form id="file-case" className="grid gap-3.5" onSubmit={() => void flush().then((ok) => ok && date && file.mutate({ clientId: client.id, id, date }))}>
        <p>Der Fall wird geschlossen, die Frist erledigt. Berechnung und Eingabehilfe kommen als PDF zu den Belegen.</p>
        {missing > 0 && <Card><p className="text-warn">Es fehlen noch Angaben. Schließen Sie den Fall nur ab, wenn die Erklärung wirklich beim Finanzamt ist.</p></Card>}
        <Field label="Abgegeben am"><DateInput value={date} onChange={setDate} /></Field>
      </Form>
    </Dialog>
  )
}
