import { api } from '../../api.ts'
import { Badge, Card, Details, Table } from '../../kit/index.ts'

const when = (iso: string) => new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

/** Every request that left the house; what stood in it is not kept. */
export function Calls({ purposes }: { purposes: Record<string, string> }) {
  return <Card title="Was zuletzt gesendet wurde"><Details label="Letzte 100 Anfragen zeigen"><List purposes={purposes} /></Details></Card>
}
function List({ purposes }: { purposes: Record<string, string> }) {
  const { data } = api.assistant.calls.use()
  return (
    <Table rows={data} rowKey={(c) => c.id} height={420} columns={[
      { key: 'at', label: 'Wann', width: 120, render: (c) => when(c.at) },
      { key: 'purpose', label: 'Wofür', width: 150, render: (c) => <>{purposes[c.purpose] ?? c.purpose}{c.error && <> <Badge tone="bad">Fehler</Badge></>}</> },
      { key: 'clientName', label: 'Mandant', render: (c) => c.clientName ?? 'ohne Mandant' },
      { key: 'userName', label: 'Wer', wide: true, render: (c) => c.userName ?? 'beim Lesen eines Belegs' },
      { key: 'model', label: 'Modell', wide: true, render: (c) => <span title={c.host}>{c.model}</span> },
      { key: 'masked', label: 'Ersetzt', width: 90, render: (c) => (c.masked ? 'ja' : 'nein') },
    ]} />
  )
}
