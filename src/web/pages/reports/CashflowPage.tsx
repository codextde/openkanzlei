import { Fragment, useState } from 'react'
import { Link } from 'wouter'
import { endOfMonth, formatDate } from '~/core/dates.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Callout, Card, cx, Empty, Page, Segmented, Shares, Spinner, Stat, Stats, Toolbar } from '../../kit/index.ts'
import { Exports } from './parts.tsx'

type Report = Out<'reports', 'cashflow'>

/** Cash flow statement (DRS 21) and movement balance: where the money came from and where it went. */
export default function CashflowPage() {
  const client = useClient()
  const period = usePeriod()
  const [view, setView] = useState<'flow' | 'movement'>('flow')
  const end = period.month ? endOfMonth(`${period.month}-01`) : period.year.end
  const { data, error } = api.reports.cashflow.use({ clientId: client.id, fiscalYearId: period.year.id, to: end > period.year.end ? period.year.end : end })
  if (error) return <Empty title={error.message} />
  if (!data) return <Spinner />
  const of = (id: string) => data.rows.find((r) => r.id === id)?.amount ?? 0
  return (
    <Page title="Kapitalfluss" hint={`${formatDate(period.year.start)} bis ${formatDate(data.to)}, nach DRS 21`} actions={<Exports kind="cashflow" params={{ to: data.to }} />}>
      <Stats>
        <Stat label="Laufendes Geschäft" value={formatEuro(of('operating'))} />
        <Stat label="Investitionen" value={formatEuro(of('investing'))} />
        <Stat label="Finanzierung" value={formatEuro(of('financing'))} />
        <Stat label="Kasse und Bank am Ende" value={formatEuro(of('closing'))} delta={`am Anfang ${formatEuro(of('opening'))}`} />
      </Stats>
      {data.opening === 'carried' && <Callout>Die Eröffnungsbilanz ist noch nicht gebucht. Der Anfangsbestand ist der Endbestand des Vorjahres.</Callout>}
      <Toolbar><Segmented label="Ansicht" value={view} onChange={setView} items={[{ value: 'flow', label: 'Kapitalflussrechnung' }, { value: 'movement', label: 'Bewegungsbilanz' }]} /></Toolbar>
      {view === 'flow' ? <Card flush className="overflow-hidden"><Flow data={data} /></Card> : (
        <div className="grid gap-4 lg:grid-cols-2 items-start">
          <Card title="Wohin das Geld ging"><Shares items={data.uses.map((u) => ({ label: u.label, value: u.amount }))} format={formatEuro} /></Card>
          <Card title="Woher das Geld kam"><Shares items={data.sources.map((u) => ({ label: u.label, value: u.amount }))} format={formatEuro} /></Card>
        </div>
      )}
    </Page>
  )
}

function Flow({ data }: { data: Report }) {
  const [opened, setOpened] = useState<string | null>(null)
  return (
    <div className="overflow-x-auto">
      <table className="grid-table [&_td]:h-auto! [&_td]:py-2!">
        <thead><tr><th>EUR</th><th className="text-right! w-36">bis {formatDate(data.to)}</th><th className="text-right! w-36 max-sm:hidden">{data.previousTo ? `bis ${formatDate(data.previousTo)}` : 'Vorjahr'}</th></tr></thead>
        <tbody>
          {data.rows.map((r) => (
            <Fragment key={r.id}>
              <tr className={cx(r.sum && 'font-semibold')}>
                <td>{r.accounts.length ? <button type="button" className="text-left hover:text-accent" aria-expanded={opened === r.id} onClick={() => setOpened(opened === r.id ? null : r.id)}>{r.label}</button> : r.label}</td>
                <td className="text-right whitespace-nowrap">{formatCents(r.amount)}</td>
                <td className="text-right whitespace-nowrap text-muted font-normal max-sm:hidden">{r.previous ? formatCents(r.previous) : ''}</td>
              </tr>
              {opened === r.id && r.accounts.map((a, i) => (
                <tr key={i} className="text-sm text-muted">
                  <td className="pl-8!"><Link href={`/konten/${a.nr}`} className="hover:text-text hover:underline">{a.nr} {a.name}</Link></td>
                  <td className="text-right whitespace-nowrap">{formatCents(a.amount)}</td>
                  <td className="max-sm:hidden" />
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  )
}
