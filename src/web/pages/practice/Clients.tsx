import { type ReactNode, useMemo, useState } from 'react'
import { Cake, Plus, Users } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { risks } from '~/server/modules/practice/kinds.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Card, Checkbox, type Column, Dialog, downloadCsv, Empty, Field, Form, Output, Page, SearchInput, Select, Spacer, Switch, Table, Tabs, TextInput, Toolbar } from '../../kit/index.ts'
import { Intakes } from '../admin/Intakes.tsx'
import { ClientSheet } from './ClientSheet.tsx'
import { Gwg } from './Gwg.tsx'
import { NewLetter } from './LetterSheet.tsx'
import { Mailings } from './Mailings.tsx'
import { Notes } from './Notes.tsx'
import { PoaImportDialog } from './PoaDialog.tsx'
import { Due, relative, useParam } from './parts.tsx'

type Row = Out<'practice', 'clientList'>[number]
const nothing = <span className="text-faint">–</span>
const columns: (Column<Row> & { always?: boolean; csv: (r: Row) => string | number | null })[] = [
  { key: 'number', label: 'Nummer', width: 90, always: true, className: 'text-muted', csv: (r) => r.number },
  { key: 'name', label: 'Name', always: true, render: (r) => <span className="block truncate max-w-[min(30ch,42vw)] font-medium">{r.name}</span>, csv: (r) => r.name },
  { key: 'legalForm', label: 'Rechtsform', wide: true, className: 'text-muted whitespace-nowrap', csv: (r) => r.legalForm },
  { key: 'city', label: 'Ort', wide: true, className: 'whitespace-nowrap', csv: (r) => r.city },
  { key: 'contact', label: 'Ansprechpartner', wide: true, className: 'whitespace-nowrap', csv: (r) => r.contact },
  { key: 'phone', label: 'Telefon', wide: true, render: (r) => r.phone && <a className="whitespace-nowrap hover:text-accent" href={`tel:${r.phone.replace(/[^\d+]/g, '')}`}>{r.phone}</a>, csv: (r) => r.phone },
  { key: 'email', label: 'E-Mail', wide: true, render: (r) => r.email && <a className="hover:text-accent" href={`mailto:${r.email}`}>{r.email}</a>, csv: (r) => r.email },
  { key: 'lead', label: 'Verantwortlich', wide: true, className: 'whitespace-nowrap', csv: (r) => r.lead },
  { key: 'tags', label: 'Merkmale', wide: true, sortable: false, render: (r) => <span className="flex gap-1">{r.tags.map((t) => <Badge key={t}>{t}</Badge>)}</span>, csv: (r) => r.tags.join(', ') },
  { key: 'nextDeadline', label: 'Nächste Frist', wide: true, render: (r) => (r.nextDeadline ? <Due date={r.nextDeadline} /> : nothing), csv: (r) => formatDate(r.nextDeadline) },
  { key: 'openTasks', label: 'Aufgaben', type: 'number', wide: true, render: (r) => r.openTasks || nothing, csv: (r) => r.openTasks },
  { key: 'aml', label: 'Geldwäsche', wide: true, value: (r) => `${r.aml === 'missing' ? 0 : r.aml === 'due' ? 1 : 2}${r.renewAt ?? ''}`, render: (r) => (r.aml === 'ok' ? <span className="text-muted whitespace-nowrap" title={`${risks[r.risk as keyof typeof risks]}es Risiko`}>bis {formatDate(r.renewAt)}</span> : <Badge tone={r.aml === 'missing' ? 'bad' : 'warn'}>{r.aml === 'missing' ? 'Fehlt' : 'Erneuern'}</Badge>), csv: (r) => (r.aml === 'missing' ? 'fehlt' : formatDate(r.renewAt)) },
  { key: 'poa', label: 'Vollmacht', wide: true, render: (r) => (r.poa === 'ok' ? <span className="text-muted">Liegt vor</span> : <Badge tone="warn">{r.poa === 'expired' ? 'Abgelaufen' : 'Fehlt'}</Badge>), csv: (r) => ({ ok: 'liegt vor', expired: 'abgelaufen', missing: 'fehlt' })[r.poa] },
  { key: 'contract', label: 'Vertrag', wide: true, value: (r) => Number(r.contract), render: (r) => (r.contract ? <span className="text-muted">Unterschrieben</span> : <Badge tone="warn">Fehlt</Badge>), csv: (r) => (r.contract ? 'ja' : 'nein') },
  { key: 'since', label: 'Mandant seit', type: 'date', wide: true, csv: (r) => formatDate(r.since) },
]
const standard = ['city', 'lead', 'tags', 'nextDeadline', 'aml']
const storageKey = 'practice:clients:columns'
const filters: Record<string, { label: string; test: (r: Row) => boolean }> = {
  aml: { label: 'Geldwäscheprüfung fehlt', test: (r) => r.aml !== 'ok' }, poa: { label: 'Vollmacht fehlt', test: (r) => r.poa !== 'ok' }, contract: { label: 'Vertrag fehlt', test: (r) => !r.contract }, late: { label: 'Frist überfällig', test: (r) => r.nextDeadline !== null && r.nextDeadline < today() },
}

const tabs = [{ value: 'liste', label: 'Alle' }, { value: 'aufnahme', label: 'Aufnahme' }, { value: 'kontakte', label: 'Notizen' }, { value: 'rundschreiben', label: 'Rundschreiben' }, { value: 'geldwaesche', label: 'Geldwäsche' }]

export default function Clients() {
  const [tab, setTab] = useParam('ansicht')
  const mayAdmit = useCan('stammdaten:write')
  const bar = <Tabs value={tab ?? 'liste'} onChange={(t) => setTab(t === 'liste' ? null : t)} items={tabs.filter((t) => t.value !== 'aufnahme' || mayAdmit)} />
  if (tab === 'aufnahme') return <Page title="Mandanten">{bar}<Intakes /></Page>
  if (tab === 'geldwaesche') return <Page title="Mandanten">{bar}<Gwg /></Page>
  if (tab === 'kontakte') return <Page title="Mandanten">{bar}<Notes /></Page>
  if (tab === 'rundschreiben') return <Page title="Mandanten">{bar}<Mailings /></Page>
  return <List bar={bar} />
}

function List({ bar }: { bar: ReactNode }) {
  const mayWrite = useCan('kanzlei:write')
  const mayCreate = useCan('stammdaten:write')
  const [open, setOpen] = useParam('id')
  const [archived, setArchived] = useState(false)
  const [search, setSearch] = useState('')
  const [tag, setTag] = useState('')
  const [check, setCheck] = useParam('pruefen')
  const filter = check && check in filters ? check : ''
  const setFilter = (next: string) => setCheck(next || null)
  const [shown, setShown] = useState<string[]>(() => JSON.parse(localStorage.getItem(storageKey) ?? 'null') ?? standard)
  const [selected, setSelected] = useState(new Set<string | number>())
  const [dialog, setDialog] = useState<'columns' | 'tag' | 'letter' | 'poa' | null>(null)
  const { data } = api.practice.clientList.use({ archived })
  const near = api.practice.anniversaries.use({ days: 21 })
  const tags = [...new Set(data?.flatMap((r) => r.tags))].sort((a, b) => a.localeCompare(b, 'de'))
  const visible = useMemo(() => columns.filter((c) => c.always || shown.includes(c.key)), [shown])
  const rows = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    return data?.filter((r) => (!tag || r.tags.includes(tag)) && (!filter || filters[filter]!.test(r)) && words.every((w) => `${r.number} ${r.name} ${r.city} ${r.contact} ${r.email} ${r.tags.join(' ')}`.toLowerCase().includes(w)))
  }, [data, search, tag, filter])
  const ids = [...selected].map(Number)
  return (
    <Page title="Mandanten" hint={data && `${rows?.length === data.length ? data.length : `${rows?.length} von ${data.length}`} ${archived ? 'abgelegte' : 'aktive'}`} actions={mayCreate && <Button look="primary" icon={Plus} href="/mandanten/neu">Neuer Mandant</Button>}>
      {bar}
      {near.data && near.data.length > 0 && !archived && (
        <div className="flex items-start gap-2.5 text-muted"><Cake size={16} strokeWidth={1.8} className="shrink-0 mt-0.5" /><div className="flex flex-wrap gap-x-5 gap-y-1">{near.data.slice(0, 4).map((a) => <button key={`${a.kind}${a.clientId}${a.name}`} type="button" className="text-left hover:text-accent" onClick={() => setOpen(String(a.clientId))}><span className="text-text">{a.name}</span> {a.kind === 'birthday' ? `wird ${a.years}` : `${a.years} Jahre Mandant`}, {relative(a.date)}</button>)}</div></div>
      )}
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Name, Nummer, Ort" />
        <Select aria-label="Prüfen" className="w-52!" value={filter || undefined} empty="Kein Filter" onChange={setFilter} options={Object.entries(filters).map(([value, f]) => ({ value, label: f.label }))} />
        {tags.length > 0 && <Select aria-label="Merkmal" className="w-44!" value={tag || undefined} empty="Alle Merkmale" onChange={setTag} options={tags.map((t) => ({ value: t, label: t }))} />}
        <Checkbox label="Abgelegte" checked={archived} onChange={(on) => (setArchived(on), setSelected(new Set()))} />
        <Spacer />
        <Button onClick={() => setDialog('columns')} className="max-md:hidden">Spalten</Button>
        <Output files={[{ label: 'CSV', onSelect: () => rows && downloadCsv(`Mandanten ${today()}.csv`, visible.map((c) => String(c.label)), rows.map((r) => visible.map((c) => c.csv(r)))) }, { label: 'Vollmachten für die Vollmachtsdatenbank', onSelect: () => setDialog('poa') }]} />
      </Toolbar>
      <Card flush>
        <Table rows={rows} rowKey={(r) => r.id} columns={visible} onRow={(r) => setOpen(String(r.id))} height="calc(100dvh - 280px)" selection={mayWrite ? { selected, onChange: setSelected } : undefined}
          empty={<Empty icon={Users} title={data?.length ? 'Kein Mandant passt zur Auswahl' : archived ? 'Nichts abgelegt' : 'Noch keine Mandanten'} action={!data?.length && !archived && mayCreate && <Button href="/mandanten/neu">Ersten Mandanten anlegen</Button>} />} />
      </Card>
      {selected.size > 0 && <div className="sticky bottom-3 pop flex items-center gap-3 px-4 py-2.5 self-center"><span>{selected.size} gewählt</span><Button onClick={() => setDialog('letter')}>Serienbrief</Button><Button onClick={() => setDialog('tag')}>Merkmal</Button><Button look="quiet" onClick={() => setSelected(new Set())}>Aufheben</Button></div>}
      {open && <ClientSheet key={open} id={Number(open)} onClose={() => setOpen(null)} />}
      {dialog === 'poa' && <PoaImportDialog onClose={() => setDialog(null)} onClient={(id) => (setDialog(null), setOpen(String(id)))} />}
      {dialog === 'letter' && <NewLetter clientIds={ids} onClose={() => setDialog(null)} />}
      {dialog === 'tag' && <TagDialog ids={ids} tags={tags} onClose={() => (setDialog(null), setSelected(new Set()))} />}
      {dialog === 'columns' && (
        <Dialog open size="sm" title="Spalten" onClose={() => setDialog(null)} footer={<Button look="primary" onClick={() => setDialog(null)}>Fertig</Button>}>
          {columns.filter((c) => !c.always).map((c) => <Checkbox key={c.key} label={c.label} checked={shown.includes(c.key)} onChange={(on) => {
            const next = on ? [...shown, c.key] : shown.filter((k) => k !== c.key)
            setShown(next)
            localStorage.setItem(storageKey, JSON.stringify(next))
          }} />)}
        </Dialog>
      )}
    </Page>
  )
}

function TagDialog({ ids, tags, onClose }: { ids: number[]; tags: string[]; onClose: () => void }) {
  const [tag, setTag] = useState('')
  const [off, setOff] = useState(false)
  const save = api.practice.tagClients.useMutation({ success: `Bei ${ids.length} Mandanten geändert.`, onSuccess: onClose })
  return (
    <Dialog open size="sm" title={`Merkmal für ${ids.length} Mandanten`} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="tag" look="primary" busy={save.isPending} disabled={!tag.trim()}>{off ? 'Entfernen' : 'Setzen'}</Button></>}>
      <Form id="tag" className="grid gap-3" onSubmit={() => tag.trim() && save.mutate({ clientIds: ids, tag, on: !off })}>
        <Field label="Merkmal"><TextInput autoFocus value={tag} onChange={setTag} placeholder="Gastronomie" /></Field>
        {tags.length > 0 && <div className="flex flex-wrap gap-1.5">{tags.map((t) => <button key={t} type="button" onClick={() => setTag(t)} className="h-7 px-2 rounded-md border border-line text-sm hover:bg-hover">{t}</button>)}</div>}
        <Switch checked={off} onChange={setOff} label="Entfernen statt setzen" />
      </Form>
    </Dialog>
  )
}
