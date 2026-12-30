import { useLocation } from 'wouter'
import { api } from '../../api.ts'
import { Card, Table } from '../../kit/index.ts'

/** Clients whose bank lines wait for booking, the oldest first. */
export function WaitingCard() {
  const { data } = api.bank.waiting.use({})
  const [, navigate] = useLocation()
  if (!data?.length) return null
  return (
    <Card title="Bankumsätze zu buchen" flush>
      <Table rows={data} rowKey={(r) => r.clientId} onRow={(r) => navigate(`/m/${r.clientId}/bank`)} height={320} columns={[
        { key: 'name', label: 'Mandant' },
        { key: 'open', label: 'Offen', type: 'number', width: 80 },
        { key: 'oldest', label: 'Seit', type: 'date', width: 100 },
        { key: 'last', label: 'Auszug bis', type: 'date', width: 108, wide: true },
      ]} />
    </Card>
  )
}
