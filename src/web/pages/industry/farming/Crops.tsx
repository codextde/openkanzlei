import { Plus, Sprout } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { cropReliefs, type CropRelief } from '~/core/industry/farming/crops.ts'
import { api, type Out } from '../../../api.ts'
import { useCan } from '../../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Dialog, Empty, Field, Fields, Form, NumberInput, Select, Spacer, Spinner, Switch, Table, TextInput, Toolbar } from '../../../kit/index.ts'
import { EditFooter, Notices, num, Tools, Two, useYear } from './shared.tsx'

type View = Out<'industry', 'farmCrops'>
type Row = Omit<View['rows'][number], 'id' | 'fiscalYearId'> & { id: number | null }
const blank: Row = { id: null, parcelId: null, name: '', place: null, area: 0, crop: '', extra: false, sown: null, harvested: null, notes: null }
const input = ({ id: _, ...crop }: Row) => ({ parcelId: crop.parcelId, name: crop.name, place: crop.place, area: crop.area, crop: crop.crop, extra: crop.extra, sown: crop.sown, harvested: crop.harvested, notes: crop.notes })

/** Record of crops (§ 142 AO): every plot of the year with what grew there, typed right in the list. */
export default function Crops() {
  const { clientId, fiscalYearId, year } = useYear()
  const mayWrite = useCan('rewe:write') && year.status === 'open'
  const { data } = api.industry.farmCrops.use({ clientId, fiscalYearId })
  const [row, setRow] = useState<Row | null>(null)
  const [relief, setRelief] = useState(false)
  const save = api.industry.farmSaveCrop.useMutation()
  const fill = api.industry.farmCropsFrom.useMutation({ success: (r) => `${r.rows} ${r.rows === 1 ? 'Fläche' : 'Flächen'} eingetragen` })
  if (!data) return <Spinner />
  const rows: Row[] = [...data.open.map((p) => ({ ...blank, parcelId: p.id, name: p.name, place: p.place, area: p.area })), ...data.rows].sort((a, b) => a.name.localeCompare(b.name, 'de') || Number(a.extra) - Number(b.extra))
  // The first entry of a plot keeps its place when it is saved, so that the next field stays in focus.
  const first = new Map(rows.toReversed().filter((r) => r.parcelId !== null && !r.extra).map((r) => [r.parcelId, r]))
  const keyOf = (r: Row) => (first.get(r.parcelId) === r ? `p${r.parcelId}` : r.id!)
  const listed = new Map(data.off.map((p) => [p.id, p]))
  const from = (source: 'lastYear' | 'parcels') => fill.mutate({ clientId, fiscalYearId, source })
  return (
    <>
      <Toolbar>
        <p className="text-muted">{data.total > 0 ? `${num(data.total, 4)} ha eingetragen` : `Wirtschaftsjahr ${year.name}`}{data.open.length > 0 && `, ${data.open.length} ${data.open.length === 1 ? 'Fläche' : 'Flächen'} ohne Fruchtart`}</p>
        <Spacer />
        <Tools report="anbauverzeichnis" />
        {mayWrite && data.books && data.reliefPossible && <Button onClick={() => setRelief(true)}>Befreiung</Button>}
        {mayWrite && data.lastYear > 0 && <Button busy={fill.isPending} onClick={() => from('lastYear')}>Vorjahr übernehmen</Button>}
        {mayWrite && data.open.some((p) => p.usual) && <Button busy={fill.isPending} onClick={() => from('parcels')}>Nach Nutzung füllen</Button>}
        {mayWrite && rows.length > 0 && <Button look="primary" icon={Plus} onClick={() => setRow(blank)}>Eintrag</Button>}
      </Toolbar>
      <Notices tab="anbauverzeichnis" />
      {data.relief && <Callout title={data.relief === 'released' ? `Für ${year.name} befreit` : 'Forstflächen sind ausgenommen'}>{cropReliefs[data.relief]} (§ 142 Abs. {data.relief === 'released' ? 3 : 2} AO).{data.relief === 'released' && ' Das Finanzamt kann die Befreiung widerrufen.'}</Callout>}
      <Card flush>
        <Table<Row>
          rows={rows} rowKey={keyOf} onRow={mayWrite ? setRow : undefined}
          empty={<Empty icon={Sprout} title="Noch keine Flächen" action={mayWrite && <Button icon={Plus} onClick={() => setRow(blank)}>Eintrag</Button>}>Legen Sie die Flächen im Reiter Flächen an. Dann steht hier jede mit einem Feld für die Fruchtart.</Empty>}
          columns={[
            { key: 'name', label: 'Fläche', render: (r) => <Two detail={r.place}>{r.name}{r.extra && <span className="ml-2"><Badge>zusätzlich</Badge></span>}{!r.extra && listed.has(r.parcelId ?? 0) && <span className="ml-2"><Badge tone="warn">{num(listed.get(r.parcelId!)!.listed, 4)} von {num(listed.get(r.parcelId!)!.area, 4)} ha</Badge></span>}</Two> },
            { key: 'area', label: 'ha', type: 'number', width: 80 },
            { key: 'crop', label: 'Fruchtart', width: 260, className: 'py-1!', render: (r) => (mayWrite ? <CropField value={r.crop} label={`Fruchtart ${r.name}`} onSave={(crop) => save.mutate({ clientId, fiscalYearId, id: r.id ?? undefined, crop: { ...input(r), crop } })} /> : r.crop) },
            { key: 'sown', label: 'Aussaat', type: 'date', wide: true, width: 110, render: (r) => r.sown && formatDate(r.sown) }, { key: 'harvested', label: 'Ernte', type: 'date', wide: true, width: 110, render: (r) => r.harvested && formatDate(r.harvested) }, { key: 'notes', label: 'Notiz', wide: true },
          ]}
        />
      </Card>
      {data.sums.length > 1 && <Card flush title="Fruchtarten"><Table rows={data.sums} rowKey={(s) => s.crop} columns={[{ key: 'crop', label: 'Fruchtart' }, { key: 'area', label: 'ha', type: 'number', width: 100 }, { key: 'extra', label: 'zusätzlich im Jahr', type: 'number', width: 150, wide: true, render: (s) => (s.extra ? num(s.extra, 4) : null) }]} /></Card>}
      <p className="text-sm text-muted max-w-[90ch]">{data.books ? 'Das Verzeichnis zeigt für jedes Wirtschaftsjahr, welche Fruchtarten auf den selbst bewirtschafteten Flächen standen (§ 142 AO). Was im selben Jahr gesät und geerntet wurde, kommt als zusätzlicher Eintrag dazu.' : 'Pflicht ist das Verzeichnis nur für Betriebe, die das Finanzamt zur Buchführung aufgefordert hat (§§ 141, 142 AO). Das steht in den Einstellungen.'}</p>
      <datalist id="farm-crops">{data.names.map((n) => <option key={n} value={n} />)}</datalist>
      {row && <CropDialog row={row} data={data} onClose={() => setRow(null)} />}
      {relief && <ReliefDialog relief={data.relief} onClose={() => setRelief(false)} />}
    </>
  )
}

/** Saved when it is left, so that a whole farm can be typed with the tab key. */
function CropField({ value, label, onSave }: { value: string; label: string; onSave: (crop: string) => void }) {
  const [text, setText] = useState(value)
  const [known, setKnown] = useState(value)
  if (known !== value) (setKnown(value), setText(value))
  const save = () => (text.trim() && text.trim() !== value ? onSave(text.trim()) : setText(value))
  return <div onClick={(e) => e.stopPropagation()}><TextInput aria-label={label} list="farm-crops" maxLength={80} placeholder="Fruchtart" value={text} onChange={setText} onBlur={save} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur() }} /></div>
}

function CropDialog({ row, data, onClose }: { row: Row; data: View; onClose: () => void }) {
  const { clientId, fiscalYearId, year } = useYear()
  const { data: land } = api.industry.farmLand.use({ clientId, fiscalYearId })
  const [f, setF] = useState(row)
  const set = (change: Partial<Row>) => setF({ ...f, ...change })
  const save = api.industry.farmSaveCrop.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.industry.farmRemoveCrop.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const plots = (land?.rows ?? []).filter((p) => p.held !== 'out' && p.from <= year.end && (p.until === null || p.until >= year.start))
  const choose = (id: string) => {
    const p = plots.find((x) => x.id === Number(id))
    const used = data.rows.filter((r) => r.parcelId === p?.id && !r.extra).reduce((n, r) => n + r.area, 0)
    set(p ? { parcelId: p.id, name: p.name, place: null, area: Math.round((used < p.area ? p.area - used : p.area) * 10_000) / 10_000 } : { parcelId: null })
  }
  return (
    <Dialog open title={row.id ? row.name : 'Fläche und Fruchtart'} onClose={onClose} footer={<EditFooter form="farm-crop" busy={save.isPending} onClose={onClose} what="Eintrag" onDelete={row.id ? () => remove.mutate({ clientId, id: row.id! }) : undefined} />}>
      <Form id="farm-crop" className="grid gap-4" onSubmit={() => save.mutate({ clientId, fiscalYearId, id: row.id ?? undefined, crop: input(f) })}>
        {plots.length > 0 && <Field label="Fläche aus dem Verzeichnis"><Select value={f.parcelId === null ? '' : String(f.parcelId)} empty="Andere Fläche" options={plots.map((p) => ({ value: String(p.id), label: `${p.name}, ${num(p.area, 4)} ha` }))} onChange={choose} /></Field>}
        <Fields>
          {f.parcelId === null && <Field label="Bezeichnung"><TextInput required maxLength={80} value={f.name} onChange={(name) => set({ name })} /></Field>}
          {f.parcelId === null && <Field label="Lage" hint="Flur und Flurstück oder der ortsübliche Name"><TextInput maxLength={200} value={f.place} onChange={(place) => set({ place: place || null })} /></Field>}
          <Field label="Größe in Hektar"><NumberInput required digits={4} value={f.area || null} onChange={(area) => set({ area: area ?? 0 })} /></Field>
          <Field label="Fruchtart"><TextInput required list="farm-crops" maxLength={80} value={f.crop} onChange={(crop) => set({ crop })} /></Field>
          <Field label="Aussaat"><DateInput reference={year.end} value={f.sown} onChange={(sown) => set({ sown })} /></Field>
          <Field label="Ernte"><DateInput reference={year.end} value={f.harvested} onChange={(harvested) => set({ harvested })} /></Field>
        </Fields>
        <Switch label="Zusätzlich im selben Jahr" hint="Für eine weitere Frucht auf derselben Fläche, zum Beispiel eine Zwischenfrucht. Ihre Hektar zählen nicht noch einmal." checked={f.extra} onChange={(extra) => set({ extra })} />
        <Field label="Notiz"><TextInput maxLength={300} value={f.notes} onChange={(notes) => set({ notes: notes || null })} /></Field>
      </Form>
    </Dialog>
  )
}

function ReliefDialog({ relief, onClose }: { relief: CropRelief | null; onClose: () => void }) {
  const { clientId, fiscalYearId, year } = useYear()
  const [value, setValue] = useState<CropRelief | null>(relief)
  const save = api.industry.farmSaveCropYear.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open size="sm" title={`Befreiung für ${year.name}`} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="farm-relief" busy={save.isPending}>Speichern</Button></>}>
      <Form id="farm-relief" onSubmit={() => save.mutate({ clientId, fiscalYearId, relief: value })}>
        <Field label="Statt des Anbauverzeichnisses" hint="Gilt nur für dieses Wirtschaftsjahr (§ 142 Abs. 2 und 3 AO). Den Nachweis bewahren Sie bei den Belegen auf."><Select value={value ?? ''} empty="Keine Befreiung" options={cropReliefs} onChange={(v) => setValue((v || null) as CropRelief | null)} /></Field>
      </Form>
    </Dialog>
  )
}
