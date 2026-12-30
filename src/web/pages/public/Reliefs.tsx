import { CalendarClock } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Button, Callout, Card, Empty, Facts, Sheet, Table } from '../../kit/index.ts'
import { hasRole, Reference, requestStates, type TownScope } from './shared.tsx'

type Relief = Out<'public', 'reliefs'>[number]
export function Reliefs({ clientId, info }: TownScope) {
  const { data } = api.public.reliefs.use({ clientId })
  const { data: suspended } = api.public.suspended.use({ clientId })
  const [shown, setShown] = useState<number | null>(null)
  const resume = api.public.resume.useMutation({ success: 'Die Forderung wird wieder verfolgt' })
  const mayWrite = useCan('bank:write')
  const relief = data?.find((r) => r.id === shown)
  return (
    <>
      <Card title="Anträge" flush>
        <Table<Relief>
          rows={data} rowKey={(r) => r.id} onRow={(r) => setShown(r.id)}
          columns={[{ key: 'date', label: 'Datum', type: 'date', wide: true }, { key: 'name', label: 'Person', render: (r) => <span className="block py-1">{r.name}<span className="block text-sm text-muted">{r.kindName}</span></span> }, { key: 'reference', label: 'Kassenzeichen', wide: true, render: (r) => <Reference nr={r.reference} /> }, { key: 'amount', label: 'Betrag', type: 'money' }, { key: 'status', label: 'Stand', render: (r) => requestStates[r.status] }]}
          empty={<Empty icon={CalendarClock} title="Noch keine Anträge" action={<Button href="/gemeindekasse?ansicht=posten">Zu den offenen Posten</Button>}>Öffnen Sie dort ein Kassenzeichen, wählen Sie Posten aus und dann Stunden oder erlassen.</Empty>}
        />
      </Card>
      {suspended && suspended.length > 0 && (
        <Card title="Befristet niedergeschlagen" flush>
          <Table rows={suspended} rowKey={(i) => i.id} columns={[{ key: 'name', label: 'Person' }, { key: 'text', label: 'Posten', wide: true }, { key: 'open', label: 'Offen', type: 'money', total: true }, { key: 'x', label: '', sortable: false, width: 150, render: (i) => mayWrite && hasRole(info, 'cash') && <Button size="sm" onClick={() => resume.mutate({ clientId, itemId: i.id })}>Wieder verfolgen</Button> }]} />
        </Card>
      )}
      {relief && <ReliefSheet clientId={clientId} info={info} relief={relief} onClose={() => setShown(null)} />}
    </>
  )
}

function ReliefSheet({ clientId, info, relief: r, onClose }: { clientId: number; info: TownScope['info']; relief: Relief; onClose: () => void }) {
  const me = useMe()
  const decide = api.public.decideRelief.useMutation({ success: 'Entschieden' })
  const mayDecide = useCan('rewe:write') && hasRole(info, 'order') && r.requestedBy !== me.id
  return (
    <Sheet
      open title={r.kindName} hint={r.name} onClose={onClose}
      footer={<>
        {r.documentId && <Button href={documentUrl(clientId, r.documentId)}>Bescheid ansehen</Button>}
        {r.status === 'requested' && mayDecide && <><Button onClick={() => decide.mutate({ clientId, id: r.id, approved: false })}>Ablehnen</Button><Button look="primary" busy={decide.isPending} onClick={() => decide.mutate({ clientId, id: r.id, approved: true })}>Bewilligen</Button></>}
      </>}
    >
      <div className="flex flex-col gap-4">
        {r.status === 'requested' && !mayDecide && <Callout>Entscheiden muss eine Person mit Anordnungsbefugnis, die den Antrag nicht gestellt hat.</Callout>}
        <Facts items={[['Stand', requestStates[r.status]], ['Kassenzeichen', <Reference key="r" nr={r.reference} />], ['Betrag', formatEuro(r.amount)], ...(r.interest ? [['Stundungszinsen', formatEuro(r.interest)] as [string, string]] : []), ['Beantragt', `${formatDate(r.date)} von ${r.requestedName}`], ...(r.decidedName ? [['Entschieden', `von ${r.decidedName}`] as [string, string]] : []), ['Begründung', r.reason]]} />
        {r.plan.length > 0 && <Card title="Raten" flush><Table rows={r.plan} rowKey={(p) => p.date} columns={[{ key: 'date', label: 'Fällig', type: 'date' }, { key: 'amount', label: 'Rate', type: 'money', total: true }]} /></Card>}
      </div>
    </Sheet>
  )
}
