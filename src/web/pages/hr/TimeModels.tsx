import { useState } from 'react'
import { ArrowLeft, Plus, Trash2 } from 'lucide-react'
import { startOfMonth, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, confirm, DateInput, Dialog, Field, Fields, NumberInput, Select, Switch, Table, Tabs, TextInput } from '../../kit/index.ts'
import { clock, plural, TimeInput, WeekInput } from './parts.tsx'

type Model = Out<'hr', 'timeModels'>[number]
type Profile = Out<'hr', 'timeProfiles'>[number]
const hours = (week: number[]) => `${week.reduce((n, h) => n + h, 0).toLocaleString('de-DE')} Std.`

export function TimeModels({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const [tab, setTab] = useState<'people' | 'models'>('people')
  const models = api.hr.timeModels.use({ clientId: client.id })
  const profiles = api.hr.timeProfiles.use({ clientId: client.id })
  const [model, setModel] = useState<Partial<Model> | null>(null)
  const [person, setPerson] = useState<Profile | null>(null)
  if (model) return <EditModel model={model} onClose={() => setModel(null)} />
  if (person) return <EditPerson profile={person} models={models.data ?? []} onClose={() => setPerson(null)} />
  return (
    <Dialog open size="lg" title="Arbeitszeitmodelle und Konten" onClose={onClose} footer={tab === 'models' && <Button look="primary" icon={Plus} onClick={() => setModel({ week: [8, 8, 8, 8, 8, 0, 0], breakMinutes: 30, start: '08:00', end: '16:30' })}>Modell anlegen</Button>}>
      <div className="grid grid-cols-1 gap-4">
        <Tabs value={tab} onChange={setTab} items={[{ value: 'people', label: 'Mitarbeiter' }, { value: 'models', label: 'Modelle', count: models.data?.length }]} />
        {tab === 'people' ? (
          <Table<Profile> rows={profiles.data} rowKey={(p) => p.employeeId} onRow={setPerson} empty="Noch keine Mitarbeiter" columns={[
            { key: 'name', label: 'Mitarbeiter' }, { key: 'model', label: 'Modell', value: (p) => models.data?.find((m) => m.id === p.modelId)?.name ?? 'eigene Stunden' }, { key: 'week', label: 'Woche', type: 'number', value: (p) => p.week.reduce((n, h) => n + h, 0), render: (p) => hours(p.week) },
            { key: 'tracksTime', label: 'Zeiterfassung', wide: true, render: (p) => (p.tracksTime ? 'ja' : 'nein') }, { key: 'balance', label: 'Zeitkonto', type: 'number', render: (p) => (p.balance === null ? '' : clock(p.balance, true)) },
          ]} />
        ) : (
          <Table<Model> rows={models.data} rowKey={(m) => m.id} onRow={setModel} empty="Noch keine Modelle" columns={[
            { key: 'name', label: 'Modell' }, { key: 'week', label: 'Woche', type: 'number', value: (m) => m.week.reduce((n, h) => n + h, 0), render: (m) => hours(m.week) }, { key: 'time', label: 'Übliche Zeit', value: (m) => [m.start, m.end].filter(Boolean).join(' bis '), wide: true }, { key: 'breakMinutes', label: 'Pause', type: 'number', render: (m) => `${m.breakMinutes} Min.`, wide: true }, { key: 'people', label: 'Mitarbeiter', type: 'number' },
          ]} />
        )}
      </div>
    </Dialog>
  )
}

function EditModel({ model, onClose }: { model: Partial<Model>; onClose: () => void }) {
  const client = useClient()
  const [m, setM] = useState({ name: model.name ?? '', week: model.week!, breakMinutes: model.breakMinutes ?? 30, start: model.start ?? '', end: model.end ?? '' })
  const save = api.hr.saveTimeModel.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const archive = api.hr.archiveTimeModel.useMutation({ success: 'Entfernt', onSuccess: onClose })
  const remove = async () => (await confirm({ title: `${m.name} entfernen?`, text: 'Die Stunden der Mitarbeiter bleiben, wie sie sind.', action: 'Entfernen', danger: true })) && archive.mutate({ clientId: client.id, id: model.id! })
  return (
    <Dialog open title={model.id ? 'Modell ändern' : 'Modell anlegen'} hint={model.id && (model.people ?? 0) > 0 ? `Neue Stunden gelten erst, wenn Sie das Modell den ${plural(model.people!, 'Mitarbeiter', 'Mitarbeitern')} ab einem Tag neu zuweisen.` : undefined} onClose={onClose}
      footer={<><span className="flex-1">{model.id && <Button look="danger" icon={Trash2} onClick={remove}>Entfernen</Button>}</span><Button icon={ArrowLeft} onClick={onClose}>Zurück</Button><Button look="primary" busy={save.isPending} disabled={m.name.trim().length < 2} onClick={() => save.mutate({ clientId: client.id, id: model.id, ...m, start: m.start || null, end: m.end || null })}>Speichern</Button></>}>
      <div className="grid grid-cols-1 gap-3.5">
        <Field label="Name"><TextInput autoFocus value={m.name} onChange={(name) => setM({ ...m, name })} placeholder="Vollzeit 40 Stunden" /></Field>
        <Field label={`Stunden je Tag, zusammen ${hours(m.week)}`}><WeekInput value={m.week} onChange={(week) => setM({ ...m, week })} /></Field>
        <Fields columns={3}>
          <Field label="Beginn"><TimeInput value={m.start} onChange={(start) => setM({ ...m, start })} /></Field><Field label="Ende"><TimeInput value={m.end} onChange={(end) => setM({ ...m, end })} /></Field>
          <Field label="Pause (Minuten)"><NumberInput digits={0} value={m.breakMinutes} onChange={(n) => setM({ ...m, breakMinutes: n ?? 0 })} /></Field>
        </Fields>
      </div>
    </Dialog>
  )
}

function EditPerson({ profile, models, onClose }: { profile: Profile; models: Model[]; onClose: () => void }) {
  const client = useClient()
  const [modelId, setModel] = useState<number | null>(profile.modelId)
  const [from, setFrom] = useState<string | null>(startOfMonth(today()))
  const [tracksTime, setTracks] = useState(Boolean(profile.tracksTime))
  const [balanceFrom, setBalanceFrom] = useState(profile.balanceFrom)
  const [startHours, setStart] = useState<number | null>(profile.balanceStart / 60 || null)
  const ids = { clientId: client.id, employeeId: profile.employeeId }
  const assign = api.hr.assignTimeModel.useMutation()
  const save = api.hr.saveTimeProfile.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const submit = async () => {
    if (modelId && modelId !== profile.modelId && from) await assign.mutateAsync({ ...ids, modelId, from })
    save.mutate({ ...ids, tracksTime, balanceFrom, balanceStart: Math.round((startHours ?? 0) * 60) })
  }
  return (
    <Dialog open title={profile.name} hint={`Zurzeit ${hours(profile.week)} je Woche`} onClose={onClose} footer={<><Button icon={ArrowLeft} onClick={onClose}>Zurück</Button><Button look="primary" busy={save.isPending || assign.isPending} onClick={submit}>Speichern</Button></>}>
      <div className="grid grid-cols-1 gap-3.5">
        <Fields>
          <Field label="Arbeitszeitmodell"><Select value={modelId} onChange={setModel} empty="Eigene Stunden aus dem Lohn" options={models.map((m) => ({ value: m.id, label: `${m.name} (${hours(m.week)})` }))} /></Field>
          <Field label="Gilt ab" hint="Ändert die Wochenstunden in den Stammdaten."><DateInput value={from} onChange={setFrom} disabled={!modelId || modelId === profile.modelId} /></Field>
        </Fields>
        <Switch checked={tracksTime} onChange={setTracks} label="Erfasst seine Arbeitszeit" hint="Ohne Zeiterfassung gibt es kein Zeitkonto und keinen Stundenzettel." />
        {tracksTime && (
          <Fields>
            <Field label="Zeitkonto beginnt am" hint="Leer: mit der ersten Buchung"><DateInput value={balanceFrom} onChange={setBalanceFrom} /></Field>
            <Field label="Stunden zu Beginn"><NumberInput value={startHours} onChange={setStart} /></Field>
          </Fields>
        )}
      </div>
    </Dialog>
  )
}
