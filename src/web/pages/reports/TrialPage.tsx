import { useMemo, useState } from 'react'
import { useLocation } from 'wouter'
import { formatMonth } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Badge, Callout, Card, type Column, cx, Empty, Page, Saldo, SearchInput, Spacer, Spinner, Table, Tabs, Toolbar } from '../../kit/index.ts'
import { Exports } from './parts.tsx'

type Trial = Out<'reports', 'trial'>
type Row = Trial['ledger'][number]
type Part = 'ledger' | 'customers' | 'suppliers'

/** Summen- und Saldenliste. */
export default function TrialPage() {
  const client = useClient()
  const period = usePeriod()
  const [, navigate] = useLocation()
  const [part, setPart] = useState<Part>('ledger')
  const [search, setSearch] = useState('')
  const { data, error } = api.reports.trial.use({ clientId: client.id, fiscalYearId: period.year.id, month: period.month })
  const rows = useMemo(() => {
    const text = search.trim().toLowerCase()
    return data?.[part].filter((r) => !text || r.nr.startsWith(text) || r.name.toLowerCase().includes(text))
  }, [data, part, search])
  if (error) return <Empty title={error.message} />
  if (!data) return <Spinner />
  const sums = data.sums[part]
  const filtered = search.trim() !== ''
  const pair = (debit: number, credit: number) => (filtered ? { debit: '', credit: '' } : { debit: formatCents(debit), credit: formatCents(credit) })
  const money = (key: string, label: string, value: (r: Row) => number, total: string, wide = false): Column<Row> => ({ key, label, type: 'money', value, wide, render: (r) => (value(r) ? formatCents(value(r)) : null), total })
  const [month, year, balance] = [pair(sums.debit, sums.credit), pair(sums.yearDebit, sums.yearCredit), pair(sums.balanceDebit, sums.balanceCredit)]
  const columns: Column<Row>[] = [
    { key: 'nr', label: 'Konto', width: 86, className: 'font-medium', total: '' },
    { key: 'name', label: 'Bezeichnung', total: filtered ? 'Auswahl' : 'Summe', render: (r) => <span className={cx('block truncate', period.month ? 'max-w-[180px] 2xl:max-w-[360px]' : 'max-w-[300px]')} title={r.name}>{r.name}</span> },
    { key: 'opening', label: 'EB-Wert', type: 'money', wide: true, render: (r) => (r.opening ? <Saldo cents={r.opening} /> : null), total: filtered ? '' : <Saldo cents={sums.openingDebit - sums.openingCredit} /> },
    ...(period.month ? [money('ms', 'Monat Soll', (r) => r.debit, month.debit, true), money('mh', 'Monat Haben', (r) => r.credit, month.credit, true)] : []),
    money('ys', 'Jahr Soll', (r) => r.yearDebit, year.debit, true), money('yh', 'Jahr Haben', (r) => r.yearCredit, year.credit, true),
    money('bs', 'Saldo Soll', (r) => Math.max(0, r.balance), balance.debit), money('bh', 'Saldo Haben', (r) => Math.max(0, -r.balance), balance.credit),
  ]
  return (
    <Page title="Summen und Salden" hint={period.month ? `${formatMonth(period.month)}, dazu das Jahr bis hierher` : period.year.name} actions={<Exports kind="trial" params={{ month: period.month ?? 'year' }} />}>
      <Tabs value={part} onChange={setPart} items={[{ value: 'ledger', label: 'Sachkonten', count: data.ledger.length }, { value: 'customers', label: 'Debitoren', count: data.customers.length }, { value: 'suppliers', label: 'Kreditoren', count: data.suppliers.length }]} />
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Konto oder Name" />
        <Spacer />
        {data.agrees && data.ledger.length > 0 && <Badge tone="good">Soll und Haben stimmen überein</Badge>}
      </Toolbar>
      {!data.agrees && <Callout tone="bad" title="Soll und Haben gehen nicht auf">Bitte unter „Prüfungen“ nachsehen oder den Verlauf der Eröffnungsbilanz prüfen.</Callout>}
      <Card flush className="overflow-hidden">
        <Table rows={rows} columns={columns} rowKey={(r) => `${r.kind}${r.nr}`} height="max(360px, calc(100dvh - 270px))" rowClass={(r) => (r.kind === 'collective' ? 'text-muted' : undefined)}
          onRow={(r) => (r.kind === 'collective' ? setPart(r.name.includes('Debitoren') ? 'customers' : 'suppliers') : navigate(`/konten/${r.nr}`))}
          empty={<Empty title={filtered ? 'Kein Konto passt zur Suche' : 'Keine bewegten Konten'}>{filtered ? null : 'Hier stehen alle Konten mit Buchungen im gewählten Zeitraum.'}</Empty>} />
      </Card>
    </Page>
  )
}
