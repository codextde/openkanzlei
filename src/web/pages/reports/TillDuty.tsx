import { FileSpreadsheet } from 'lucide-react'
import { useLocation } from 'wouter'
import { tillStates as states } from '~/core/cash/duty.ts'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { Badge, Button, Card, type Column, Empty, Spacer, Spinner, Table, Toolbar } from '../../kit/index.ts'

type Row = Out<'cash', 'dutyList'>[number]

/** Every client that needs an electronic till (§ 146b AO), those without one first. */
export function TillDuty() {
  const [, navigate] = useLocation()
  const { data, error } = api.cash.dutyList.use()
  if (error) return <Empty title={error.message} />
  if (!data) return <Spinner />
  const columns: Column<Row>[] = [
    { key: 'number', label: 'Nummer', width: 90, className: 'text-muted', wide: true },
    { key: 'name', label: 'Mandant', render: (r) => <span className="font-medium">{r.name}</span> },
    { key: 'from', label: 'Pflicht ab', width: 210, render: (r) => <span>{formatDate(r.from)}{r.exempt !== null && <span className="block text-sm text-muted">noch zu klären, {formatEuro(r.exempt)} steuerfrei in bar</span>}</span> },
    { key: 'turnover', label: 'Gesamtumsatz', type: 'money', wide: true, width: 140, value: (r) => r.cause.turnover }, { key: 'cash', label: 'Davon bar', type: 'money', wide: true, width: 130, value: (r) => r.cause.cash }, { key: 'year', label: 'Jahr', wide: true, width: 70, value: (r) => r.cause.year, render: (r) => r.cause.year },
    { key: 'till', label: 'Kasse', width: 210, value: (r) => (r.released ? 'befreit' : states[r.till.state]), render: (r) => <div className="py-1">{r.released ? <Badge>befreit</Badge> : <Badge tone={r.till.state === 'tse' ? 'good' : r.exempt !== null ? undefined : r.from <= today() ? 'bad' : 'warn'}>{states[r.till.state]}</Badge>}{r.till.names.length > 0 && <div className="text-sm text-muted max-md:hidden">{r.till.names.join(', ')}</div>}</div> },
  ]
  return (
    <>
      <Toolbar>
        <p className="text-muted max-w-[90ch]">Über 100.000 € Gesamtumsatz und mindestens 12.000 € in bar: Dann ist eine elektronische Kasse mit TSE Pflicht (§ 146b AO). Wer 2026 darüber lag, braucht sie ab dem 1. Januar 2028.</p>
        <Spacer />
        {data.length > 0 && <Button icon={FileSpreadsheet} href={fileUrl('cash/duty.csv')}>Als CSV</Button>}
      </Toolbar>
      <Card flush className="overflow-hidden">
        <Table rows={data} columns={columns} rowKey={(r) => r.id} onRow={(r) => navigate(`/m/${r.id}/kasse`)} height="max(360px, calc(100dvh - 260px))" empty={<Empty title="Kein Mandant betroffen">Geprüft werden alle Mandanten, deren Bücher und Kasse Sie sehen dürfen, nach den Buchungen ab 2026.</Empty>} />
      </Card>
    </>
  )
}
