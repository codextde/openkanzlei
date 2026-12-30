import { Landmark, Plus } from 'lucide-react'
import { useState } from 'react'
import { useLocation, useSearchParams } from 'wouter'
import { formatIban } from '~/core/checks.ts'
import { formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, Empty, Money, Page, Table, Tabs } from '../../kit/index.ts'
import { AccountSheet } from './AccountSheet.tsx'
import { EbicsTab } from './EbicsTab.tsx'
import { type Account, kindNames } from './parts.tsx'
import { RatesTab } from './RatesTab.tsx'
import { RulesTab } from './RulesTab.tsx'
import { StatementsTab } from './StatementsTab.tsx'

const views = ['konten', 'auszuege', 'regeln', 'waehrungen', 'ebics'] as const
type View = (typeof views)[number]

export default function Accounts() {
  const client = useClient()
  const [, navigate] = useLocation()
  const [params, setParams] = useSearchParams()
  const view = views.find((v) => v === params.get('ansicht')) ?? 'konten'
  const mayWrite = useCan('bank:write')
  const { data } = api.bank.accounts.use({ clientId: client.id })
  const [open, setOpen] = useState<Account | 'new' | null>(null)
  return (
    <Page title="Bankkonten" actions={view === 'konten' && mayWrite && <Button icon={Plus} onClick={() => setOpen('new')}>Bankkonto</Button>}>
      <Tabs<View> value={view} onChange={(v) => setParams(v === 'konten' ? {} : { ansicht: v }, { replace: true })} items={[{ value: 'konten', label: 'Konten' }, { value: 'auszuege', label: 'Kontoauszüge' }, { value: 'regeln', label: 'Regeln' }, { value: 'waehrungen', label: 'Währungen' }, { value: 'ebics', label: 'Direkt zur Bank' }]} />
      {view === 'konten' && (
        <Card flush className="overflow-hidden">
          <Table rows={data} rowKey={(a) => a.id} onRow={(a) => (mayWrite ? setOpen(a) : navigate(`/bank?konto=${a.id}`))} empty={<Empty icon={Landmark} title="Noch kein Bankkonto" action={mayWrite && <Button look="primary" onClick={() => setOpen('new')}>Bankkonto anlegen</Button>}>Das Konto lässt sich auch beim ersten Kontoauszug mit anlegen.</Empty>} columns={[
            { key: 'name', label: 'Konto', render: (a) => <div className="py-1 min-w-0"><div className="flex items-center gap-2"><span className="truncate">{a.name}</span>{a.currency !== 'EUR' && <Badge>{a.currency}</Badge>}{a.trust && <Badge>Anderkonto</Badge>}{!a.active && <Badge>nicht mehr genutzt</Badge>}</div><div className="text-sm text-muted">{a.iban ? formatIban(a.iban) : kindNames[a.kind]}</div></div> },
            { key: 'account', label: 'Sachkonto', width: 96, wide: true },
            { key: 'last', label: 'Auszug bis', width: 110, wide: true, value: (a) => a.last, render: (a) => formatDate(a.last) },
            { key: 'balance', label: 'Bank', type: 'money', width: 124, render: (a) => <Money cents={a.balance} signed /> },
            { key: 'ledger', label: 'Buchhaltung', type: 'money', width: 124, wide: true, render: (a) => <Money cents={a.ledger} signed /> },
            { key: 'difference', label: 'Unterschied', type: 'money', width: 120, wide: true, render: (a) => (a.difference === 0 ? <Badge tone="good">stimmt</Badge> : <Money cents={a.difference} />) },
            { key: 'open', label: 'Zu buchen', type: 'number', width: 104, render: (a) => (a.open ? <Button size="sm" href={`/bank?konto=${a.id}`}>{a.open} offen</Button> : null) },
          ]} />
        </Card>
      )}
      {view === 'auszuege' && <StatementsTab />}
      {view === 'regeln' && <RulesTab />}
      {view === 'waehrungen' && <RatesTab />}
      {view === 'ebics' && <EbicsTab />}
      {open && <AccountSheet account={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </Page>
  )
}
