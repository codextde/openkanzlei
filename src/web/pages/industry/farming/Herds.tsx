import { PawPrint, Plus } from 'lucide-react'
import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { animalOf, animals, herdUses, type HerdUse, speciesList } from '~/core/industry/farming/data.ts'
import { type MoveKind, moveKinds } from '~/core/industry/farming/register.ts'
import { api, type Out } from '../../../api.ts'
import { useCan } from '../../../context.tsx'
import { Badge, Button, Card, DateInput, Dialog, Empty, Field, Fields, Form, NumberInput, Progress, Select, Spacer, Spinner, Switch, Table, TextInput, Toolbar } from '../../../kit/index.ts'
import { EditFooter, Notices, num, Tools, Two, useYear } from './shared.tsx'

type View = Out<'industry', 'farmHerds'>
type Herd = View['herds'][number]
type Move = View['moves'][number]
type Branch = View['result']['branches'][number]

export default function Herds() {
  const { clientId, fiscalYearId } = useYear()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.farmHerds.use({ clientId, fiscalYearId })
  const [herd, setHerd] = useState<Herd | 'new' | null>(null)
  const [move, setMove] = useState<Move | 'new' | null>(null)
  if (!data) return <Spinner />
  const { result, herds } = data
  const name = (id: number | null) => herds.find((h) => h.id === id)?.name ?? ''
  const addHerd = mayWrite && <Button look={herds.length ? 'plain' : 'primary'} icon={Plus} onClick={() => setHerd('new')}>Gruppe anlegen</Button>
  const signs: Record<MoveKind, string> = { opening: '', birth: '+', purchase: '+', sale: '−', slaughter: '−', loss: '−', move: '−' }
  return (
    <>
      <Toolbar><p className="text-muted">Bis {formatDate(data.to)}</p><Spacer /><Tools report="tiere" />{herds.length > 0 && addHerd}{herds.length > 0 && mayWrite && <Button look="primary" icon={Plus} onClick={() => setMove('new')}>Bewegung eintragen</Button>}</Toolbar>
      <Notices tab="tiere" />
      {herds.length > 0 && (
        <Card>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pb-2">
            <span><b className="text-xl tracking-tight tabular-nums">{num(result.units)}</b> <span className="text-muted">von {num(result.limit)} Vieheinheiten</span></span>
            <span className="text-sm text-muted">Grenze der Landwirtschaft bei {num(data.hectares, 4)} ha, § 241 BewG</span>
          </div>
          <Progress value={result.limit ? result.units / result.limit : result.units ? 1 : 0} tone={result.over ? 'warn' : 'good'} />
        </Card>
      )}
      <Card flush>
        <Table<Herd>
          rows={herds} rowKey={(h) => h.id} onRow={mayWrite ? setHerd : undefined}
          empty={<Empty icon={PawPrint} title="Noch keine Tiere" action={addHerd}>Legen Sie für jede Tierart eine Gruppe an und tragen Sie dann Zugänge und Abgänge ein. Daraus entstehen Bestand, Durchschnitt und Vieheinheiten.</Empty>}
          columns={[
            { key: 'name', label: 'Gruppe', render: (h) => <Two detail={h.animalLabel}>{h.name}{!h.active && <> <Badge>nicht mehr geführt</Badge></>}</Two> },
            { key: 'now', label: 'Bestand', type: 'number' },
            { key: 'average', label: 'Durchschnitt', type: 'number', wide: true },
            { key: 'produced', label: 'Verkauft, geschlachtet', type: 'number', wide: true },
            { key: 'losses', label: 'Verluste', type: 'number', wide: true },
            { key: 'units', label: 'Vieheinheiten', type: 'number', render: (h) => <span title={h.per === 'stock' ? 'Nach dem Durchschnittsbestand' : 'Nach den verkauften und geschlachteten Tieren'}>{num(h.units)}</span> },
          ]}
        />
      </Card>
      {result.over > 0 && (
        <Card flush title="Welche Zweige gewerblich werden">
          <Table<Branch>
            rows={result.branches} rowKey={(b) => `${b.species}${b.use}`}
            columns={[
              { key: 'label', label: 'Zweig', sortable: false, render: (b) => <Two detail={b.names.join(', ')}>{b.label}</Two> },
              { key: 'dependence', label: 'Bindung an die Fläche', wide: true, sortable: false, render: (b) => (b.dependence === 'more' ? 'stärker' : b.dependence === 'less' ? 'schwächer' : 'nicht geregelt') },
              { key: 'units', label: 'Vieheinheiten', type: 'number', sortable: false, render: (b) => num(b.units) },
              { key: 'farm', label: '', sortable: false, className: 'text-right', render: (b) => <Badge tone={b.farm ? 'good' : 'warn'}>{b.farm ? 'Landwirtschaft' : 'Gewerbe'}</Badge> },
            ]}
          />
          <p className="px-4 py-3 text-sm text-muted border-t border-line">Zuerst bleiben die Zweige mit stärkerer Bindung an die Fläche in der Landwirtschaft, dann die mit weniger Vieheinheiten (§ 241 Abs. 2 BewG, Anlage 35). Tierarten, die Anlage 35 nicht nennt, stehen hier am Ende. Gewerblich wird ein Zweig in der Regel erst, wenn die Grenze drei Jahre überschritten ist (R 15.5 Abs. 2 EStR).</p>
        </Card>
      )}
      {herds.length > 0 && (
        <Card flush title="Zugänge und Abgänge">
          <Table<Move>
            rows={data.moves} rowKey={(m) => m.id} onRow={mayWrite ? setMove : undefined} height={data.moves.length > 12 ? 460 : undefined}
            empty={<p className="px-4 pb-4 text-muted">In diesem Wirtschaftsjahr ist noch nichts eingetragen.</p>}
            columns={[
              { key: 'date', label: 'Datum', type: 'date', width: 110 },
              { key: 'kind', label: 'Vorgang', value: (m) => moveKinds[m.kind], render: (m) => (m.notes ? <Two detail={m.notes}>{moveKinds[m.kind]}</Two> : moveKinds[m.kind]) },
              { key: 'herdId', label: 'Gruppe', value: (m) => name(m.herdId), render: (m) => `${name(m.herdId)}${m.toHerdId ? ` zu ${name(m.toHerdId)}` : ''}` },
              { key: 'count', label: 'Tiere', type: 'number', render: (m) => `${signs[m.kind]}${m.count.toLocaleString('de-DE')}` },
            ]}
          />
        </Card>
      )}
      {herd && <HerdDialog herd={herd === 'new' ? null : herd} onClose={() => setHerd(null)} />}
      {move && <MoveDialog move={move === 'new' ? null : move} herds={herds} onClose={() => setMove(null)} />}
    </>
  )
}

function HerdDialog({ herd, onClose }: { herd: Herd | null; onClose: () => void }) {
  const { clientId } = useYear()
  const [f, setF] = useState({ name: herd?.name ?? '', species: herd?.species ?? 'cattle', animal: herd?.animal ?? 'cow', boughtAs: herd?.boughtAs ?? null as string | null, use: herd?.use ?? 'other' as HerdUse, active: herd?.active ?? true })
  const set = (change: Partial<typeof f>) => setF({ ...f, ...change })
  const save = api.industry.farmSaveHerd.useMutation({ success: 'Gruppe gespeichert', onSuccess: onClose })
  const remove = api.industry.farmRemoveHerd.useMutation({ success: 'Gruppe gelöscht', onSuccess: onClose })
  const animal = animalOf(f.animal)
  const lighter = animal.species === 'pigs' && animal.per === 'produced' ? animals.filter((a) => a.species === 'pigs' && a.per === 'produced' && a.units < animal.units) : []
  const submit = () => save.mutate({ clientId, ...(herd ? { id: herd.id } : {}), herd: { name: f.name, animal: f.animal, boughtAs: lighter.some((a) => a.key === f.boughtAs) ? f.boughtAs : null, use: f.use, active: f.active } })
  return (
    <Dialog open title={herd ? herd.name : 'Neue Gruppe'} onClose={onClose} footer={<EditFooter form="farm-herd" busy={save.isPending} onClose={onClose} what="Gruppe" onDelete={herd ? () => remove.mutate({ clientId, id: herd.id }) : undefined} />}>
      <Form id="farm-herd" onSubmit={submit} className="grid gap-4">
        <Fields>
          <Field label="Name"><TextInput autoFocus required maxLength={60} value={f.name} onChange={(name) => set({ name })} /></Field>
          <Field label="Nutzung"><Select value={f.use} onChange={(use) => set({ use })} options={herdUses} /></Field>
          <Field label="Tierart"><Select value={f.species} onChange={(species) => set({ species, animal: animals.find((a) => a.species === species)!.key, boughtAs: null })} options={speciesList.map((s) => ({ value: s.key, label: s.label }))} /></Field>
          <Field label="Klasse nach Anlage 34 BewG"><Select value={f.animal} onChange={(key) => set({ animal: key, boughtAs: null })} options={animals.filter((a) => a.species === f.species).map((a) => ({ value: a.key, label: a.label }))} /></Field>
        </Fields>
        <p className="text-sm text-muted">{num(animal.units, 4)} Vieheinheiten je Tier, {animal.per === 'stock' ? 'gerechnet auf den Durchschnittsbestand.' : 'gerechnet auf verkaufte und geschlachtete Tiere.'}</p>
        {lighter.length > 0 && <Field label="Zugekauft als" hint="Bei zugekauften Tieren zählt nur der Unterschied der Vieheinheiten."><Select value={f.boughtAs ?? ''} empty="Aus eigener Zucht" onChange={(key) => set({ boughtAs: key || null })} options={lighter.map((a) => ({ value: a.key, label: a.label }))} /></Field>}
        {herd && <Switch label="Gruppe wird noch geführt" checked={f.active} onChange={(active) => set({ active })} />}
      </Form>
    </Dialog>
  )
}

function MoveDialog({ move, herds, onClose }: { move: Move | null; herds: Herd[]; onClose: () => void }) {
  const { clientId, year } = useYear()
  const [f, setF] = useState({ herdId: move?.herdId ?? herds[0]!.id, date: move?.date ?? (today() > year.end ? year.end : today()), kind: move?.kind ?? 'purchase' as MoveKind, count: move?.count ?? null as number | null, toHerdId: move?.toHerdId ?? null as number | null, notes: move?.notes ?? '' })
  const set = (change: Partial<typeof f>) => setF({ ...f, ...change })
  const save = api.industry.farmSaveMove.useMutation({ success: 'Bewegung gespeichert', onSuccess: onClose })
  const remove = api.industry.farmRemoveMove.useMutation({ success: 'Bewegung gelöscht', onSuccess: onClose })
  const groups = herds.map((h) => ({ value: h.id, label: h.name }))
  return (
    <Dialog open title={move ? 'Bewegung ändern' : 'Neue Bewegung'} onClose={onClose} footer={<EditFooter form="farm-move" busy={save.isPending} onClose={onClose} what="Bewegung" onDelete={move ? () => remove.mutate({ clientId, id: move.id }) : undefined} />}>
      <Form id="farm-move" className="grid gap-4" onSubmit={() => save.mutate({ clientId, ...(move ? { id: move.id } : {}), move: { ...f, count: f.count ?? 0, toHerdId: f.kind === 'move' ? f.toHerdId : null, notes: f.notes || null } })}>
        <Fields>
          <Field label="Vorgang"><Select value={f.kind} onChange={(kind) => set({ kind })} options={moveKinds} /></Field>
          <Field label="Datum"><DateInput required value={f.date} onChange={(date) => set({ date: date ?? '' })} /></Field>
          <Field label="Gruppe"><Select value={f.herdId} onChange={(herdId) => set({ herdId })} options={groups} /></Field>
          {f.kind === 'move' && <Field label="Wechselt zu"><Select value={f.toHerdId} onChange={(toHerdId) => set({ toHerdId })} options={groups.filter((g) => g.value !== f.herdId)} /></Field>}
          <Field label="Anzahl Tiere"><NumberInput autoFocus required digits={0} value={f.count} onChange={(count) => set({ count })} /></Field>
        </Fields>
        <Field label="Notiz"><TextInput maxLength={200} value={f.notes} onChange={(notes) => set({ notes })} /></Field>
      </Form>
    </Dialog>
  )
}
