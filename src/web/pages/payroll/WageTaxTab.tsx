import { formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Money, Spinner, Stat, Stats, Table } from '../../kit/index.ts'
import { movedFrom } from './parts.tsx'

const states = { draft: ['warn', 'im Postausgang'], checked: ['warn', 'geprüft'], approved: ['accent', 'freigegeben'], sent: ['accent', 'gesendet'], accepted: ['good', 'angenommen'], failed: ['bad', 'fehlgeschlagen'], manual: ['good', 'von Hand abgegeben'] } as const

export function WageTaxTab({ month }: { month: string }) {
  const client = useClient()
  const mayFile = useCan('lohn:commit')
  const { data, error } = api.payroll.wageTax.use({ clientId: client.id, month })
  const fileIt = api.payroll.fileWageTax.useMutation({ success: 'Liegt bei den Übermittlungen bereit' })
  if (error && !data) return <Callout tone="plain">{error.message}</Callout>
  if (!data) return <Spinner />
  const f = data.filing
  const filed = f && ['accepted', 'manual', 'sent'].includes(f.status)
  return (
    <>
      <Stats>
        <Stat label="Zeitraum" value={data.label} /><Stat label="Abgeben und zahlen bis" value={formatDate(data.due)} delta={movedFrom(data.moved)} /><Stat label="Zu zahlen" value={<Money cents={data.total} euro />} delta={data.preview ? 'voraussichtlich' : undefined} />
      </Stats>
      {!data.complete && <Callout tone="plain">{`Für ${data.label} ist noch nicht alles festgeschrieben.${data.preview ? ' Der offene Monat steht hier mit den Werten von heute.' : ''} Übergeben lässt sich die Anmeldung danach.`}</Callout>}
      {f && data.outdated && <Callout tone="warn">Die Anmeldung stimmt nicht mehr mit den Abrechnungen überein. {filed ? 'Bitte berichtigen.' : 'Bitte neu übergeben.'}</Callout>}
      {data.byHand.length > 0 && !filed && <Callout tone="warn">{`Kennzahl ${data.byHand.join(' und ')} kann das Programm für dieses Jahr noch nicht senden. Geben Sie die Werte in Mein ELSTER ein und vermerken Sie die Abgabe bei den Übermittlungen.`}</Callout>}
      <Card title={<span className="flex items-center gap-2">Lohnsteuer-Anmeldung{f && <Badge tone={states[f.status][0]}>{states[f.status][1]}</Badge>}</span>} flush
        actions={<>
          {f && <Button size="sm" href="/uebermittlungen">Übermittlungen</Button>}
          {mayFile && data.complete && (!f || data.outdated) && <Button size="sm" look="primary" busy={fileIt.isPending} onClick={() => fileIt.mutate({ clientId: client.id, month })}>{filed ? 'Berichtigte Anmeldung übergeben' : 'An ELSTER übergeben'}</Button>}
        </>}>
        <Table rows={data.lines} rowKey={(l) => l.kz} columns={[{ key: 'kz', label: 'Kz', width: 60, sortable: false }, { key: 'label', label: 'Bezeichnung', sortable: false }, { key: 'amount', label: 'Betrag', type: 'money', width: 140, sortable: false, render: (l) => (l.count ? l.amount : <Money cents={l.amount} />) }]} />
      </Card>
      {f?.ticket && <p className="text-sm text-muted">Transferticket {f.ticket}</p>}
    </>
  )
}
