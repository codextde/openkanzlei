import { useState } from 'react'
import { FileUp, Plus, ReceiptText, UsersRound } from 'lucide-react'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Card, Empty, Page, SearchInput, Table, Toolbar } from '../../kit/index.ts'
import { CustomerSheet } from './CustomerForm.tsx'
import { ImportDialog } from './ImportDialog.tsx'
import type { Customer } from './shared.tsx'

export default function Customers() {
  const client = useClient()
  const mayWrite = useCan('auftrag:write')
  const list = api.invoicing.customers.use({ clientId: client.id })
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<Customer | 'new' | null>(null)
  const [importing, setImporting] = useState(false)
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const rows = list.data?.filter((c) => words.every((w) => `${c.name} ${c.account} ${c.customerNumber} ${c.city} ${c.email}`.toLowerCase().includes(w)))
  return (
    <Page title="Kunden" hint="Adressen, Zahlungsziele und Rechnungsformat" actions={mayWrite && <><Button icon={FileUp} onClick={() => setImporting(true)}>CSV einlesen</Button><Button look="primary" icon={Plus} onClick={() => setOpen('new')}>Neuer Kunde</Button></>}>
      <Toolbar><SearchInput value={search} onChange={setSearch} placeholder="Name, Nummer, Ort" /></Toolbar>
      <Card flush>
        <Table rows={rows} rowKey={(c) => c.id} height="calc(100dvh - 210px)" onRow={mayWrite ? setOpen : undefined} empty={<Empty icon={UsersRound} title={list.data?.length ? 'Nichts gefunden' : 'Noch kein Kunde'} action={mayWrite && !list.data?.length && <Button icon={Plus} onClick={() => setOpen('new')}>Neuer Kunde</Button>}>Kunden lassen sich auch direkt beim Schreiben einer Rechnung anlegen.</Empty>}
          columns={[
            { key: 'account', label: 'Nummer', width: 100, value: (c) => c.customerNumber || c.account, wide: true }, { key: 'name', label: 'Name' }, { key: 'city', label: 'Ort', wide: true }, { key: 'email', label: 'E-Mail', wide: true, render: (c) => <span className="text-muted">{c.email}</span> },
            { key: 'termDays', label: 'Zahlungsziel', type: 'number', width: 120, wide: true, render: (c) => (c.termDays === null ? null : `${c.termDays} Tage`) }, { key: 'turnover', label: 'Umsatz 12 Monate, netto', type: 'money', width: 190, total: true },
            ...(mayWrite ? [{ key: 'new', label: '', width: 44, sortable: false, render: (c: Customer) => <Button size="sm" look="quiet" icon={ReceiptText} aria-label={`Rechnung an ${c.name}`} href={`/rechnungen/neu?kunde=${c.id}`} /> }] : []),
          ]} />
      </Card>
      {open && <CustomerSheet customer={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
      {importing && <ImportDialog kind="customers" onClose={() => setImporting(false)} />}
    </Page>
  )
}
