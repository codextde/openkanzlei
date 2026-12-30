import { FileSpreadsheet, FileText, KeyRound } from 'lucide-react'
import { api } from '../../../api.ts'
import { useClient } from '../../../context.tsx'
import { Badge, Button, Card, Empty, Table } from '../../../kit/index.ts'
import { file, type UnitRow } from './shared.tsx'

/** From the contract to the entry in the land register. */
export default function Transfers() {
  const client = useClient()
  const { data } = api.industry.devSites.use({ clientId: client.id })
  const rows = data?.flatMap((s) => s.units).filter((u) => u.contractOn)
  return (
    <Card flush title="Übergabe und Grundbuch" actions={rows && rows.length > 0 && <><Button icon={FileSpreadsheet} href={file(client.id, 'report/transfers?format=xlsx')}>Excel</Button><Button icon={FileText} href={file(client.id, 'report/transfers')}>PDF</Button></>}>
      <Table<UnitRow>
        rows={rows} rowKey={(u) => u.id}
        empty={<Empty icon={KeyRound} title="Noch kein Kaufvertrag">Verkaufte Einheiten erscheinen hier mit Vertrag, Vormerkung, Übergabe und Eintragung.</Empty>}
        columns={[
          { key: 'nr', label: 'Einheit', render: (u) => <span className="block py-1.5"><span className="font-medium">{u.nr} {u.name}</span><span className="block text-sm text-muted">{u.site}, {u.buyer}</span></span> },
          { key: 'total', label: 'Preis', type: 'money', total: true },
          { key: 'contractOn', label: 'Kaufvertrag', type: 'date', wide: true },
          { key: 'noticeOn', label: 'Vormerkung', type: 'date', wide: true },
          { key: 'handoverOn', label: 'Übergabe', type: 'date' },
          { key: 'registeredOn', label: 'Grundbuch', type: 'date', wide: true },
          { key: 'state', label: 'Stand', sortable: false, wide: true, render: (u) => (u.registeredOn ? <Badge tone="good">Eingetragen</Badge> : u.handoverOn ? <Badge tone="warn">Eintragung offen</Badge> : <Badge>Im Bau</Badge>) },
        ]}
      />
      <p className="px-4 py-3 text-muted">Mit der Übergabe gehen Nutzen und Lasten auf den Käufer über. Umsatz und Gewinn entstehen an diesem Tag, nicht erst mit dem Grundbuch.</p>
    </Card>
  )
}
