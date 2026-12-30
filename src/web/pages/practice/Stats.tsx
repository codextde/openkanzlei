import { useState } from 'react'
import { monthNames, today } from '~/core/dates.ts'
import { formatCents, formatEuro, formatWhole } from '~/core/money.ts'
import { formatMinutes } from '~/core/practice/schedule.ts'
import { api, type Out } from '../../api.ts'
import { Button, Card, Chart, cx, downloadCsv, Empty, Output, Page, Progress, Select, Shares, Spinner, Stat, Stats, Table, Tabs } from '../../kit/index.ts'
import { ClientName, useParam } from './parts.tsx'
import { Watch } from './Watch.tsx'

type Data = Out<'practice', 'firmStats'>
const whole = (cents: number) => `${formatWhole(cents)} €`
const percent = (part: number, of: number) => (of > 0 ? `${Math.round((part / of) * 100)} %` : '–')

export default function FirmStats() {
  const now = Number(today().slice(0, 4))
  const [year, setYear] = useState(now)
  const [tab, setTab] = useParam('ansicht')
  const { data } = api.practice.firmStats.use({ year })
  const urgent = api.practice.watch.use().data?.items.filter((w) => w.level === 'bad').length
  return (
    <Page title="Kennzahlen der Kanzlei" actions={<><Select aria-label="Jahr" className="w-24!" value={year} onChange={setYear} options={[now - 3, now - 2, now - 1, now].map((y) => ({ value: y, label: String(y) }))} />{data && <Output files={[{ label: 'CSV', onSelect: () => exportCsv(data, year) }]} />}</>}>
      {!data ? <Spinner /> : (
        <>
          <Figures data={data} year={year} />
          <Tabs value={tab ?? 'verlauf'} onChange={(t) => setTab(t === 'verlauf' ? null : t)} items={[{ value: 'verlauf', label: 'Verlauf' }, { value: 'fruehwarnung', label: 'Frühwarnung', count: urgent || undefined }, { value: 'mandanten', label: 'Mandanten' }, { value: 'personen', label: 'Personen' }, { value: 'ausblick', label: 'Ausblick' }]} />
          {tab === 'fruehwarnung' ? <Watch /> : tab === 'mandanten' ? <Clients data={data} /> : tab === 'personen' ? <People data={data} /> : tab === 'ausblick' ? <Forecast data={data} /> : <Course data={data} year={year} />}
        </>
      )}
    </Page>
  )
}

const exportCsv = (data: Data, year: number) => downloadCsv(`Honorarumsatz ${year}.csv`, ['Mandant', 'Name', 'Honorar netto', 'Stunden', 'Kosten', 'Deckungsbeitrag', 'Honorar je Stunde', 'Offene Arbeit'], data.clients.map((r) => [r.number, r.name, r.net / 100, Math.round((r.minutes / 60) * 100) / 100, r.cost / 100, r.margin / 100, r.perHour === null ? null : r.perHour / 100, r.wip / 100]))

function Figures({ data, year }: { data: Data; year: number }) {
  const worked = data.people.reduce((n, p) => n + p.billable, 0)
  const available = data.people.reduce((n, p) => n + p.available, 0)
  const all = data.deadlines.met + data.deadlines.late + data.deadlines.missed
  const change = data.net - data.netBefore
  return (
    <Stats>
      <Stat label={`Honorar ${year} netto`} value={whole(data.net)} delta={data.netBefore ? `${change < 0 ? '−' : '+'}${whole(Math.abs(change))} zum Vorjahr` : undefined} tone={!data.netBefore ? 'plain' : change < 0 ? 'bad' : 'good'} />
      <Stat label="Auslastung" value={percent(worked, available)} delta="abrechenbar an der Arbeitszeit" />
      <Stat label="Offene Rechnungen" href="/honorare" value={whole(data.open.total)} delta={data.open.total > data.open.notDue ? `davon ${whole(data.open.total - data.open.notDue)} überfällig` : 'nichts überfällig'} tone={data.open.total > data.open.notDue ? 'warn' : 'plain'} />
      <Stat label="Nicht abgerechnete Arbeit" href="/honorare?ansicht=laufend" value={whole(data.wip)} />
      <Stat label="Fristen gehalten" href="/fristen" value={percent(data.deadlines.met, all)} delta={data.deadlines.late + data.deadlines.missed ? `${data.deadlines.late} verspätet, ${data.deadlines.missed} überfällig` : `${all} Fristen`} tone={data.deadlines.missed ? 'bad' : 'plain'} />
    </Stats>
  )
}

function Course({ data, year }: { data: Data; year: number }) {
  if (!data.net && !data.netBefore) return <Card><Empty title={`Für ${year} gibt es noch keine Rechnungen`}>Sobald Honorarrechnungen ausgestellt sind, steht hier der Umsatz nach Monaten und Leistungen.</Empty></Card>
  const months = year === Number(today().slice(0, 4)) ? data.months.map((v, m) => (m < Number(today().slice(5, 7)) ? v : null)) : data.months
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Card title="Honorar je Monat"><Chart height={240} labels={monthNames.map((m) => m.slice(0, 3))} series={[{ label: String(year), values: months }, ...(data.netBefore ? [{ label: String(year - 1), values: data.before }] : [])]} /></Card>
      <Card title="Nach Leistung"><Shares items={data.kinds} format={whole} /></Card>
      <Card title="Offene Rechnungen nach Alter" className="lg:col-span-2"><Shares format={formatEuro} items={[{ label: 'Noch nicht fällig', value: data.open.notDue }, { label: 'Bis 30 Tage überfällig', value: data.open.to30 }, { label: '31 bis 60 Tage', value: data.open.to60 }, { label: 'Älter', value: data.open.older }]} /></Card>
    </div>
  )
}

function Clients({ data }: { data: Data }) {
  return (
    <Card flush>
      <Table rows={data.clients} rowKey={(r) => r.id} sort={{ key: 'margin' }} height="calc(100dvh - 330px)" empty={<Empty title="Noch keine Rechnungen und Zeiten" />}
        columns={[
          { key: 'name', label: 'Mandant', render: (r) => <span className="block truncate max-w-[min(34ch,42vw)]"><ClientName name={r.name} number={r.number} /></span> }, { key: 'net', label: 'Honorar netto', type: 'money', total: true },
          { key: 'minutes', label: 'Stunden', type: 'number', wide: true, render: (r) => formatMinutes(r.minutes), total: formatMinutes(data.clients.reduce((n, r) => n + r.minutes, 0)) }, { key: 'cost', label: 'Kosten der Stunden', type: 'money', wide: true, total: true },
          { key: 'margin', label: 'Deckungsbeitrag', type: 'money', total: true, render: (r) => <span className={cx(r.margin < 0 && 'text-bad font-medium')}>{formatCents(r.margin)}</span> }, { key: 'perHour', label: 'Honorar je Stunde', type: 'money', wide: true }, { key: 'wip', label: 'Offene Arbeit', type: 'money', wide: true, total: true },
        ]} />
    </Card>
  )
}

function People({ data }: { data: Data }) {
  return (
    <Card flush>
      <Table rows={data.people} rowKey={(r) => r.id} columns={[
        { key: 'name', label: 'Person' }, { key: 'recorded', label: 'Erfasst', type: 'number', wide: true, render: (r) => formatMinutes(r.recorded) }, { key: 'billable', label: 'Abrechenbar', type: 'number', wide: true, render: (r) => formatMinutes(r.billable) },
        { key: 'rate', label: 'Auslastung', width: 220, value: (r) => (r.available ? r.billable / r.available : 0), render: (r) => <span className="flex items-center gap-3"><span className="w-10 text-right">{percent(r.billable, r.available)}</span><span className="w-24"><Progress value={r.available ? r.billable / r.available : 0} tone={r.available && r.billable / r.available < r.target / 100 ? 'warn' : 'good'} /></span><span className="text-sm text-muted whitespace-nowrap max-md:hidden">Ziel {r.target} %</span></span> },
        { key: 'fees', label: 'Honorar netto', type: 'money', total: true }, { key: 'cost', label: 'Kosten der Stunden', type: 'money', wide: true, total: true },
      ]} />
    </Card>
  )
}

function Forecast({ data }: { data: Data }) {
  return (
    <Card flush>
      <Table rows={data.forecast} rowKey={(r) => r.kind} empty={<Empty title="Keine Aufträge in diesem Jahr" action={<Button href="/auftraege">Aufträge anlegen</Button>} />}
        columns={[
          { key: 'kind', label: 'Leistung' }, { key: 'count', label: 'Aufträge', type: 'number' }, { key: 'expected', label: 'Erwartet netto', type: 'money', total: true }, { key: 'billed', label: 'Berechnet', type: 'money', wide: true, total: true },
          { key: 'open', label: 'Noch zu berechnen', type: 'money', value: (r) => Math.max(0, r.expected - r.billed), total: true }, { key: 'part', label: '', sortable: false, wide: true, width: 160, render: (r) => <Progress value={r.expected ? r.billed / r.expected : 0} /> },
        ]} />
    </Card>
  )
}
