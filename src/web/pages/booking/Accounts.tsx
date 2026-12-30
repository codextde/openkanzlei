import { type ReactNode, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { useLocation, useSearchParams } from 'wouter'
import { formatCents } from '~/core/money.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe, usePeriod } from '../../context.tsx'
import { Button, Card, Checkbox, type Column, Empty, Output, Page, Saldo, SearchInput, Segmented, Spacer, Table, Tabs, Toolbar } from '../../kit/index.ts'
import { AccountForm } from './AccountForm.tsx'
import { Charts } from './Charts.tsx'

export type AccountLine = Out<'booking', 'accounts'>[number]
type Kind = 'ledger' | 'customer' | 'supplier'

export default function Accounts() {
  const me = useMe()
  const [params, setParams] = useSearchParams()
  if (me.kind !== 'staff') return <List />
  const charts = params.get('ansicht') === 'rahmen'
  const tabs = <Tabs value={charts ? 'charts' : 'accounts'} onChange={(v) => setParams(v === 'charts' ? { ansicht: 'rahmen' } : {}, { replace: true })} items={[{ value: 'accounts', label: 'Konten' }, { value: 'charts', label: 'Kontenrahmen' }]} />
  return charts ? <Charts tabs={tabs} /> : <List tabs={tabs} />
}

function List({ tabs }: { tabs?: ReactNode }) {
  const client = useClient()
  const period = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [, navigate] = useLocation()
  const [kind, setKind] = useState<Kind>('ledger')
  const [search, setSearch] = useState('')
  const [all, setAll] = useState(false)
  const [adding, setAdding] = useState(false)
  const { data } = api.booking.accounts.use({ clientId: client.id, fiscalYearId: period.year.id, from: period.from, to: period.to })

  const rows = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    return data?.filter((a) => (kind === 'ledger' ? a.kind !== 'customer' && a.kind !== 'supplier' : a.kind === kind) && (all || a.used || a.own || words.length > 0) && words.every((w) => a.nr.startsWith(w) || a.name.toLowerCase().includes(w)))
  }, [data, kind, search, all])

  const columns = useMemo<Column<AccountLine>[]>(
    () => [
      { key: 'nr', label: 'Konto', width: 84, className: 'font-medium' },
      { key: 'name', label: 'Bezeichnung', className: 'max-w-[420px]', render: (a) => <span className="block truncate" title={a.name}>{a.name}</span> },
      { key: 'before', label: 'Anfangssaldo', type: 'money', width: 150, wide: true, render: (a) => (a.used ? <Saldo cents={a.before} className="text-muted" /> : null) },
      { key: 'debit', label: 'Soll', type: 'money', width: 130, total: true, wide: true, render: (a) => (a.debit ? formatCents(a.debit) : null) },
      { key: 'credit', label: 'Haben', type: 'money', width: 130, total: true, wide: true, render: (a) => (a.credit ? formatCents(a.credit) : null) },
      { key: 'balance', label: 'Saldo', type: 'money', width: 150, render: (a) => (a.used ? <Saldo cents={a.balance} /> : null) },
    ],
    [],
  )
  const range = `year=${period.year.id}&from=${period.from}&to=${period.to}`

  return (
    <Page title="Konten" hint={period.label} actions={
      <>
        <Output files={[{ label: 'Alle Kontenblätter als PDF', href: fileUrl(`booking/${client.id}/accounts.pdf?${range}`) }, { label: 'Alle Kontenblätter für Excel', href: fileUrl(`booking/${client.id}/accounts.xlsx?${range}`) }]} />
        {mayWrite && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>Neues Konto</Button>}
      </>
    }>
      {tabs}
      <Toolbar>
        <Segmented label="Art" value={kind} onChange={setKind} items={[{ value: 'ledger', label: 'Sachkonten' }, { value: 'customer', label: 'Debitoren' }, { value: 'supplier', label: 'Kreditoren' }]} />
        <SearchInput value={search} onChange={setSearch} placeholder="Nummer oder Name" />
        {kind === 'ledger' && <Checkbox label="Auch Konten ohne Buchungen" checked={all} onChange={setAll} />}
        <Spacer />
        {rows && <span className="text-sm text-muted">{rows.length === 1 ? 'Ein Konto' : `${rows.length.toLocaleString('de-DE')} Konten`}</span>}
      </Toolbar>
      <Card flush className="overflow-hidden">
        <Table rows={rows} columns={columns} rowKey={(a) => a.nr} onRow={(a) => navigate(`/konten/${a.nr}`)} height="calc(100dvh - 255px)"
          empty={<Empty title={search ? 'Kein Konto gefunden' : 'Noch nichts gebucht'} action={!search && kind !== 'ledger' && <Button href="/adressen">Adressen öffnen</Button>}>{search ? 'Suchen Sie nach dem Anfang der Nummer oder einem Teil des Namens.' : 'Hier stehen die Konten, auf denen in diesem Jahr gebucht ist.'}</Empty>} />
      </Card>
      {adding && <AccountForm account={null} onClose={() => setAdding(false)} />}
    </Page>
  )
}
