import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Money, Spinner, Table } from '../../kit/index.ts'
import { PaidButton, plural, usePayPlace } from './parts.tsx'

const groups = { net: 'Nettolohn', plan: 'Vorsorge', claim: 'Pfändung', social: 'Sozialversicherung', tax: 'Lohnsteuer' } as const

/** What the month costs in transfers; hands them to the payment list of the client. */
export function Payments({ month, runId }: { month: string; runId: number }) {
  const client = useClient()
  const mayPay = useCan('lohn:commit')
  const { data } = api.payroll.payments.use({ clientId: client.id, runId })
  const [off, setOff] = useState<Set<string | number>>(new Set())
  const place = usePayPlace()
  const pay = api.payroll.pay.useMutation({ success: (r) => `${plural(r.added, 'Zahlung', 'Zahlungen')} ${place.handed}` })
  const back = api.payroll.takeBack.useMutation({ success: 'Von der Gemeindekasse zurückgeholt' })
  const undo = api.payroll.markPaid.useMutation({ success: 'Wieder offen' })
  if (!data) return <Spinner />
  const ready = data.filter((p) => !p.done && !p.other && !p.problem)
  const chosen = ready.filter((p) => !off.has(p.ref))
  const broken = data.filter((p) => p.problem && !p.done)
  return (
    <>
      {broken.length > 0 && <Callout tone="warn" title={`${plural(broken.length, 'Zahlung', 'Zahlungen')} ohne gültige Bankverbindung`}>Bankverbindungen der Krankenkassen und des Finanzamts stehen in den Lohn-Einstellungen, die übrigen beim Mitarbeiter.</Callout>}
      <Card flush title="Zahlungen dieses Monats" actions={mayPay && <><PaidButton size="sm" month={month} runId={runId} refs={chosen.map((p) => p.ref)} /><Button look="primary" size="sm" busy={pay.isPending} disabled={chosen.length === 0} onClick={() => pay.mutate({ clientId: client.id, runId, refs: chosen.map((p) => p.ref) })}>{chosen.length ? <>{place.button}&nbsp;<Money cents={chosen.reduce((n, p) => n + p.amount, 0)} euro /></> : place.button}</Button></>}>
        <Table
          rows={data} rowKey={(p) => p.ref}
          selection={mayPay ? { selected: new Set(chosen.map((p) => p.ref)), onChange: (s) => setOff(new Set(ready.filter((p) => !s.has(p.ref)).map((p) => p.ref))), disabled: (p) => p.done || Boolean(p.other || p.problem) } : undefined}
          columns={[
            { key: 'group', label: 'Art', width: 140, value: (p) => groups[p.group] }, { key: 'name', label: 'Empfänger', render: (p) => <><div>{p.name}</div><div className="text-sm text-muted">{p.text}</div></> },
            { key: 'date', label: 'Fällig', type: 'date', width: 110 }, { key: 'amount', label: 'Betrag', type: 'money', width: 120, total: true },
            { key: 'state', label: 'Stand', width: 230, value: (p) => (p.paidOn || p.cash === 'paid' ? 'bezahlt' : p.done ? 'übergeben' : (p.other ?? p.problem ?? 'offen')), render: (p) => (p.paidOn ? <span className="flex items-center justify-between gap-2"><Badge tone="good">{`bezahlt ${formatDate(p.paidOn)}`}</Badge>{mayPay && <Button size="sm" look="quiet" onClick={() => undo.mutate({ clientId: client.id, month, runId, refs: [p.ref], date: null })}>Zurück</Button>}</span> : p.cash === 'paid' ? <Badge tone="good">bezahlt</Badge> : p.cash ? <span className="flex items-center justify-between gap-2"><Badge tone="accent">bei der Kasse</Badge>{mayPay && <Button size="sm" look="quiet" onClick={() => back.mutate({ clientId: client.id, runId, ref: p.ref })}>Zurück</Button>}</span> : p.done ? <Badge tone="good">übergeben</Badge> : p.other ? <span className="text-muted">{p.other}</span> : p.problem ? <span className="text-bad">{p.problem}</span> : <Badge>offen</Badge>) },
          ]}
        />
      </Card>
    </>
  )
}
