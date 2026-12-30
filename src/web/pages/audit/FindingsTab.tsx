import { useMemo, useState } from 'react'
import { Check, CircleAlert, RotateCcw } from 'lucide-react'
import { type CheckKey, checkNames } from '~/core/audit/checks.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Dialog, Empty, Field, Form, SearchInput, Segmented, Sheet, Spacer, Table, TextArea, Toolbar } from '../../kit/index.ts'
import { count, Lines, TwoLines, Weight } from './shared.tsx'

type Data = Out<'audit', 'analysis'>
type Finding = Data['findings'][number]
type Filter = 'open' | 'clear' | 'error' | 'all'
const status = { open: ['plain', 'Offen'], clear: ['good', 'Geklärt'], error: ['bad', 'Fehler'] } as const
const State = ({ f }: { f: Finding }) => (f.gone ? <Badge tone="good">Korrigiert</Badge> : <Badge tone={status[f.status][0]}>{status[f.status][1]}</Badge>)

/** `source`: the findings belong to data of another program, not to our books. */
export function FindingsTab({ data, source = false }: { data: Data; source?: boolean }) {
  const mayWrite = useCan('beratung:write')
  const [filter, setFilter] = useState<Filter>('open')
  const [search, setSearch] = useState('')
  const [current, setCurrent] = useState<number | null>(null)
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const [clearing, setClearing] = useState(false)
  const { findings, run } = data
  const of = (f: Filter) => findings.filter((x) => f === 'all' || (x.status === f && (f !== 'open' || !x.gone)))
  const rows = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    return of(filter).filter((f) => words.every((w) => `${f.title} ${f.reason} ${checkNames[f.kind]} ${f.note ?? ''}`.toLowerCase().includes(w)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findings, filter, search])
  const [limit, setLimit] = useState(100)
  const quiet = run!.checks.filter((c) => c.found === 0)
  const shown = findings.find((f) => f.id === current)
  /** After a decision the next open one comes up by itself. */
  const next = () => setCurrent(rows[rows.findIndex((r) => r.id === current) + 1]?.id ?? null)
  return (
    <>
      <Toolbar>
        <Segmented label="Status" value={filter} onChange={(f) => (setFilter(f), setSelected(new Set()))} items={(['open', 'error', 'clear', 'all'] as const).map((f) => ({ value: f, label: `${{ open: 'Offen', error: 'Fehler', clear: 'Geklärt', all: 'Alle' }[f]} ${of(f).length}` }))} />
        <SearchInput value={search} onChange={setSearch} />
        <Spacer />
        {selected.size > 0 && <Button icon={Check} onClick={() => setClearing(true)}>{count(selected.size, 'Auffälligkeit', 'Auffälligkeiten')} klären</Button>}
      </Toolbar>
      <Card flush>
        <Table rows={rows.slice(0, limit)} all={async () => rows} rowKey={(f) => f.id} onRow={(f) => setCurrent(f.id)} current={current} selection={mayWrite ? { selected, onChange: setSelected } : undefined}
          empty={<Empty icon={Check} title={filter === 'open' && !search ? 'Nichts mehr offen' : 'Nichts gefunden'}>{filter === 'open' && !search ? 'Alle Auffälligkeiten haben einen Vermerk.' : 'Mit diesem Filter gibt es keine Auffälligkeit.'}</Empty>}
          columns={[
            { key: 'severity', label: 'Gewicht', width: 88, value: (f) => ['high', 'medium', 'low'].indexOf(f.severity), render: (f) => <Weight value={f.severity} /> },
            { key: 'title', label: 'Befund', render: (f) => <TwoLines top={<span className="font-medium">{f.title}</span>}>{f.note ? `Vermerk: ${f.note}` : f.reason}</TwoLines> },
            { key: 'kind', label: 'Prüfung', width: 210, wide: true, value: (f) => checkNames[f.kind] },
            { key: 'amount', label: 'Betrag', type: 'money', width: 120, wide: true, value: (f) => f.amount || null },
            ...(filter === 'open' ? [] : [{ key: 'status', label: 'Status', width: 100, render: (f: Finding) => <State f={f} /> }]),
          ]} />
      </Card>
      {rows.length > limit && <div className="flex items-center justify-center gap-3"><span className="text-muted">{limit} von {rows.length.toLocaleString('de-DE')}, die wichtigsten zuerst</span><Button onClick={() => setLimit(limit + 200)}>Weitere zeigen</Button></div>}
      {quiet.length > 0 && (
        <Card title="Geprüft, ohne Befund">
          <ul className="grid gap-x-8 gap-y-1 sm:grid-cols-2 xl:grid-cols-3">
            {quiet.map((c) => <li key={c.key} className="flex justify-between gap-3 min-w-0"><span className="truncate">{checkNames[c.key as CheckKey]}</span><span className="text-muted whitespace-nowrap">{c.looked.toLocaleString('de-DE')} {c.unit}</span></li>)}
          </ul>
        </Card>
      )}
      <p className="text-sm text-muted">Eine Auffälligkeit ist eine Frage an die Buchführung, kein Nachweis eines Fehlers.{!data.payroll && ' Der Vergleich mit den Bankverbindungen des Personals fehlt, weil dafür das Recht auf die Lohndaten nötig ist.'}</p>
      {shown && <FindingSheet key={shown.id} source={source} finding={shown} onClose={() => setCurrent(null)} onDone={next} />}
      {clearing && <ClearDialog source={source} ids={[...selected] as number[]} onClose={() => (setClearing(false), setSelected(new Set()))} />}
    </>
  )
}

function FindingSheet({ finding: f, source, onClose, onDone }: { finding: Finding; source: boolean; onClose: () => void; onDone: () => void }) {
  const client = useClient()
  const mayWrite = useCan('beratung:write')
  const lines = api.audit.findingLines.use(f.entries > 0 && { clientId: client.id, id: f.id, source }, { keepPrevious: false })
  const [note, setNote] = useState(f.note ?? '')
  const [error, setError] = useState<string>()
  const decide = api.audit.decide.useMutation({ onSuccess: onDone, onError: (e) => (setError(e.message), true) })
  const set = (status: Finding['status']) => decide.mutate({ clientId: client.id, ids: [f.id], status, note, source })
  return (
    <Sheet open onClose={onClose} size="lg" title={f.title} hint={checkNames[f.kind]}
      footer={mayWrite && (f.status === 'open' ? (
        <><Button icon={CircleAlert} disabled={decide.isPending} onClick={() => set('error')}>Fehler</Button><Button look="primary" icon={Check} type="submit" form="finding" busy={decide.isPending}>Geklärt</Button></>
      ) : <><Button icon={RotateCcw} disabled={decide.isPending} onClick={() => set('open')}>Wieder öffnen</Button>{note.trim() !== (f.note ?? '') && <Button look="primary" onClick={() => set(f.status)}>Vermerk speichern</Button>}</>)}>
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center gap-2"><Weight value={f.severity} /><State f={f} />{f.amount > 0 && <span className="text-muted">{formatEuro(f.amount)}</span>}</div>
        <p>{f.reason}</p>
        {f.gone && <Callout tone="good">Bei der letzten Auswertung war dieser Befund nicht mehr da. Der Vermerk bleibt als Nachweis.</Callout>}
        {mayWrite ? (
          <Form id="finding" onSubmit={() => set('clear')}>
            <Field label="Vermerk" error={error} hint={f.by ? `Zuletzt von ${f.by}` : 'Warum ist die Buchung in Ordnung, oder was ist zu tun?'}><TextArea rows={3} autoFocus={f.status === 'open'} value={note} onChange={setNote} onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && (e.preventDefault(), set('clear'))} /></Field>
          </Form>
        ) : f.note && <p className="text-muted">Vermerk: {f.note}</p>}
        {f.entries > 0 && <div className="-mx-5 border-t border-line"><Lines rows={lines.data} height={520} foreign={source} /></div>}
      </div>
    </Sheet>
  )
}

function ClearDialog({ ids, source, onClose }: { ids: number[]; source: boolean; onClose: () => void }) {
  const client = useClient()
  const [note, setNote] = useState('')
  const decide = api.audit.decide.useMutation({ success: (n) => `${count(n, 'Auffälligkeit', 'Auffälligkeiten')} geklärt`, onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} size="sm" title={`${count(ids.length, 'Auffälligkeit', 'Auffälligkeiten')} klären`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="clear" disabled={!note.trim()} busy={decide.isPending}>Geklärt</Button></>}>
      <Form id="clear" onSubmit={() => note.trim() && decide.mutate({ clientId: client.id, ids, status: 'clear', note, source })}><Field label="Gemeinsamer Vermerk"><TextArea rows={3} autoFocus value={note} onChange={setNote} /></Field></Form>
    </Dialog>
  )
}
