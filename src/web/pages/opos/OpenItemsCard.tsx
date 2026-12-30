import { bucketLabels } from '~/core/opos/aging.ts'
import { sum } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Card, Chart } from '../../kit/index.ts'
import { useAsOf } from './parts.tsx'

/** How long the open invoices wait. The sums stand at the top of the overview; stays away where nothing is open. */
export function OpenItemsCard() {
  const { id } = useClient()
  const asOf = useAsOf()
  const customers = api.opos.overview.use({ clientId: id, kind: 'customer', asOf }).data
  const suppliers = api.opos.overview.use({ clientId: id, kind: 'supplier', asOf }).data
  if (!customers || !suppliers || customers.length + suppliers.length === 0) return null
  const buckets = (rows: typeof customers) => bucketLabels.map((_, i) => sum(rows.map((r) => r.buckets[i]!)))
  return (
    <Card title="Offene Posten nach Alter" actions={<Button size="sm" look="quiet" className="-mr-2" href="/op">Öffnen</Button>}>
      <Chart height={170} labels={[...bucketLabels]} series={[{ label: 'Kunden', values: buckets(customers) }, { label: 'Lieferanten', values: buckets(suppliers) }]} />
    </Card>
  )
}
