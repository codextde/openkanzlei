import { FileDown, MoreHorizontal, Percent, Plus } from 'lucide-react'
import { Link, useLocation } from 'wouter'
import { formatCents, formatEuro } from '~/core/money.ts'
import { type ChargeKind, chargeKinds } from '~/server/modules/charges/kinds.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Card, confirm, Empty, Menu, Spinner, Table } from '../../kit/index.ts'

type Row = Out<'charges', 'list'>[number]

/** Checked notices and forecasts of a client. */
export default function List() {
  const client = useClient()
  const [, go] = useLocation()
  const mayWrite = useCan('steuern:write') && useMe().kind === 'staff'
  const { data } = api.charges.list.use({ clientId: client.id })
  const remove = api.charges.remove.useMutation({ success: 'Berechnung gelöscht' })
  if (!data) return <Spinner />
  const drop = async (r: Row) => (await confirm({ title: `${r.title} löschen?`, text: 'Erstellte Schreiben bleiben in den Dokumenten.', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: r.id })
  const start = (primary: boolean) => (
    <Menu trigger={(t) => <Button size={primary ? 'md' : 'sm'} look={primary ? 'primary' : 'plain'} icon={Plus} {...t}>Berechnung</Button>} align={primary ? 'start' : 'end'}
      items={(Object.keys(chargeKinds) as ChargeKind[]).map((kind) => ({ label: <>{chargeKinds[kind].label}<span className="ml-auto pl-4 text-sm text-faint">{chargeKinds[kind].law}</span></>, onSelect: () => go(`/weitere-steuern/zinsen/neu?art=${kind}`) }))} />
  )
  if (!data.length) return <Card><Empty icon={Percent} title="Noch keine Berechnung" action={start(true)}>Prüfen Sie Zinsen und Zuschläge aus einem Bescheid oder rechnen Sie sie voraus. Weicht das Finanzamt ab, schreibt das Programm den Einspruch oder den Antrag auf Erlass.</Empty></Card>
  return (
    <Card flush title="Berechnungen" actions={start(false)}>
      <Table rows={data} rowKey={(r) => r.id} columns={[
        { key: 'title', label: 'Vorgang', render: (r) => <><Link className="font-medium text-accent" href={`/weitere-steuern/zinsen/${r.id}`}>{r.title}</Link><span className="block text-sm text-muted">{r.label}, {chargeKinds[r.kind].law}</span></> },
        { key: 'assessedOn', label: 'Bescheid vom', type: 'date', wide: true },
        { key: 'amount', label: 'Berechnet', type: 'money', render: (r) => (r.amount === null ? <span className="text-muted">Ermessen</span> : formatCents(r.amount)) },
        { key: 'assessed', label: 'Festgesetzt', type: 'money', wide: true },
        { key: 'difference', label: 'Ergebnis', wide: true, render: (r) => <Outcome row={r} /> },
        { key: 'menu', label: '', width: 48, sortable: false, render: (r) => <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Aktionen" {...t} />} items={[{ label: 'Berechnung als PDF', icon: FileDown, href: fileUrl(`charges/${client.id}/${r.id}/report.pdf`) }, mayWrite && { label: 'Löschen', danger: true, onSelect: () => void drop(r) }]} /> },
      ]} />
    </Card>
  )
}

function Outcome({ row: r }: { row: Row }) {
  if (r.letters) return <Badge tone="accent">Schreiben erstellt</Badge>
  if (r.difference === null) return <Badge>{r.assessed === null ? 'Vorausberechnung' : 'Ermessen prüfen'}</Badge>
  if (r.difference === 0) return <Badge tone="good">Stimmt</Badge>
  return r.difference > 0 ? <Badge tone="warn">{formatEuro(r.difference)} zu viel</Badge> : <Badge>{formatEuro(-r.difference)} zugunsten</Badge>
}
