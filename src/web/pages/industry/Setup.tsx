import { Blocks } from 'lucide-react'
import { Link } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import type { PackId, Rate } from '~/core/industry/types.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Empty, Table } from '../../kit/index.ts'

type Row = Out<'industry', 'packs'>[number]

/** All packs, those that fit the client first. */
export function Choose({ packs, onOpen }: { packs: Row[]; onOpen: (id: PackId) => void }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const activate = api.industry.activatePack.useMutation({
    success: (r) => (r.kept.length ? `Eingeschaltet. ${r.kept.length} Nummern waren schon belegt` : r.added ? `${r.added} Konten angelegt` : 'Eingeschaltet'),
    onSuccess: (_, i) => onOpen(i.pack),
  })
  const rank = (p: Row) => (p.active ? 0 : p.suggested ? 1 : 2)
  const none = !packs.some((p) => p.active || p.suggested)
  return (
    <>
      {none && <Callout>Für diesen Mandanten schlägt nichts eine Branche vor. Der Vorschlag kommt aus der Rechtsform und dem Feld „Branche“ in den Stammdaten.</Callout>}
      <Card flush>
        <Table<Row>
          rows={[...packs].sort((a, b) => rank(a) - rank(b))} rowKey={(p) => p.id} onRow={(p) => p.active && onOpen(p.id)}
          columns={[
            { key: 'name', label: 'Paket', sortable: false, render: (p) => <span className="block py-1.5"><span className="font-medium">{p.name}</span>{p.suggested && !p.active && <span className="ml-2"><Badge tone="accent">Passt</Badge></span>}<span className="block text-sm text-muted">{p.text}</span></span> },
            { key: 'accounts', label: 'Zusätzliche Konten', type: 'number', wide: true, sortable: false },
            { key: 'state', label: '', sortable: false, className: 'text-right', render: (p) => (p.active ? <Button size="sm" onClick={() => onOpen(p.id)}>Öffnen</Button> : mayWrite && <Button size="sm" look={p.suggested ? 'primary' : 'plain'} busy={activate.isPending && activate.variables?.pack === p.id} onClick={() => activate.mutate({ clientId: client.id, pack: p.id })}>Einschalten</Button>) },
          ]}
        />
      </Card>
    </>
  )
}

const show = (r: Rate, value: number) => (r.unit === 'money' ? formatEuro(value) : `${value.toLocaleString('de-DE')}${r.unit === 'percent' ? ' %' : ''}`)

/** Accounts the pack added and the legal figures it calculates with. */
export function Setup({ pack }: { pack: PackId }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.pack.use({ clientId: client.id, pack })
  const repair = api.industry.activatePack.useMutation({ success: (r) => `${r.added} Konten ergänzt` })
  const off = api.industry.deactivatePack.useMutation({ success: 'Paket ausgeschaltet' })
  const missing = data?.accounts.filter((a) => a.state === 'missing').length ?? 0
  const taken = data?.accounts.filter((a) => a.state === 'other') ?? []
  const switchOff = async () => {
    if (await confirm({ title: 'Paket ausschalten?', text: 'Konten ohne Buchung werden entfernt. Was Sie hier eingetragen haben, bleibt gespeichert und ist nach dem Einschalten wieder da.', action: 'Ausschalten' })) off.mutate({ clientId: client.id, pack })
  }
  return (
    <>
      {taken.length > 0 && <Callout tone="warn" title="Belegte Nummern">Diese Nummern haben hier schon einen anderen Namen und bleiben, wie sie sind: {taken.map((a) => `${a.nr} ${a.nameNow}`).join(', ')}.</Callout>}
      {data && data.rates.length > 0 && (
        <Card flush title="Grenzen und Sätze">
          <Table<Rate>
            rows={data.rates} rowKey={(r) => r.key}
            columns={[
              { key: 'label', label: 'Was', sortable: false, render: (r) => <span className="block py-1">{r.label}<span className="block text-sm text-muted">{r.law}</span></span> },
              { key: 'values', label: 'Wert', type: 'number', sortable: false, render: (r) => r.values.toReversed().map((v, i) => <span key={v.from} className={i ? 'block text-sm text-faint' : 'block'}>{show(r, v.value)} <span className="text-muted">seit {formatDate(v.from)}</span></span>) },
              { key: 'source', label: 'Quelle', wide: true, sortable: false, render: (r) => <span className="text-sm text-muted">{r.source}, gelesen am {formatDate(r.checked)}</span> },
            ]}
          />
        </Card>
      )}
      <Card flush title="Zusätzliche Konten" actions={mayWrite && missing > 0 && <Button size="sm" busy={repair.isPending} onClick={() => repair.mutate({ clientId: client.id, pack })}>{missing} fehlende anlegen</Button>}>
        <Table
          rows={data?.accounts} rowKey={(a) => a.nr} empty={<Empty icon={Blocks} title="Keine eigenen Konten">Dieses Paket rechnet mit den Konten des Kontenrahmens.</Empty>}
          columns={[
            { key: 'nr', label: 'Konto', width: 90 },
            { key: 'name', label: 'Bezeichnung' },
            { key: 'like', label: 'Verhält sich wie', wide: true },
            { key: 'state', label: '', sortable: false, render: (a) => (a.state === 'missing' ? <Badge>Fehlt</Badge> : a.state === 'other' ? <Badge tone="warn">Anders belegt</Badge> : null) },
          ]}
        />
      </Card>
      {data && data.reports.length > 0 && <p className="text-muted">Eigene Auswertungen dieses Pakets stehen unter <Link href={`/m/${client.id}/berichte`} className="text-accent">Berichte</Link>: {data.reports.join(', ')}.{data.bwa.length > 0 && ' Die BWA ist nach der Branche gegliedert.'}</p>}
      {mayWrite && <div><Button look="danger" busy={off.isPending} onClick={() => void switchOff()}>Paket ausschalten</Button></div>}
    </>
  )
}
