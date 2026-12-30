import { useState } from 'react'
import { Plus, Upload } from 'lucide-react'
import { addMonths, formatMonth, today } from '~/core/dates.ts'
import { leastMembers } from '~/core/reports/comparison.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Button, Card, type Column, confirm, Dialog, Empty, Field, SearchInput, Segmented, Sheet, Spacer, Spinner, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { comparisonColumns, groupLabel } from './Comparison.tsx'
import { ImportGroup } from './ImportGroup.tsx'

type Data = Out<'reports', 'groups'>
export type Group = Data['groups'][number]

/** Comparison groups of the firm: own clients without names, or figures from outside. */
export function Groups() {
  const mayWrite = useCan('kanzlei:write')
  const [open, setOpen] = useState<number | null>(null)
  const [edit, setEdit] = useState<Group | 'own' | 'import' | null>(null)
  const { data, error } = api.reports.groups.use()
  if (error) return <Empty title={error.message} />
  if (!data) return <Spinner />
  const columns: Column<Group>[] = [
    { key: 'name', label: 'Gruppe', render: (g) => <span className="font-medium">{groupLabel(g)}</span> },
    { key: 'kind', label: 'Woher', value: (g) => g.kind, render: (g) => (g.kind === 'own' ? 'Mandanten der Kanzlei' : g.source) },
    { key: 'size', label: 'Umfang', wide: true, value: (g) => g.members.length + g.hidden, render: (g) => (g.kind === 'own' ? `${g.members.length + g.hidden} Mandanten` : `${Object.keys(g.figures).length} Kennzahlen`) },
  ]
  const actions = mayWrite && (
    <>
      <Button icon={Upload} onClick={() => setEdit('import')}>Zahlen einlesen</Button>
      <Button look="primary" icon={Plus} onClick={() => setEdit('own')}>Neue Gruppe</Button>
    </>
  )
  const shown = data.groups.find((g) => g.id === open)
  return (
    <>
      <Toolbar><p className="text-muted">Ab {leastMembers} Mandanten zeigt eine Gruppe Werte, immer ohne Namen</p><Spacer />{actions}</Toolbar>
      <Card flush className="overflow-hidden">
        <Table rows={data.groups} columns={columns} rowKey={(g) => g.id} onRow={(g) => setOpen(g.id)} empty={<Empty title="Noch keine Vergleichsgruppe">Fassen Sie ähnliche Mandanten zusammen, oder lesen Sie die Zahlen eines Betriebsvergleichs als CSV-Datei ein. Der Vergleich steht dann bei jedem Mandanten unter Kennzahlen.</Empty>} />
      </Card>
      {shown && <Figures group={shown} onClose={() => setOpen(null)} onEdit={mayWrite ? () => (setOpen(null), setEdit(shown)) : undefined} />}
      {edit && (edit === 'import' || (edit !== 'own' && edit.kind === 'import')
        ? <ImportGroup group={edit === 'import' ? null : edit} onClose={() => setEdit(null)} />
        : <Members group={edit === 'own' ? null : edit} clients={data.clients} onClose={() => setEdit(null)} />)}
    </>
  )
}

function Figures({ group, onClose, onEdit }: { group: Group; onClose: () => void; onEdit?: () => void }) {
  const now = addMonths(`${today().slice(0, 7)}-01`, -1).slice(0, 7)
  const before = `${Number(now.slice(0, 4)) - 1}-12`
  const [month, setMonth] = useState(now)
  const { data, error } = api.reports.groupFigures.use({ id: group.id, month })
  const remove = api.reports.removeGroup.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const ask = async () => (await confirm({ title: `${groupLabel(group)} löschen`, text: 'Mandanten, die damit verglichen werden, brauchen danach eine andere Gruppe.', action: 'Löschen', danger: true })) && remove.mutate({ id: group.id })
  return (
    <Sheet open onClose={onClose} size="lg" title={groupLabel(group)} hint={group.kind === 'import' ? `Quelle: ${group.source}` : `${group.members.length + group.hidden} Mandanten`} footer={onEdit && <><Button look="danger" busy={remove.isPending} onClick={ask}>Löschen</Button><Spacer /><Button onClick={onEdit}>Bearbeiten</Button></>}>
      <div className="grid gap-4">
        {group.kind === 'own' && <div><Segmented label="Zeitraum" value={month} onChange={setMonth} items={[{ value: now, label: `bis ${formatMonth(now)}` }, { value: before, label: before.slice(0, 4) }]} /></div>}
        {error ? <Empty title={error.message} /> : !data ? <Spinner /> : <Table rows={data.rows} columns={comparisonColumns(false).filter((c) => group.kind === 'own' || c.key !== 'count')} rowKey={(r) => r.id} empty={<Empty title="Zu wenige Zahlen">Mindestens {leastMembers} Mandanten müssen bis {formatMonth(data.month)} gebucht sein.</Empty>} />}
        {group.members.length > 0 && <p className="text-sm text-muted">Dabei: {group.members.map((m) => m.name).join(', ')}{group.hidden > 0 && ` und ${group.hidden} weitere, für die Ihnen das Recht fehlt`}.</p>}
      </div>
    </Sheet>
  )
}

function Members({ group, clients, onClose }: { group: Group | null; clients: Data['clients']; onClose: () => void }) {
  const [name, setName] = useState(group?.name ?? '')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Set<string | number>>(new Set(group?.members.map((m) => m.id)))
  const save = api.reports.saveGroup.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const text = search.trim().toLowerCase()
  const count = selected.size + (group?.hidden ?? 0)
  const columns: Column<Data['clients'][number]>[] = [
    { key: 'number', label: 'Nummer', width: 84, className: 'text-muted', wide: true },
    { key: 'name', label: 'Mandant' },
    { key: 'industry', label: 'Branche', className: 'text-muted' },
  ]
  return (
    <Dialog open onClose={onClose} size="lg" title={group ? 'Gruppe bearbeiten' : 'Neue Vergleichsgruppe'} hint="Am besten passen Betriebe derselben Branche und ähnlicher Größe zusammen"
      footer={<><span className="text-muted">{count < leastMembers ? `${count} gewählt, ab ${leastMembers} gibt es Werte` : `${count} gewählt`}{group?.hidden ? `, davon ${group.hidden} ohne Ihr Recht` : ''}</span><Spacer /><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} disabled={name.trim().length < 2} onClick={() => save.mutate({ id: group?.id, name, members: [...selected].map(Number) })}>Speichern</Button></>}>
      <div className="grid gap-3.5">
        <Field label="Name"><TextInput autoFocus value={name} onChange={setName} placeholder="Zum Beispiel: Handwerk bis 10 Beschäftigte" /></Field>
        <SearchInput value={search} onChange={setSearch} placeholder="Name, Nummer oder Branche" />
        <Table rows={clients.filter((c) => !text || `${c.number} ${c.name} ${c.industry ?? ''}`.toLowerCase().includes(text))} columns={columns} rowKey={(c) => c.id} selection={{ selected, onChange: setSelected }} height="min(420px, 45dvh)" empty={<Empty title="Keine Mandanten gefunden" />} />
      </div>
    </Dialog>
  )
}
