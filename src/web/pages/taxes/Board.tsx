import { useState } from 'react'
import { ListChecks } from 'lucide-react'
import { Link, useLocation } from 'wouter'
import { formatDate, today, year } from '~/core/dates.ts'
import { returnKinds, type ReturnStatus, returnStates } from '~/server/modules/taxes/states.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Button, Card, cx, Dialog, Empty, Field, Form, Money, Page, SearchInput, Select, Table, Toolbar } from '../../kit/index.ts'
import { StatusBadge, useParam } from './shared.tsx'

type Line = Out<'taxes', 'board'>['rows'][number]
type State = ReturnStatus | 'none'
const order: State[] = ['none', ...(Object.keys(returnStates) as ReturnStatus[])]
const stateOf = (r: Line): State => r.status ?? 'none'
const key = (r: Line) => `${r.clientId}:${r.kind}:${r.id ?? 0}`

/** All returns of a year over all clients: who waits for what. */
export default function Board() {
  const me = useMe()
  const mayWrite = useCan('steuern:write')
  const [, navigate] = useLocation()
  const now = year(today())
  const [inYear, setYear] = useParam<string>('jahr', String(now - 1))
  const [state, setState] = useParam<State | 'all'>('stand', 'all')
  const [person, setPerson] = useParam<string>('person', 'all')
  const [kind, setKind] = useParam<string>('art', 'all')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(new Set<string | number>())
  const [assigning, setAssigning] = useState(false)
  const { data } = api.taxes.board.use({ year: Number(inYear) })
  const start = api.taxes.startReturns.useMutation({ success: (o) => `${o.count} Erklärungen angelegt`, onSuccess: () => setSelected(new Set()) })
  const matches = (data?.rows ?? []).filter((r) => (person === 'all' || (person === 'none' ? !r.userId : r.userId === (person === 'me' ? me.id : Number(person)))) && (kind === 'all' || r.kind === kind) && `${r.clientNumber} ${r.clientName}`.toLowerCase().includes(search.toLowerCase()))
  const count = (s: State) => matches.filter((r) => stateOf(r) === s).length
  const rows = data && matches.filter((r) => state === 'all' || stateOf(r) === state)
  const chosen = (rows ?? []).filter((r) => selected.has(key(r)))
  const fresh = chosen.filter((r) => r.id === null)
  const started = chosen.filter((r) => r.id !== null)
  const choose = (s: State | 'all') => (setState(s), setSelected(new Set()))
  return (
    <Page title="Steuererklärungen" hint={rows && `${matches.filter((r) => r.status === 'filed' || r.status === 'assessed').length} von ${matches.length} abgegeben`}
      actions={mayWrite && chosen.length > 0 && (
        <>
          {started.length > 0 && <Button onClick={() => setAssigning(true)}>{started.length} zuweisen</Button>}
          {fresh.length > 0 && <Button look="primary" busy={start.isPending} onClick={() => start.mutate({ year: Number(inYear), items: fresh.map((r) => ({ clientId: r.clientId, kind: r.kind })) })}>{fresh.length} anlegen</Button>}
        </>
      )}>
      <div className="grid gap-2 grid-cols-3 sm:grid-cols-[repeat(auto-fit,minmax(104px,1fr))]" role="group" aria-label="Stand">
        {order.map((s) => (
          <button key={s} type="button" aria-pressed={state === s} onClick={() => choose(state === s ? 'all' : s)} className={cx('flex flex-col text-left rounded-lg border px-3 py-2 min-w-0', state === s ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:border-line-strong')}>
            <span className={cx('block text-lg font-semibold', count(s) === 0 && 'text-faint')}>{count(s)}</span>
            <span className="block text-sm text-muted leading-tight">{s === 'none' ? 'Nicht angelegt' : returnStates[s]}</span>
          </button>
        ))}
      </div>
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Mandant" />
        <Select aria-label="Jahr" className="w-24!" value={inYear} onChange={(y) => (setYear(y), setSelected(new Set()))} options={[now, now - 1, now - 2, now - 3].map((y) => ({ value: String(y), label: String(y) }))} />
        <Select aria-label="Steuer" className="w-52!" value={kind} onChange={setKind} options={[{ value: 'all', label: 'Alle Erklärungen' }, ...Object.entries(returnKinds).map(([value, label]) => ({ value, label }))]} />
        <Select aria-label="Zuständig" className="w-44!" value={person} onChange={setPerson} options={[{ value: 'all', label: 'Alle Personen' }, { value: 'me', label: 'Nur meine' }, { value: 'none', label: 'Ohne Zuständigen' }, ...(data?.staff ?? []).filter((s) => s.id !== me.id).map((s) => ({ value: String(s.id), label: s.name }))]} />
      </Toolbar>
      <Card flush>
        <Table rows={rows} rowKey={key} height="calc(100dvh - 330px)" selection={mayWrite ? { selected, onChange: setSelected } : undefined} onRow={(r) => (r.id ? navigate(`/m/${r.clientId}/steuern/${r.id}`) : navigate(`/m/${r.clientId}/steuern`))}
          empty={<Empty icon={ListChecks} title="Keine Erklärung mit dieser Auswahl" />}
          columns={[
            { key: 'clientNumber', label: 'Nr.', width: 64, wide: true, className: 'text-muted' },
            { key: 'clientName', label: 'Mandant', className: 'font-medium max-w-48 truncate' },
            { key: 'name', label: 'Erklärung', value: (r) => r.name, className: 'whitespace-nowrap', render: (r) => (r.kind === 'other' ? r.name : r.kind === 'fest' ? 'Feststellung' : returnKinds[r.kind]) },
            { key: 'status', label: 'Stand', value: (r) => order.indexOf(stateOf(r)), render: (r) => <span className="whitespace-nowrap"><StatusBadge status={r.status} approval={r.approval} />{r.waiting > 0 && <span className="ml-2 text-sm text-muted">{r.waiting} offen</span>}</span> },
            { key: 'due', label: 'Abgabe bis', type: 'date', wide: true, render: (r) => r.due && <span className={cx(r.status !== 'filed' && r.status !== 'assessed' ? r.due < today() && 'text-bad font-medium' : 'text-faint')}>{formatDate(r.due)}</span> },
            { key: 'userName', label: 'Zuständig', wide: true, className: 'max-w-32 truncate' },
            { key: 'payable', label: 'Nachzahlung', type: 'money', wide: true, render: (r) => r.payable !== null && <Money cents={r.payable} className={r.payable < 0 ? 'text-good' : undefined} /> },
            { key: 'objection', label: 'Einspruch bis', wide: true, value: (r) => r.assessment?.objectionEnd, render: (r) => r.assessment && (r.assessment.status === 'open' ? <Link className="text-accent whitespace-nowrap" href={`/m/${r.clientId}/bescheide/${r.assessment.id}`}>{formatDate(r.assessment.objectionEnd)}</Link> : <Link className="text-muted" href={`/m/${r.clientId}/bescheide/${r.assessment.id}`}>geprüft</Link>) },
          ]} />
      </Card>
      {assigning && <AssignDialog ids={started.map((r) => r.id!)} staff={data?.staff ?? []} onClose={() => (setAssigning(false), setSelected(new Set()))} />}
    </Page>
  )
}

function AssignDialog({ ids, staff, onClose }: { ids: number[]; staff: { id: number; name: string }[]; onClose: () => void }) {
  const [userId, setUserId] = useState<number | null>(null)
  const save = api.taxes.assignReturns.useMutation({ success: 'Zugewiesen', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title={`${ids.length} ${ids.length === 1 ? 'Erklärung' : 'Erklärungen'} zuweisen`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="assignMany" busy={save.isPending}>Zuweisen</Button></>}>
      <Form id="assignMany" onSubmit={() => save.mutate({ ids, userId: userId || null })}>
        <Field label="Zuständig"><Select value={userId} onChange={setUserId} empty="Niemand" options={staff.map((s) => ({ value: s.id, label: s.name }))} /></Field>
      </Form>
    </Dialog>
  )
}
