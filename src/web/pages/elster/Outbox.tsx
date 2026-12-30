import { Send } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'wouter'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Card, type Column, Empty, Menu, Money, Page, SearchInput, Segmented, Select, Spacer, Switch, Table, Toolbar } from '../../kit/index.ts'
import { MoreHorizontal } from 'lucide-react'
import { FilingSheet } from './FilingSheet.tsx'
import { day, StatusBadge, typeNames } from './parts.tsx'

type Line = Out<'elster', 'list'>[number]

/** Every transmission of one client. */
export function ClientOutbox() {
  const client = useClient()
  const [status, setStatus] = useState<'open' | 'done' | 'all'>('all')
  const { data } = api.elster.list.use({ clientId: client.id, status: status === 'all' ? undefined : status })
  const { data: options } = api.elster.options.use(client.access.steuern && client.access.steuern !== 'none' ? { clientId: client.id } : false)
  const save = api.elster.saveOptions.useMutation({ success: (_, i) => (i.approval ? 'Meldungen gehen erst nach Freigabe durch den Mandanten hinaus.' : 'Meldungen gehen ohne Freigabe des Mandanten hinaus.') })
  return (
    <Page title="Übermittlungen" hint="Was an Finanzamt und BZSt geht oder gegangen ist">
      <Toolbar>
        <StatusChoice value={status} onChange={setStatus} />
        <Spacer />
        {options && <Switch checked={options.approval} disabled={save.isPending} onChange={(approval) => save.mutate({ clientId: client.id, approval })} label="Freigabe des Mandanten nötig" />}
      </Toolbar>
      <List rows={data} />
    </Page>
  )
}

/** The outbox of the whole firm. */
export function FirmOutbox() {
  const [status, setStatus] = useState<'open' | 'done' | 'all'>('open')
  const [type, setType] = useState('')
  const [search, setSearch] = useState('')
  const { data } = api.elster.outbox.use({ status: status === 'all' ? undefined : status, type: type || undefined })
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  return (
    <Page title="Übermittlungen" hint="Alle Meldungen an Finanzämter und BZSt" actions={<Menu trigger={(p) => <Button {...p} icon={MoreHorizontal} aria-label="Weitere Funktionen" />} items={[{ label: 'ELSTER einrichten', href: '/elster' }, { label: 'Meldungen des Monats', href: '/meldungen' }]} />}>
      <Toolbar>
        <StatusChoice value={status} onChange={setStatus} />
        <Select value={type} onChange={setType} aria-label="Art" className="w-60!" options={[{ value: '', label: 'Alle Arten' }, ...Object.entries(typeNames).map(([value, label]) => ({ value, label }))]} />
        <SearchInput value={search} onChange={setSearch} placeholder="Mandant oder Nummer" />
      </Toolbar>
      <List firm rows={data?.filter((r) => words.every((w) => `${r.clientNumber} ${r.clientName}`.toLowerCase().includes(w)))} />
    </Page>
  )
}

const StatusChoice = ({ value, onChange }: { value: 'open' | 'done' | 'all'; onChange: (v: 'open' | 'done' | 'all') => void }) => (
  <Segmented label="Stand" value={value} onChange={onChange} items={[{ value: 'open', label: 'Zu erledigen' }, { value: 'done', label: 'Abgegeben' }, { value: 'all', label: 'Alle' }]} />
)

function List({ rows, firm }: { rows: Line[] | undefined; firm?: boolean }) {
  const [params, setParams] = useSearchParams()
  const open = rows?.find((r) => r.id === Number(params.get('id')))
  const columns: Column<Line>[] = [
    ...(firm ? [{ key: 'clientName', label: 'Mandant', render: (r) => <span><span className="text-muted tabular-nums mr-2">{r.clientNumber}</span>{r.clientName}</span> } satisfies Column<Line>] : []),
    { key: 'title', label: 'Meldung', render: (r) => (
      <span className="flex flex-wrap items-center gap-x-2 max-md:py-1.5">{r.title}{r.corrected && <Badge>berichtigt</Badge>}{r.approval === 'open' && <Badge tone="warn">wartet auf Freigabe</Badge>}{r.assessed ? <Badge tone="warn">Bescheid weicht ab</Badge> : r.assessed === 0 && <Badge>Bescheid prüfen</Badge>}</span>
    ) },
    { key: 'amount', label: 'Betrag', type: 'money', width: 120, wide: true, render: (r) => <Money cents={r.amount} signed /> },
    { key: 'status', label: 'Stand', width: 128, render: (r) => <StatusBadge status={r.status} /> },
    { key: 'sentAt', label: 'Abgegeben', width: 112, wide: true, value: (r) => r.sentAt, render: (r) => day(r.sentAt) },
    { key: 'ticket', label: 'Transferticket', width: 210, wide: true, render: (r) => <span className="text-muted tabular-nums">{r.ticket ?? r.error}</span> },
  ]
  return (
    <>
      <Card flush className="overflow-hidden">
        <Table rows={rows} rowKey={(r) => r.id} onRow={(r) => setParams({ id: String(r.id) }, { replace: true })} current={open?.id ?? null} height="calc(100dvh - 230px)" columns={columns}
          empty={<Empty icon={Send} title="Nichts zu übermitteln">Voranmeldungen, Zusammenfassende Meldungen und Lohnsteuer erscheinen hier, sobald sie vorbereitet sind. Steuererklärungen kommen dazu, wenn ihre Abgabe eingetragen ist.</Empty>} />
      </Card>
      {open && <FilingSheet clientId={open.clientId} id={open.id} onClose={() => setParams({}, { replace: true })} />}
    </>
  )
}
