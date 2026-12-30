import { formatDate } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { lineKind } from '~/server/modules/taxes/collectLines.ts'
import { api, documentUrl } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Callout, Dialog, Table } from '../../kit/index.ts'
import type { ReturnData } from './useReturn.ts'

type Paper = ReturnData['papers'][number]
/** Amounts the client has collected and that are not in the return yet. */
export const untaken = (p: Paper) => p.receipts.filter((r) => !r.takenAt && r.amount)
export const canTake = (p: Paper): boolean => Boolean(lineKind(p.key).purposes) && untaken(p).length > 0

export const ReceiptNote = ({ paper }: { paper: Paper }) => {
  if (!paper.receipts.length) return null
  const [all, fresh] = [paper.receipts, untaken(paper)]
  const amount = sum(all.map((r) => r.amount ?? 0))
  return <span className="block text-sm text-muted">{all.length === 1 ? 'Ein Beleg' : `${all.length} Belege`} vom Mandanten{amount ? `, ${formatEuro(amount)}` : ''}{fresh.length > 0 && fresh.length < all.length ? `, davon neu ${formatEuro(sum(fresh.map((r) => r.amount!)))}` : ''}</span>
}

/** What the client has collected for one line, before the amounts go into the return. */
export function TakeReceipts({ data, paper, onClose }: { data: ReturnData; paper: Paper; onClose: () => void }) {
  const client = useClient()
  const { purposes, part } = lineKind(paper.key)
  const fresh = untaken(paper)
  const noPart = part && paper.key === 'household' ? fresh.filter((r) => !r.part).length : 0
  const take = api.taxes.takeReceipts.useMutation({ success: (o) => `${o.taken === 1 ? 'Ein Beleg' : `${o.taken} Belege`} mit ${formatEuro(o.amount)} übernommen`, onSuccess: onClose })
  return (
    <Dialog open size="lg" title={paper.title} hint="Vom Mandanten gesammelt" onClose={onClose}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={take.isPending} disabled={!fresh.length} onClick={() => take.mutate({ clientId: client.id, id: data.id, key: paper.key })}>{formatEuro(sum(fresh.map((r) => r.amount!)))} übernehmen</Button></>}>
      <div className="grid gap-3">
        {noPart > 0 && <Callout tone="warn">{noPart === 1 ? 'Bei einer Rechnung' : `Bei ${noPart} Rechnungen`} fehlt der Lohnanteil. Bitte nach der Übernahme im Feld „Arbeits-, Fahrt- und Maschinenkosten“ nachtragen.</Callout>}
        <Table rows={paper.receipts} rowKey={(r) => r.id} columns={[
          { key: 'date', label: 'Bezahlt', type: 'date', render: (r) => formatDate(r.date) },
          { key: 'note', label: 'Beleg', render: (r) => <>{r.documentId ? <a className="text-accent" href={documentUrl(client.id, r.documentId)} target="_blank" rel="noreferrer">{r.note ?? r.name}</a> : (r.note ?? 'Ohne Beleg')}{r.takenAt && <span className="ml-2"><Badge tone="good">übernommen</Badge></span>}</> },
          { key: 'purpose', label: 'Wofür', render: (r) => (r.purpose ? purposes?.[r.purpose] : ''), wide: true },
          ...(part ? [{ key: 'part', label: part, type: 'money' as const }] : []),
          { key: 'amount', label: 'Betrag', type: 'money', total: true },
        ]} />
        <p className="text-sm text-muted">Die Beträge kommen zu dem hinzu, was in der Erklärung schon steht. Danach kann der Mandant diese Belege nicht mehr ändern.</p>
      </div>
    </Dialog>
  )
}
