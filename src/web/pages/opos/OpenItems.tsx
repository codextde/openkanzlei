import { CheckCircle2, CircleDollarSign, MoreHorizontal } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useLocation, useSearchParams } from 'wouter'
import { bucketLabels } from '~/core/opos/aging.ts'
import { formatDate } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, type Column, DateInput, Details, Empty, Menu, Money, Output, Page, SearchInput, Segmented, Spacer, Stat, Stats, Table, toast, Toolbar } from '../../kit/index.ts'
import { ConfirmationDialog } from './ConfirmationDialog.tsx'
import { Confirmations } from './Confirmations.tsx'
import { NettingSheet } from './NettingSheet.tsx'
import { OpeningSheet } from './OpeningSheet.tsx'
import { type Kind, Level, OpenItemsTabs, query, useAsOf } from './parts.tsx'

type Row = Out<'opos', 'overview'>[number]

export default function OpenItemsPage() {
  const [params] = useSearchParams()
  return params.get('ansicht') === 'bestaetigungen' ? <Confirmations /> : <OpenItems />
}

function OpenItems() {
  const client = useClient()
  const [params, setParams] = useSearchParams()
  const [, navigate] = useLocation()
  const mayBook = useCan('rewe:write')
  const kind: Kind = params.get('art') === 'kreditoren' ? 'supplier' : 'customer'
  const standard = useAsOf()
  const [chosenDay, setChosenDay] = useState<string | null>(null)
  const asOf = chosenDay ?? standard
  const [search, setSearch] = useState('')
  const [late, setLate] = useState<'all' | 'late'>('all')
  const [selected, setSelected] = useState(new Set<string | number>())
  const [panel, setPanel] = useState<'confirm' | 'net' | 'opening' | null>(null)
  const { data } = api.opos.overview.use({ clientId: client.id, kind, asOf })
  const rows = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    return data?.filter((r) => (late === 'all' || r.overdue > 0) && words.every((w) => `${r.account} ${r.name}`.toLowerCase().includes(w)))
  }, [data, search, late])
  const all = data ?? []
  const open = sum(all.map((r) => r.open))
  const overdue = sum(all.map((r) => r.overdue))
  const list = (form: string, ending: string) => fileUrl(`opos/${client.id}/list.${ending}?${query({ kind, asOf, form })}`)
  const customer = kind === 'customer'
  const columns: Column<Row>[] = [
    { key: 'account', label: 'Konto', width: 84, wide: true },
    { key: 'name', label: 'Name', render: (r) => (
      <span className="flex flex-wrap md:flex-nowrap items-center gap-x-2 min-w-0 max-md:py-1.5">
        <span className="md:truncate">{r.name}</span>
        <Level level={r.level} />
        {r.blocked && <Badge>Mahnsperre</Badge>}
        {r.creditLimit !== null && r.open > r.creditLimit && <Badge tone="bad">Limit überschritten</Badge>}
      </span>
    ) },
    ...bucketLabels.map((label, i): Column<Row> => ({ key: `b${i}`, label, type: 'money', width: 118, wide: true, value: (r) => r.buckets[i]!, render: (r) => <Money cents={r.buckets[i]} blankZero signed />, total: true })),
    { key: 'open', label: 'Saldo', type: 'money', width: 124, render: (r) => <Money cents={r.open} signed className="font-medium" />, total: true },
  ]

  return (
    <Page title="Offene Posten" hint={`Stand ${formatDate(asOf)}`}
      actions={<>
        <Output files={[
          { label: 'OPOS-Liste als PDF', href: list('items', 'pdf') }, { label: 'OPOS-Liste für Excel', href: list('items', 'xlsx') },
          { label: 'Saldenliste als PDF', href: list('balances', 'pdf') }, { label: 'Saldenliste für Excel', href: list('balances', 'xlsx') },
        ]} />
        <Menu trigger={(p) => <Button {...p} icon={MoreHorizontal} aria-label="Weitere Funktionen" />} items={[
          { label: 'Saldenbestätigungen schreiben', onSelect: () => setPanel('confirm') },
          mayBook && { label: 'Kunden mit Lieferanten verrechnen', onSelect: () => setPanel('net') },
          mayBook && { label: 'Anfangsbestand erfassen', onSelect: () => setPanel('opening') },
        ]} />
        {customer && <Button look="primary" href="/mahnungen">Mahnungen</Button>}
      </>}>
      <OpenItemsTabs value="posten" />
      <Stats>
        <Stat label={customer ? 'Kunden schulden' : 'Wir schulden'} value={<Money cents={open} euro />} delta={`${sum(all.map((r) => r.count))} Posten auf ${all.length} Konten`} />
        <Stat label="Überfällig" value={<Money cents={overdue} euro />} delta={open > 0 ? `${Math.round((overdue / open) * 100)} % vom Saldo` : undefined} tone={overdue > 0 ? 'warn' : 'plain'} />
        <Stat label="Ältester Rückstand" value={`${Math.max(0, ...all.map((r) => r.oldest))} Tage`} />
        <Stat label={customer ? 'Guthaben der Kunden' : 'Guthaben bei Lieferanten'} value={<Money cents={sum(all.map((r) => r.credit))} euro />} delta={all.some((r) => r.credit > 0) ? 'Noch nicht zugeordnet' : undefined} />
      </Stats>
      <Toolbar>
        <Segmented label="Art" value={kind} onChange={(v) => (setSelected(new Set()), setParams(v === 'supplier' ? { art: 'kreditoren' } : {}, { replace: true }))} items={[{ value: 'customer', label: 'Debitoren' }, { value: 'supplier', label: 'Kreditoren' }]} />
        <Segmented label="Auswahl" value={late} onChange={setLate} items={[{ value: 'all', label: 'Alle' }, { value: 'late', label: 'Überfällig' }]} />
        <SearchInput value={search} onChange={setSearch} placeholder="Name oder Konto" />
        <Spacer />
        <label className="flex items-center gap-2 text-muted">Stichtag <DateInput value={asOf} onChange={setChosenDay} className="w-32!" /></label>
      </Toolbar>
      <Card flush className="overflow-hidden">
        <Table rows={rows} rowKey={(r) => r.account} columns={columns} onRow={(r) => navigate(`/op/${r.account}`)} selection={{ selected, onChange: setSelected }}
          empty={<Empty icon={CircleDollarSign} title={all.length ? 'Kein Konto passt zur Suche.' : 'Nichts offen'} action={!all.length && mayBook ? <Button onClick={() => setPanel('opening')}>Anfangsbestand erfassen</Button> : undefined}>{all.length ? undefined : 'Jede Buchung auf einen Debitor oder Kreditor erscheint hier, bis sie bezahlt ist. Zahlungen gleichen sich über Rechnungsnummer oder Betrag von selbst aus.'}</Empty>} />
      </Card>
      <Agreement kind={kind} asOf={asOf} />
      {panel === 'confirm' && <ConfirmationDialog onClose={() => setPanel(null)} kind={kind} accounts={[...selected].map(String)} asOf={asOf} />}
      {panel === 'net' && <NettingSheet onClose={() => setPanel(null)} />}
      {panel === 'opening' && <OpeningSheet kind={kind} onClose={() => setPanel(null)} />}
    </Page>
  )
}

/** The items have to add up to the accounts of the ledger. */
function Agreement({ kind, asOf }: { kind: Kind; asOf: string }) {
  const client = useClient()
  const mayBook = useCan('rewe:write')
  const { data } = api.opos.reconcile.use({ clientId: client.id, kind, asOf })
  const rebuild = api.opos.rebuild.useMutation({ onSuccess: (r) => toast(r.added || r.matched ? `${r.added} Posten ergänzt, ${r.matched} Ausgleiche gefunden.` : 'Es war nichts zu ergänzen.') })
  if (!data) return null
  const names = kind === 'customer' ? 'Debitoren' : 'Kreditoren'
  const taxOff = data.tax && data.tax.ledger !== data.tax.items
  return (
    <div className="grid gap-3">
      {data.differences.length > 0 ? (
        <Callout tone="warn" title="Posten und Buchführung stimmen nicht überein" actions={mayBook && <Button size="sm" busy={rebuild.isPending} onClick={() => rebuild.mutate({ clientId: client.id })}>Posten neu abgleichen</Button>}>
          {data.differences.slice(0, 5).map((d) => <div key={d.account}>{d.account} {d.name}: Posten {formatEuro(d.items)}, Konto {formatEuro(d.ledger)}</div>)}
          {data.differences.length > 5 && <div>und {data.differences.length - 5} weitere Konten</div>}
        </Callout>
      ) : (
        <p className="flex items-center gap-2 text-muted"><CheckCircle2 size={16} className="text-good shrink-0" />Abgestimmt: Die Posten ergeben {formatEuro(data.items)}, genau wie die Konten der {names}.</p>
      )}
      {data.notCarried > 0 && <p className="text-muted">Für {data.notCarried} {data.notCarried === 1 ? 'Konto fehlt' : 'Konten fehlt'} der Saldenvortrag in das Jahr {data.year}. Die offenen Posten stimmen trotzdem, weil sie über die Jahre weiterlaufen.</p>}
      {taxOff && <Callout tone="warn" title="Umsatzsteuer nicht fällig">Auf den Konten stehen {formatEuro(data.tax!.ledger)}, in den offenen Rechnungen stecken {formatEuro(data.tax!.items)}. Meist fehlt ein Ausgleich oder der Steuersatz eines Anfangsbestands.</Callout>}
      {client.vatMethod === 'ist' && kind === 'customer' && (
        <Details label="Umsatzsteuer bei Zahlung">
          <div className="text-muted max-w-[75ch] grid gap-2">
            <p>Dieser Mandant versteuert nach vereinnahmten Entgelten. Mit jedem Ausgleich bucht OpenKanzlei den passenden Teil der Steuer von „nicht fällig“ auf das Umsatzsteuerkonto, und zwar zum Tag der Zahlung. Wird der Ausgleich gelöst, geht die Steuer zurück.</p>
            <p>Die Vorsteuer zählt weiter mit dem Rechnungsdatum. Ab 2028 lässt sich die Vorsteuer aus Rechnungen von Unternehmen, die selbst nach vereinnahmten Entgelten versteuern, erst mit der Zahlung abziehen (§ 15 Abs. 1 Satz 1 Nr. 1 UStG). Auf solchen Rechnungen steht dann „Versteuerung nach vereinnahmten Entgelten“.</p>
          </div>
        </Details>
      )}
    </div>
  )
}
