import { useMemo, useState } from 'react'
import { ListChecks, MessageSquare, Play, Plus, Repeat, Star } from 'lucide-react'
import { addDays, localDay, today, weekday } from '~/core/dates.ts'
import { taskStates } from '~/server/modules/practice/kinds.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Card, cx, Empty, Page, Progress, SearchInput, Segmented, Spacer, Spinner, Table, Tabs, Toolbar } from '../../kit/index.ts'
import { Inspections } from './Inspection.tsx'
import { Manual } from './Manual.tsx'
import { ClientName, Due, Initials, PersonFilter, useParam, usePerson } from './parts.tsx'
import { Procedures, StartDialog } from './Procedures.tsx'
import { TaskForm, TaskSheet } from './TaskSheet.tsx'

export type Task = Out<'practice', 'tasks'>[number]
type State = keyof typeof taskStates

export default function Tasks() {
  const mayWrite = useCan('kanzlei:write')
  const person = usePerson('tasks')
  const [open, setOpen] = useParam('id')
  const [tab, setTab] = useParam('ansicht')
  const [view, setView] = useState<'list' | 'board'>(() => (localStorage.getItem('practice:tasks') === 'board' ? 'board' : 'list'))
  const [search, setSearch] = useState('')
  const [procedure, setProcedure] = useState<string | null>(null)
  const [dialog, setDialog] = useState<'new' | 'start' | null>(null)
  const done = tab === 'erledigt'
  const list = api.practice.tasks.use(tab === 'handbuch' || tab === 'nachschau' ? false : { userId: person.userId, state: done ? 'done' : 'active' })
  const rows = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    return list.data?.filter((t) => words.every((w) => `${t.title} ${t.clientName ?? ''} ${t.clientNumber ?? ''}`.toLowerCase().includes(w)))
  }, [list.data, search])
  const late = rows?.filter((t) => t.due && t.due < today()).length ?? 0
  return (
    <Page title="Aufgaben" hint={tab === null && rows ? `${rows.length} offen${late ? `, ${late} überfällig` : ''}` : tab === 'handbuch' ? 'Wie die Kanzlei arbeitet: die Regeln und die Abläufe dazu' : undefined}
      actions={mayWrite && tab !== 'nachschau' && <><Button icon={Play} onClick={() => setDialog('start')}>Ablauf starten</Button>{tab !== 'handbuch' && <Button look="primary" icon={Plus} onClick={() => setDialog('new')}>Neue Aufgabe</Button>}</>}>
      <Tabs value={tab ?? 'offen'} onChange={(t) => setTab(t === 'offen' ? null : t)} items={[{ value: 'offen', label: 'Offen' }, { value: 'erledigt', label: 'Erledigt' }, { value: 'handbuch', label: 'Handbuch' }, { value: 'nachschau', label: 'Nachschau' }]} />
      {tab === 'nachschau' ? <Inspections /> : tab === 'handbuch' ? <><Manual onProcedure={setProcedure} /><Procedures open={procedure} onOpen={setProcedure} onStart={() => setDialog('start')} /></> : (
        <>
          <Toolbar>
            <SearchInput value={search} onChange={setSearch} placeholder="Aufgabe oder Mandant" />
            <PersonFilter {...person} />
            <Spacer />
            {!done && <Segmented label="Ansicht" value={view} onChange={(v) => (localStorage.setItem('practice:tasks', v), setView(v))} items={[{ value: 'list', label: 'Liste' }, { value: 'board', label: 'Tafel' }]} />}
          </Toolbar>
          {!rows ? <Spinner /> : view === 'board' && !done ? <Board rows={rows} onOpen={(id) => setOpen(String(id))} /> : (
            <Card flush>
              <Table rows={rows} rowKey={(t) => t.id} onRow={(t) => setOpen(String(t.id))} height="calc(100dvh - 250px)"
                empty={<Empty icon={ListChecks} title={done ? 'Noch nichts erledigt' : 'Keine offenen Aufgaben'} action={!done && mayWrite && <Button onClick={() => setDialog('new')}>Erste Aufgabe anlegen</Button>}>{done ? undefined : 'Für einzelne Aufgaben oder ganze Abläufe wie die Monatsbuchführung.'}</Empty>}
                columns={[
                  { key: 'title', label: 'Aufgabe', render: (t) => <><span className="flex items-center gap-2 min-w-0">{Boolean(t.important) && <Star size={14} aria-label="Wichtig" className="text-warn shrink-0" />}<span className="truncate max-w-[min(46ch,42vw)]">{t.title}</span>{t.repeat && <Repeat size={13} aria-label="Wiederkehrend" className="text-faint shrink-0" />}{t.comments > 0 && <span className="flex items-center gap-1 text-sm text-faint"><MessageSquare size={13} />{t.comments}</span>}</span><span className="md:hidden block text-sm text-muted truncate max-w-[42vw] pb-1">{t.clientName ?? 'Kanzlei'}</span></> },
                  { key: 'clientNumber', label: 'Mandant', wide: true, render: (t) => <span className="block max-w-[28ch] truncate"><ClientName name={t.clientName} number={t.clientNumber} /></span> },
                  { key: 'steps', label: 'Schritte', wide: true, width: 130, value: (t) => (t.steps ? t.stepsDone / t.steps : 0), render: (t) => <Steps task={t} /> },
                  { key: 'userName', label: 'Wer', wide: true, className: 'whitespace-nowrap' },
                  ...(done ? [{ key: 'doneAt', label: 'Erledigt', type: 'date' as const, width: 110, value: (t: Task) => localDay(t.doneAt) }] : [
                    { key: 'due', label: 'Bis', width: 110, value: (t: Task) => t.due ?? '9999', render: (t: Task) => <Due date={t.due} /> },
                    { key: 'status', label: 'Stand', width: 100, wide: true, render: (t: Task) => (t.status === 'open' ? null : <Badge tone={t.status === 'waiting' ? 'warn' : 'accent'}>{taskStates[t.status]}</Badge>) },
                  ]),
                ]} />
            </Card>
          )}
        </>
      )}
      {open && <TaskSheet id={Number(open)} onClose={() => setOpen(null)} />}
      {dialog === 'new' && <TaskForm onClose={() => setDialog(null)} onSaved={(id) => (setDialog(null), setOpen(String(id)))} />}
      {dialog === 'start' && <StartDialog onClose={() => setDialog(null)} onStarted={(id) => (setDialog(null), setTab(null), id && setOpen(String(id)))} />}
    </Page>
  )
}

const Steps = ({ task: t }: { task: Task }) =>
  t.steps === 0 ? null : <span className="flex items-center gap-2"><span className="w-14"><Progress value={t.stepsDone / t.steps} tone={t.stepsDone === t.steps ? 'good' : 'accent'} /></span><span className="text-sm text-muted">{t.stepsDone}/{t.steps}</span></span>

function Board({ rows, onOpen }: { rows: Task[]; onOpen: (id: number) => void }) {
  const mayWrite = useCan('kanzlei:write')
  const move = api.practice.moveTask.useMutation()
  const recent = api.practice.tasks.use({ state: 'done' })
  const [over, setOver] = useState<State | null>(null)
  const monday = addDays(today(), 1 - weekday(today()))
  const lanes: [State, Task[]][] = [['open', rows.filter((t) => t.status === 'open')], ['doing', rows.filter((t) => t.status === 'doing')], ['waiting', rows.filter((t) => t.status === 'waiting')], ['done', (recent.data ?? []).filter((t) => (t.doneAt ?? '') >= monday)]]
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4 items-start">
      {lanes.map(([state, list]) => (
        <section key={state} aria-label={taskStates[state]} className={cx('rounded-lg bg-sunken p-2 min-w-0 min-h-32', over === state && 'outline-2 outline-accent')}
          onDragOver={(e) => (e.preventDefault(), setOver(state))} onDragLeave={() => setOver(null)}
          onDrop={(e) => (setOver(null), move.mutate({ id: Number(e.dataTransfer.getData('text/plain')), status: state }))}>
          <h2 className="px-1.5 py-1 text-sm font-medium text-muted">{state === 'done' ? 'Erledigt diese Woche' : taskStates[state]} <span className="text-faint font-normal">{list.length}</span></h2>
          <div className="grid grid-cols-1 gap-1.5">
            {list.map((t) => (
              <button key={t.id} type="button" draggable={mayWrite} onDragStart={(e) => e.dataTransfer.setData('text/plain', String(t.id))} onClick={() => onOpen(t.id)} className="w-full text-left bg-surface border border-line rounded-md px-3 py-2 hover:border-line-strong">
                <span className="flex items-start gap-1.5">{Boolean(t.important) && <Star size={14} aria-label="Wichtig" className="text-warn shrink-0 mt-0.5" />}<span className="line-clamp-2">{t.title}</span></span>
                <span className="block text-sm text-muted truncate">{t.clientName ?? 'Kanzlei'}</span>
                <span className="flex items-center justify-between gap-2 mt-1.5 text-sm"><Due date={t.due} done={state === 'done'} /><Steps task={t} /><Initials name={t.userName} /></span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
