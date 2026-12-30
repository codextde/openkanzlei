import { useMemo, useState } from 'react'
import { Plus, ReceiptText } from 'lucide-react'
import { useLocation } from 'wouter'
import { billKinds, salesKinds } from '~/core/einvoice/sales.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Button, Card, downloadCsv, Empty, Output, Page, SearchInput, Spacer, Stat, Stats, Table, Tabs, Toolbar } from '../../kit/index.ts'
import { formatDate } from '~/core/dates.ts'
import { type Row, StateBadge } from './shared.tsx'

type Filter = 'all' | 'draft' | 'open' | 'overdue' | 'paid'
const filters: Record<Filter, (r: Row, inPeriod: boolean) => boolean> = {
  all: (r, inPeriod) => inPeriod || r.state === 'draft', draft: (r) => r.state === 'draft', open: (r) => ['open', 'partial', 'overdue'].includes(r.state), overdue: (r) => r.state === 'overdue', paid: (r, inPeriod) => inPeriod && r.state === 'paid',
}

export default function Invoices() {
  const client = useClient()
  const period = usePeriod()
  const mayWrite = useCan('auftrag:write')
  const [, navigate] = useLocation()
  const list = api.invoicing.list.use({ clientId: client.id, kinds: billKinds })
  const summary = api.invoicing.summary.use({ clientId: client.id })
  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')
  const inPeriod = (r: Row) => r.date >= period.from && r.date <= period.to
  const all = list.data
  const rows = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    return all?.filter((r) => filters[filter](r, inPeriod(r)) && words.every((w) => `${r.number} ${r.customer} ${r.subject} ${(r.gross / 100).toFixed(2).replace('.', ',')}`.toLowerCase().includes(w)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, filter, search, period.from, period.to])
  const count = (f: Filter) => all?.filter((r) => filters[f](r, inPeriod(r))).length
  const s = summary.data
  const label = filter === 'all' || filter === 'paid' ? period.label : 'Alle Jahre'

  if (all?.length === 0) return (
    <Page title="Rechnungen">
      <Card><Empty icon={ReceiptText} title="Noch keine Rechnung" action={mayWrite && <><Button look="primary" icon={Plus} href="/rechnungen/neu">Erste Rechnung schreiben</Button><Button href="/auftrag/vorlage">Logo und Vorlage</Button></>}>Hier schreiben Sie Rechnungen, die sofort gebucht sind und alle Pflichtangaben enthalten, auch als E-Rechnung.</Empty></Card>
    </Page>
  )
  return (
    <Page title="Rechnungen" hint={label} actions={mayWrite && <Button look="primary" icon={Plus} href="/rechnungen/neu">Neue Rechnung</Button>}>
      {s && (
        <Stats>
          <Stat label="Offen" value={formatEuro(s.open)} delta={`${s.openCount} Rechnungen`} />
          <Stat label="Überfällig" value={formatEuro(s.overdue)} delta={s.overdueCount ? `${s.overdueCount} Rechnungen` : 'nichts überfällig'} tone={s.overdueCount ? 'bad' : 'plain'} />
          <Stat label="Umsatz diesen Monat, netto" value={formatEuro(s.month)} delta={`Vormonat ${formatEuro(s.lastMonth)}`} />
        </Stats>
      )}
      <Card>
        <div className="-mx-4 -mb-4 pt-1">
          <div className="px-4"><Tabs value={filter} onChange={setFilter} items={[{ value: 'all', label: 'Alle', count: count('all') }, { value: 'draft', label: 'Entwürfe', count: count('draft') }, { value: 'open', label: 'Offen', count: count('open') }, { value: 'overdue', label: 'Überfällig', count: count('overdue') }, { value: 'paid', label: 'Bezahlt', count: count('paid') }]} /></div>
          <div className="px-4 py-3">
            <Toolbar>
              <SearchInput value={search} onChange={setSearch} placeholder="Nummer, Kunde, Betrag" />
              <Spacer />
              <Output size="sm" disabled={!rows?.length} files={[{ label: 'CSV', onSelect: () => downloadCsv(`Rechnungen ${label}.csv`, ['Nummer', 'Art', 'Datum', 'Fällig', 'Kunde', 'Bezeichnung', 'Netto EUR', 'Brutto EUR', 'Offen EUR'], (rows ?? []).map((r) => [r.number, salesKinds[r.kind].title, formatDate(r.date), formatDate(r.dueDate), r.customer, r.subject, r.netEuro / 100, r.grossEuro / 100, r.open / 100])) }]} />
            </Toolbar>
          </div>
          <Table rows={rows} rowKey={(r) => r.id} height="calc(100dvh - 380px)" onRow={(r) => navigate(`/rechnungen/${r.id}`)} empty={<Empty title="Nichts gefunden">In {label} gibt es dazu keine Rechnung.</Empty>}
            columns={[
              { key: 'number', label: 'Nummer', width: 140, wide: true, className: 'whitespace-nowrap', render: (r) => r.number ?? <span className="text-faint">Entwurf</span> },
              { key: 'date', label: 'Datum', type: 'date', width: 104, wide: true },
              { key: 'customer', label: 'Kunde', render: (r) => <span className="block max-w-[33vw] md:max-w-[260px] truncate">{r.customer || <span className="text-faint">ohne Kunde</span>}<span className="block md:hidden text-sm text-muted truncate">{r.number ?? 'Entwurf'}, {formatDate(r.date).slice(0, 6)}</span></span> },
              { key: 'subject', label: 'Bezeichnung', wide: true, render: (r) => <span className="block max-w-[260px] truncate text-muted">{r.kind !== 'invoice' && <span className="text-text">{salesKinds[r.kind].title}: </span>}{r.subject}</span> },
              { key: 'dueDate', label: 'Zahlbar bis', type: 'date', width: 110, wide: true },
              { key: 'state', label: 'Stand', render: (r) => <StateBadge state={r.state} kind={r.kind} /> },
              { key: 'netEuro', label: 'Netto', type: 'money', width: 120, wide: true, total: true },
              { key: 'grossEuro', label: 'Brutto', type: 'money', total: true },
            ]} />
        </div>
      </Card>
    </Page>
  )
}
