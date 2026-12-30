import { Check } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Callout, Card, Money, Spinner, Table } from '../../kit/index.ts'

export function Postings({ view }: { view: { month: string; runId: number | null; correction: boolean } }) {
  const client = useClient()
  const { data, error } = api.payroll.postings.use({ clientId: client.id, ...view })
  if (error) return <Callout tone="bad">{error.message}</Callout>
  if (!data) return <Spinner />
  const off = data.checks?.some((c) => c.run !== c.ledger)
  return (
    <>
      {data.checks ? (
        <Card title="Abstimmung" flush>
          {off && <div className="px-4 pt-3"><Callout tone="bad">Abrechnung und Buchführung stimmen nicht überein. Wurde eine Lohnbuchung von Hand geändert?</Callout></div>}
          <Table rows={data.checks} rowKey={(c) => c.label} columns={[
            { key: 'label', label: 'Wert', sortable: false }, { key: 'run', label: 'Abrechnung', type: 'money', sortable: false }, { key: 'ledger', label: 'Buchführung', type: 'money', sortable: false },
            { key: 'diff', label: 'Unterschied', type: 'money', sortable: false, render: (c) => (c.run === c.ledger ? <Check size={16} className="inline text-good" aria-label="stimmt" /> : <Money cents={c.run - c.ledger} className="text-bad" />) },
          ]} />
        </Card>
      ) : <p className="text-muted">{data.bookedAt === null && 'So wird gebucht, sobald der Monat festgeschrieben ist.'}</p>}
      <Card title={data.bookedAt ? `Gebucht am ${formatDate(data.bookedAt.slice(0, 10))}` : 'Buchungsvorschau'} flush>
        <Table rows={data.items.map((p, i) => ({ ...p, i }))} rowKey={(p) => p.i} columns={[
          { key: 'debit', label: 'Soll', render: (p) => <>{p.debit} <span className="text-muted">{p.debitName}</span></> },
          { key: 'credit', label: 'Haben', render: (p) => <>{p.credit} <span className="text-muted">{p.creditName}</span></> },
          { key: 'text', label: 'Text', wide: true }, { key: 'cost', label: 'KOST1', width: 80, wide: true }, { key: 'amount', label: 'Betrag', type: 'money', width: 120 },
        ]} />
      </Card>
    </>
  )
}
