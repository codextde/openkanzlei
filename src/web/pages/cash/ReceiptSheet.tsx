import { receiptTypes } from '~/core/cash/export.ts'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Callout, Facts, Sheet, Spinner, Table } from '../../kit/index.ts'

const moment = (iso: string) => (iso ? `${formatDate(iso.slice(0, 10))}, ${iso.slice(11)} Uhr` : '')
const percent = (rate: number) => `${rate.toLocaleString('de-DE')} %`

/** One receipt of a till as it stands in the export. */
export function ReceiptSheet({ id, onOpen, onClose }: { id: number; onOpen: (id: number) => void; onClose: () => void }) {
  const { data: r } = api.cash.receipt.use({ clientId: useClient().id, id }, { keepPrevious: false })
  if (!r) return <Sheet open title="Kassenbeleg" onClose={onClose}><Spinner /></Sheet>
  return (
    <Sheet open title={`Beleg ${r.number}`} hint={`${r.register}, Abschluss ${r.closing} vom ${formatDate(r.date)}`} onClose={onClose}>
      <div className="grid grid-cols-1 gap-5">
        {r.original && <Callout title={`Hebt Beleg ${r.original.number} auf`} actions={<Button size="sm" onClick={() => onOpen(r.original!.id)}>Ansehen</Button>} />}
        {r.takenBackBy && <Callout tone="warn" title={`Aufgehoben durch Beleg ${r.takenBackBy.number}`} actions={<Button size="sm" onClick={() => onOpen(r.takenBackBy!.id)}>Ansehen</Button>} />}
        {r.voids && !r.original && <Callout tone="warn" title="Der aufgehobene Beleg ist nicht geladen">Er hat in der Kasse die Nummer {r.voids}.</Callout>}
        {r.tseError && <Callout tone="bad" title="Die TSE hat einen Fehler gemeldet">{r.tseError}</Callout>}
        <Table rows={r.lines.map((l, i) => ({ ...l, id: i }))} rowKey={(l) => l.id} empty={<p className="text-muted">Der Export enthält keine Positionen zu diesem Beleg.</p>} columns={[
          { key: 'text', label: 'Position', sortable: false, render: (l) => <div className="py-1"><span className={l.void ? 'line-through text-muted' : ''}>{l.quantity !== 1 && `${l.quantity.toLocaleString('de-DE')} × `}{l.text || l.type}</span>{l.void && <span className="ml-2"><Badge tone="warn">gestrichen</Badge></span>}{l.discount > 0 && <div className="text-sm text-muted">nach {formatEuro(l.discount)} Rabatt</div>}</div> },
          { key: 'rate', label: 'USt', width: 70, sortable: false, render: (l) => (l.rate === null ? 'gemischt' : percent(l.rate)) }, { key: 'gross', label: 'Betrag', type: 'money', width: 90, sortable: false, render: (l) => <span className={l.void ? 'line-through text-muted' : ''}>{formatEuro(l.gross)}</span> },
        ]} />
        <Facts items={[
          ['Gesamt', <strong key="g">{formatEuro(r.gross)}</strong>], ...r.taxes.filter((t) => t.tax !== 0).map((t): [string, string] => [`darin ${percent(t.rate)} Umsatzsteuer`, formatEuro(t.tax)]), ...r.payments.map((p): [string, string] => [`bezahlt: ${p.name || p.type}`, formatEuro(p.amount)]),
        ]} />
        <Facts items={[['Art', `${receiptTypes[r.type] ?? r.type}${r.void ? ', Storno' : ''}${r.name ? `, ${r.name}` : ''}`], ['Beginn', moment(r.start)], ['Ende', moment(r.end)], ['Bediener', r.operator], ['Tisch oder Bereich', r.place], ['Notiz', r.note], ['Nummer in der Kasse', r.uid], ['Transaktion der TSE', r.tseNumber?.toLocaleString('de-DE') ?? 'keine'], ['Signaturzähler', r.tseCounter?.toLocaleString('de-DE')]]} />
      </div>
    </Sheet>
  )
}
