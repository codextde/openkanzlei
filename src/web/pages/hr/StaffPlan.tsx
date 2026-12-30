import { useState } from 'react'
import { Network, Plus, Settings2 } from 'lucide-react'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { formatWhole } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, Card, cx, Dialog, downloadCsv, Empty, Field, Form, Money, NumberInput, Output, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../kit/index.ts'
import { plural } from './parts.tsx'
import { PositionDialog } from './PositionDialog.tsx'

export type Plan = Out<'hr', 'staffPlan'>
export type Position = Plan['positions'][number]
const number = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })
const sum = <T,>(rows: T[], f: (r: T) => number) => Math.round(rows.reduce((n, r) => n + f(r), 0) * 100) / 100

/** Planned positions beside the people and what payroll says they cost. */
export function StaffPlan({ year }: { year: number }) {
  const client = useClient()
  const write = useCan('lohn:write')
  const { data } = api.hr.staffPlan.use({ clientId: client.id, year })
  const [editing, setEditing] = useState<Position | 'new' | null>(null)
  const [week, setWeek] = useState(false)
  const start = api.hr.startStaffPlan.useMutation({ success: (n) => `${plural(n, 'Stelle', 'Stellen')} angelegt` })
  if (!data) return <Spinner />
  const { positions, others } = data
  const open = sum(positions, (p) => Math.max(0, p.fte - p.now))
  const [planned, forecast] = [sum(positions, (p) => p.planned), sum(positions, (p) => p.forecast) + sum(others, (p) => p.forecast)]
  const upTo = data.last ? `Ist bis ${formatMonth(data.last)}` : 'Ist'
  if (!positions.length) {
    return <Card><Empty icon={Network} title="Noch kein Stellenplan" action={write && <><Button look="primary" busy={start.isPending} onClick={() => start.mutate({ clientId: client.id })}>Aus den Mitarbeitern anlegen</Button><Button onClick={() => setEditing('new')}>Stelle anlegen</Button></>}>Der Stellenplan zeigt, wie viele Stellen Sie vorsehen, wie viele besetzt sind und was sie kosten. Der Anfang geht von selbst: je Tätigkeit eine Stelle mit den heutigen Stunden und Gehältern.</Empty>{editing && <PositionDialog position={null} data={data} onClose={() => setEditing(null)} />}</Card>
  }
  const csv = () => downloadCsv(`Stellenplan ${client.name} ${year}`, ['Stelle', 'Abteilung', 'Soll', 'Ist', 'Plan', upTo, 'Hochrechnung', 'Mitarbeiter'], positions.map((p) => [p.title, p.department ?? '', number(p.fte), number(p.now), (p.planned / 100).toFixed(2).replace('.', ','), (p.actual / 100).toFixed(2).replace('.', ','), (p.forecast / 100).toFixed(2).replace('.', ','), p.people.map((x) => x.name).join(', ')]))
  return (
    <>
      <Stats>
        <Stat label="Stellen geplant" value={number(sum(positions, (p) => p.fte))} delta={`in Vollzeit mit ${number(data.fullWeek)} Stunden`} />
        <Stat label="Davon offen" value={number(open)} tone={open ? 'warn' : 'plain'} />
        <Stat label={`Plankosten ${year}`} value={`${formatWhole(planned)} €`} />
        <Stat label="Hochrechnung" value={`${formatWhole(forecast)} €`} tone={forecast > planned ? 'warn' : 'good'} delta={forecast === planned ? 'wie geplant' : `${formatWhole(Math.abs(forecast - planned))} € ${forecast > planned ? 'über' : 'unter'} dem Plan`} />
      </Stats>
      {others.length > 0 && <Callout tone="warn" title={`${plural(others.length, 'Mitarbeiter hat', 'Mitarbeiter haben')} keine Stelle im Plan`} actions={write && <Button size="sm" busy={start.isPending} onClick={() => start.mutate({ clientId: client.id })}>Stellen anlegen</Button>}>{others.map((p) => p.name).join(', ')}. Ihre Kosten stehen nur in der Hochrechnung.</Callout>}
      <Toolbar><Spacer /><Output files={[{ label: 'CSV', onSelect: csv }]} />{write && <><Button icon={Settings2} onClick={() => setWeek(true)}>Vollzeit</Button><Button look="primary" icon={Plus} onClick={() => setEditing('new')}>Stelle anlegen</Button></>}</Toolbar>
      <Card flush>
        <Table<Position> rows={positions} rowKey={(p) => p.id} onRow={write ? setEditing : undefined}
          columns={[
            { key: 'title', label: 'Stelle', render: (p) => <><span className="block">{p.title}</span><span className="block text-sm text-muted">{p.people.map((x) => `${x.name}${x.end ? ` bis ${formatDate(x.end)}` : ''}`).join(', ') || 'nicht besetzt'}</span></>, className: 'whitespace-normal!' }, { key: 'department', label: 'Abteilung', wide: true },
            { key: 'fte', label: 'Soll', type: 'number', total: number(sum(positions, (p) => p.fte)), render: (p) => number(p.fte) }, { key: 'now', label: 'Ist', type: 'number', total: number(sum(positions, (p) => p.now)), render: (p) => <span className={cx(p.now < p.fte - 0.05 && 'text-warn font-semibold')}>{number(p.now)}</span> },
            { key: 'planned', label: `Plan ${year}`, type: 'money', wide: true, total: true }, { key: 'actual', label: upTo, type: 'money', wide: true, total: true }, { key: 'forecast', label: 'Hochrechnung', type: 'money', wide: true, total: true },
            { key: 'gap', label: 'Abweichung', type: 'money', wide: true, value: (p) => p.forecast - p.planned, total: true, render: (p) => <Money cents={p.forecast - p.planned} className={p.forecast > p.planned ? 'text-bad' : 'text-muted'} /> },
          ]} />
      </Card>
      <p className="text-sm text-muted">Kosten sind Bruttolohn und Anteile des Arbeitgebers aus der Lohnabrechnung. Die offenen Monate sind mit dem heutigen Gehalt hochgerechnet, ohne Einmalzahlungen, die noch kommen.</p>
      {editing && <PositionDialog position={editing === 'new' ? null : editing} data={data} onClose={() => setEditing(null)} />}
      {week && <FullWeek hours={data.fullWeek} onClose={() => setWeek(false)} />}
    </>
  )
}

function FullWeek({ hours: initial, onClose }: { hours: number; onClose: () => void }) {
  const client = useClient()
  const [hours, setHours] = useState<number | null>(initial)
  const save = api.hr.saveFullWeek.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open size="sm" title="Vollzeit" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="week" disabled={!hours} busy={save.isPending}>Speichern</Button></>}>
      <Form id="week" onSubmit={() => hours && save.mutate({ clientId: client.id, hours })}><Field label="Stunden in der Woche" hint="Daraus werden aus Teilzeitkräften Anteile einer Stelle."><NumberInput autoFocus digits={1} value={hours} onChange={setHours} /></Field></Form>
    </Dialog>
  )
}
