import { useState } from 'react'
import { MoreHorizontal, Plus } from 'lucide-react'
import { formatDate, today, year as yearOf } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { hardships, hardshipsOf, type RemissionInput, remissionKinds, remissionLaw, REMISSIONS } from '~/core/tax/property/procedure.ts'
import { api, fileUrl } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Card, confirm, DateInput, Dialog, Field, Fields, Form, Menu, MoneyInput, NumberInput, Select, Table, TextArea } from '../../kit/index.ts'
import { type Detail, useRights, YearSelect } from './shared.tsx'

type Row = Detail['remissions'][number]

/** Requests for remission, one for each year. */
export function Remissions({ data }: { data: Detail }) {
  const client = useClient()
  const { mayWrite, mayFile } = useRights()
  const [edit, setEdit] = useState<Row | 'new' | null>(null)
  const [filing, setFiling] = useState<Row | null>(null)
  const target = { clientId: client.id, propertyId: data.property.id }
  const remove = api.propertyTax.removeRemission.useMutation({ success: 'Antrag gelöscht' })
  const drop = async (r: Row) => (await confirm({ title: `Antrag für ${r.year} löschen?`, action: 'Löschen', danger: true })) && remove.mutate({ ...target, id: r.id })
  const farm = data.view.statement?.facts.kind === 'farm'
  return (
    <Card flush title="Erlass" actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setEdit('new')}>Antrag</Button>}>
      {data.remissions.length === 0 ? (
        <p className="px-4 pb-4 text-muted">{data.property.state === 'BW' && !farm ? 'Baden-Württemberg erlässt Grundsteuer nur für Kulturgut, Grünanlagen und Sportplätze (§\u00a056 LGrStG), nicht wegen Leerstand.' : farm ? 'Bricht der Reinertrag ohne eigene Schuld um mehr als die Hälfte ein, sind 25 % Erlass möglich. Antrag bis 31. März des Folgejahres.' : 'Bei mehr als 50 % Mietausfall ohne eigene Schuld erlässt die Gemeinde 25 %, bei vollem Ausfall 50 %. Antrag bis 31. März des Folgejahres.'}</p>
      ) : (
        <Table rows={data.remissions} rowKey={(r) => r.id} columns={[
          { key: 'year', label: 'Jahr' },
          { key: 'amount', label: 'Beantragt', type: 'money' },
          { key: 'state', label: 'Stand', sortable: false, render: (r) => (r.granted !== null ? <Badge tone={r.granted ? 'good' : 'bad'}>{r.granted ? `${formatEuro(r.granted)} erlassen` : 'Abgelehnt'}</Badge> : r.filedOn ? <Badge tone="accent">Gestellt am {formatDate(r.filedOn)}</Badge> : <Badge tone={r.due < today() ? 'bad' : 'warn'}>Bis {formatDate(r.due)}</Badge>) },
          { key: 'menu', label: '', width: 44, sortable: false, render: (r) => (
            <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Weitere Aktionen" {...t} />} items={[
              { label: 'Antrag als PDF', href: fileUrl(`propertyTax/${client.id}/${data.property.id}/remissions/${r.id}/letter.pdf`) },
              mayFile && { label: r.filedOn ? 'Entscheidung eintragen' : 'Als gestellt eintragen', onSelect: () => setFiling(r) },
              mayWrite && !r.filedOn && { label: 'Ändern', onSelect: () => setEdit(r) },
              mayWrite && !r.filedOn && { label: 'Löschen', danger: true, onSelect: () => void drop(r) },
            ]} />
          ) },
        ]} />
      )}
      {edit && <RemissionDialog data={data} row={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {filing && <FileDialog target={target} row={filing} onClose={() => setFiling(null)} />}
    </Card>
  )
}

function RemissionDialog({ data, row, onClose }: { data: Detail; row: Row | null; onClose: () => void }) {
  const client = useClient()
  const { property } = data
  const kinds = remissionKinds(property.state, data.view.statement?.facts.kind === 'farm')
  const [year, setYear] = useState(row?.year ?? Math.min(data.view.year, yearOf(today())))
  const [input, setInput] = useState<RemissionInput>(row?.input ?? { kind: kinds[0]!, normal: 0, actual: 0, idle: 0, ownShare: 0 })
  const [reason, setReason] = useState(row?.reason ?? '')
  const [error, setError] = useState<string | null>(null)
  const set = (change: Partial<RemissionInput>) => (setError(null), setInput({ ...input, ...change }))
  const { data: preview } = api.propertyTax.previewRemission.use({ clientId: client.id, propertyId: property.id, year, input })
  const save = api.propertyTax.saveRemission.useMutation({ success: 'Antrag gespeichert', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  const { kind } = input
  const names = kind === 'farm' ? ['Normaler Reinertrag', 'Tatsächlicher Reinertrag'] : kind === 'culture' ? ['Kosten im Jahr', 'Einnahmen und Vorteile im Jahr'] : ['Übliche Jahresmiete ohne Betriebskosten', 'Tatsächliche Jahresmiete']
  return (
    <Dialog open onClose={onClose} title="Erlass beantragen" hint={property.name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="remission" disabled={!preview?.result?.percent} busy={save.isPending}>Speichern</Button></>}>
      <Form id="remission" className="grid gap-5" onSubmit={() => save.mutate({ clientId: client.id, propertyId: property.id, id: row?.id, year, input, reason })}>
        <Fields columns={2}>
          <Field label="Grund" hint={remissionLaw(property.state, kind)}><Select value={kind} onChange={(k) => set({ kind: k, hardship: k === 'hardship' ? 'life' : undefined })} options={kinds.map((k) => ({ value: k, label: REMISSIONS[k].label }))} /></Field>
          <Field label="Für das Jahr"><YearSelect value={year} onChange={setYear} /></Field>
          {kind === 'mixed' && <Field label="Anteil der eigenen Räume am Wert in %"><NumberInput value={input.ownShare || null} onChange={(n) => set({ ownShare: n ?? 0 })} /></Field>}
          {kind === 'hardship' && <Field label="Härtefall"><Select value={input.hardship ?? 'other'} onChange={(hardship) => set({ hardship })} options={hardshipsOf(property.state).map((h) => ({ value: h, label: hardships[h].label }))} /></Field>}
          {kind === 'hardship' && <Field label="Erlassen werden sollen (%)" hint={property.state === 'HH' ? 'Vom Anteil, der auf die Gebäude entfällt, zum Beispiel die nicht nutzbare Fläche. Ein Gutachten soll ihn belegen.' : 'Die Gemeinde entscheidet nach Ermessen. Einen festen Satz nennt das Gesetz nicht.'}><NumberInput value={input.idle || null} onChange={(n) => set({ idle: n ?? 0 })} /></Field>}
          {kind !== 'own' && kind !== 'hardship' && <Field label={names[0]}><MoneyInput value={input.normal || null} onChange={(n) => set({ normal: n ?? 0 })} /></Field>}
          {kind !== 'own' && kind !== 'hardship' && <Field label={names[1]}><MoneyInput value={input.actual || null} onChange={(n) => set({ actual: n ?? 0 })} /></Field>}
          {(kind === 'own' || kind === 'mixed') && <Field label="Eigene Räume ungenutzt zu %"><NumberInput value={input.idle || null} onChange={(n) => set({ idle: n ?? 0 })} /></Field>}
        </Fields>
        <Field label="Begründung im Antrag" hint="Warum Sie den Ausfall nicht zu vertreten haben, zum Beispiel Bemühungen um neue Mieter"><TextArea rows={4} value={reason} onChange={setReason} /></Field>
        {preview?.tax === null && <p className="text-muted">Für {year} fehlt noch der Hebesatz oder ein Grundsteuerbescheid.</p>}
        {preview?.result && (input.normal > 0 || input.idle > 0) && (
          <div className="rounded-md bg-sunken px-4 py-3">
            {preview.result.percent ? <p><strong>{formatEuro(preview.result.amount)}</strong> von {formatEuro(preview.tax!)} ({preview.result.percent} %), Antrag bis {formatDate(preview.due)}.</p> : <p>{kind === 'culture' ? 'Kein Erlass, solange die Kosten nicht über den Einnahmen liegen.' : `Minderung ${preview.result.loss.toLocaleString('de-DE')} %. Einen Erlass gibt es erst über 50 %.`}</p>}
            {(kind === 'own' || kind === 'mixed' || kind === 'farm') && <p className="text-sm text-muted">Zusätzlich muss die Zahlung nach der Lage des Betriebs unbillig sein.{kind === 'farm' && ' Ausgeschlossen ist der Erlass bei Gewinnermittlung nach § 4 Abs. 1, § 4 Abs. 3 oder § 13a EStG.'}</p>}
          </div>
        )}
        {error && <p className="text-bad" role="alert">{error}</p>}
      </Form>
    </Dialog>
  )
}

function FileDialog({ target, row, onClose }: { target: { clientId: number; propertyId: number }; row: Row; onClose: () => void }) {
  const [date, setDate] = useState<string | null>(row.filedOn ?? today())
  const [granted, setGranted] = useState<number | null>(row.granted ?? (row.filedOn ? row.amount : null))
  const file = api.propertyTax.fileRemission.useMutation({ success: 'Eingetragen', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title={row.filedOn ? 'Entscheidung der Gemeinde' : 'Antrag gestellt'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="file" busy={file.isPending}>Eintragen</Button></>}>
      <Form id="file" className="grid gap-4" onSubmit={() => date && file.mutate({ ...target, id: row.id, date, granted: row.filedOn ? granted : null })}>
        <Field label="Gestellt am"><DateInput value={date} onChange={setDate} /></Field>
        {row.filedOn && <Field label="Erlassener Betrag" hint="0,00 bei Ablehnung"><MoneyInput value={granted} onChange={setGranted} /></Field>}
      </Form>
    </Dialog>
  )
}
