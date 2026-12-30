import { House, Plus } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Card, confirm, DateInput, Empty, Facts, Field, Fields, MoneyInput, NumberInput, SearchInput, Segmented, Select, Sheet, Spacer, Table, Toolbar } from '../../kit/index.ts'
import { ItemsTable } from './Items.tsx'
import { ObjectDialog } from './ObjectDialog.tsx'
import { FormDialog, Reference, type TownScope } from './shared.tsx'

export type LevyObject = Out<'public', 'objects'>[number]
type Kind = LevyObject['kind']
export const objectKinds: Record<Kind, string> = { land: 'Grundsteuer', trade: 'Gewerbesteuer', dog: 'Hundesteuer', fee: 'Gebühren' }
export const landNames = { a: 'Grundsteuer A', b: 'Grundsteuer B', wohn: 'Grundsteuer B, Wohnen', nichtwohn: 'Grundsteuer B, Nichtwohnen', c: 'Grundsteuer C' }
const basisNames = { basis: 'Messbetrag', advance: 'Messbetrag der Vorauszahlungen', final: 'Festgesetzter Messbetrag', use: 'Verbrauch' }
const basisKinds: Record<Kind, (keyof typeof basisNames)[]> = { land: ['basis'], trade: ['advance', 'final'], dog: [], fee: ['use'] }
const amountOf = (b: LevyObject['bases'][number]) => (b.kind === 'use' ? `${b.amount.toLocaleString('de-DE')} m³` : formatEuro(b.amount))

export function Objects(scope: TownScope) {
  const { clientId } = scope
  const [kind, setKind] = useState<'all' | Kind>('all')
  const [search, setSearch] = useState('')
  const [shown, setShown] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const { data } = api.public.objects.use({ clientId, kind, search })
  const { data: rates } = api.public.rates.use({ clientId })
  const tariffName = (key: string) => rates?.tariffs.find((t) => t.key === key)?.name ?? key
  const basisOf = (o: LevyObject) => [...(o.data.items ?? []).map((i) => `${i.quantity === 0 || i.quantity === 1 ? '' : `${i.quantity.toLocaleString('de-DE')} × `}${tariffName(i.tariff)}`), ...(o.bases.length ? [amountOf(o.bases.at(-1)!)] : [])].join(', ')
  const mayWrite = useCan('steuern:write')
  const object = data?.find((o) => o.id === shown)
  return (
    <>
      <Toolbar>
        <Segmented value={kind} onChange={setKind} label="Art" items={[{ value: 'all', label: 'Alle' }, ...(Object.entries(objectKinds) as [Kind, string][]).map(([value, label]) => ({ value, label }))]} />
        <SearchInput value={search} onChange={setSearch} placeholder="Name, Lage, Kassenzeichen" />
        <Spacer />
        {mayWrite && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>Objekt anlegen</Button>}
      </Toolbar>
      <Card flush>
        <Table<LevyObject>
          rows={data} rowKey={(o) => o.id} onRow={(o) => setShown(o.id)} height={640}
          columns={[
            { key: 'person', label: 'Person' }, { key: 'name', label: 'Objekt', render: (o) => <span className="flex items-baseline gap-2 flex-wrap">{o.name}{o.end && <Badge>bis {formatDate(o.end)}</Badge>}</span> },
            { key: 'kind', label: 'Abgabe', value: (o) => (o.kind === 'land' ? landNames[o.data.type!] : objectKinds[o.kind]) }, { key: 'reference', label: 'Kassenzeichen', wide: true, render: (o) => <Reference nr={o.reference} /> },
            { key: 'basis', label: 'Grundlage', type: 'number', wide: true, sortable: false, render: (o) => basisOf(o) || <Badge tone="warn">Messbetrag fehlt</Badge> },
          ]}
          empty={<Empty icon={House} title={search || kind !== 'all' ? 'Nichts gefunden' : 'Noch keine Objekte'} action={mayWrite && !search && <Button onClick={() => setAdding(true)}>Objekt anlegen</Button>}>Objekte sind Grundstücke, Betriebe, Hunde und Anschlüsse. Aus ihnen entstehen die Bescheide.</Empty>}
        />
      </Card>
      {object && <ObjectSheet scope={scope} object={object} mayWrite={mayWrite} onClose={() => setShown(null)} />}
      {adding && <ObjectDialog scope={scope} onClose={() => setAdding(false)} />}
    </>
  )
}

function ObjectSheet({ scope, object: o, mayWrite, onClose }: { scope: TownScope; object: LevyObject; mayWrite: boolean; onClose: () => void }) {
  const { clientId, year } = scope
  const { data } = api.public.objectItems.use({ clientId, id: o.id })
  const [editing, setEditing] = useState(false)
  const [basis, setBasis] = useState(false)
  const removeBasis = api.public.removeBasis.useMutation({ success: 'Gelöscht' })
  const remove = api.public.removeObject.useMutation({ success: 'Objekt gelöscht', onSuccess: onClose })
  const p = data?.person
  return (
    <Sheet
      open size="lg" title={o.name} hint={`${o.person}, ${o.kind === 'land' ? landNames[o.data.type!] : objectKinds[o.kind]}`} onClose={onClose}
      footer={mayWrite && <><Button look="danger" onClick={async () => { if (await confirm({ title: 'Objekt löschen?', text: 'Das geht nur, solange es keinen Bescheid gibt.', action: 'Löschen', danger: true })) remove.mutate({ clientId, id: o.id }) }}>Löschen</Button><Button look="primary" onClick={() => setEditing(true)}>Bearbeiten</Button></>}
    >
      <div className="flex flex-col gap-4">
        <Facts columns={2} items={[['Kassenzeichen', <Reference key="r" nr={o.reference} />], ['Anschrift', p ? [p.street, [p.zip, p.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || 'Nicht hinterlegt' : ''], ['Seit', formatDate(o.start)], ...(o.end ? [['Bis', formatDate(o.end)] as [string, string]] : []), ...(o.data.file ? [['Aktenzeichen', o.data.file] as [string, string]] : []), ...(o.data.detail ? [['Angaben', o.data.detail] as [string, string]] : []), ['Zahlung', p?.mandateRef ? 'Lastschrift' : 'Überweisung'], ...(o.data.yearly ? [['Fälligkeit', 'Einmal im Jahr am 1. Juli'] as [string, string]] : [])]} />
        {basisKinds[o.kind].length > 0 && (
          <Card title={o.kind === 'fee' ? 'Verbrauch' : 'Messbeträge'} flush actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setBasis(true)}>Eintragen</Button>}>
            <Table rows={o.bases} rowKey={(b) => b.id} columns={[{ key: 'year', label: 'Jahr', width: 90, render: (b) => (b.kind === 'basis' ? `ab ${b.year}` : b.year) }, { key: 'kind', label: 'Angabe', value: (b) => basisNames[b.kind] }, { key: 'noticeDate', label: 'Bescheid vom', type: 'date', wide: true }, { key: 'amount', label: 'Wert', type: 'number', render: amountOf }, { key: 'x', label: '', width: 100, sortable: false, render: (b) => mayWrite && <Button size="sm" look="quiet" onClick={() => removeBasis.mutate({ clientId, id: b.id })}>Löschen</Button> }]} empty={<Empty title="Noch nichts eingetragen">{o.kind === 'fee' ? 'Der Verbrauch zählt für Gebühren nach Menge.' : 'Den Messbetrag setzt das Finanzamt fest.'}</Empty>} />
          </Card>
        )}
        <Card title="Forderungen" flush><ItemsTable items={data?.items} empty="Noch kein Bescheid für dieses Objekt." /></Card>
        {o.note && <p className="text-muted">{o.note}</p>}
      </div>
      {editing && <ObjectDialog scope={scope} object={o} onClose={() => setEditing(false)} />}
      {basis && <BasisDialog clientId={clientId} year={year} object={o} onClose={() => setBasis(false)} />}
    </Sheet>
  )
}

function BasisDialog({ clientId, year, object, onClose }: { clientId: number; year: number; object: LevyObject; onClose: () => void }) {
  const kinds = basisKinds[object.kind]
  const [form, setForm] = useState({ kind: kinds[0]!, year: year as number | null, amount: null as number | null, noticeDate: null as string | null })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.public.saveBasis.useMutation({ success: 'Eingetragen', onSuccess: onClose })
  return (
    <FormDialog size="sm" title={object.kind === 'fee' ? 'Verbrauch eintragen' : 'Messbetrag eintragen'} action="Speichern" busy={save.isPending} disabled={!form.year || form.amount === null} onClose={onClose} onSubmit={() => save.mutate({ clientId, objectId: object.id, kind: form.kind, year: form.year!, amount: form.amount!, noticeDate: form.noticeDate })}>
      {kinds.length > 1 && <Field label="Angabe"><Select value={form.kind} onChange={(kind) => set({ kind: kind ?? kinds[0]! })} options={kinds.map((k) => ({ value: k, label: basisNames[k] }))} /></Field>}
      <Fields>
        <Field label={form.kind === 'basis' ? 'Gilt ab dem Jahr' : 'Jahr'}><NumberInput digits={0} value={form.year} onChange={(y) => set({ year: y })} /></Field>
        {form.kind === 'use' ? <Field label="Menge in m³"><NumberInput digits={3} value={form.amount} onChange={(amount) => set({ amount })} /></Field> : <Field label="Messbetrag"><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>}
      </Fields>
      {form.kind !== 'use' && <Field label="Messbescheid vom"><DateInput value={form.noticeDate} onChange={(noticeDate) => set({ noticeDate })} /></Field>}
    </FormDialog>
  )
}
