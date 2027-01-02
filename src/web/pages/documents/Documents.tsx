import { type ReactNode, useState } from 'react'
import { Archive, Briefcase, Ellipsis, FileArchive, FileLock2, FolderInput, Pencil, RotateCcw, Route, ShieldAlert, Stamp, Trash2, Upload, X } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate, localDay, today } from '~/core/dates.ts'
import type { TypeField } from '~/server/modules/documents/types.ts'
import type { DocumentKind } from '~/server/modules/files/service.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { allPages, Badge, Button, Card, type Column, confirm, cx, Empty, Menu, Page, SearchInput, Select, Spacer, Table, Toolbar } from '../../kit/index.ts'
import { EngagementDialog, HoldDialog, LimitDialog, StartRunDialog } from './actions.tsx'
import { DocumentSheet } from './DocumentSheet.tsx'
import { FieldFilter, type Range, showValue } from './fields.tsx'
import { EuroAmount, type Item, kinds, Signs, StatusBadge, titleOf, useParam } from './parts.tsx'
import { RemoveDialog } from './RemoveDialog.tsx'
import { RenameDialog, SortDialog, UploadDialog } from './SortDialogs.tsx'

interface Filter {
  kind?: DocumentKind
  typeId?: number
  folder?: string
  year?: number
  tag?: string
  bin?: boolean
}
const empty = new Set<string | number>()

/** The archive of the client: everything that was ever filed, found by folder, year, tag or any word in it. */
export default function Documents() {
  const client = useClient()
  const [, go] = useLocation()
  const mayWrite = useCan('belege:write')
  const mayCommit = useCan('belege:commit')
  const [filter, setFilter] = useState<Filter>({})
  const [range, setRange] = useState<Range>({})
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(empty)
  const [shown, setShown] = useParam('dokument')
  const [order, setOrder] = useParam('auftrag')
  const open = Number(shown) || null
  const engagementId = Number(order) || undefined
  const [dialog, setDialog] = useState<'upload' | 'sort' | 'remove' | 'rename' | 'limit' | 'run' | 'engagement' | 'hold' | null>(null)
  const { data: shelf } = api.documents.shelf.use({ clientId: client.id })
  const { data: types } = api.documents.documentTypes.use()
  const { data: orders } = api.documents.engagementsFor.use(engagementId ? { clientId: client.id } : false)
  const type = types?.find((t) => t.id === filter.typeId)
  const query = { clientId: client.id, tab: filter.bin ? ('bin' as const) : ('all' as const), search: search || undefined, kinds: filter.kind && [filter.kind], typeId: filter.typeId, engagementId, folder: filter.folder, year: filter.year, tag: filter.tag, ...(range.field && (range.from || range.to) && range) }
  const { data } = api.documents.list.use({ ...query, limit: 500 })
  const clear = () => setSelected(empty)
  const done = { onSuccess: clear }
  const restore = api.documents.restore.useMutation({ ...done, success: 'Zurückgeholt' })
  const finalise = api.documents.finalise.useMutation({ ...done, success: (n) => (n === 1 ? 'Festgeschrieben' : `${n} Dokumente festgeschrieben`) })
  const dispose = api.documents.startDisposal.useMutation({ onSuccess: (id) => go(`~/dokumente?bereich=aufbewahrung&lauf=${id}`) })
  const ids = [...selected] as number[]
  const choose = (next: Filter) => (setFilter(next), setRange({}), clear())
  /** Kinds, folders, years and tags narrow each other down; the same click again takes one back. */
  const toggle = (change: Filter) => {
    const [key, value] = Object.entries(change)[0] as [keyof Filter, never]
    choose({ ...filter, bin: undefined, [key]: filter[key] === value ? undefined : value })
  }
  const plain = Object.values(filter).every((v) => v === undefined) && !engagementId
  const own = (type?.fields ?? []).slice(0, 4).map((f: TypeField): Column<Item> => ({
    key: `field-${f.key}`, label: f.label, wide: true, className: f.type === 'money' || f.type === 'number' ? 'text-right' : undefined, value: (d) => valueOf(d, f), render: (d) => <span className="block truncate max-w-[180px]">{showValue(f, valueOf(d, f))}</span>,
  }))
  const fix = async () => (await confirm({ title: ids.length === 1 ? 'Dokument festschreiben?' : `${ids.length} Dokumente festschreiben?`, text: 'Datei und Angaben dieser Fassung lassen sich danach nicht mehr ändern. Eine neue Fassung bleibt möglich.', action: 'Festschreiben' })) && finalise.mutate({ clientId: client.id, ids })
  return (
    <Page title="Dokumente" actions={mayWrite && <Button look="primary" icon={Upload} onClick={() => setDialog('upload')}>Hochladen</Button>}>
      <div className="grid gap-5 lg:grid-cols-[200px_minmax(0,1fr)] items-start">
        <nav aria-label="Ablage" className="flex flex-col gap-4 max-lg:hidden text-sm sticky top-4 max-h-[calc(100dvh-90px)] overflow-y-auto">
          <Shelf><Shelve active={plain} onClick={() => (choose({}), setOrder(null))} label="Alle Dokumente" /></Shelf>
          <Shelf title="Art">{[...(shelf?.kinds ?? [])].sort((a, b) => b.count - a.count).map((k) => <Shelve key={k.kind} active={filter.kind === k.kind} onClick={() => toggle({ kind: k.kind })} label={kinds[k.kind]} count={k.count} />)}</Shelf>
          {Boolean(shelf?.types.length) && <Shelf title="Eigene Arten">{shelf!.types.map((t) => <Shelve key={t.id} active={filter.typeId === t.id} onClick={() => toggle({ typeId: t.id })} label={t.name} count={t.count} />)}</Shelf>}
          {Boolean(shelf?.folders.length) && <Shelf title="Ordner">{shelf!.folders.map((f) => <Shelve key={f.folder} active={filter.folder === f.folder} onClick={() => toggle({ folder: f.folder })} label={f.folder} count={f.count} />)}</Shelf>}
          <Shelf title="Jahr">{shelf?.years.map((y) => <Shelve key={y.year} active={filter.year === Number(y.year)} onClick={() => toggle({ year: Number(y.year) })} label={y.year} count={y.count} />)}</Shelf>
          {Boolean(shelf?.tags.length) && <Shelf title="Schlagworte">{shelf!.tags.map((t) => <Shelve key={t.tag} active={filter.tag === t.tag} onClick={() => toggle({ tag: t.tag })} label={t.tag} count={t.count} />)}</Shelf>}
          <Shelf><Shelve active={Boolean(filter.bin)} onClick={() => choose({ bin: true })} label="Papierkorb" count={shelf?.bin} /></Shelf>
        </nav>
        <div className="flex flex-col gap-3 min-w-0">
          <Toolbar>
            <SearchInput className="max-w-96!" value={search} onChange={setSearch} placeholder="Suche im ganzen Text" />
            <div className="lg:hidden w-44">
              <Select aria-label="Art" value={filter.bin ? 'bin' : filter.typeId ? `t${filter.typeId}` : (filter.kind ?? '')} empty="Alle Arten" options={{ ...kinds, ...Object.fromEntries((types ?? []).map((t) => [`t${t.id}`, t.name])), bin: 'Papierkorb' }}
                onChange={(k: string) => choose(k === 'bin' ? { bin: true } : /^t\d+$/.test(k) ? { typeId: Number(k.slice(1)) } : { kind: (k || undefined) as DocumentKind | undefined })} />
            </div>
            {engagementId && <Button size="sm" icon={X} onClick={() => setOrder(null)}>Auftrag: {orders?.find((e) => e.id === engagementId)?.title ?? '…'}</Button>}
            {type && <FieldFilter type={type} value={range} onChange={setRange} />}
            {filter.folder && mayWrite && <Button size="sm" look="quiet" icon={Pencil} onClick={() => setDialog('rename')}>Ordner umbenennen</Button>}
            <Spacer />
            {ids.length > 0 && (
              <>
                <span className="text-sm text-muted">{ids.length} ausgewählt</span>
                {filter.bin ? mayWrite && (
                  <>
                    <Button size="sm" icon={RotateCcw} onClick={() => restore.mutate({ clientId: client.id, ids })}>Zurückholen</Button>
                    <Button size="sm" icon={ShieldAlert} onClick={() => setDialog('hold')}>Löschsperre</Button>
                    {mayCommit && <Button size="sm" look="danger" icon={Trash2} busy={dispose.isPending} onClick={() => dispose.mutate({ ids })}>Endgültig löschen</Button>}
                  </>
                ) : (
                  <>
                    <Button size="sm" icon={FileArchive} href={`/api/documents/${client.id}/zip?ids=${ids.join(',')}`}>Als ZIP</Button>
                    {mayWrite && <Button size="sm" icon={FolderInput} onClick={() => setDialog('sort')}>Einsortieren</Button>}
                    {mayWrite && <Button size="sm" look="danger" icon={Trash2} onClick={() => setDialog('remove')}>Löschen</Button>}
                    {mayWrite && (
                      <Menu trigger={(p) => <Button {...p} size="sm" icon={Ellipsis} aria-label="Weitere Aktionen" />} items={[
                        { label: 'In Umlauf geben', icon: Route, onSelect: () => setDialog('run') },
                        { label: 'Zugriff beschränken', icon: FileLock2, onSelect: () => setDialog('limit') },
                        { label: 'Einem Auftrag zuordnen', icon: Briefcase, onSelect: () => setDialog('engagement') },
                        mayCommit && { label: 'Festschreiben', icon: Stamp, onSelect: () => void fix() },
                        { label: 'Löschsperre setzen', icon: ShieldAlert, onSelect: () => setDialog('hold') },
                      ]} />
                    )}
                  </>
                )}
              </>
            )}
          </Toolbar>
          <Card flush>
            <Table<Item> rows={data?.rows} all={() => allPages((offset) => api.documents.list.call({ ...query, limit: 500, offset }))} rowKey={(d) => d.id} onRow={(d) => setShown(String(d.id))} current={open} selection={{ selected, onChange: setSelected }} height="calc(100dvh - 200px)"
              empty={<Empty icon={Archive} title={filter.bin ? 'Der Papierkorb ist leer' : search || !plain ? 'Nichts gefunden' : 'Noch keine Dokumente'}>{filter.bin ? 'Gelöschte Dokumente bleiben hier, bis ihre Aufbewahrungsfrist abgelaufen ist.' : search || !plain ? 'Gesucht wird in Namen, Nummern, Beträgen und im Text der Dokumente.' : 'Verträge, Bescheide und Schriftverkehr liegen hier geordnet und durchsuchbar, mit Aufbewahrungsfrist.'}</Empty>}
              columns={[
                { key: 'date', label: 'Datum', type: 'date', width: 104, value: (d) => d.date ?? localDay(d.createdAt) },
                { key: 'title', label: 'Dokument', className: 'w-full max-w-0', value: (d) => d.title ?? titleOf(d), render: (d) => <span className="flex items-center gap-2 min-w-0"><span className="truncate min-w-0">{d.title ?? titleOf(d)}</span>{d.version > 1 && <Badge>{d.version}. Fassung</Badge>}<Signs doc={d} /><span className="max-2xl:hidden flex gap-1">{d.tags?.split('|').map((t) => <Badge key={t} tone="accent">{t}</Badge>)}</span></span> },
                ...(type ? own : [
                  { key: 'kind', label: 'Art', wide: true, width: 140, value: (d) => d.typeName ?? kinds[d.kind] },
                  { key: 'number', label: 'Nummer', wide: true, width: 120, render: (d) => <span className="block truncate max-w-[112px]" title={d.number ?? undefined}>{d.number}</span> },
                ] satisfies Column<Item>[]),
                filter.bin ? { key: 'deleteReason', label: 'Grund', wide: true, width: 160 } : { key: 'status', label: 'Stand', wide: true, width: 116, render: (d) => <StatusBadge status={d.status} /> },
                filter.bin ? { key: 'keepUntil', label: 'Aufbewahren bis', width: 140, value: (d) => d.keepUntil, render: (d) => <span className={cx(d.keepUntil && d.keepUntil < today() && 'text-good')}>{formatDate(d.keepUntil)}</span> } : { key: 'amount', label: 'Betrag', wide: true, width: 110, className: 'text-right tabular-nums', value: (d) => d.amount, render: (d) => <EuroAmount doc={d} /> },
              ]} />
          </Card>
          {data && data.count > data.rows.length && <p className="text-sm text-muted">{data.rows.length} von {data.count} Dokumenten. Grenzen Sie die Liste ein, um die übrigen zu sehen.</p>}
        </div>
      </div>
      {open !== null && <DocumentSheet key={open} id={open} onClose={() => setShown(null)} />}
      {dialog === 'upload' && <UploadDialog filter={filter} folders={shelf?.folders.map((f) => f.folder) ?? []} onClose={() => setDialog(null)} />}
      {dialog === 'sort' && <SortDialog ids={ids} folders={shelf?.folders.map((f) => f.folder) ?? []} onClose={() => setDialog(null)} onDone={clear} />}
      {dialog === 'remove' && <RemoveDialog ids={ids} onClose={() => setDialog(null)} onDone={clear} />}
      {dialog === 'limit' && <LimitDialog ids={ids} onClose={() => setDialog(null)} onDone={clear} />}
      {dialog === 'run' && <StartRunDialog ids={ids} onClose={() => setDialog(null)} onDone={clear} />}
      {dialog === 'engagement' && <EngagementDialog ids={ids} onClose={() => setDialog(null)} onDone={clear} />}
      {dialog === 'hold' && <HoldDialog ids={ids} onClose={() => setDialog(null)} onDone={clear} />}
      {dialog === 'rename' && filter.folder && <RenameDialog from={filter.folder} onClose={() => setDialog(null)} onDone={(folder) => setFilter({ ...filter, folder: folder || undefined })} />}
    </Page>
  )
}
const valueOf = (d: Item, f: TypeField): string | null => (d.fields ? ((JSON.parse(d.fields) as Record<string, string>)[f.key] ?? null) : null)

const Shelf = ({ title, children }: { title?: string; children: ReactNode }) => <div className="flex flex-col">{title && <h2 className="px-2 pb-1 text-faint">{title}</h2>}{children}</div>
const Shelve = ({ label, count, active, onClick }: { label: string; count?: number; active: boolean; onClick: () => void }) => (
  <button type="button" aria-pressed={active} onClick={onClick} className={cx('flex items-center justify-between gap-2 h-7 px-2 rounded-md text-left', active ? 'bg-accent-soft text-accent font-medium' : 'hover:bg-hover')}>
    <span className="truncate">{label}</span>
    {count !== undefined && <span className="text-faint tabular-nums font-normal">{count}</span>}
  </button>
)
