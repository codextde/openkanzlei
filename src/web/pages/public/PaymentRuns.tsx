import { Download, Landmark, Plus } from 'lucide-react'
import { useState } from 'react'
import { addDays, formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Empty, Field, Fields, Segmented, Sheet, Spacer, Table, Toolbar } from '../../kit/index.ts'
import { CashOnly, FormDialog, hasRole, LiquidInput, Reference, type TownScope } from './shared.tsx'

type Due = Out<'public', 'dueItems'>[number]
type Run = Out<'public', 'paymentRuns'>[number]
export function PaymentRuns(scope: TownScope) {
  const { clientId, day, info } = scope
  const [direction, setDirection] = useState<'in' | 'out'>('out')
  const { data: due } = api.public.dueItems.use({ clientId, direction, until: addDays(day, 14) })
  const { data: runs } = api.public.paymentRuns.use({ clientId })
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const [form, setForm] = useState<{ date: string | null; account: string } | null>(null)
  const [shown, setShown] = useState<number | null>(null)
  const may = useCan('bank:write') && hasRole(info, 'cash')
  const prepare = api.public.prepareRun.useMutation({ success: 'Lauf vorbereitet', onSuccess: (r) => { setForm(null); setSelected(new Set()); setShown(r.id) } })
  const total = (due ?? []).filter((d) => selected.has(d.id)).reduce((n, d) => n + Math.abs(d.open), 0)
  const run = runs?.find((r) => r.id === shown)
  return (
    <>
      <CashOnly info={info} />
      <Toolbar>
        <Segmented value={direction} onChange={(d) => { setDirection(d); setSelected(new Set()) }} label="Richtung" items={[{ value: 'out', label: 'Überweisungen' }, { value: 'in', label: 'Lastschriften' }]} />
        <Spacer />
        {may && <Button look="primary" icon={Plus} disabled={!selected.size} onClick={() => setForm({ date: day, account: info.liquid[0]?.nr ?? '' })}>{selected.size ? `Lauf über ${formatEuro(total)}` : 'Lauf vorbereiten'}</Button>}
      </Toolbar>
      <Card title={`Fällig bis ${formatDate(addDays(day, 14))}`} flush>
        <Table<Due>
          rows={due} rowKey={(d) => d.id} height={440} selection={may ? { selected, onChange: setSelected, disabled: (d) => Boolean(d.problem) } : undefined}
          columns={[{ key: 'name', label: 'Person', render: (d) => <span className="block py-1">{d.name}<span className="block text-sm text-muted">{d.text}</span></span> }, { key: 'reference', label: 'Kassenzeichen', wide: true, render: (d) => <Reference nr={d.reference} /> }, { key: 'due', label: 'Fällig', type: 'date' }, { key: 'iban', label: 'IBAN', wide: true, render: (d) => (d.problem ? <Badge tone="warn">{d.problem}</Badge> : <span className={d.iban ? 'tabular-nums' : 'text-muted'}>{d.iban ?? 'laut Lohnabrechnung'}</span>) }, { key: 'open', label: 'Betrag', type: 'money', value: (d) => Math.abs(d.open), render: (d) => formatEuro(Math.abs(d.open)) }]}
          empty={<Empty icon={Landmark} title="Nichts fällig">{direction === 'out' ? 'Hier stehen angeordnete Auszahlungen und Guthaben aus Bescheiden.' : 'Hier stehen fällige Forderungen von Personen mit Lastschriftmandat.'}</Empty>}
        />
      </Card>
      {runs && runs.length > 0 && (
        <Card title="Läufe" flush>
          <Table<Run> rows={runs} rowKey={(r) => r.id} onRow={(r) => setShown(r.id)} height={360} columns={[{ key: 'id', label: 'Lauf', width: 70 }, { key: 'direction', label: 'Art', value: (r) => (r.direction === 'in' ? 'Lastschriften' : 'Überweisungen') }, { key: 'date', label: 'Ausführung', type: 'date' }, { key: 'count', label: 'Zahlungen', type: 'number', wide: true }, { key: 'total', label: 'Summe', type: 'money' }, { key: 'status', label: 'Stand', render: (r) => <RunState run={r} /> }]} />
        </Card>
      )}
      {form && (
        <FormDialog size="sm" title={direction === 'in' ? 'Lastschriften vorbereiten' : 'Überweisungen vorbereiten'} hint={`${selected.size} Zahlungen, ${formatEuro(total)}`} action="Vorbereiten" busy={prepare.isPending} disabled={!form.date} onClose={() => setForm(null)} onSubmit={() => prepare.mutate({ clientId, direction, date: form.date!, account: form.account, itemIds: [...selected].map(Number) })}>
          <Fields>
            <Field label="Ausführung am"><DateInput value={form.date} onChange={(date) => setForm({ ...form, date })} /></Field>
            <Field label="Bankkonto"><LiquidInput info={info} value={form.account} onChange={(account) => setForm({ ...form, account })} /></Field>
          </Fields>
        </FormDialog>
      )}
      {run && <RunSheet clientId={clientId} run={run} may={may} onClose={() => setShown(null)} />}
    </>
  )
}
const RunState = ({ run }: { run: Run }) => (run.status === 'draft' ? <Badge tone="warn">Wartet auf Freigabe</Badge> : run.confirmedOn ? <Badge tone="good">Ausgeführt {formatDate(run.confirmedOn)}</Badge> : <Badge tone="accent">Freigegeben</Badge>)

function RunSheet({ clientId, run, may, onClose }: { clientId: number; run: Run; may: boolean; onClose: () => void }) {
  const me = useMe()
  const { data } = api.public.paymentRun.use({ clientId, id: run.id })
  const release = api.public.releaseRun.useMutation({ success: 'Freigegeben und gebucht' })
  const remove = api.public.removeRun.useMutation({ success: 'Lauf gelöscht', onSuccess: onClose })
  const mine = run.createdBy === me.id
  return (
    <Sheet
      open size="lg" title={`${run.direction === 'in' ? 'Lastschriften' : 'Überweisungen'}, Lauf ${run.id}`} hint={`${formatDate(run.date)}, ${formatEuro(run.total)}, vorbereitet von ${run.createdName}${run.releasedName ? `, freigegeben von ${run.releasedName}` : ''}`} onClose={onClose}
      footer={run.status === 'released' ? <Button look="primary" icon={Download} href={`/api/public/${clientId}/paymentrun/${run.id}`}>SEPA-Datei laden</Button> : may && <><Button look="danger" onClick={() => remove.mutate({ clientId, id: run.id })}>Löschen</Button><Button look="primary" disabled={mine} busy={release.isPending} onClick={() => release.mutate({ clientId, id: run.id })}>Freigeben</Button></>}
    >
      {run.status === 'draft' && (mine || !may) && <Callout>Freigeben muss eine zweite Person der Kasse. Danach gibt es die Datei für das Bankprogramm.</Callout>}
      <Table rows={data} rowKey={(l) => l.id} columns={[{ key: 'name', label: 'Person' }, { key: 'text', label: 'Zweck', wide: true }, { key: 'reference', label: 'Kassenzeichen', wide: true, render: (l) => <Reference nr={l.reference} /> }, { key: 'amount', label: 'Betrag', type: 'money', total: true }]} />
    </Sheet>
  )
}
