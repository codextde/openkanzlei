import { useState } from 'react'
import { Clock, Plus, Users } from 'lucide-react'
import { formatMonth } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, usePeriod } from '../../../context.tsx'
import { Button, Callout, Card, confirm, CostInput, Dialog, Empty, Field, Fields, Form, NumberInput, Spinner, Table, TextInput } from '../../../kit/index.ts'
import { percent, sumRow, useRange } from '../../costing/shared.tsx'
import type { HealthSettings } from './Overview.tsx'

type Doctor = Out<'industry', 'healthDoctors'>[number]
type Figures = Out<'industry', 'healthFigures'>['rows'][number]

export function Doctors({ settings }: { settings: HealthSettings }) {
  const range = useRange()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.healthFigures.use(range)
  const doctors = api.industry.healthDoctors.use({ clientId: range.clientId })
  const [editing, setEditing] = useState<Omit<Doctor, 'id'> & { id?: number } | null>(null)
  const [working, setWorking] = useState(false)
  if (!data) return <Spinner />
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setEditing({ name: '', cost1: '', percent: 0 })}>Behandler anlegen</Button>
  const all = data.rows
  const income = all.reduce((n, r) => n + r.income, 0)
  const add2 = (key: 'own' | 'common' | 'result' | 'hours' | 'cases') => all.reduce((n, r) => n + r[key], 0)
  const total: Figures = { id: 0, name: 'Summe', cost1: '', income, own: add2('own'), common: add2('common'), result: add2('result'), hours: add2('hours'), cases: add2('cases'), perHour: add2('hours') ? Math.round(income / add2('hours')) : null, perCase: add2('cases') ? Math.round(income / add2('cases')) : null, resultPerHour: null }
  return (
    <>
      {data.openIncome !== 0 && all.length > 0 && <Callout tone="warn" title={`${formatEuro(data.openIncome)} ohne Behandler`}>Diese Einnahmen tragen keine Kostenstelle eines Behandlers. Zuordnen geht unter Kostenrechnung, auch für festgeschriebene Buchungen.</Callout>}
      <Card flush title="Zahlen je Behandler" actions={mayWrite && all.length > 0 && <div className="flex flex-wrap justify-end gap-1.5"><Button size="sm" icon={Clock} onClick={() => setWorking(true)}>Stunden und Fälle</Button><Button size="sm" icon={Plus} onClick={() => setEditing({ name: '', cost1: '', percent: 0 })}>Behandler anlegen</Button></div>}>
        <Table<Figures>
          rows={all.length > 1 ? [...all, total] : all} rowKey={(r) => r.id} rowClass={(r) => (r.id === 0 ? sumRow : undefined)} onRow={mayWrite ? (r) => r.id && setEditing(doctors.data?.find((d) => d.id === r.id) ?? null) : undefined}
          empty={<Empty icon={Users} title="Noch keine Behandler" action={add}>Jeder Behandler bekommt eine Kostenstelle. Seine Einnahmen und eigenen Kosten kommen von dort, die übrigen Kosten werden verteilt.</Empty>}
          columns={[
            { key: 'name', label: 'Behandler', sortable: false, render: (r) => <span className="block py-1">{r.name}{r.cost1 && <span className="block text-sm text-muted">Kostenstelle {r.cost1}</span>}</span> },
            { key: 'income', label: 'Einnahmen', type: 'money', sortable: false },
            { key: 'own', label: 'Eigene Kosten', type: 'money', wide: true, sortable: false },
            { key: 'common', label: 'Gemeinsame Kosten', type: 'money', wide: true, sortable: false },
            { key: 'result', label: 'Ergebnis', type: 'money', sortable: false },
            { key: 'hours', label: 'Stunden', type: 'number', wide: true, sortable: false, render: (r) => r.hours.toLocaleString('de-DE') },
            { key: 'perHour', label: 'Je Stunde', type: 'money', wide: true, sortable: false },
            { key: 'cases', label: 'Fälle', type: 'number', wide: true, sortable: false, render: (r) => r.cases.toLocaleString('de-DE') },
            { key: 'perCase', label: 'Je Fall', type: 'money', wide: true, sortable: false },
          ]}
        />
      </Card>
      {all.length > 0 && <p className="text-sm text-muted">Gemeinsame Kosten von {formatEuro(data.common)} sind {data.shareBy === 'income' ? 'nach Einnahmen' : `nach festen Prozenten (${doctors.data?.map((d) => percent(d.percent)).join(' / ') ?? ''})`} verteilt.</p>}
      {editing && <DoctorDialog doctor={editing} settings={settings} onClose={() => setEditing(null)} />}
      {working && <WorkDialog doctors={all} onClose={() => setWorking(false)} />}
    </>
  )
}

function DoctorDialog({ doctor, settings, onClose }: { doctor: Omit<Doctor, 'id'> & { id?: number }; settings: HealthSettings; onClose: () => void }) {
  const { clientId } = useRange()
  const [form, setForm] = useState(doctor)
  const [wrong, setWrong] = useState<{ field?: string; text: string } | null>(null)
  const save = api.industry.healthSaveDoctor.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setWrong({ field: e.field, text: e.message }), Boolean(e.field)) })
  const remove = api.industry.healthRemoveDoctor.useMutation({ success: 'Behandler gelöscht', onSuccess: onClose })
  const drop = async () => (await confirm({ title: `${doctor.name} löschen?`, text: 'Eingetragene Stunden und Fälle gehen verloren. Kostenstelle und Buchungen bleiben.', action: 'Löschen', danger: true })) && remove.mutate({ clientId, id: doctor.id! })
  return (
    <Dialog
      open title={doctor.id ? doctor.name : 'Behandler anlegen'} onClose={onClose}
      footer={<>{doctor.id && <Button look="danger" className="mr-auto" onClick={() => void drop()}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="health-doctor" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="health-doctor" onSubmit={() => save.mutate({ clientId, id: doctor.id, name: form.name, cost1: form.cost1, percent: form.percent })}>
        <Fields>
          <Field label="Name" error={wrong?.field === 'name' ? wrong.text : undefined}><TextInput autoFocus value={form.name} onChange={(name) => setForm({ ...form, name })} /></Field>
          <Field label="Kostenstelle" error={wrong?.field === 'cost1' ? wrong.text : undefined} hint="Eine neue Nummer wird angelegt."><CostInput dimension={1} value={form.cost1} onChange={(cost1) => setForm({ ...form, cost1 })} /></Field>
          {settings.shareBy === 'percent' && <Field label="Anteil an gemeinsamen Kosten in %"><NumberInput value={form.percent} onChange={(value) => setForm({ ...form, percent: value ?? 0 })} /></Field>}
        </Fields>
      </Form>
    </Dialog>
  )
}

function WorkDialog({ doctors, onClose }: { doctors: { id: number; name: string }[]; onClose: () => void }) {
  const { clientId, fiscalYearId } = useRange()
  const { months, month } = usePeriod()
  const { data } = api.industry.healthWork.use({ clientId, fiscalYearId })
  const [changed, setChanged] = useState(new Map<string, { hours?: number; cases?: number }>())
  const save = api.industry.healthSaveWork.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const value = (doctorId: number, m: string, key: 'hours' | 'cases') => changed.get(`${doctorId}:${m}`)?.[key] ?? data?.find((w) => w.doctorId === doctorId && w.month === m)?.[key] ?? 0
  const set = (doctorId: number, m: string, key: 'hours' | 'cases', n: number | null) => setChanged(new Map(changed).set(`${doctorId}:${m}`, { ...changed.get(`${doctorId}:${m}`), [key]: n ?? 0 }))
  const rows = [...changed.keys()].map((id) => {
    const [doctorId, m] = [Number(id.split(':')[0]), id.split(':')[1]!]
    return { doctorId, month: m, hours: value(doctorId, m, 'hours'), cases: Math.round(value(doctorId, m, 'cases')) }
  })
  // The fields keep what they show when they get the focus, so they wait for the values.
  if (!data) return null
  return (
    <Dialog
      open size="lg" title="Stunden und Fälle" hint="Behandlungsstunden und Behandlungsfälle je Monat, aus dem Praxisprogramm." onClose={onClose}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!rows.length} busy={save.isPending} onClick={() => save.mutate({ clientId, rows })}>Speichern</Button></>}
    >
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="text-sm text-muted"><th /> {doctors.map((d) => <th key={d.id} colSpan={2} className="font-medium text-left px-1 pb-1">{d.name}</th>)}</tr>
            <tr className="text-sm text-faint"><th />{doctors.flatMap((d) => [<th key={`h${d.id}`} className="font-normal text-left px-1">Stunden</th>, <th key={`c${d.id}`} className="font-normal text-left px-1">Fälle</th>])}</tr>
          </thead>
          <tbody>
            {(month ? [month] : months).map((m) => (
              <tr key={m}>
                <td className="pr-3 whitespace-nowrap">{formatMonth(m)}</td>
                {doctors.flatMap((d) => (['hours', 'cases'] as const).map((key) => <td key={`${d.id}${key}`} className="p-1 min-w-20"><NumberInput aria-label={`${key === 'hours' ? 'Stunden' : 'Fälle'} ${d.name} ${formatMonth(m)}`} digits={key === 'hours' ? 1 : 0} value={value(d.id, m, key)} onChange={(n) => set(d.id, m, key, n)} /></td>))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Dialog>
  )
}
