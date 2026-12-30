import { Download, MoreHorizontal, ShieldCheck } from 'lucide-react'
import { useEffect } from 'react'
import { useLocation } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Badge, Button, Card, type Column, downloadCsv, Empty, Field, Menu, Select, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../kit/index.ts'
import { Muted } from './parts.tsx'
import { rhythms, ServiceRules, usePolling, VatIdBadge, vatIdNote, vatIdStates, Waiting } from './VatIds.tsx'

type Firm = Out<'vat', 'firmVatIds'>
type Problem = Firm['problems'][number]
type Row = Firm['clients'][number]

/** The customers' numbers of all clients: what is not in order, and how far each client is. */
export function FirmVatIds() {
  const me = useMe()
  const mayWrite = useCan('steuern:write')
  const [, navigate] = useLocation()
  const [options, setBusy] = usePolling()
  const { data } = api.vat.firmVatIds.use({}, options)
  const waiting = data?.clients.reduce((n, c) => n + c.waiting, 0) ?? 0
  useEffect(() => setBusy(waiting > 0), [waiting, setBusy])
  const queue = api.vat.queueFirmVatIds.useMutation({ success: (r) => `${r.queued === 1 ? 'Eine Nummer' : `${r.queued} Nummern`} von ${r.clients === 1 ? 'einem Mandanten' : `${r.clients} Mandanten`} in der Warteschlange.${r.without ? ` Bei ${r.without} fehlt die eigene USt-IdNr.` : ''}` })
  const stop = api.vat.stopFirmVatIds.useMutation({ success: 'Angehalten.' })
  const plan = api.vat.saveVatIdPlan.useMutation({ success: 'Gespeichert.' })
  if (!data) return <Spinner />
  const total = (key: 'total' | 'bad' | 'differs' | 'open') => data.clients.reduce((n, c) => n + c[key], 0)
  const go = (clientId: number) => navigate(`/m/${clientId}/zm?tab=nummern`)
  const problems: Column<Problem>[] = [
    { key: 'clientName', label: 'Mandant', width: 220, value: (r) => r.clientNumber, render: (r) => <span className="max-md:block max-md:py-1.5"><span className="text-muted tabular-nums mr-2 max-md:hidden">{r.clientNumber}</span>{r.clientName}<span className="md:hidden block text-muted">{r.name ?? r.vatId}</span></span> },
    { key: 'name', label: 'Kunde', width: 200, wide: true },
    { key: 'vatId', label: 'USt-IdNr.', width: 145, wide: true, render: (r) => <span className="tabular-nums">{r.vatId}</span> },
    { key: 'state', label: 'Stand', width: 160, render: (r) => <VatIdBadge row={r} /> },
    { key: 'note', label: 'Hinweis', wide: true, sortable: false, render: (r) => <span className="text-muted whitespace-normal">{vatIdNote(r)}</span> },
  ]
  const clients: Column<Row>[] = [
    { key: 'clientName', label: 'Mandant', value: (r) => r.clientNumber, render: (r) => <><span className="text-muted tabular-nums mr-2 max-md:hidden">{r.clientNumber}</span>{r.clientName}</> },
    { key: 'total', label: 'Nummern', type: 'number', width: 90 },
    { key: 'open', label: 'Nicht geprüft', type: 'number', width: 120, wide: true },
    { key: 'lastAt', label: 'Zuletzt geprüft', type: 'date', width: 130, wide: true, value: (r) => r.lastAt?.slice(0, 10) ?? null, render: (r) => (r.lastAt ? formatDate(r.lastAt.slice(0, 10)) : null) },
    { key: 'state', label: 'Stand', width: 170, sortable: false, render: (r) => (!r.own ? <Badge tone="warn">eigene Nummer fehlt</Badge> : r.waiting ? <Badge tone="accent">{`${r.waiting} warten`}</Badge> : r.bad ? <Badge tone="bad">{`${r.bad} ungültig`}</Badge> : r.differs ? <Badge tone="warn">{`${r.differs} mit Abweichung`}</Badge> : r.open ? <Badge>offen</Badge> : <Badge tone="good">in Ordnung</Badge>) },
  ]
  const csv = () => downloadCsv(`USt-IdNrn auffällig ${today()}.csv`, ['Mandant', 'Name', 'USt-IdNr.', 'Kunde', 'Ort', 'Stand', 'Geprüft am', 'Hinweis'], data.problems.map((r) => [r.clientNumber, r.clientName, r.vatId, r.name, r.city, vatIdStates[r.state], r.check ? formatDate(r.check.at.slice(0, 10)) : null, vatIdNote(r)]))
  if (data.clients.length === 0) return <Card><Empty icon={ShieldCheck} title="Kein Mandant hat Kunden in anderen EU-Staaten">Sobald bei einem Kunden eine ausländische USt-IdNr. in den Adressen steht, lässt sie sich hier für alle Mandanten bestätigen.</Empty></Card>
  return (
    <>
      <Stats>
        <Stat label="Nummern" value={total('total')} />
        <Stat label="Ungültig" value={total('bad')} tone={total('bad') ? 'bad' : 'plain'} />
        <Stat label="Angaben weichen ab" value={total('differs')} />
        <Stat label="Noch nicht geprüft" value={total('open')} />
      </Stats>
      {waiting > 0 && <Waiting count={waiting} night={data.night} onStop={mayWrite ? () => stop.mutate({}) : undefined} />}
      <Toolbar>
        <Field label="Für alle Mandanten erneuern"><Select value={data.every} disabled={me.role !== 'admin' || plan.isPending} onChange={(every) => plan.mutate({ every })} options={rhythms} className="w-56!" /></Field>
        <Spacer />
        <Menu trigger={(p) => <Button {...p} icon={MoreHorizontal} aria-label="Weitere Funktionen" />} items={[mayWrite && { label: 'Alle noch einmal prüfen', onSelect: () => queue.mutate({ which: 'all' }) }, data.problems.length > 0 && { label: 'Auffällige als CSV', icon: Download, onSelect: csv }]} />
        {mayWrite && <Button look="primary" icon={ShieldCheck} busy={queue.isPending} onClick={() => queue.mutate({ which: 'open' })}>Offene Nummern prüfen</Button>}
      </Toolbar>
      <Card flush title="Auffällige Nummern" className="overflow-hidden">
        <Table rows={data.problems} rowKey={(r) => `${r.clientId}${r.vatId}`} columns={problems} onRow={(r) => go(r.clientId)} empty={<p className="px-4 pb-4 text-muted">Keine Nummer ist ungültig oder weicht ab.</p>} />
      </Card>
      <Card flush title="Mandanten" className="overflow-hidden">
        <Table rows={data.clients} rowKey={(r) => r.clientId} columns={clients} onRow={(r) => go(r.clientId)} />
      </Card>
      <ServiceRules />
      <Muted>{me.role === 'admin' ? 'Ein Mandant kann auf seiner Seite einen eigenen Rhythmus bekommen.' : 'Den Rhythmus für alle Mandanten legt die Administration fest.'}</Muted>
    </>
  )
}
