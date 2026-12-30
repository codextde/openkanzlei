import { ClipboardCheck, FileText } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, fileUrl } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, Empty, Table } from '../../kit/index.ts'
import type { Book } from './shared.ts'

const time = (iso: string) => new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })

/** Closed days with their counts, each with its printable report. */
export function Closings({ book }: { book: Book }) {
  const client = useClient()
  const period = usePeriod()
  const range = { clientId: client.id, bookId: book.id, from: period.from, to: period.to }
  const { data } = api.cash.closings.use(range)
  const counts = api.cash.counts.use(range).data ?? []
  const single = counts.filter((c) => !data?.rows.some((r) => r.countId === c.id))
  const report = (day: string) => <Button size="sm" look="quiet" icon={FileText} aria-label={`Kassenbericht vom ${formatDate(day)}`} href={`${fileUrl(`cash/${client.id}/${book.id}/pdf`)}?from=${day}&to=${day}`} />
  const difference = (n: number) => (n === 0 ? <Badge tone="good">stimmt</Badge> : <Badge tone={n < 0 ? 'bad' : 'warn'}>{formatEuro(n)}</Badge>)
  return (
    <>
      {data?.broken && <Callout tone="bad" title={`Die Prüfsumme ab dem ${formatDate(data.broken)} stimmt nicht`}>Jemand hat Kassendaten außerhalb des Programms verändert. Bitte die letzte Sicherung prüfen.</Callout>}
      <Card flush title="Tagesabschlüsse">
        <Table rows={data?.rows} rowKey={(c) => c.id} height="calc(100dvh - 330px)" empty={<Empty icon={ClipboardCheck} title="Noch kein Tag abgeschlossen">Mit dem Abschluss bekommen die Zeilen ihre Nummer und lassen sich nicht mehr ändern.</Empty>} columns={[
          { key: 'date', label: 'Tag', type: 'date', width: 110 }, { key: 'income', label: 'Einnahmen', type: 'money', wide: true, width: 120 }, { key: 'expense', label: 'Ausgaben', type: 'money', wide: true, width: 120 }, { key: 'balance', label: 'Bestand', type: 'money', width: 120 },
          { key: 'count', label: 'Zählung', width: 130, sortable: false, render: (c) => { const count = counts.find((k) => k.id === c.countId); return count ? difference(count.total - count.expected) : <span className="text-faint">nicht gezählt</span> } },
          { key: 'closedAt', label: 'Abgeschlossen', wide: true, render: (c) => <span className="text-muted">{time(c.closedAt)}{c.closedBy ? `, ${c.closedBy}` : ''}</span> }, { key: 'pdf', label: '', width: 50, sortable: false, render: (c) => report(c.date) },
        ]} />
      </Card>
      {single.length > 0 && <Card flush title="Weitere Zählungen"><Table rows={single} rowKey={(c) => c.id} columns={[{ key: 'date', label: 'Tag', type: 'date', width: 110 }, { key: 'countedBy', label: 'Gezählt von' }, { key: 'total', label: 'Gezählt', type: 'money', width: 120 }, { key: 'expected', label: 'Laut Buch', type: 'money', width: 120, wide: true }, { key: 'difference', label: 'Differenz', width: 120, render: (c) => difference(c.total - c.expected) }]} /></Card>}
    </>
  )
}
