import { useMemo, useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { type PlanOptions, returnTypes, type ReturnType } from '~/core/practice/plan.ts'
import { deadlineKinds } from '~/server/modules/practice/kinds.ts'
import { api } from '../../api.ts'
import { Button, Checkbox, Dialog, Field, Fields, Select, Spinner, Table } from '../../kit/index.ts'

const rhythms = { month: 'Jeden Monat', quarter: 'Jedes Quartal', year: 'Jährlich', none: 'Nein' }

/** All standard deadlines of a year, for all clients in one go. */
export function PlanDialog({ onClose }: { onClose: () => void }) {
  const now = Number(today().slice(0, 4))
  const [year, setYear] = useState(today().slice(5, 7) >= '10' ? now + 1 : now)
  const { data } = api.practice.planPreview.use({ year })
  const [without, setWithout] = useState(new Set<string | number>())
  const [detail, setDetail] = useState<{ id: number; name: string } | null>(null)
  const selected = useMemo(() => new Set((data ?? []).filter((c) => c.fresh > 0 && !without.has(c.id)).map((c) => c.id as string | number)), [data, without])
  const count = (data ?? []).filter((c) => selected.has(c.id)).reduce((n, c) => n + c.fresh, 0)
  const save = api.practice.planYear.useMutation({ success: (o) => `${o.created} Fristen eingetragen.`, onSuccess: onClose })
  return (
    <>
      <Dialog open size="lg" onClose={onClose} title="Standardfristen anlegen" hint="Aus den Stammdaten: Voranmeldungen, Lohn, Meldungen, Erklärungen, Abschluss, Offenlegung, Vorauszahlungen. Feiertage des Landes sind berücksichtigt, vergangene Termine bleiben weg."
        footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={count === 0} busy={save.isPending} onClick={() => save.mutate({ year, clientIds: [...selected].map(Number) })}>{count === 0 ? 'Alles ist schon eingetragen' : `${count} Fristen eintragen`}</Button></>}>
        <div className="mb-3 w-40"><Field label="Fällig im Jahr"><Select value={year} onChange={setYear} options={[now - 1, now, now + 1, now + 2].map((y) => ({ value: y, label: String(y) }))} /></Field></div>
        <Table rows={data} rowKey={(c) => c.id} height="52vh"
          selection={{ selected, disabled: (c) => c.fresh === 0, onChange: (next) => setWithout(new Set((data ?? []).filter((c) => !next.has(c.id)).map((c) => c.id))) }}
          columns={[
            { key: 'name', label: 'Mandant', render: (c) => <><span className="text-muted mr-2">{c.number}</span>{c.name}</> },
            { key: 'kinds', label: 'Welche', sortable: false, wide: true, render: (c) => <span className="text-muted text-sm">{c.kinds.map((k) => deadlineKinds[k]).join(', ')}</span> },
            { key: 'total', label: 'Im Jahr', type: 'number' }, { key: 'fresh', label: 'Neu', type: 'number' },
            { key: 'options', label: '', sortable: false, render: (c) => <Button size="sm" look="quiet" icon={SlidersHorizontal} aria-label={`Pflichten von ${c.name} einstellen`} onClick={() => setDetail(c)} /> },
          ]} />
      </Dialog>
      {detail && <OptionsDialog {...detail} year={year} onClose={() => setDetail(null)} />}
    </>
  )
}

function OptionsDialog({ id, name, year, onClose }: { id: number; name: string; year: number; onClose: () => void }) {
  const { data } = api.practice.planOf.use({ clientId: id, year }, { keepPrevious: false })
  const [changes, setChanges] = useState<Partial<PlanOptions>>({})
  const save = api.practice.savePlan.useMutation({ success: 'Pflichten gespeichert.', onSuccess: onClose })
  if (!data) return <Dialog open onClose={onClose} title={name}><Spinner /></Dialog>
  const o = { ...data.options, ...changes }
  const set = (change: Partial<PlanOptions>) => setChanges({ ...changes, ...change })
  return (
    <Dialog open size="lg" onClose={onClose} title={name} hint="Was die Stammdaten nicht verraten, gilt für alle Jahre dieses Mandanten." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} onClick={() => save.mutate({ clientId: id, options: o })}>Speichern</Button></>}>
      <div className="grid gap-4">
        <Fields columns={3}>
          <Field label="Lohnsteuer-Anmeldung"><Select value={o.wageTax} onChange={(wageTax) => set({ wageTax })} options={Object.entries(rhythms).map(([value, label]) => ({ value: value as PlanOptions['wageTax'], label }))} /></Field>
          <Field label="Zusammenfassende Meldung"><Select value={o.ecSales} onChange={(ecSales) => set({ ecSales })} options={(['month', 'quarter', 'none'] as const).map((value) => ({ value, label: rhythms[value] }))} /></Field>
          <Field label="Jahresabschluss"><Select disabled={data.publicity} value={o.accounts} onChange={(accounts) => set({ accounts })} options={[{ value: 'small', label: 'Klein: sechs Monate (eG: fünf)' }, { value: 'large', label: 'Mittel und groß: drei Monate (eG: fünf)' }, { value: 'publicity', label: 'Publizitätsgesetz: drei Monate' }, { value: 'none', label: 'Keine Frist' }]} /></Field>
        </Fields>
        <div className="grid sm:grid-cols-3 gap-4">
          <div><div className="text-sm font-medium text-muted mb-1">Erklärungen</div>{(Object.keys(returnTypes) as ReturnType[]).map((t) => <Checkbox key={t} label={returnTypes[t]} checked={o.returns.includes(t)} onChange={(on) => set({ returns: on ? [...o.returns, t] : o.returns.filter((x) => x !== t) })} />)}</div>
          <div><div className="text-sm font-medium text-muted mb-1">Vorauszahlungen</div><Checkbox label="Einkommensteuer" checked={o.incomeTax} onChange={(incomeTax) => set({ incomeTax })} /><Checkbox label="Körperschaftsteuer" checked={o.corporateTax} onChange={(corporateTax) => set({ corporateTax })} /><Checkbox label="Gewerbesteuer" checked={o.tradeTax} onChange={(tradeTax) => set({ tradeTax })} /></div>
          <div><div className="text-sm font-medium text-muted mb-1">Besonderes</div><Checkbox label="Land- und Forstwirtschaft" checked={o.farming} onChange={(farming) => set({ farming })} />{([['corpusChristi', 'Fronleichnam am Ort'], ['assumption', 'Mariä Himmelfahrt am Ort'], ['augsburg', 'Augsburger Friedensfest']] as const).map(([key, label]) => <Checkbox key={key} label={label} checked={o.local.includes(key)} onChange={(on) => set({ local: on ? [...o.local, key] : o.local.filter((x) => x !== key) })} />)}</div>
        </div>
        <Table rows={data.deadlines} rowKey={(d) => d.ref} height="30vh" columns={[{ key: 'due', label: 'Frist', type: 'date', width: 110 }, { key: 'title', label: `Fällig ${year}` }, { key: 'law', label: 'Grundlage', wide: true, className: 'text-muted' }, { key: 'known', label: '', value: (d) => (d.known ? 'eingetragen' : ''), className: 'text-muted' }]} />
        <p className="text-sm text-faint">Vorschau vom {formatDate(today())} nach den gespeicherten Angaben.</p>
      </div>
    </Dialog>
  )
}
