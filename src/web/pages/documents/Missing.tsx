import { useState } from 'react'
import { FileQuestion } from 'lucide-react'
import { useLocation } from 'wouter'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Card, Empty, Page, SearchInput, Table, Toolbar } from '../../kit/index.ts'

type Row = Out<'documents', 'missing'>[number]

/** Input tax was claimed, but no invoice lies behind the entry (§ 15 Abs. 1 Nr. 1 UStG). */
export default function Missing() {
  const client = useClient()
  const [, go] = useLocation()
  const period = usePeriod()
  const mayWrite = useCan('belege:write')
  const [search, setSearch] = useState('')
  const { data } = api.documents.missing.use({ clientId: client.id, from: period.from, to: period.to })
  const ask = api.documents.requestDocument.useMutation({ success: 'Beim Mandanten angefordert' })
  const words = search.toLowerCase()
  const rows = data?.filter((r) => `${r.text} ${r.doc1} ${r.account} ${r.contra}`.toLowerCase().includes(words))
  return (
    <Page title="Fehlende Belege" hint={`Buchungen mit Vorsteuer, zu denen keine Rechnung vorliegt, ${period.label}`}>
      <Toolbar><SearchInput value={search} onChange={setSearch} placeholder="Text, Nummer oder Konto" /></Toolbar>
      <Card flush>
        <Table<Row> rows={rows} rowKey={(r) => r.id} height="calc(100dvh - 240px)"
          empty={<Empty icon={FileQuestion} title={search ? 'Nichts gefunden' : 'Es fehlt kein Beleg'}>{search ? 'Versuchen Sie ein anderes Wort.' : 'Zu jeder Buchung mit Vorsteuer liegt eine Rechnung vor. Ohne Rechnung gibt es keinen Vorsteuerabzug.'}</Empty>}
          columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 104 },
            { key: 'text', label: 'Buchungstext', render: (r) => <span className="truncate">{r.text}</span> },
            { key: 'doc1', label: 'Belegnummer', wide: true, width: 130, className: 'whitespace-nowrap' },
            { key: 'account', label: 'Soll', wide: true, width: 90, value: (r) => (r.side === 'S' ? r.account : r.contra) },
            { key: 'contra', label: 'Haben', wide: true, width: 90, value: (r) => (r.side === 'S' ? r.contra : r.account) },
            { key: 'amount', label: 'Betrag', type: 'money', width: 110 },
            { key: 'ask', label: '', width: 140, className: 'text-right', sortable: false, render: (r) => (r.answerId ? <Button size="sm" look="primary" onClick={() => go(`/belege/${r.answerId}`)}>Beleg prüfen</Button> : r.asked === 'answered' ? <Button size="sm" onClick={() => go('/anfragen')}>Antwort lesen</Button> : r.asked ? <Badge tone="warn">angefordert</Badge> : mayWrite && <Button size="sm" disabled={ask.isPending} onClick={() => ask.mutate({ clientId: client.id, entryId: r.id })}>Anfordern</Button>) },
          ]} />
      </Card>
      {data?.length === 500 && <p className="text-sm text-muted">Es werden die 500 neuesten gezeigt. Wählen Sie oben einen Monat, um weitere zu sehen.</p>}
    </Page>
  )
}
