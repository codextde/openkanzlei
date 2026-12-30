import { Coins, RefreshCw } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, Empty, Money, Spinner, Stat, Stats, Table } from '../../kit/index.ts'
import { inCurrency, rateText, useUntil } from './parts.tsx'

const kinds = { bank: 'Bankkonto', customer: 'Kunde', supplier: 'Lieferant' }

/** What the client holds and owes in other currencies, and what it is worth at the rate of the ECB. */
export function RatesTab() {
  const client = useClient()
  const mayWrite = useCan('bank:write')
  const asOf = useUntil()
  const { data } = api.bank.foreign.use({ clientId: client.id, asOf })
  const load = api.bank.loadRates.useMutation({ success: 'Die Kurse sind auf dem neuesten Stand.' })
  if (!data) return <Spinner />
  if (data.rates.length === 0) return <Card><Empty icon={Coins} title="Alles in Euro">Sobald ein Bankkonto, ein Kontoauszug oder eine Rechnung auf eine andere Währung lautet, stehen hier die Kurse der EZB und der Wert in Euro.</Empty></Card>
  const change = sum(data.positions.map((p) => (p.value === null ? 0 : p.value - p.euro)))
  return (
    <>
      <Stats>
        {data.rates.map((r) => <Stat key={r.currency} label={`1 Euro in ${r.currency}`} value={r.rate ? rateText(r.rate.rate) : 'kein Kurs'} delta={r.rate ? `EZB, ${formatDate(r.rate.date)}` : 'Euro bei der Buchung eintragen'} tone={r.rate ? 'plain' : 'warn'} />)}
      </Stats>
      <Card flush className="overflow-hidden" title={`Bestände in fremder Währung am ${formatDate(asOf)}`} actions={mayWrite && <Button size="sm" icon={RefreshCw} busy={load.isPending} onClick={() => load.mutate({ clientId: client.id })}>Kurse laden</Button>}>
        <Table rows={data.positions} rowKey={(p) => `${p.account}:${p.entryId}`} height="calc(100dvh - 400px)" empty={<Empty title="Nichts offen">Konten und Rechnungen in fremder Währung sind ausgeglichen.</Empty>} columns={[
          { key: 'name', label: 'Konto', render: (p) => <div className="py-1 min-w-0 max-w-[24ch] md:max-w-[40ch]"><div className="truncate">{p.name}{p.doc1 && <span className="text-muted">, {p.doc1}</span>}</div><div className="text-sm text-muted">{kinds[p.kind]} {p.account}{p.dueDate && `, fällig ${formatDate(p.dueDate)}`}</div></div> },
          { key: 'fxAmount', label: 'Betrag', type: 'money', width: 140, render: (p) => <span className="whitespace-nowrap tabular-nums">{inCurrency(p.fxAmount, p.currency)}</span> },
          { key: 'euro', label: 'In den Büchern', type: 'money', width: 130, wide: true },
          { key: 'value', label: 'Zum Kurs', type: 'money', width: 124, wide: true, render: (p) => (p.value === null ? <Badge tone="warn">kein Kurs</Badge> : <Money cents={p.value} />) },
          { key: 'change', label: 'Unterschied', type: 'money', width: 116, value: (p) => (p.value === null ? null : p.value - p.euro), render: (p) => p.value !== null && <Money cents={p.value - p.euro} signed /> },
        ]} />
      </Card>
      <p className="text-muted">{change === 0 ? '' : `Zum Kurs dieses Tages wäre alles zusammen ${formatEuro(Math.abs(change))} ${change > 0 ? 'mehr' : 'weniger'} wert. `}Gebucht wird das nicht laufend, sondern beim Bezahlen als Kursdifferenz und im Jahresabschluss mit der Umrechnung nach § 256a HGB.</p>
    </>
  )
}
