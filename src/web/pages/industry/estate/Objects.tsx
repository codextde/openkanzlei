import { useState } from 'react'
import { Building2, Plus } from 'lucide-react'
import { formatDate, year } from '~/core/dates.ts'
import { sum } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient } from '../../../context.tsx'
import { Badge, Button, Card, Empty, Money, Stat, Stats, Table } from '../../../kit/index.ts'
import { ObjectForm } from './ObjectForm.tsx'
import { ObjectSheet } from './ObjectSheet.tsx'
import { areaText, Lines } from './shared.tsx'

type Row = Out<'industry', 'estateObjects'>[number]

export default function Objects() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [open, setOpen] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const { data } = api.industry.estateObjects.use({ clientId: client.id })
  const homes = data?.filter((o) => o.kind === 'house') ?? []
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>Objekt anlegen</Button>
  return (
    <>
      {data && data.length > 0 && (
        <Stats>
          <Stat label="Mieten im Monat" value={<Money cents={sum(homes.map((o) => o.monthly))} euro />} delta="mit Vorauszahlungen" />
          <Stat label="Vermietbare Fläche" value={areaText(sum(homes.map((o) => o.area)))} delta={`${sum(homes.map((o) => o.units))} Einheiten`} />
          <Stat label="Leerstand" value={sum(homes.map((o) => o.vacant))} tone={homes.some((o) => o.vacant) ? 'warn' : 'plain'} delta={homes.some((o) => o.vacant) ? 'Wohnungen ohne Mieter' : 'alles vermietet'} />
          <Stat label="Rückstände" value={<Money cents={sum(data.map((o) => o.arrears))} euro />} tone={data.some((o) => o.arrears > 0) ? 'bad' : 'plain'} />
        </Stats>
      )}
      <Card flush title="Objekte" actions={add}>
        <Table<Row>
          rows={data} rowKey={(o) => o.id} onRow={(o) => setOpen(o.id)} current={open}
          empty={<Empty icon={Building2} title="Noch kein Objekt" action={add}>Legen Sie ein Mietshaus oder eine Eigentümergemeinschaft mit ihren Einheiten an. Danach kommen Mieter, Mieten und Abrechnung.</Empty>}
          columns={[
            { key: 'name', label: 'Objekt', render: (o) => <Lines main={<span className="font-medium">{o.name}</span>} sub={[o.zip, o.city].filter(Boolean).join(' ')} /> },
            { key: 'kind', label: 'Art', wide: true, render: (o) => <Badge tone={o.kind === 'house' ? 'accent' : 'plain'}>{o.kind === 'house' ? 'Mietshaus' : 'Eigentümergemeinschaft'}</Badge> },
            { key: 'units', label: 'Einheiten', type: 'number' },
            { key: 'area', label: 'Fläche', type: 'number', wide: true, render: (o) => areaText(o.area) },
            { key: 'monthly', label: 'Im Monat', type: 'money', total: true },
            { key: 'arrears', label: 'Offen', type: 'money', total: true, render: (o) => <Money cents={o.arrears} blankZero className={o.arrears > 0 ? 'text-bad' : undefined} /> },
            { key: 'pending', label: 'Abrechnung', wide: true, sortable: false, render: (o) => o.pending && <Badge tone="warn">{year(o.pending.to)} {o.kind === 'weg' ? 'offen' : `bis ${formatDate(o.pending.deadline)}`}</Badge> },
          ]}
        />
      </Card>
      {open !== null && <ObjectSheet id={open} onClose={() => setOpen(null)} />}
      {adding && <ObjectForm onClose={(id) => (setAdding(false), id && setOpen(id))} />}
    </>
  )
}
