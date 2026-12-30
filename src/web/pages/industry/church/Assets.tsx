import { useState } from 'react'
import { Building2, Plus } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { assetKinds, assetParts } from '~/core/industry/church/statement.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, usePeriod } from '../../../context.tsx'
import { AccountInput, Badge, Button, Callout, Card, Dialog, Empty, Field, Fields, Form, Money, MoneyInput, Select, Spinner, Stat, Stats, Table, TextInput } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'

type Asset = Out<'industry', 'churchAssets'>['parts'][number]['assets'][number]
type Draft = Omit<Asset, 'id'> & { id?: number }

export function Assets() {
  const { clientId, fiscalYearId } = useRange()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.churchAssets.use({ clientId, fiscalYearId })
  const [editing, setEditing] = useState<Draft | null>(null)
  const take = api.industry.churchTakeAssets.useMutation({ success: (r) => `${r.added} ${r.added === 1 ? 'Konto' : 'Konten'} übernommen` })
  if (!data) return <Spinner />
  const none = data.parts.length === 0
  const fill = <Button look="primary" busy={take.isPending} onClick={() => take.mutate({ clientId, fiscalYearId })}>Aus der Bilanz übernehmen</Button>
  const add = <Button size={none ? 'md' : 'sm'} icon={Plus} onClick={() => setEditing({ account: null, name: '', kind: 'securities', part: 'grundstock', book: 0, market: null })}>Zeile anlegen</Button>
  if (none) return <Card><Empty icon={Building2} title={`Noch keine Vermögensübersicht zum ${formatDate(year.end)}`} action={mayWrite && (data.open.length ? fill : add)}>Die Stiftungsbehörde bekommt sie mit der Jahresrechnung. Buchwerte kommen aus der Bilanz, Zeitwerte und die Zuordnung zum Grundstock ergänzen Sie.</Empty></Card>
  return (
    <>
      {data.open.length > 0 && <Callout tone="warn" title={data.open.length === 1 ? 'Ein Konto der Bilanz fehlt noch' : `${data.open.length} Konten der Bilanz fehlen noch`} actions={mayWrite && fill}>{data.open.map((o) => `${o.account} ${o.name}`).join(', ')}</Callout>}
      <Stats>
        <Stat label="Vermögen, Buchwert" value={formatEuro(data.book)} delta={data.book === data.assetsInBooks ? 'Wie in der Bilanz' : `Bilanz: ${formatEuro(data.assetsInBooks)}`} />
        <Stat label="Vermögen, Zeitwert" value={formatEuro(data.market)} delta={data.withoutMarket ? `${data.withoutMarket} mit Buchwert angesetzt` : undefined} />
        <Stat label="Schulden" value={formatEuro(data.debts)} />
        <Stat label="Reinvermögen, Buchwert" value={formatEuro(data.net)} />
      </Stats>
      {data.parts.map((p, i) => (
        <Card key={p.part} flush title={p.label} actions={i === 0 && mayWrite && add}>
          <Table<Asset>
            rows={p.assets} rowKey={(a) => a.id} onRow={mayWrite ? setEditing : undefined}
            columns={[
              { key: 'name', label: 'Vermögensgegenstand', render: (a) => <span className="block py-1">{a.name}{a.account && <span className="block text-sm text-muted">Konto {a.account}</span>}</span> },
              { key: 'kind', label: 'Art', wide: true, value: (a) => assetKinds[a.kind] },
              { key: 'book', label: 'Buchwert', type: 'money', total: true },
              { key: 'market', label: 'Zeitwert', type: 'money', value: (a) => a.market ?? a.book, total: true, render: (a) => (a.market === null ? <Badge>Fehlt</Badge> : <Money cents={a.market} />) },
            ]}
          />
        </Card>
      ))}
      {editing && <AssetDialog draft={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function AssetDialog({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { clientId, fiscalYearId } = useRange()
  const [form, setForm] = useState(draft)
  const [wrong, setWrong] = useState<{ field?: string; text: string } | null>(null)
  const set = (change: Partial<Draft>) => setForm({ ...form, ...change })
  const save = api.industry.churchSaveAsset.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setWrong({ field: e.field, text: e.message }), Boolean(e.field)) })
  const remove = api.industry.churchRemoveAsset.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  return (
    <Dialog
      open title={draft.id ? draft.name : 'Zeile anlegen'} onClose={onClose}
      footer={<>{draft.id && <Button look="danger" className="mr-auto" busy={remove.isPending} onClick={() => remove.mutate({ clientId, id: draft.id! })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="church-asset" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="church-asset" onSubmit={() => save.mutate({ clientId, fiscalYearId, id: draft.id, account: form.account || null, name: form.name, kind: form.kind, part: form.part, book: form.book, market: form.market })}>
        <Fields>
          <Field label="Bezeichnung" className="sm:col-span-2"><TextInput autoFocus value={form.name} onChange={(name) => set({ name })} /></Field>
          <Field label="Gehört zum"><Select value={form.part} onChange={(part) => set({ part })} options={assetParts} /></Field>
          <Field label="Art"><Select value={form.kind} onChange={(kind) => set({ kind })} options={assetKinds} /></Field>
          <Field label="Konto" error={wrong?.field === 'account' ? wrong.text : undefined} hint="Mit Konto kommt der Buchwert aus der Bilanz."><AccountInput only="ledger" value={form.account ?? ''} onChange={(account) => set({ account: account || null })} /></Field>
          <Field label="Buchwert"><MoneyInput disabled={Boolean(form.account)} value={form.book} onChange={(n) => set({ book: n ?? 0 })} /></Field>
          <Field label="Zeitwert" hint="Kurswert, Gutachten oder Bodenrichtwert"><MoneyInput value={form.market} onChange={(market) => set({ market })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}
