import { Plus, TreePine, TrendingDown } from 'lucide-react'
import { useState } from 'react'
import { addMonths, formatDate, formatMonth } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { under } from '~/core/public/accounts.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, Empty, Field, SearchInput, Select, Spacer, Stat, Stats, Switch, Table, Toolbar } from '../../kit/index.ts'
import { AssetDialog } from './AssetDialog.tsx'
import { AssetSheet } from './AssetSheet.tsx'
import { FormDialog, type TownScope } from './shared.tsx'

type Data = Out<'public', 'assets'>
export type Asset = Data['assets'][number]
export type MissingOrder = Data['missing'][number]
export const years = (months: number | null) => (months === null ? 'Unbegrenzt' : months % 12 ? `${months} Monate` : `${months / 12} ${months === 12 ? 'Jahr' : 'Jahre'}`)

export function Assets(scope: TownScope) {
  const { clientId, year, to, info } = scope
  const { data } = api.public.assets.use({ clientId, date: to })
  const [search, setSearch] = useState('')
  const [gone, setGone] = useState(false)
  const [shown, setShown] = useState<number | null>(null)
  const [adding, setAdding] = useState<MissingOrder | 'new' | null>(null)
  const [wearing, setWearing] = useState(false)
  const mayWrite = useCan('rewe:write')
  const words = search.toLowerCase()
  const rows = data?.assets.filter((a) => (gone || !a.disposedOn || a.disposedOn > to) && `${a.nr} ${a.name} ${a.accountName} ${a.location ?? ''}`.toLowerCase().includes(words))
  const live = data?.assets.filter((a) => !a.disposedOn || a.disposedOn > to) ?? []
  const total = (pick: (a: Asset) => number) => formatEuro(live.reduce((n, a) => n + pick(a), 0))
  const asset = data?.assets.find((a) => a.id === shown)
  return (
    <>
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Bezeichnung, Konto, Standort" />
        <Switch checked={gone} onChange={setGone} label="Mit Abgängen" />
        <Spacer />
        {mayWrite && <><Button icon={TrendingDown} disabled={!live.length} onClick={() => setWearing(true)}>Abschreiben</Button><Button look="primary" icon={Plus} onClick={() => setAdding('new')}>Anlage erfassen</Button></>}
      </Toolbar>
      <Stats>
        <Stat label="Buchwert" value={total((a) => a.value)} delta={`am ${formatDate(to)}`} />
        <Stat label={`Abschreibung ${year}`} value={total((a) => a.wear)} delta="Ganzes Jahr, linear" />
        <Stat label="Sonderposten" value={total((a) => a.grants.reduce((n, g) => n + g.value, 0))} delta="Zuwendungen und Beiträge" />
      </Stats>
      {data && data.check.length > 0 && <Callout tone="warn" title="Verzeichnis und Konten weichen ab">{data.check.map((c) => `${c.account} ${c.name}: Verzeichnis ${formatEuro(c.register)}, Konto ${formatEuro(c.ledger)}`).join('; ')}. Oft fehlt eine Abschreibung oder eine Anlage im Verzeichnis.</Callout>}
      {data && data.missing.length > 0 && (
        <Card title="Angeordnet, aber noch nicht im Verzeichnis" flush>
          <Table<MissingOrder> rows={data.missing} rowKey={(m) => m.id} columns={[{ key: 'date', label: 'Datum', type: 'date', wide: true }, { key: 'text', label: 'Anordnung', render: (m) => <span className="block py-1">{m.nr}: {m.text}<span className="block text-sm text-muted">{m.product}, {m.account}</span></span> }, { key: 'amount', label: 'Betrag', type: 'money' }, { key: 'x', label: '', width: 120, sortable: false, render: (m) => mayWrite && <Button size="sm" onClick={() => setAdding(m)}>Aufnehmen</Button> }]} />
        </Card>
      )}
      <Card flush>
        <Table<Asset>
          rows={rows} rowKey={(a) => a.id} onRow={(a) => setShown(a.id)} height={640}
          columns={[
            { key: 'nr', label: 'Nr.', width: 70, wide: true }, { key: 'name', label: 'Anlage', render: (a) => <span className="block py-1">{a.name}<span className="block text-sm text-muted">{a.account} {a.accountName}</span></span> },
            { key: 'acquired', label: 'Zugang', type: 'date', wide: true }, { key: 'months', label: 'Dauer', wide: true, value: (a) => a.months ?? 99999, render: (a) => (under(info.building, a.account) ? <Badge tone="accent">Im Bau</Badge> : years(a.months)) },
            { key: 'cost', label: 'Kosten', type: 'money', wide: true }, { key: 'value', label: 'Buchwert', type: 'money', total: true }, { key: 'grants', label: 'Sonderposten', type: 'money', wide: true, value: (a) => a.grants.reduce((n, g) => n + g.value, 0), total: true },
          ]}
          empty={<Empty icon={TreePine} title={search ? 'Nichts gefunden' : 'Noch keine Anlagen'} action={mayWrite && !search && <Button onClick={() => setAdding('new')}>Anlage erfassen</Button>}>Straßen, Gebäude, Fahrzeuge: mit Nutzungsdauer und Zuwendungen. Daraus entstehen Abschreibung und Anlagenspiegel.</Empty>}
        />
      </Card>
      {asset && <AssetSheet scope={scope} asset={asset} missing={data!.missing} onClose={() => setShown(null)} />}
      {adding && <AssetDialog scope={scope} order={adding === 'new' ? undefined : adding} onClose={() => setAdding(null)} />}
      {wearing && <WearDialog scope={scope} onClose={() => setWearing(false)} />}
    </>
  )
}

function WearDialog({ scope: { clientId, year, day }, onClose }: { scope: TownScope; onClose: () => void }) {
  const months = Array.from({ length: 12 }, (_, k) => addMonths(`${year}-01-01`, k).slice(0, 7))
  const [month, setMonth] = useState(day.slice(0, 7))
  const run = api.public.depreciate.useMutation({ success: (r) => (r.count ? `${formatEuro(r.wear)} abgeschrieben, ${formatEuro(r.released)} Sonderposten aufgelöst` : 'Bis dahin ist schon alles gebucht'), onSuccess: onClose })
  return (
    <FormDialog size="sm" title="Abschreiben" action="Buchen" busy={run.isPending} onClose={onClose} onSubmit={() => run.mutate({ clientId, month })}>
      <Field label="Bis einschließlich" hint="Gebucht werden alle Monate des Jahres, die noch fehlen, dazu die Auflösung der Sonderposten."><Select value={month} onChange={(m) => setMonth(m ?? month)} options={months.map((m) => ({ value: m, label: formatMonth(m) }))} /></Field>
    </FormDialog>
  )
}
