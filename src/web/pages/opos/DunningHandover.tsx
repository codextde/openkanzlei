import { Gavel } from 'lucide-react'
import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { overdueDays } from '~/core/opos/aging.ts'
import { api, fileUrl } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, confirm, Empty, Output, Spacer, Table, Toolbar } from '../../kit/index.ts'
import { levelNames, query } from './parts.tsx'

/** Claims for a collection agency or lawyer: list to hand over, and the mark that stops our own letters. */
export function DunningHandover() {
  const client = useClient()
  const mayDun = useCan('bank:write')
  const asOf = today()
  const all = api.opos.items.use({ clientId: client.id, kind: 'customer', asOf }).data
  const rows = all?.filter((i) => i.open > 0 && i.dueDate < asOf && (i.dunningLevel > 0 || i.collectionAt)).sort((a, b) => b.dunningLevel - a.dunningLevel || a.dueDate.localeCompare(b.dueDate))
  const [selected, setSelected] = useState<Set<string | number> | null>(null)
  const chosen = selected ?? new Set<string | number>(rows?.filter((i) => i.dunningLevel >= 3 && !i.collectionAt).map((i) => i.id))
  const ids = [...chosen].map(Number)
  const mark = api.opos.handover.useMutation({ success: (_, i) => (i.date ? 'Als übergeben vermerkt.' : 'Der Vermerk ist entfernt.'), onSuccess: () => setSelected(new Set()) })
  const link = (ending: string) => fileUrl(`opos/${client.id}/handover.${ending}?${query({ ids: ids.join(','), asOf })}`)
  const given = rows?.filter((i) => chosen.has(i.id)).every((i) => i.collectionAt)
  const handOver = async () => {
    if (await confirm({ title: 'Als übergeben vermerken?', text: 'Diese Posten werden nicht mehr gemahnt. In den offenen Posten bleiben sie stehen, bis Geld kommt oder sie ausgebucht werden.', action: 'Vermerken' })) mark.mutate({ clientId: client.id, ids, date: asOf })
  }
  return (
    <>
      <Toolbar>
        <p className="text-muted">Die Liste enthält Anschrift, Rechnungen, Mahnungen und Verzugszinsen bis heute.</p>
        <Spacer />
        {ids.length > 0 && <Output files={[{ label: 'PDF', href: link('pdf') }, { label: 'CSV', href: link('csv') }]} />}
        {mayDun && ids.length > 0 && (given ? <Button onClick={() => mark.mutate({ clientId: client.id, ids, date: null })}>Vermerk entfernen</Button> : <Button look="primary" icon={Gavel} onClick={() => void handOver()}>Als übergeben vermerken</Button>)}
      </Toolbar>
      <Card flush className="overflow-hidden">
        <Table rows={rows} rowKey={(i) => i.id} selection={{ selected: chosen, onChange: setSelected }} empty={<Empty icon={Gavel} title="Keine gemahnten Forderungen offen">Hier stehen Posten ab der ersten Mahnung. Nach der dritten sind sie schon ausgewählt.</Empty>} columns={[
          { key: 'name', label: 'Kunde' }, { key: 'doc1', label: 'Rechnung', width: 120 }, { key: 'dueDate', label: 'Fällig', type: 'date', width: 100, wide: true }, { key: 'days', label: 'Tage', type: 'number', width: 70, wide: true, value: (i) => overdueDays(i.dueDate, asOf) },
          { key: 'level', label: 'Stand', width: 210, wide: true, value: (i) => i.dunningLevel, render: (i) => (i.collectionAt ? <Badge tone="bad">übergeben am {formatDate(i.collectionAt)}</Badge> : levelNames[i.dunningLevel]) },
          { key: 'open', label: 'Offen', type: 'money', width: 120, total: true },
        ]} />
      </Card>
    </>
  )
}
