import { useState } from 'react'
import { useLocation, useSearch } from 'wouter'
import { Contact, Download, Plus, Upload } from 'lucide-react'
import { today } from '~/core/dates.ts'
import { employmentKinds, type EmploymentKind, evenWeek, kindKeys, weekHours } from '~/core/payroll/kinds.ts'
import { newOfficial } from '~/core/payroll/official.ts'
import { newPension, newPensionPart } from '~/core/payroll/pensionKinds.ts'
import type { RecordInput } from '~/core/payroll/record.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, DateInput, Dialog, Empty, Field, Fields, Form, Menu, Money, MoneyInput, NumberInput, Page, SearchInput, Segmented, Select, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { file, plural } from './parts.tsx'
import { PeopleImport } from './PeopleImport.tsx'
import { PersonSheet } from './PersonSheet.tsx'
import { countryOptions } from './recordFields.tsx'

type Person = Out<'payroll', 'people'>[number]
const states = { employed: null, future: { tone: 'accent', text: 'beginnt bald' }, left: { tone: 'plain', text: 'ausgetreten' }, draft: { tone: 'warn', text: 'aus Fragebogen' } } as const

export default function People() {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const asked = Number(new URLSearchParams(useSearch()).get('person')) || null
  const [, navigate] = useLocation()
  const [search, setSearch] = useState('')
  const [who, setWho] = useState<'now' | 'all'>('now')
  const [dialog, setDialog] = useState<'new' | 'import' | null>(null)
  const { data } = api.payroll.people.use({ clientId: client.id })
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const rows = data?.filter((p) => (who === 'all' || p.status !== 'left') && words.every((w) => `${p.number} ${p.name} ${p.jobTitle ?? ''} ${p.department ?? ''}`.toLowerCase().includes(w)))
  const open = (id: number | null) => navigate(id ? `/mitarbeiter?person=${id}` : '/mitarbeiter')
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setDialog('new')}>Mitarbeiter anlegen</Button>
  return (
    <Page title="Mitarbeiter" hint={data && plural(data.filter((p) => p.status === 'employed' && p.kind !== employmentKinds.companyPension).length, 'Beschäftigter', 'Beschäftigte')}
      actions={<><Menu trigger={(p) => <Button {...p}>Mehr</Button>} items={[mayWrite && { label: 'Liste einlesen', icon: Upload, onSelect: () => setDialog('import') }, { label: 'Liste als CSV', icon: Download, href: file(client.id, 'people') }]} />{add}</>}>
      <Toolbar><SearchInput value={search} onChange={setSearch} placeholder="Name, Nummer, Abteilung" /><Segmented value={who} onChange={setWho} items={[{ value: 'now', label: 'Aktuell' }, { value: 'all', label: 'Mit Ausgetretenen' }]} label="Auswahl" /></Toolbar>
      <Card flush>
        <Table<Person>
          rows={rows} rowKey={(p) => p.id} onRow={(p) => open(p.id)} current={asked}
          empty={<Empty icon={Contact} title={data?.length ? 'Niemand gefunden' : 'Noch keine Mitarbeiter'} action={data?.length ? undefined : add}>{data?.length ? 'Bitte die Suche ändern.' : 'Legen Sie Mitarbeiter einzeln an oder lesen Sie eine Liste ein. Neue können den Fragebogen auch selbst ausfüllen.'}</Empty>}
          columns={[
            { key: 'number', label: 'Nr.', width: 60 },
            { key: 'name', label: 'Name', render: (p) => <><div className="flex items-center gap-2"><span>{p.name}</span>{states[p.status] && <Badge tone={states[p.status]!.tone}>{states[p.status]!.text}</Badge>}</div><div className="text-sm text-muted">{[p.jobTitle, p.department].filter(Boolean).join(', ')}</div></> },
            { key: 'kind', label: 'Beschäftigung', wide: true }, { key: 'hours', label: 'Std./Woche', type: 'number', width: 100, wide: true }, { key: 'start', label: 'Eintritt', type: 'date', width: 110, wide: true },
            { key: 'salary', label: 'Vergütung', type: 'money', width: 140, render: (p) => <><Money cents={p.salary} />{p.payKind === 'hourly' && <span className="text-muted text-sm"> je Std.</span>}</> },
            { key: 'stops', label: 'Daten', width: 150, value: (p) => p.stops * 100 + p.hints, render: (p) => (p.stops ? <Badge tone="bad">{plural(p.stops, 'Angabe fehlt', 'Angaben fehlen')}</Badge> : p.hints ? <Badge tone="warn">{plural(p.hints, 'Hinweis', 'Hinweise')}</Badge> : <Badge tone="good">vollständig</Badge>) },
          ]}
        />
      </Card>
      {asked && <PersonSheet id={asked} onClose={() => open(null)} />}
      {dialog === 'new' && <NewPerson onClose={() => setDialog(null)} onDone={(id) => (setDialog(null), open(id))} />}
      {dialog === 'import' && <PeopleImport onClose={() => setDialog(null)} />}
    </Page>
  )
}

function NewPerson({ onClose, onDone }: { onClose: () => void; onDone: (id: number) => void }) {
  const client = useClient()
  const next = api.payroll.nextNumber.use({ clientId: client.id })
  const usual = api.payroll.usualWeek.use({ clientId: client.id })
  const [number, setNumber] = useState<number | null>(null)
  const [hours, setHours] = useState<number | null>(null)
  const [r, setR] = useState<RecordInput>({ firstName: '', lastName: '', start: `${today().slice(0, 7)}-01`, kind: 'employee', payKind: 'salary', salary: 0, nationality: '' })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const create = api.payroll.createPerson.useMutation({ success: 'Angelegt. Bitte die übrigen Angaben ergänzen.', onSuccess: (o) => onDone(o.id), onError: (e) => (setError(e), e.field !== undefined) })
  const set = (patch: Partial<RecordInput>) => setR({ ...r, ...patch })
  const kind = r.kind ?? 'employee'
  const save = () => {
    if (!r.firstName.trim() || !r.lastName.trim()) return setError({ field: r.firstName.trim() ? 'lastName' : 'firstName', message: 'Name fehlt' })
    const pension = kind === 'companyPension' ? { salary: 0, payKind: 'salary' as const, pension: { ...newPension(r.start), list: [{ ...newPensionPart(r.start, '1'), amount: r.salary ?? 0, firstMonth: r.salary ?? 0 }] } } : {}
    create.mutate({ clientId: client.id, number: number ?? next.data, record: { ...r, week: hours === null ? usual.data : evenWeek(hours), ...pension, ...(kind === 'official' ? { official: newOfficial(), payKind: 'salary' as const } : {}), ...kindKeys[kind], taxMode: kind === 'minijob' ? 'flat2' : kind === 'shortterm' ? 'flat25' : 'elstam' } })
  }
  const bad = (field: string) => (error?.field === field ? error.message : undefined)
  return (
    <Dialog open onClose={onClose} title="Mitarbeiter anlegen" hint="Steuer, Krankenkasse und Bankverbindung folgen im nächsten Schritt" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="new-person" busy={create.isPending} disabled={!usual.data}>Anlegen</Button></>}>
      <Form id="new-person" onSubmit={save}>
        <Fields>
          <Field label="Vorname" error={bad('firstName')}><TextInput value={r.firstName} onChange={(firstName) => set({ firstName })} /></Field>
          <Field label="Nachname" error={bad('lastName')}><TextInput value={r.lastName} onChange={(lastName) => set({ lastName })} /></Field>
          <Field label="Geburtsdatum"><DateInput value={r.birthDate} onChange={(birthDate) => set({ birthDate })} /></Field>
          <Field label="Staatsangehörigkeit"><Select value={r.nationality ?? ''} onChange={(nationality) => set({ nationality })} options={countryOptions(r.nationality ?? '')} /></Field>
          <Field label="Personalnummer" error={bad('number')}><NumberInput digits={0} value={number ?? next.data} onChange={setNumber} /></Field>
          <Field label="Beschäftigung"><Select<EmploymentKind> value={kind} onChange={(k) => set({ kind: k })} options={employmentKinds} /></Field>
          <Field label={kind === 'companyPension' ? 'Beginn der Rente' : 'Eintritt'} error={bad('start')}><DateInput value={r.start} onChange={(start) => start && set({ start })} /></Field>
          {!['companyPension', 'official', 'casual'].includes(kind) && <Field label="Vergütung"><Select value={r.payKind ?? 'salary'} onChange={(payKind) => set({ payKind })} options={{ salary: 'Monatlich', hourly: 'Nach Stunden' }} /></Field>}
          <Field label={kind === 'companyPension' ? 'Rente im Monat' : kind === 'official' ? 'Grundgehalt, falls ohne Tabelle' : kind === 'casual' ? 'Stundenlohn, wenn es einen festen gibt' : r.payKind === 'hourly' ? 'Stundenlohn' : 'Monatsgehalt'}><MoneyInput value={r.salary} onChange={(v) => set({ salary: v ?? 0 })} /></Field>
          {kind !== 'companyPension' && kind !== 'casual' && <Field label="Stunden in der Woche"><NumberInput value={hours ?? (usual.data && weekHours({ week: usual.data }))} onChange={setHours} /></Field>}
        </Fields>
      </Form>
    </Dialog>
  )
}
