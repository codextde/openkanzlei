import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, confirm, Dialog, downloadCsv, DropZone, Field, Fields, Form, SearchInput, Spinner, Table, TextInput } from '../../kit/index.ts'
import { lifeYears } from './parts.tsx'
import { readText } from './RegisterDialogs.tsx'

type LifeTable = Out<'assets', 'lifeTables'>[number]

/** Tables of useful lives of the client: from a trade, a municipality or own experience. */
export function LifeTablesDialog({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const [open, setOpen] = useState<LifeTable | null>(null)
  const [text, setText] = useState<string | null>(null)
  const { data } = api.assets.lifeTables.use({ clientId: client.id })
  const remove = api.assets.removeLifeTable.useMutation({ success: 'Tabelle gelöscht' })
  const template = () => downloadCsv('Nutzungsdauern Vorlage.csv', ['Nummer', 'Gruppe', 'Bezeichnung', 'Jahre', 'Jahre bis', 'Konto'], [['1.01', 'Gebäude', 'Bürogebäude massiv', '40', '80', client.chart === 'skr03' ? '0090' : '0240']])
  if (text !== null || open) return <LifeTableForm text={text} table={open ?? undefined} onClose={() => (setText(null), setOpen(null))} />
  return (
    <Dialog open size="lg" onClose={onClose} title="Eigene Nutzungsdauern" hint="Etwa die Tabelle einer Branche oder einer Gemeinde. Sie steht beim Anlegen vor der amtlichen AfA-Tabelle." footer={<><Button onClick={template}>Vorlage herunterladen</Button><Button look="primary" onClick={onClose}>Fertig</Button></>}>
      {!data ? <Spinner /> : (
        <div className="grid grid-cols-1 gap-4">
          {data.length > 0 && (
            <div className="border border-line rounded-lg overflow-hidden">
              <Table rows={data} rowKey={(t) => t.id} onRow={setOpen} columns={[
                { key: 'name', label: 'Tabelle', render: (t) => <div className="py-1.5"><div className="font-medium">{t.name}</div>{t.source && <div className="text-sm text-muted">{t.source}</div>}</div> },
                { key: 'items', label: 'Zeilen', type: 'number', value: (t) => t.items.length },
                { key: 'used', label: 'Anlagen', type: 'number', wide: true },
                { key: 'do', label: '', width: 44, sortable: false, render: (t) => <Button size="sm" look="quiet" icon={Trash2} aria-label={`${t.name} löschen`} disabled={t.used > 0} title={t.used ? 'Anlagen verwenden diese Tabelle' : undefined} onClick={async (e) => (e.stopPropagation(), (await confirm({ title: `${t.name} löschen?`, action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: t.id }))} /> },
              ]} />
            </div>
          )}
          <DropZone compact={data.length > 0} multiple={false} accept=".csv,.txt,text/csv" onFiles={(f) => void readText(f[0]!).then(setText)}>{data.length ? 'Weitere Tabelle als CSV-Datei' : 'CSV-Datei mit den Spalten Bezeichnung und Jahre hierher ziehen oder auswählen'}</DropZone>
        </div>
      )}
    </Dialog>
  )
}

function LifeTableForm({ text: first, table, onClose }: { text: string | null; table?: LifeTable; onClose: () => void }) {
  const client = useClient()
  const [text, setText] = useState(first)
  const [i, set] = useState({ name: table?.name ?? '', source: table?.source ?? '' })
  const [search, setSearch] = useState('')
  const { data: read, error } = api.assets.readLifeTable.use(text !== null ? { clientId: client.id, text } : false)
  const save = api.assets.saveLifeTable.useMutation({ success: 'Tabelle gespeichert', onSuccess: onClose })
  const items = read?.items ?? (text === null ? table?.items.map(({ no, group, item, years, yearsTo, type, account }) => ({ no, group, item, years, yearsTo, type, account })) : undefined)
  const words = search.toLowerCase().split(/\s+/)
  const shown = items?.filter((x) => words.every((w) => `${x.no} ${x.group} ${x.item}`.toLowerCase().includes(w)))
  return (
    <Dialog open size="lg" onClose={onClose} title={table?.name ?? 'Neue Tabelle'} footer={<><Button onClick={onClose}>Zurück</Button><Button look="primary" type="submit" form="lives" busy={save.isPending} disabled={!items?.length || i.name.trim().length < 2}>Speichern</Button></>}>
      <Form id="lives" className="grid grid-cols-1 gap-4" onSubmit={() => items && save.mutate({ clientId: client.id, id: table?.id, table: { name: i.name, source: i.source || null, items } })}>
        <Fields>
          <Field label="Name"><TextInput autoFocus={!table} value={i.name} onChange={(name) => set({ ...i, name })} placeholder="Etwa AfA-Tabelle Tischlerhandwerk" /></Field>
          <Field label="Quelle"><TextInput value={i.source} onChange={(source) => set({ ...i, source })} placeholder="Etwa BMF-Schreiben oder Ratsbeschluss mit Tag" /></Field>
        </Fields>
        {error && <Callout tone="bad" title={error.message} />}
        {read && read.problems.length > 0 && <Callout tone="warn" title={read.problems.length === 1 ? 'Eine Zeile fehlt in der Tabelle' : `${read.problems.length} Zeilen fehlen in der Tabelle`}>{read.problems.slice(0, 5).join(' ')}</Callout>}
        {!items && !error && <Spinner />}
        {shown && (
          <>
            <SearchInput value={search} onChange={setSearch} placeholder="In der Tabelle suchen" />
            <div className="border border-line rounded-lg overflow-hidden">
              <Table height={360} rows={shown} rowKey={(x) => x.no} columns={[
                { key: 'no', label: 'Nr.', width: 80 }, { key: 'item', label: 'Bezeichnung' }, { key: 'group', label: 'Gruppe', wide: true, className: 'text-muted' },
                { key: 'years', label: 'Nutzungsdauer', render: lifeYears }, { key: 'account', label: 'Konto', wide: true },
              ]} />
            </div>
          </>
        )}
        {table && <DropZone compact multiple={false} accept=".csv,.txt,text/csv" onFiles={(f) => void readText(f[0]!).then(setText)}>Durch eine neue CSV-Datei ersetzen</DropZone>}
      </Form>
    </Dialog>
  )
}
