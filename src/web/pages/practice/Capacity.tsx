import { useMemo, useState } from 'react'
import { CalendarOff, ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react'
import { useLocation } from 'wouter'
import { addDays, addMonths, endOfMonth, formatDate, formatMonth, today, weekday } from '~/core/dates.ts'
import { formatMinutes } from '~/core/practice/schedule.ts'
import { absenceKinds } from '~/server/modules/practice/kinds.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, cx, DateInput, Dialog, Empty, Field, Fields, Form, MoneyInput, NumberInput, Progress, Select, Spinner, Switch, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { StaffSelect, useStaff } from './parts.tsx'

type Absence = Out<'practice', 'absences'>[number]
const tone: Record<Absence['kind'], string> = { vacation: 'bg-accent-soft text-accent', sick: 'bg-bad-soft text-bad', training: 'bg-good-soft text-good', other: 'bg-sunken text-muted' }

export function Absences() {
  const me = useMe()
  const mayWrite = useCan('kanzlei:write')
  const staff = useStaff()
  const [month, setMonth] = useState(today().slice(0, 7))
  const [editing, setEditing] = useState<Partial<Absence> | null>(null)
  const from = `${month}-01`
  const to = endOfMonth(from)
  const { data } = api.practice.absences.use({ from, to })
  const vacation = api.practice.vacation.use({ year: Number(month.slice(0, 4)) })
  const holidays = api.practice.holidays.use({ year: Number(month.slice(0, 4)) })
  const free = (d: string) => weekday(d) > 5 || holidays.data?.some((h) => h.date === d)
  const days = Array.from({ length: Number(to.slice(8)) }, (_, i) => addDays(from, i))
  const mine = (a: Absence) => me.chief || a.userId === me.id
  const left = (id: number) => {
    const v = vacation.data?.find((x) => x.id === id)
    return v && `${v.days.toLocaleString('de-DE')} von ${v.entitled} Urlaubstagen ${month.slice(0, 4)}`
  }
  return (
    <>
      <Toolbar>
        <Button icon={ChevronLeft} aria-label="Voriger Monat" onClick={() => setMonth(addMonths(from, -1).slice(0, 7))} />
        <span className="font-semibold min-w-36 text-center">{formatMonth(month)}</span>
        <Button icon={ChevronRight} aria-label="Nächster Monat" onClick={() => setMonth(addMonths(from, 1).slice(0, 7))} />
        {mayWrite && <Button icon={Plus} onClick={() => setEditing({})}>Abwesenheit eintragen</Button>}
      </Toolbar>
      <Card flush>
        <div className="overflow-x-auto">
          <table className="grid-table">
            <thead><tr><th>Wer</th>{days.map((d) => <th key={d} title={holidays.data?.find((h) => h.date === d)?.name} className={cx('px-0! text-center! min-w-7', d === today() && 'text-accent!', free(d) && 'bg-sunken!')}>{Number(d.slice(8))}</th>)}</tr></thead>
            <tbody>
              {staff.map((s) => (
                <tr key={s.id}>
                  <td className="whitespace-nowrap">{s.name}{left(s.id) && <span className="block text-xs text-muted pb-1">{left(s.id)}</span>}</td>
                  {days.map((d) => {
                    const a = data?.find((x) => x.userId === s.id && x.start <= d && x.end >= d)
                    return <td key={d} className={cx('px-px!', free(d) && 'bg-sunken')}>{a && !free(d) && <button type="button" disabled={!mine(a) || !mayWrite} aria-label={`${s.name}, ${mine(a) ? absenceKinds[a.kind] : 'abwesend'}, ${formatDate(d)}`} title={mine(a) ? `${absenceKinds[a.kind]}, ${formatDate(a.start)} bis ${formatDate(a.end)}` : 'Abwesend'} onClick={() => setEditing(a)} className={cx('block w-full rounded-sm', a.half ? 'h-3' : 'h-6', tone[a.kind])} />}</td>
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card flush title={`Im ${formatMonth(month)}`}>
        <Table rows={data} rowKey={(a) => a.id} onRow={(a) => mine(a) && mayWrite && setEditing(a)} empty={<Empty icon={CalendarOff} title="Alle sind da" />}
          columns={[{ key: 'name', label: 'Wer' }, { key: 'kind', label: 'Art', render: (a) => (mine(a) ? absenceKinds[a.kind] : 'Abwesend') }, { key: 'start', label: 'Von', type: 'date' }, { key: 'end', label: 'Bis', type: 'date' }, { key: 'note', label: 'Notiz', wide: true }]} />
      </Card>
      {editing && <AbsenceForm absence={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function AbsenceForm({ absence, onClose }: { absence: Partial<Absence>; onClose: () => void }) {
  const me = useMe()
  const [form, setForm] = useState({ userId: (absence.userId ?? me.id) as number | null, kind: absence.kind ?? ('vacation' as Absence['kind']), start: (absence.start ?? null) as string | null, end: (absence.end ?? null) as string | null, half: Boolean(absence.half), note: absence.note ?? '' })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveAbsence.useMutation({ success: 'Abwesenheit gespeichert.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const remove = api.practice.removeAbsence.useMutation({ success: 'Abwesenheit gelöscht.', onSuccess: onClose })
  const submit = () => (form.start && form.userId ? save.mutate({ id: absence.id, userId: form.userId, kind: form.kind, start: form.start, end: form.end ?? form.start, half: form.half, note: form.note || null }) : setError({ field: 'start', message: 'Ab wann?' }))
  const wrong = (field: string) => error?.field === field && error.message
  return (
    <Dialog open onClose={onClose} title="Abwesenheit" footer={<>{absence.id && <Button look="danger" icon={Trash2} onClick={() => remove.mutate({ id: absence.id! })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="absence" look="primary" busy={save.isPending}>Speichern</Button></>}>
      <Form id="absence" onSubmit={submit} className="grid gap-3.5">
        {error && !['start', 'end', 'half'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        <Fields>
          <Field label="Wer">{me.chief ? <StaffSelect value={form.userId} onChange={(userId) => set({ userId })} /> : <TextInput disabled value={me.name} onChange={() => undefined} />}</Field>
          <Field label="Art"><Select value={form.kind} onChange={(kind) => set({ kind })} options={Object.entries(absenceKinds).map(([value, label]) => ({ value: value as Absence['kind'], label }))} /></Field>
          <Field label="Von" error={wrong('start')}><DateInput autoFocus value={form.start} onChange={(start) => set({ start })} /></Field>
          <Field label="Bis" error={wrong('end')}><DateInput value={form.end} reference={form.start ?? today()} onChange={(end) => set({ end })} /></Field>
        </Fields>
        <Switch checked={form.half} onChange={(half) => set({ half })} label="Halber Tag" hint={wrong('half') || undefined} />
        <Field label="Notiz" hint="Sieht nur die Kanzleileitung."><TextInput value={form.note} onChange={(note) => set({ note })} /></Field>
      </Form>
    </Dialog>
  )
}

/** Planned work against what people can bill. */
export function Capacity() {
  const [from, setFrom] = useState(today().slice(0, 7))
  const [, navigate] = useLocation()
  const { data } = api.practice.capacity.use({ from, months: 6 })
  const assign = api.practice.moveEngagements.useMutation({ success: 'Auftrag zugeteilt.' })
  if (!data) return <Spinner />
  const unfit = data.people.filter((p) => p.unfit.length > 0)
  const months = data.people[0]?.months.map((m) => m.month) ?? []
  return (
    <>
      <Toolbar>
        <Button icon={ChevronLeft} aria-label="Früher" onClick={() => setFrom(addMonths(`${from}-01`, -3).slice(0, 7))} />
        <span className="font-semibold min-w-64 text-center">{formatMonth(from)} bis {formatMonth(addMonths(`${from}-01`, 5))}</span>
        <Button icon={ChevronRight} aria-label="Später" onClick={() => setFrom(addMonths(`${from}-01`, 3).slice(0, 7))} />
      </Toolbar>
      <Card flush>
        <div className="overflow-x-auto">
          <table className="grid-table">
            <thead><tr><th>Wer</th>{months.map((m) => <th key={m} className="text-right!">{formatMonth(m).replace(/ \d+$/, '')}</th>)}</tr></thead>
            <tbody>
              {data.people.map((p) => (
                <tr key={p.id}>
                  <td className="whitespace-nowrap">{p.name}</td>
                  {p.months.map((m) => {
                    const load = m.available ? m.planned / m.available : 0
                    return (
                      <td key={m.month} className="min-w-28 py-2!" title={`${formatMinutes(m.planned)} geplant, ${formatMinutes(m.available)} frei${m.absent ? `, ${formatMinutes(m.absent)} abwesend` : ''}${m.training ? `, ${formatMinutes(m.training)} Fortbildung` : ''}${m.home ? `, ${m.home} Tage zuhause` : ''}`}>
                        <div className="flex justify-between gap-2 text-sm"><span className={cx(load > 1 ? 'text-bad font-medium' : '')}>{Math.round(load * 100)} %</span><span className="text-muted">{Math.round(m.planned / 60)} / {Math.round(m.available / 60)}</span></div>
                        <div className="mt-1"><Progress value={load} tone={load > 1 ? 'warn' : 'accent'} /></div>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="px-4 py-2.5 text-sm text-faint border-t border-line">Stunden. Geplant: Buchführung und Lohn mit ihrem Anteil je Monat, bei anderen Aufträgen der Rest gleichmäßig bis zum Termin. Verfügbar: Arbeitszeit ohne Feiertage, Abwesenheit und Fortbildung, davon der abrechenbare Anteil.</p>
      </Card>
      {data.unassigned.length > 0 && (
        <Card flush title="Noch niemand zuständig">
          <Table rows={data.unassigned} rowKey={(e) => e.id} onRow={(e) => navigate(`/auftraege?id=${e.id}`)} columns={[
            { key: 'title', label: 'Auftrag', render: (e) => <><span className="block truncate max-w-[min(40ch,46vw)]">{e.title}</span><span className="block text-sm text-muted truncate max-w-[min(40ch,46vw)] pb-1">{e.clientName}</span></> }, { key: 'due', label: 'Bis', type: 'date', wide: true, width: 110 }, { key: 'minutes', label: 'Stunden', type: 'number', width: 90, render: (e) => Math.round(e.minutes / 60) },
            { key: 'suits', label: 'Passt zu', sortable: false, render: (e) => <span className="flex flex-wrap gap-1.5 py-1">{e.suits.slice(0, 2).map((p) => <Button key={p.id} size="sm" busy={assign.isPending} onClick={(x) => (x.stopPropagation(), assign.mutate({ ids: [e.id], userId: p.id }))}>{p.name}</Button>)}{e.suits.length === 0 && <span className="text-faint">offen</span>}</span> },
          ]} />
        </Card>
      )}
      {unfit.length > 0 && <Callout tone="warn" title="Arbeit außerhalb der eingetragenen Aufgaben">{unfit.map((p) => <div key={p.id}>{p.name}: {p.unfit.slice(0, 4).map((e) => `${e.title} (${e.clientName})`).join(', ')}{p.unfit.length > 4 && ` und ${p.unfit.length - 4} weitere`}</div>)}</Callout>}
    </>
  )
}

export function TimeSettings() {
  const profiles = api.practice.profiles.use()
  const activities = api.practice.activities.use()
  const [person, setPerson] = useState<Out<'practice', 'profiles'>[number] | null>(null)
  const [activity, setActivity] = useState<Partial<Out<'practice', 'activities'>[number]> | null>(null)
  return (
    <div className="grid gap-4 lg:grid-cols-2 items-start">
      <Card flush title="Personen">
        <Table rows={profiles.data} rowKey={(p) => p.id} onRow={setPerson} columns={[{ key: 'name', label: 'Wer' }, { key: 'week', label: 'Woche', type: 'number', render: (p) => formatMinutes(p.week.reduce((a, b) => a + b, 0)) }, { key: 'hourlyRate', label: 'Satz', type: 'money' }, { key: 'costRate', label: 'Kosten', type: 'money' }, { key: 'target', label: 'Ziel', type: 'number', render: (p) => `${p.target} %` }]} />
      </Card>
      <Card flush title="Tätigkeiten" actions={<Button size="sm" icon={Plus} onClick={() => setActivity({ billable: 1, active: 1 })}>Tätigkeit</Button>}>
        <Table rows={activities.data} rowKey={(a) => a.id} onRow={setActivity} rowClass={(a) => (a.active ? undefined : 'opacity-50')} columns={[{ key: 'code', label: 'Kürzel', width: 90 }, { key: 'name', label: 'Name' }, { key: 'billable', label: '', sortable: false, render: (a) => (a.billable ? <Badge tone="good">abrechenbar</Badge> : <Badge>intern</Badge>) }, { key: 'edit', label: '', sortable: false, width: 40, render: (a) => <Button look="quiet" size="sm" icon={Pencil} aria-label={`${a.name} ändern`} onClick={() => setActivity(a)} /> }]} />
      </Card>
      {person && <ProfileForm profile={person} onClose={() => setPerson(null)} />}
      {activity && <ActivityForm activity={activity} onClose={() => setActivity(null)} />}
    </div>
  )
}

function ProfileForm({ profile: p, onClose }: { profile: Out<'practice', 'profiles'>[number]; onClose: () => void }) {
  const [week, setWeek] = useState(p.week)
  const [form, setForm] = useState({ hourlyRate: p.hourlyRate as number | null, costRate: p.costRate, target: p.target as number | null, vacationDays: p.vacationDays as number | null })
  const save = api.practice.saveProfile.useMutation({ success: 'Gespeichert. Gilt für neue Zeiten.', onSuccess: onClose })
  const names = useMemo(() => ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'], [])
  return (
    <Dialog open onClose={onClose} title={p.name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} onClick={() => save.mutate({ userId: p.id, week, hourlyRate: form.hourlyRate ?? 0, costRate: form.costRate ?? 0, target: form.target ?? 0, vacationDays: form.vacationDays ?? 0 })}>Speichern</Button></>}>
      <div className="grid gap-4">
        <div><div className="text-sm font-medium text-muted mb-1">Stunden je Wochentag</div><div className="grid grid-cols-7 gap-2">{names.map((n, i) => <Field key={n} label={n}><NumberInput value={week[i]! / 60} onChange={(h) => setWeek(week.map((m, j) => (j === i ? Math.round((h ?? 0) * 60) : m)))} /></Field>)}</div></div>
        <Fields>
          <Field label="Stundensatz für Mandanten"><MoneyInput value={form.hourlyRate} onChange={(hourlyRate) => setForm({ ...form, hourlyRate })} /></Field>
          <Field label="Kosten je Stunde" hint="Gehalt mit Nebenkosten und Anteil an den Kanzleikosten"><MoneyInput value={form.costRate} onChange={(costRate) => setForm({ ...form, costRate })} /></Field>
          <Field label="Ziel abrechenbar in %"><NumberInput digits={0} value={form.target} onChange={(target) => setForm({ ...form, target })} /></Field>
          <Field label="Urlaubstage im Jahr"><NumberInput digits={0} value={form.vacationDays} onChange={(vacationDays) => setForm({ ...form, vacationDays })} /></Field>
        </Fields>
      </div>
    </Dialog>
  )
}

function ActivityForm({ activity: a, onClose }: { activity: Partial<Out<'practice', 'activities'>[number]>; onClose: () => void }) {
  const [form, setForm] = useState({ code: a.code ?? '', name: a.name ?? '', billable: Boolean(a.billable), active: Boolean(a.active) })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const save = api.practice.saveActivity.useMutation({ success: 'Tätigkeit gespeichert.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  return (
    <Dialog open size="sm" onClose={onClose} title={a.id ? 'Tätigkeit ändern' : 'Neue Tätigkeit'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="activity" look="primary" busy={save.isPending}>Speichern</Button></>}>
      <Form id="activity" className="grid gap-3.5" onSubmit={() => save.mutate({ id: a.id, ...form })}>
        <Field label="Kürzel" error={error?.field === 'code' && error.message}><TextInput value={form.code} onChange={(code) => (setForm({ ...form, code: code.toUpperCase() }), setError(null))} /></Field>
        <Field label="Name" error={error && error.field !== 'code' && error.message}><TextInput value={form.name} onChange={(name) => (setForm({ ...form, name }), setError(null))} /></Field>
        <Checkbox label="Abrechenbar" checked={form.billable} onChange={(billable) => setForm({ ...form, billable })} />
        <Checkbox label="Wird angeboten" checked={form.active} onChange={(active) => setForm({ ...form, active })} />
      </Form>
    </Dialog>
  )
}
