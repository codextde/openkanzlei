import { Inbox, Upload } from 'lucide-react'
import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Card, DropZone, Empty, Money, SearchInput, Segmented, Spacer, Table, Toolbar } from '../../kit/index.ts'
import { AccountSheet } from './AccountSheet.tsx'
import { FormDialog, Reference, type TownScope } from './shared.tsx'

type Item = Out<'public', 'items'>[number]
type AnyItem = Omit<Item, 'late'> & { late?: number }

export function ItemState({ item: i }: { item: AnyItem }) {
  if (i.cancelled) return <Badge>Storniert</Badge>
  if (!i.open) return <Badge tone="good">Erledigt</Badge>
  if (i.hold) return <Badge>{i.hold === 'deferral' ? 'Gestundet' : 'Niedergeschlagen'}</Badge>
  if (i.open < 0) return <Badge tone="accent">Guthaben</Badge>
  if (i.enforcedOn) return <Badge tone="bad">Vollstreckung</Badge>
  if (i.reminded) return <Badge tone="warn">Gemahnt</Badge>
  return i.late ? <Badge tone="warn">{i.late} {i.late === 1 ? 'Tag' : 'Tage'} überfällig</Badge> : <Badge>Offen</Badge>
}

/** Claims of one person or object, with what is still open. */
export function ItemsTable({ items, empty }: { items: AnyItem[] | undefined; empty: string }) {
  return (
    <Table<AnyItem>
      rows={items} rowKey={(i) => i.id} height={360}
      columns={[{ key: 'text', label: 'Posten' }, { key: 'due', label: 'Fällig', type: 'date', width: 110 }, { key: 'amount', label: 'Betrag', type: 'money', wide: true }, { key: 'open', label: 'Offen', type: 'money', total: true }, { key: 'state', label: 'Stand', wide: true, sortable: false, render: (i) => <ItemState item={i} /> }]}
      empty={<Empty title="Keine Posten">{empty}</Empty>}
    />
  )
}

export function Items(scope: TownScope) {
  const { clientId, year } = scope
  const [direction, setDirection] = useState<'in' | 'out'>('in')
  const [which, setWhich] = useState<'open' | 'overdue' | 'credit' | 'all'>('open')
  const [search, setSearch] = useState('')
  const [shown, setShown] = useState<string | null>(null)
  const [taking, setTaking] = useState(false)
  const { data } = api.public.items.use({ clientId, direction, scope: which })
  const mayTake = useCan('bank:commit')
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const rows = data?.filter((i) => words.every((w) => `${i.name} ${i.text} ${i.reference}`.toLowerCase().includes(w.replace(/\./g, '')) || i.name.toLowerCase().includes(w)))
  return (
    <>
      <Toolbar>
        <Segmented value={direction} onChange={setDirection} label="Art" items={[{ value: 'in', label: 'Forderungen' }, { value: 'out', label: 'Verbindlichkeiten' }]} />
        <Segmented value={which} onChange={setWhich} label="Auswahl" items={[{ value: 'open', label: 'Offen' }, { value: 'overdue', label: 'Überfällig' }, { value: 'credit', label: 'Guthaben' }, { value: 'all', label: 'Alle' }]} />
        <SearchInput value={search} onChange={setSearch} placeholder="Name, Text, Kassenzeichen" />
        <Spacer />
        {mayTake && data?.length === 0 && which === 'all' && !search && <Button icon={Upload} onClick={() => setTaking(true)}>Bestand übernehmen</Button>}
      </Toolbar>
      <Card flush>
        <Table<Item>
          rows={rows} rowKey={(i) => i.id} onRow={(i) => setShown(i.reference)} height={640}
          columns={[
            { key: 'name', label: 'Person', render: (i) => <span className="block py-1">{i.name}<span className="block text-sm text-muted">{i.text}</span></span> },
            { key: 'reference', label: 'Kassenzeichen', wide: true, render: (i) => <Reference nr={i.reference} /> }, { key: 'due', label: 'Fällig', type: 'date', wide: true },
            { key: 'amount', label: 'Betrag', type: 'money', wide: true }, { key: 'open', label: 'Offen', type: 'money', total: true, render: (i) => <Money cents={i.open} signed /> },
            { key: 'state', label: 'Stand', sortable: false, render: (i) => <ItemState item={i} /> },
          ]}
          empty={<Empty icon={Inbox} title={search ? 'Nichts gefunden' : 'Hier ist nichts offen'}>Posten entstehen aus Bescheiden und Anordnungen.</Empty>}
        />
      </Card>
      {shown && <AccountSheet scope={scope} reference={shown} onClose={() => setShown(null)} />}
      {taking && <TakeOverDialog clientId={clientId} year={year} onClose={() => setTaking(false)} />}
    </>
  )
}

function TakeOverDialog({ clientId, year, onClose }: { clientId: number; year: number; onClose: () => void }) {
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const take = api.public.takeOver.useMutation({ success: (r) => `${r.count} Posten übernommen`, onSuccess: onClose })
  return (
    <FormDialog title="Offene Posten übernehmen" hint={`Aus dem bisherigen Programm, zum Beginn des Jahres ${year}`} action="Übernehmen" busy={take.isPending} disabled={!text} onClose={onClose} onSubmit={() => take.mutate({ clientId, year, text })}>
      <p className="text-muted">Die CSV-Datei braucht sieben Spalten: Kassenzeichen, Name, Text, Betrag, Fällig am, Konto, Produkt. Gebucht wird nichts, weil die Beträge schon in der Eröffnungsbilanz stehen.</p>
      <DropZone accept=".csv,.txt" multiple={false} compact onFiles={async ([file]) => { if (file) { setText(await file.text()); setName(file.name) } }}>{name || 'Datei wählen oder hierher ziehen'}</DropZone>
      {text && <p className="text-sm text-muted">{text.split('\n').filter((l) => l.trim()).length} Zeilen gelesen, Beispiel: {text.split('\n')[1]?.slice(0, 90)}</p>}
    </FormDialog>
  )
}
