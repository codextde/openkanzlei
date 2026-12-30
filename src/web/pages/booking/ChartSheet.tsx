import { useMemo, useState } from 'react'
import { Check, Download, Pencil, Plus, Trash2 } from 'lucide-react'
import { api, fileUrl, type Out } from '../../api.ts'
import { Badge, Button, Callout, type Column, confirm, Dialog, Empty, Field, Form, Menu, SearchInput, Segmented, Sheet, Spacer, Spinner, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { ChartAccountForm } from './ChartAccountForm.tsx'
import { baseName } from './Charts.tsx'

type Chart = Out<'ledger', 'chart'>
export type ChartAccount = Chart['accounts'][number]

/** One chart of the firm: every account, what it works like, and what is still open. */
export function ChartSheet({ id, mayEdit, current, onUse, onClose }: { id: number; mayEdit: boolean; current: boolean; onUse?: (name: string) => void; onClose: () => void }) {
  const [search, setSearch] = useState('')
  const [show, setShow] = useState<'all' | 'open' | 'guess'>('all')
  const [account, setAccount] = useState<ChartAccount | 'new' | null>(null)
  const [renaming, setRenaming] = useState(false)
  const { data } = api.ledger.chart.use({ id }, { keepPrevious: false })
  const places = api.ledger.chartPlaces.use(data ? { base: data.base } : false)
  const accept = api.ledger.acceptGuesses.useMutation({ success: 'Vorschläge übernommen' })
  const remove = api.ledger.removeChart.useMutation({ success: 'Kontenrahmen gelöscht', onSuccess: onClose })

  const rows = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    return data?.accounts.filter((a) => (show === 'all' || (show === 'open' ? a.open : a.guess)) && words.every((w) => a.nr.startsWith(w) || a.name.toLowerCase().includes(w)))
  }, [data, search, show])
  const taxes = useMemo(() => new Map(places.data?.auto.map((t) => [t.value, t.label])), [places.data])
  const columns = useMemo<Column<ChartAccount>[]>(
    () => [
      { key: 'nr', label: 'Konto', width: 90, className: 'font-medium' },
      { key: 'name', label: 'Bezeichnung', className: 'max-w-[150px] md:max-w-[300px]', render: (a) => <span className="block truncate" title={a.name}>{a.name}</span> },
      { key: 'like', label: 'Arbeitet wie', className: 'max-w-[260px]', render: (a) => (a.open ? <Badge tone="warn">Offen</Badge> : <span className="flex items-center gap-2 min-w-0">{a.like ? <span className="truncate" title={a.likeName ?? ''}>{a.like} <span className="text-muted">{a.likeName}</span></span> : <span className="text-muted">Eigene Angaben</span>}{a.guess && <Badge>Vorschlag</Badge>}</span>) },
      { key: 'auto', label: 'Steuer', wide: true, className: 'max-w-[190px]', render: (a) => a.auto && <span className="block truncate text-muted" title={taxes.get(a.auto)}>{taxes.get(a.auto)}</span> },
    ],
    [taxes],
  )
  if (!data) return <Sheet open size="xl" onClose={onClose} title="Kontenrahmen"><Spinner /></Sheet>
  const open = data.accounts.filter((a) => a.open).length
  const guesses = data.accounts.filter((a) => a.guess)
  const askRemove = async () => {
    if (await confirm({ title: `„${data.name}“ löschen?`, text: 'Das geht nur, wenn kein Mandant damit arbeitet.', action: 'Löschen', danger: true })) remove.mutate({ id })
  }
  const askAccept = async () => {
    if (await confirm({ title: guesses.length === 1 ? 'Den Vorschlag übernehmen?' : `Alle ${guesses.length} Vorschläge übernehmen?`, text: 'Von „Arbeitet wie“ hängen Steuer, BWA und Bilanz ab. Bitte sehen Sie die Liste vorher durch.', action: 'Übernehmen' })) accept.mutate({ chartId: id, nrs: guesses.map((a) => a.nr) })
  }
  return (
    <Sheet open size="xl" onClose={onClose} title={data.name} hint={`Baut auf dem ${baseName(data.base)} auf, ${data.accounts.length.toLocaleString('de-DE')} Konten mit ${data.length} Stellen`}
      footer={<>
        <Menu align="start" trigger={(p) => <Button className="mr-auto" {...p}>Mehr</Button>} items={[
          { label: 'Als Excel speichern', icon: Download, href: fileUrl(`ledger/charts/${id}/accounts.xlsx`) },
          mayEdit && { label: 'Umbenennen', icon: Pencil, onSelect: () => setRenaming(true) },
          mayEdit && { label: 'Löschen', icon: Trash2, danger: true, onSelect: () => void askRemove() },
        ]} />
        {onUse && !current && <Button look="primary" disabled={open > 0} onClick={() => onUse(data.name)}>Für diesen Mandanten verwenden</Button>}
      </>}>
      <div className="grid gap-3">
        {open > 0 && <Callout tone="warn" title={open === 1 ? 'Bei einem Konto fehlt, wie es arbeitet' : `Bei ${open} Konten fehlt, wie sie arbeiten`} actions={<Button size="sm" onClick={() => setShow('open')}>Anzeigen</Button>}>Erst danach kann ein Mandant damit arbeiten.</Callout>}
        {data.gaps.length > 0 && <Callout tone="warn" title="Für diese Aufgaben fehlt ein Konto">{data.gaps.map((g) => `${g.name} (${baseName(data.base)} ${g.nr})`).join(', ')}. Bitte geben Sie bei einem Ihrer Konten „Arbeitet wie“ diese Nummer an.</Callout>}
        <Toolbar>
          <SearchInput value={search} onChange={setSearch} placeholder="Nummer oder Name" />
          {(open > 0 || guesses.length > 0 || show !== 'all') && <Segmented label="Auswahl" value={show} onChange={setShow} items={[{ value: 'all', label: 'Alle' }, { value: 'open', label: `Offen ${open}` }, { value: 'guess', label: `Vorschläge ${guesses.length}` }]} />}
          <Spacer />
          {mayEdit && guesses.length > 0 && show === 'guess' && <Button icon={Check} busy={accept.isPending} onClick={() => void askAccept()}>Alle übernehmen</Button>}
          {mayEdit && <Button icon={Plus} onClick={() => setAccount('new')}>Neues Konto</Button>}
        </Toolbar>
        <Table rows={rows} columns={columns} rowKey={(a) => a.nr} onRow={mayEdit ? setAccount : undefined} height="calc(100dvh - 270px)" empty={<Empty title={show === 'all' ? 'Kein Konto gefunden' : 'Hier ist alles erledigt'} />} />
      </div>
      {account && places.data && <ChartAccountForm chart={data} account={account === 'new' ? null : account} places={places.data} onClose={() => setAccount(null)} />}
      {renaming && <Rename id={id} name={data.name} onClose={() => setRenaming(false)} />}
    </Sheet>
  )
}

function Rename({ id, name: before, onClose }: { id: number; name: string; onClose: () => void }) {
  const [name, setName] = useState(before)
  const [error, setError] = useState('')
  const save = api.ledger.renameChart.useMutation({ success: 'Umbenannt', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open size="sm" onClose={onClose} title="Umbenennen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="chart-name" busy={save.isPending} disabled={name.trim().length < 2}>Speichern</Button></>}>
      <Form id="chart-name" onSubmit={() => save.mutate({ id, name })}><Field label="Name" error={error}><TextInput autoFocus maxLength={60} value={name} onChange={setName} /></Field></Form>
    </Dialog>
  )
}
