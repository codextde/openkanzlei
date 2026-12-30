import { useState } from 'react'
import { Building2, FileText, Pencil, Plus } from 'lucide-react'
import { Link } from 'wouter'
import type { PriceSplit } from '~/core/assets/priceSplit.ts'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, Card, confirm, DateInput, Details, Dialog, Empty, Field, Fields, Form, Money, Select, Sheet, Spinner, Switch, Table } from '../../kit/index.ts'
import { AssetAccountInput, useAssetAccounts } from './AssetFields.tsx'
import { AssetsFrame } from './parts.tsx'
import { PriceSplitForm } from './PriceSplitForm.tsx'

type Split = Out<'assets', 'priceSplits'>[number]
const percent = (value: number) => `${value.toLocaleString('de-DE', { minimumFractionDigits: 2 })} %`

/** Divides the price of a house between land and building. */
export default function PriceSplits() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [openId, setOpenId] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const { data } = api.assets.priceSplits.use({ clientId: client.id })
  if (!data) return <AssetsFrame><Spinner /></AssetsFrame>
  const open = data.find((s) => s.id === openId)
  return (
    <AssetsFrame actions={mayWrite && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>Kaufpreis aufteilen</Button>}>
      <Card flush>
        <Table rows={data} rowKey={(s) => s.id} onRow={(s) => setOpenId(s.id)} current={openId} empty={<Empty icon={Building2} title="Noch keine Aufteilung" action={mayWrite && <Button onClick={() => setAdding(true)}>Kaufpreis aufteilen</Button>}>Abgeschrieben wird nur das Gebäude, nicht der Boden. Nennt der Kaufvertrag keinen eigenen Preis für beide, hilft diese Rechnung nach dem Verfahren des Bundesfinanzministeriums.</Empty>} columns={[
          { key: 'name', label: 'Grundstück', render: (s) => <span className="font-medium">{s.name}</span> },
          { key: 'contract', label: 'Kaufvertrag', type: 'date', wide: true, value: (s) => s.input.contract },
          { key: 'price', label: 'Kaufpreis', type: 'money', wide: true, value: (s) => s.input.price },
          { key: 'land', label: 'Grund und Boden', type: 'money', wide: true, value: (s) => s.result.landPrice },
          { key: 'building', label: 'Gebäude', type: 'money', value: (s) => s.result.buildingPrice },
          { key: 'share', label: 'Anteil', value: (s) => s.result.buildingShare, render: (s) => percent(s.result.buildingShare), className: 'text-muted' },
          { key: 'state', label: 'Anlagen', wide: true, value: (s) => (s.landId ? 'angelegt' : 'offen'), className: 'text-muted' },
        ]} />
      </Card>
      {open && <SplitSheet split={open} onClose={() => setOpenId(null)} />}
      {adding && <PriceSplitForm onClose={() => setAdding(false)} onSaved={(id) => (setAdding(false), setOpenId(id))} />}
    </AssetsFrame>
  )
}

/** The shares and how they came about. */
export function SplitResult({ result: r, price, open }: { result: PriceSplit; price: number; open?: boolean }) {
  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="border border-line rounded-lg overflow-hidden">
        <Table rows={[{ label: 'Grund und Boden', value: r.land, share: r.landShare, price: r.landPrice }, { label: 'Gebäude', value: r.building, share: r.buildingShare, price: r.buildingPrice }]} rowKey={(x) => x.label} columns={[
          { key: 'label', label: '', sortable: false, className: 'font-medium' },
          { key: 'value', label: 'Rechnerischer Wert', type: 'money', wide: true, sortable: false, total: true },
          { key: 'share', label: 'Anteil', type: 'number', sortable: false, render: (x) => percent(x.share) },
          { key: 'price', label: 'Teil des Kaufpreises', type: 'money', sortable: false, className: 'font-semibold', total: <Money cents={price} /> },
        ]} />
      </div>
      <Details label="Rechenweg" open={open}>
        <dl className="grid grid-cols-1 gap-1.5 text-sm">
          {r.steps.map((s) => (
            <div key={s.label} className="flex flex-wrap items-baseline justify-between gap-x-4">
              <dt>{s.label} <span className="text-muted">{s.formula}</span></dt>
              <dd className="ml-auto"><Money cents={s.amount} euro /></dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-sm text-muted">Restnutzungsdauer {r.remainingLife} Jahre.</p>
      </Details>
    </div>
  )
}

function SplitSheet({ split: s, onClose }: { split: Split; onClose: () => void }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [dialog, setDialog] = useState<'edit' | 'apply' | null>(null)
  const remove = api.assets.removePriceSplit.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  return (
    <Sheet open size="lg" onClose={onClose} title={s.name} hint={`Kaufvertrag vom ${formatDate(s.input.contract)}, ${formatEuro(s.input.price)}`}
      footer={
        <>
          {mayWrite && <Button look="danger" onClick={async () => (await confirm({ title: 'Aufteilung löschen?', text: s.landId ? 'Die beiden Anlagen bleiben im Verzeichnis.' : undefined, action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: s.id })}>Löschen</Button>}
          <span className="flex-1" />
          <Button icon={FileText} href={`/api/assets/${client.id}/split/${s.id}`}>PDF</Button>
          {mayWrite && !s.landId && <Button icon={Pencil} onClick={() => setDialog('edit')}>Bearbeiten</Button>}
          {mayWrite && !s.landId && <Button look="primary" onClick={() => setDialog('apply')}>Anlagen anlegen</Button>}
        </>
      }>
      <div className="grid grid-cols-1 gap-5">
        <SplitResult result={s.result} price={s.input.price} open />
        {s.landId && s.buildingId && <p>Im Verzeichnis: <Link className="text-accent" href={`/anlagen?anlage=${s.landId}`}>Grund und Boden</Link> und <Link className="text-accent" href={`/anlagen?anlage=${s.buildingId}`}>Gebäude</Link></p>}
        <Callout tone="plain">Die Rechnung ist eine Schätzung. Eine Aufteilung im Kaufvertrag geht vor, wenn sie die wirklichen Werte trifft. Bei Zweifeln hilft ein Gutachten.</Callout>
      </div>
      {dialog === 'edit' && <PriceSplitForm split={s} onClose={() => setDialog(null)} onSaved={() => setDialog(null)} />}
      {dialog === 'apply' && <ApplyDialog split={s} onClose={() => setDialog(null)} />}
    </Sheet>
  )
}

function ApplyDialog({ split: s, onClose }: { split: Split; onClose: () => void }) {
  const client = useClient()
  const accounts = useAssetAccounts()
  const postings = api.assets.open.use({ clientId: client.id }).data?.postings.filter((p) => p.amount === s.input.price) ?? []
  const usual = client.chart === 'skr03' ? { landAccount: '0085', home: '0140', business: '0090' } : { landAccount: '0235', home: '0300', business: '0240' }
  const [i, set] = useState({ acquired: s.input.contract, landAccount: usual.landAccount, buildingAccount: s.input.income?.business ? usual.business : usual.home, residential: !s.input.income?.business, posting: '' })
  const posting = postings.find((p) => `${p.entryId}-${p.account}` === i.posting)
  const save = api.assets.applyPriceSplit.useMutation({ success: 'Zwei Anlagen angelegt', onSuccess: onClose })
  const wrong = accounts.size > 0 && (accounts.get(i.landAccount)?.type !== 'land' || accounts.get(i.buildingAccount)?.type !== 'building')
  return (
    <Dialog open onClose={onClose} title="Als zwei Anlagen anlegen" hint={`Grund und Boden ${formatEuro(s.result.landPrice)}, Gebäude ${formatEuro(s.result.buildingPrice)}`}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="apply" busy={save.isPending} disabled={wrong}>Anlegen</Button></>}>
      <Form id="apply" className="grid grid-cols-1 gap-4" onSubmit={() => save.mutate({ clientId: client.id, id: s.id, acquired: i.acquired, landAccount: i.landAccount, buildingAccount: i.buildingAccount, residential: i.residential, ...(posting ? { entryId: posting.entryId, entryAccount: posting.account } : {}) })}>
        <Fields>
          <Field label="Übergang von Nutzen und Lasten" className="sm:col-span-2"><DateInput value={i.acquired} onChange={(acquired) => acquired && set({ ...i, acquired })} /></Field>
          <Field label="Konto Grund und Boden"><AssetAccountInput final value={i.landAccount} onChange={(landAccount) => set({ ...i, landAccount })} /></Field>
          <Field label="Konto Gebäude"><AssetAccountInput final value={i.buildingAccount} onChange={(buildingAccount) => set({ ...i, buildingAccount })} /></Field>
        </Fields>
        <Switch checked={i.residential} onChange={(residential) => set({ ...i, residential })} label="Das Gebäude dient Wohnzwecken" hint={s.input.remainingLife ? `Abgeschrieben wird über die nachgewiesenen ${s.input.remainingLife} Jahre.` : 'Bestimmt den Satz nach § 7 Abs. 4 EStG. Er lässt sich auf der Karte ändern.'} />
        {postings.length > 0 && <Field label="Buchung des Kaufs" hint="Die Buchung wird mit aufgeteilt, damit Verzeichnis und Konten übereinstimmen."><Select value={i.posting} onChange={(p) => set({ ...i, posting: p })} empty="Ohne Zuordnung" options={postings.map((p) => ({ value: `${p.entryId}-${p.account}`, label: `${formatDate(p.date)}, Konto ${p.account}, ${p.text ?? p.accountName}` }))} /></Field>}
      </Form>
    </Dialog>
  )
}
