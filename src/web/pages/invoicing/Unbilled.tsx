import { useState } from 'react'
import { FileText, ReceiptText } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { formatMinutes } from '~/core/practice/schedule.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, DateInput, Dialog, Empty, Field, Segmented, Spacer, Switch, Table, toast, Toolbar } from '../../kit/index.ts'
import { dueText } from './ProjectPlan.tsx'

type Group = 'activity' | 'worker' | 'single'
const groups: Record<Group, string> = { activity: 'je Leistung eine Position', worker: 'je Person und Leistung eine Position', single: 'jede Zeit einzeln, mit Tag, Person und Text' }

/** Everything not billed yet, up to a day; the chosen projects become drafts. */
export function Unbilled() {
  const client = useClient()
  const mayWrite = useCan('auftrag:write')
  const [until, setUntil] = useState(today())
  const [selected, setSelected] = useState(new Set<string | number>())
  const [billing, setBilling] = useState<number[] | null>(null)
  const { data } = api.invoicing.unbilled.use({ clientId: client.id, until })
  const chosen = data?.filter((p) => selected.has(p.id)) ?? []
  const due = api.invoicing.dueInstalments.use({ clientId: client.id, until }).data
  const [, navigate] = useLocation()
  const bill = api.invoicing.billInstalment.useMutation({ onSuccess: ({ id }) => navigate(`/rechnungen/${id}`) })
  return (
    <>
      <Toolbar>
        <span className="text-muted">Offen bis</span><div className="w-32"><DateInput aria-label="Offen bis" value={until} onChange={(v) => v && setUntil(v)} /></div>
        <Spacer />
        {mayWrite && Boolean(data?.length) && <Button look="primary" icon={ReceiptText} disabled={!chosen.length} onClick={() => setBilling(chosen.map((p) => p.id))}>{chosen.length ? `Rechnung über ${formatEuro(sum(chosen.map((p) => p.value + p.expenses)))}` : 'Rechnung schreiben'}</Button>}
      </Toolbar>
      {Boolean(due?.length) && <Card title="Fällige Raten" flush>
        <Table rows={due} rowKey={(r) => r.id} columns={[
          { key: 'customer', label: 'Kunde', render: (r) => <>{r.customer}<span className="block md:hidden text-sm text-muted">{r.project}: {r.name}</span></> }, { key: 'project', label: 'Projekt', wide: true }, { key: 'name', label: 'Rate', wide: true },
          { key: 'due', label: 'Fällig', width: 190, wide: true, value: (r) => r.reachedAt ?? r.due, render: dueText }, { key: 'value', label: 'Betrag', type: 'money', width: 120 },
          ...(mayWrite ? [{ key: 'bill', label: '', width: 170, sortable: false, render: (r: { id: number }) => <Button size="sm" icon={ReceiptText} disabled={bill.isPending} onClick={() => bill.mutate({ clientId: client.id, id: r.id })}>Rechnung schreiben</Button> }] : []),
        ]} />
      </Card>}
      <Card flush title={due?.length ? 'Nach Aufwand' : undefined}>
        <Table rows={data} rowKey={(p) => p.id} selection={mayWrite ? { selected, onChange: setSelected } : undefined} onRow={mayWrite ? (p) => setBilling([p.id]) : undefined}
          empty={<Empty icon={FileText} title={`Bis zum ${formatDate(until)} ist alles abgerechnet`}>Neue Zeiten und Auslagen erscheinen hier, bis sie auf einer Rechnung stehen.</Empty>} columns={[
            { key: 'customer', label: 'Kunde', render: (p) => <>{p.customer}<span className="block md:hidden text-sm text-muted">{p.name}</span></> },
            { key: 'name', label: 'Projekt', wide: true, render: (p) => <>{p.name}{p.unpriced > 0 && <span className="ml-2"><Badge tone="warn">Stundensatz fehlt</Badge></span>}</> },
            { key: 'first', label: 'Zeitraum', width: 215, wide: true, render: (p) => (p.first === p.last ? formatDate(p.first) : `${formatDate(p.first)} – ${formatDate(p.last)}`) },
            { key: 'minutes', label: 'Stunden', type: 'number', width: 90, wide: true, render: (p) => formatMinutes(p.minutes) }, { key: 'value', label: 'Zeiten', type: 'money', width: 120, wide: true, total: true }, { key: 'expenses', label: 'Auslagen', type: 'money', width: 120, wide: true, total: true },
            { key: 'sum', label: 'Summe', type: 'money', width: 120, value: (p) => p.value + p.expenses, total: true },
          ]} />
      </Card>
      {billing && <BillDialog projects={data!.filter((p) => billing.includes(p.id))} until={until} onClose={() => setBilling(null)} />}
    </>
  )
}

function BillDialog({ projects, until, onClose }: { projects: { id: number; partnerId: number; minutes: number; value: number; expenses: number }[]; until: string; onClose: () => void }) {
  const client = useClient()
  const [, navigate] = useLocation()
  const [group, setGroup] = useState<Group>(() => (localStorage.getItem('billGroup') as Group | null) ?? 'activity')
  const [timeSheet, setTimeSheet] = useState(true)
  const bill = api.invoicing.billProjects.useMutation({ onSuccess: ({ ids }) => {
    localStorage.setItem('billGroup', group)
    if (ids.length > 1) toast(`${ids.length} Entwürfe angelegt`)
    navigate(ids.length === 1 ? `/rechnungen/${ids[0]}` : '/rechnungen')
  } })
  const customers = new Set(projects.map((p) => p.partnerId)).size
  return (
    <Dialog open title={customers > 1 ? `${customers} Rechnungen schreiben` : 'Rechnung schreiben'} onClose={onClose}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" autoFocus busy={bill.isPending} onClick={() => bill.mutate({ clientId: client.id, projectIds: projects.map((p) => p.id), until, group, timeSheet })}>{customers > 1 ? 'Entwürfe anlegen' : 'Entwurf anlegen'}</Button></>}>
      <div className="grid gap-4">
        <p>{formatMinutes(sum(projects.map((p) => p.minutes)))} Stunden für {formatEuro(sum(projects.map((p) => p.value)))} und {formatEuro(sum(projects.map((p) => p.expenses)))} Auslagen{customers > 1 && ', je Kunde ein Entwurf'}.</p>
        <Field label="Positionen" hint={groups[group]}><Segmented value={group} onChange={setGroup} items={[{ value: 'activity', label: 'Leistung' }, { value: 'worker', label: 'Person' }, { value: 'single', label: 'Einzeln' }]} /></Field>
        <Switch label="Stundennachweis anhängen" hint="Letzte Seite der Rechnung: Tag, Person, Leistung und Dauer, ohne Sätze." checked={timeSheet} onChange={setTimeSheet} />
      </div>
    </Dialog>
  )
}
