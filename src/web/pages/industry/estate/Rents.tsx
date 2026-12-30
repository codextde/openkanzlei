import { FileText, Landmark, Users } from 'lucide-react'
import { formatDate, formatMonth, today } from '~/core/dates.ts'
import { dueKeys, dueParts } from '~/core/industry/estate/lease.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient, usePeriod } from '../../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Empty, Money, Stat, Stats, Table } from '../../../kit/index.ts'
import { branch } from '../place.ts'
import { areaText, file, Lines } from './shared.tsx'

type Data = Out<'industry', 'estateRentRoll'>
type Row = Data['rows'][number]

export default function Rents() {
  const client = useClient()
  const period = usePeriod()
  const mayWrite = useCan('rewe:write')
  const mayPay = useCan('bank:write')
  const now = today().slice(0, 7)
  // Without a chosen month: the current one, or the last of an older year.
  const month = period.month ?? (now >= period.year.start.slice(0, 7) && now <= period.year.end.slice(0, 7) ? now : period.year.end.slice(0, 7))
  const { data } = api.industry.estateRentRoll.use({ clientId: client.id, month })
  const post = api.industry.estatePostDues.useMutation({ success: (r) => `${r.count} Forderungen für ${formatMonth(month)} gebucht` })
  const undo = api.industry.estateUndoDues.useMutation({ success: `${formatMonth(month)} zurückgenommen` })
  const collect = api.industry.estateCollect.useMutation({ success: (r) => `${r.count} Lastschriften über ${formatEuro(r.amount)} liegen unter Bank` })
  const parts = dueKeys.filter((k) => data?.rows.some((r) => (r.due?.[k] ?? 0) > 0))
  const booked = data?.rows.some((r) => r.open !== null)
  const area = sum(data?.rows.filter((r) => r.kind === 'house' && r.leaseId !== null).map((r) => r.area) ?? [])
  const rent = sum(data?.rows.filter((r) => r.kind === 'house').map((r) => r.due?.rent ?? 0) ?? [])
  if (data && !data.rows.length) return <Card><Empty icon={Users} title="Noch keine Einheiten" action={<Button href={branch(client.id, 'estate', 'objekte')}>Zu den Objekten</Button>}>Legen Sie zuerst ein Objekt mit Einheiten und Mietern an.</Empty></Card>
  return (
    <>
      {data && (
        <Stats>
          <Stat label={`Forderungen ${formatMonth(month)}`} value={<Money cents={data.total} euro />} delta={data.missing ? `${data.missing} noch nicht gebucht` : 'gebucht'} tone={data.missing ? 'warn' : 'good'} />
          <Stat label="Kaltmiete je m²" value={area ? formatEuro(Math.round(rent / area)) : '–'} delta={`${areaText(area)} vermietet`} />
          <Stat label="Rückstände heute" value={<Money cents={sum(data.arrears.map((a) => a.open))} euro />} tone={data.arrears.length ? 'bad' : 'plain'} delta={data.arrears.length ? `${data.arrears.length === 1 ? 'eine Person' : `${data.arrears.length} Personen`}` : 'alles bezahlt'} />
        </Stats>
      )}
      <Card
        flush title={formatMonth(month)}
        actions={(
          <>
            <Button icon={FileText} href={file(client.id, `rentroll/${month}`)}>PDF</Button>
            {mayWrite && booked && !data!.missing && <Button busy={undo.isPending} onClick={async () => (await confirm({ title: `${formatMonth(month)} zurücknehmen?`, text: 'Offene Buchungen werden gelöscht, festgeschriebene storniert. Mit Zahlungen geht das nicht mehr.', action: 'Zurücknehmen' })) && undo.mutate({ clientId: client.id, month })}>Zurücknehmen</Button>}
            {mayPay && data && data.collect.count > 0 && <Button look={data.missing ? 'plain' : 'primary'} icon={Landmark} busy={collect.isPending} onClick={() => collect.mutate({ clientId: client.id, month })}>{data.collect.count} einziehen</Button>}
            {mayWrite && data && data.missing > 0 && <Button look="primary" busy={post.isPending} onClick={() => post.mutate({ clientId: client.id, month })}>Forderungen buchen</Button>}
          </>
        )}
      >
        <Table<Row>
          rows={data?.rows} rowKey={(r) => `${r.unitId} ${r.leaseId}`}
          columns={[
            { key: 'partner', label: 'Mieter oder Eigentümer', value: (r) => r.partner ?? '', render: (r) => <Lines main={r.partner ?? <Badge tone="warn">Leer</Badge>} sub={`${r.object}, ${r.unit}`} /> },
            { key: 'area', label: 'Fläche', type: 'number', wide: true, render: (r) => areaText(r.area) },
            ...parts.map((k) => ({ key: k, label: dueParts[k], type: 'money' as const, wide: true, value: (r: Row) => r.due?.[k] ?? 0, render: (r: Row) => <Money cents={r.due?.[k]} blankZero />, total: true })),
            { key: 'total', label: 'Gesamt', type: 'money', total: true, render: (r) => <Money cents={r.total} blankZero /> },
            { key: 'open', label: 'Stand', sortable: false, render: (r) => (r.leaseId === null || !r.total ? null : r.open === null ? <Badge>Nicht gebucht</Badge> : r.open <= 0 ? <Badge tone="good">{r.kind === 'weg' ? 'Gebucht' : 'Bezahlt'}</Badge> : <Badge tone="warn">Offen<span className="hidden sm:inline">&nbsp;{formatEuro(r.open)}</span></Badge>) },
          ]}
        />
      </Card>
      {data && data.collect.problems.length > 0 && <Callout tone="warn" title="Lastschrift geht noch nicht" actions={<Button href={`/m/${client.id}/zahlungen`}>Zu den Zahlungen</Button>}>{data.collect.problems.join(' ')}</Callout>}
      {data && data.arrears.length > 0 && (
        <Card flush title="Rückstände" actions={<Button href={`/m/${client.id}/mahnungen`}>Zu den Mahnungen</Button>}>
          <Table
            rows={data.arrears} rowKey={(a) => a.leaseId}
            columns={[
              { key: 'partner', label: 'Name', render: (a) => <Lines main={a.partner} sub={a.unit} /> },
              { key: 'since', label: 'Seit', type: 'date', wide: true, render: (a) => formatDate(a.since) },
              { key: 'rent', label: 'Miete im Monat', type: 'money', wide: true },
              { key: 'open', label: 'Offen', type: 'money', total: true },
              { key: 'state', label: '', sortable: false, render: (a) => a.state === 'notice' && <Badge tone="bad">Zwei Monatsmieten erreicht</Badge> },
            ]}
          />
          {data.arrears.some((a) => a.state === 'notice') && <p className="px-4 py-3 text-muted">Ab zwei Monatsmieten Rückstand dürfen Sie fristlos kündigen. Zahlt der Mieter vorher alles, geht das nicht mehr (§ 543 Abs. 2 BGB).</p>}
        </Card>
      )}
    </>
  )
}
