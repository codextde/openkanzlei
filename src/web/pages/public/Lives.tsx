import { Upload } from 'lucide-react'
import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, DropZone, Empty, Field, SearchInput, Spacer, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { FormDialog, type TownScope } from './shared.tsx'

type Life = Out<'public', 'lives'>['lives'][number]
export function Lives({ clientId, info }: TownScope) {
  const { data } = api.public.lives.use({ clientId })
  const [search, setSearch] = useState('')
  const [importing, setImporting] = useState(false)
  const mayWrite = useCan('rewe:write')
  const clear = api.public.clearLives.useMutation({ success: 'Es gilt wieder die Tabelle des Landes' })
  const own = data?.lives.some((l) => l.own)
  const rows = data?.lives.filter((l) => `${l.key} ${l.section} ${l.group} ${l.name}`.toLowerCase().includes(search.toLowerCase()))
  return (
    <>
      {data?.source ? <Callout title={data.source}>Die Tabelle gilt für {info.stateName}. Eine eigene Tabelle der Gemeinde lesen Sie als CSV-Datei ein, gleiche Nummern ersetzen die mitgelieferten.</Callout> : data && <Callout title={`Für ${info.stateName} ist keine Tabelle hinterlegt`}>Lesen Sie die Tabelle Ihrer Gemeinde als CSV-Datei ein. Ohne sie tragen Sie die Nutzungsdauer bei jeder Anlage selbst ein.</Callout>}
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Zum Beispiel Brücke" />
        <Spacer />
        {mayWrite && own && <Button onClick={async () => { if (await confirm({ title: 'Eigene Tabelle löschen?', action: 'Löschen', danger: true })) clear.mutate({ clientId }) }}>Eigene löschen</Button>}
        {mayWrite && <Button icon={Upload} onClick={() => setImporting(true)}>Tabelle einlesen</Button>}
      </Toolbar>
      <Card flush>
        <Table<Life>
          rows={rows} rowKey={(l) => l.key} height={640}
          columns={[{ key: 'key', label: 'Nr.', width: 80 }, { key: 'name', label: 'Vermögensgegenstand', render: (l) => <span className="block py-1">{l.name} {l.own && <Badge tone="accent">Eigene</Badge>}<span className="block text-sm text-muted">{l.group || l.section}</span></span> }, { key: 'from', label: 'Jahre', type: 'number', render: (l) => (l.from === l.to ? l.from : `${l.from} bis ${l.to}`) }]}
          empty={<Empty title="Nichts gefunden">Versuchen Sie einen allgemeineren Begriff.</Empty>}
        />
      </Card>
      {importing && <ImportDialog clientId={clientId} onClose={() => setImporting(false)} />}
    </>
  )
}

function ImportDialog({ clientId, onClose }: { clientId: number; onClose: () => void }) {
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [source, setSource] = useState('')
  const save = api.public.importLives.useMutation({ success: (r) => `${r.count} Nutzungsdauern eingelesen`, onSuccess: onClose })
  return (
    <FormDialog title="Nutzungsdauern einlesen" action="Einlesen" busy={save.isPending} disabled={!text || source.trim().length < 2} onClose={onClose} onSubmit={() => save.mutate({ clientId, text, source })}>
      <p className="text-muted">Fünf Spalten, mit Semikolon getrennt: Nummer, Bereich, Bezeichnung, Jahre von, Jahre bis.</p>
      <DropZone accept=".csv,.txt" multiple={false} compact onFiles={async ([file]) => { if (file) { setText(await file.text()); setName(file.name) } }}>{name || 'Datei wählen oder hierher ziehen'}</DropZone>
      <Field label="Quelle"><TextInput value={source} onChange={setSource} placeholder="Abschreibungstabelle Niedersachsen, Stand 2024" /></Field>
    </FormDialog>
  )
}
