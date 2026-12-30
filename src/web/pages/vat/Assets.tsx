import { useState } from 'react'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { adjustReasons } from '~/core/vat/adjust.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Button, Card, confirm, DateInput, Dialog, Empty, Field, Fields, Form, MoneyInput, NumberInput, Segmented, Spinner, Table, TextArea, TextInput } from '../../kit/index.ts'
import { Muted } from './parts.tsx'

type Asset = Out<'vat', 'assets'>[number]

/** Assets whose input tax is watched for five or ten years (§ 15a UStG). */
export function Assets({ rows }: { rows: Asset[] | undefined }) {
  const mayWrite = useCan('steuern:write') && useMe().kind === 'staff'
  const [editing, setEditing] = useState<Asset | 'new' | null>(null)
  if (!rows) return <Spinner />
  const add = mayWrite && <Button look="primary" onClick={() => setEditing('new')}>Wirtschaftsgut aufnehmen</Button>
  return (
    <>
      {rows.length === 0 ? (
        <Card><Empty title="Nichts zu überwachen" action={add}>Ändert sich, wofür ein Gebäude oder eine Maschine genutzt wird, ist die Vorsteuer der Anschaffung anteilig zu berichtigen: bei Grundstücken zehn Jahre lang, sonst fünf (§ 15a UStG).</Empty></Card>
      ) : (
        <>
          <div className="flex justify-end">{add}</div>
          {rows.map((a) => <AssetCard key={a.id} asset={a} mayWrite={mayWrite} onEdit={() => setEditing(a)} />)}
          <Muted>Bis 6.000 € im Jahr gehört die Berichtigung in die Jahreserklärung, darüber schon in die Voranmeldung (§ 44 Abs. 3 UStDV). OpenKanzlei beachtet das beim Buchen.</Muted>
        </>
      )}
      {editing && <AssetDialog asset={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function AssetCard({ asset, mayWrite, onEdit }: { asset: Asset; mayWrite: boolean; onEdit: () => void }) {
  const client = useClient()
  const setUse = api.vat.setUse.useMutation({ success: 'Gespeichert.' })
  const book = api.vat.bookAdjustment.useMutation({ success: 'Die Berichtigung ist gebucht.' })
  const undo = api.vat.undoAdjustment.useMutation({ success: 'Die Berichtigung ist zurückgenommen.' })
  const takeBack = async (year: number) => (await confirm({ title: `Berichtigung ${year} zurücknehmen?`, text: 'Die Buchung wird gelöscht oder, wenn sie festgeschrieben ist, storniert.', action: 'Zurücknehmen' })) && undo.mutate({ clientId: client.id, id: asset.id, year })
  return (
    <Card flush className="overflow-hidden" title={asset.name} actions={mayWrite && <Button size="sm" look="quiet" onClick={onEdit}>Bearbeiten</Button>}>
      <p className="px-4 pb-3 text-muted">Vorsteuer {formatEuro(asset.inputTax)}, davon {asset.deducted} % abgezogen. Seit {formatDate(asset.start)} in Gebrauch, überwacht bis {formatDate(addDays(asset.until, -1))}.{asset.note ? ` ${asset.note}` : ''}</p>
      <Table rows={asset.years} rowKey={(y) => y.year} columns={[
        { key: 'year', label: 'Jahr', width: 70 },
        { key: 'months', label: 'Monate', width: 80, wide: true, type: 'number', value: (y) => y.result.months },
        { key: 'used', label: 'Nutzung mit Vorsteuerabzug', width: 210, sortable: false, render: (y) => (mayWrite && !y.entryId ? <Use value={y.used} busy={setUse.isPending} onSave={(used) => setUse.mutate({ clientId: client.id, id: asset.id, year: y.year, used })} /> : `${y.used} %`) },
        { key: 'amount', label: 'Berichtigung', type: 'money', width: 130, value: (y) => y.result.amount, render: (y) => (y.result.amount ? formatEuro(y.result.amount) : <span className="text-faint">{y.result.reason ? adjustReasons[y.result.reason] : ''}</span>) },
        { key: 'state', label: '', sortable: false, className: 'text-right', render: (y) => (y.entryId ? <span className="inline-flex items-center gap-2 text-good">gebucht{mayWrite && <Button size="sm" look="quiet" onClick={() => void takeBack(y.year)}>Zurücknehmen</Button>}</span> : mayWrite && y.result.amount !== 0 && <Button size="sm" busy={book.isPending && book.variables?.year === y.year} onClick={() => book.mutate({ clientId: client.id, id: asset.id, year: y.year })}>Buchen</Button>) },
      ]} />
    </Card>
  )
}

function Use({ value, busy, onSave }: { value: number; busy: boolean; onSave: (value: number) => void }) {
  const [typed, setTyped] = useState<number | null>(value)
  return (
    <Form className="flex items-center gap-1.5" onSubmit={() => typed !== null && onSave(typed)}>
      <NumberInput aria-label="Nutzung in Prozent" className="w-20!" value={typed} onChange={setTyped} /> %
      {typed !== null && typed !== value && <Button size="sm" type="submit" busy={busy}>Speichern</Button>}
    </Form>
  )
}

function AssetDialog({ asset, onClose }: { asset: Asset | null; onClose: () => void }) {
  const client = useClient()
  const [name, setName] = useState(asset?.name ?? '')
  const [land, setLand] = useState(asset?.land ?? false)
  const [start, setStart] = useState<string | null>(asset?.start ?? today())
  const [inputTax, setInputTax] = useState<number | null>(asset?.inputTax ?? null)
  const [deducted, setDeducted] = useState<number | null>(asset?.deducted ?? 100)
  const [note, setNote] = useState(asset?.note ?? '')
  const save = api.vat.saveAsset.useMutation({ success: 'Gespeichert.', onSuccess: onClose })
  const remove = api.vat.removeAsset.useMutation({ success: 'Entfernt.', onSuccess: onClose })
  const submit = () => start && inputTax && save.mutate({ clientId: client.id, id: asset?.id, name, land, start, inputTax, deducted: deducted ?? 0, note: note || null })
  return (
    <Dialog open onClose={onClose} title={asset ? 'Wirtschaftsgut bearbeiten' : 'Wirtschaftsgut aufnehmen'}
      footer={<>{asset && <Button look="danger" className="mr-auto" busy={remove.isPending} onClick={async () => (await confirm({ title: 'Nicht mehr überwachen?', text: `${asset.name} verschwindet aus der Liste.`, action: 'Entfernen', danger: true })) && remove.mutate({ clientId: client.id, id: asset.id })}>Entfernen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="asset" busy={save.isPending}>Speichern</Button></>}>
      <Form id="asset" className="grid gap-4" onSubmit={submit}>
        <Field label="Bezeichnung"><TextInput value={name} onChange={setName} required minLength={2} maxLength={120} placeholder="Lagerhalle Süd" /></Field>
        <Field label="Berichtigungszeitraum"><Segmented value={land ? 'land' : 'other'} onChange={(v) => setLand(v === 'land')} items={[{ value: 'other', label: 'Bewegliches, 5 Jahre' }, { value: 'land', label: 'Grundstück, 10 Jahre' }]} /></Field>
        <Fields columns={3}>
          <Field label="In Gebrauch seit"><DateInput value={start} onChange={setStart} required /></Field>
          <Field label="Vorsteuer gesamt"><MoneyInput value={inputTax} onChange={setInputTax} required /></Field>
          <Field label="Davon abgezogen, %"><NumberInput value={deducted} onChange={setDeducted} /></Field>
        </Fields>
        <Field label="Notiz"><TextArea rows={2} maxLength={500} value={note} onChange={setNote} /></Field>
      </Form>
    </Dialog>
  )
}
