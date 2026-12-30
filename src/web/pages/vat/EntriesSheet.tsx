import { Link } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { formatWhole, sum } from '~/core/money.ts'
import { periodLabel } from '~/core/vat/periods.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { downloadCsv, Empty, Output, Sheet, Spinner, Table } from '../../kit/index.ts'

/** Bookings behind one line of the return. */
export function EntriesSheet({ period, line, onClose }: { period: string; line: { kz: string; label: string }; onClose: () => void }) {
  const client = useClient()
  const { data } = api.vat.entries.use({ clientId: client.id, period, kz: line.kz }, { keepPrevious: false })
  const accounts = data ? [...Map.groupBy(data.filter((e) => !e.books), (e) => e.account)].map(([nr, list]) => ({ nr, name: list[0]!.accountName, count: list.length, amount: sum(list.map((e) => e.amount)) })) : []
  const save = () => data && downloadCsv(`Kz ${line.kz} ${period}.csv`, ['Datum', 'Beleg', 'Text', 'Konto', 'Gegenkonto', 'Betrag'], data.map((e) => [formatDate(e.date), e.doc1, e.text, e.account, e.contra, e.amount / 100]))
  return (
    <Sheet open onClose={onClose} size="lg" title={`Kennzahl ${line.kz}, ${periodLabel(period)}`} hint={line.label} footer={data?.length ? <Output files={[{ label: 'CSV', onSelect: save }]} /> : undefined}>
      {!data ? <Spinner /> : data.length === 0 ? <Empty title="Keine Buchungen">{line.kz === '39' ? 'Hier steht die abgegebene Sondervorauszahlung des Jahres.' : 'Zu dieser Zeile gibt es keine Buchungen, oder Ihnen fehlt das Recht, die Buchführung zu sehen.'}</Empty> : (
        <div className="grid gap-5 -mx-5">
          {accounts.length > 1 && (
            <Table rows={accounts} rowKey={(a) => a.nr} columns={[
              { key: 'nr', label: 'Konto', render: (a) => <Link className="hover:text-accent" href={`/konten/${a.nr}`}><span className="tabular-nums text-muted mr-2">{a.nr}</span>{a.name}</Link> },
              { key: 'count', label: 'Buchungen', type: 'number', width: 100, wide: true }, { key: 'amount', label: 'Betrag', type: 'money', width: 120, total: true },
            ]} />
          )}
          <Table rows={data} rowKey={(e) => `${e.books?.id ?? ''}|${e.entryId}${e.account}`} height="calc(100dvh - 200px)" columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 96 },
            { key: 'doc1', label: 'Beleg', width: 110, wide: true },
            { key: 'text', label: 'Text', render: (e) => (e.books ? <span className="block py-1">{e.text}<span className="block text-sm text-muted">{e.books.name}</span></span> : e.text) },
            { key: 'account', label: 'Konto', width: 74, wide: true, render: (e) => e.books ? <span className="tabular-nums">{e.account}</span> : <Link className="hover:text-accent tabular-nums" href={`/konten/${e.account}`}>{e.account}</Link> },
            { key: 'contra', label: 'Gegenkonto', width: 92, wide: true, render: (e) => <span className="tabular-nums">{e.contra}</span> },
            { key: 'amount', label: 'Betrag', type: 'money', width: 116, total: true },
          ]} />
          <p className="px-5 text-sm text-muted">In der Voranmeldung stehen volle Euro ohne Rundung: {formatWhole(Math.trunc(sum(data.map((e) => e.amount)) / 100) * 100)} €. Bei Steuerbeträgen zählen auch die Cent.</p>
        </div>
      )}
    </Sheet>
  )
}
