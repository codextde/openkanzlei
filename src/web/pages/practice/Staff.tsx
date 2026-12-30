import { useState } from 'react'
import { ChevronLeft, ChevronRight, GraduationCap, Plus, Trash2 } from 'lucide-react'
import { addDays, formatDate, today, weekday } from '~/core/dates.ts'
import { formatMinutes, parseMinutes } from '~/core/practice/schedule.ts'
import { type EngagementKind, engagementKinds, qualificationKinds, trainingKinds } from '~/server/modules/practice/kinds.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, cx, DateInput, Dialog, downloadCsv, Field, Fields, Form, Menu, NumberInput, Output, Progress, Select, Sheet, Spacer, Spinner, Switch, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { Heading, useStaff, weekdays } from './parts.tsx'

type Person = Out<'practice', 'team'>[number]
type Training = Person['trainings'][number]
type Qualification = Person['qualifications'][number]
const places = { office: 'Kanzlei', home: 'Zuhause', away: 'Abwesend', free: '' } as const
const look = { office: 'bg-sunken text-text', home: 'bg-accent-soft text-accent', away: 'bg-warn-soft text-warn', free: 'text-faint' } as const

export function Team() {
  const now = Number(today().slice(0, 4))
  const me = useMe()
  const mayWrite = useCan('kanzlei:write')
  const [year, setYear] = useState(now)
  const [open, setOpen] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const { data } = api.practice.team.use({ year })
  const person = data?.find((p) => p.id === open)
  return (
    <>
      <Places />
      <Toolbar>
        <Select aria-label="Jahr" className="w-24!" value={year} onChange={setYear} options={[now - 2, now - 1, now, now + 1].map((y) => ({ value: y, label: String(y) }))} />
        <Spacer />
        {me.chief && data && <Output files={[{ label: 'CSV', onSelect: () => downloadCsv(`Fortbildungen ${year}.csv`, ['Wer', 'Datum', 'Thema', 'Art', 'Anbieter', 'Stunden', 'Geldwäsche'], data.flatMap((p) => p.trainings.map((t) => [p.name, formatDate(t.date), t.title, trainingKinds[t.kind], t.provider, t.minutes / 60, t.aml ? 'ja' : '']))) }]} />}
        {mayWrite && <Button icon={Plus} onClick={() => setAdding(true)}>Fortbildung eintragen</Button>}
      </Toolbar>
      <Card flush title="Können und Fortbildung">
        <Table rows={data} rowKey={(p) => p.id} onRow={(p) => setOpen(p.id)} columns={[
          { key: 'name', label: 'Wer', render: (p) => <><span className="block">{p.name}</span><span className="block text-sm text-muted truncate max-w-[min(44ch,46vw)] pb-1">{p.qualifications.map((q) => q.title).join(', ') || 'Keine Qualifikation eingetragen'}</span></> },
          { key: 'skills', label: 'Übernimmt', wide: true, sortable: false, render: (p) => (p.skills.length ? <span className="text-muted">{p.skills.map((s) => engagementKinds[s]).join(', ')}</span> : <span className="text-faint">nicht festgelegt</span>) },
          { key: 'minutes', label: `Fortbildung ${year}`, type: 'number', width: 190, render: (p) => (p.full ? <span className="inline-flex items-center gap-2 justify-end w-full">{formatMinutes(p.minutes)}{p.trainingHours > 0 && <><span className="text-faint">/ {p.trainingHours}</span><span className="w-14 max-md:hidden"><Progress value={p.minutes / (p.trainingHours * 60)} tone={p.minutes >= p.trainingHours * 60 ? 'good' : 'accent'} /></span></>}</span> : <span className="text-faint">–</span>) },
          { key: 'home', label: 'Tage zuhause', type: 'number', width: 130, wide: true, render: (p) => (p.full ? p.home : <span className="text-faint">–</span>) },
        ]} />
      </Card>
      {person && <PersonSheet person={person} year={year} onClose={() => setOpen(null)} />}
      {adding && <TrainingDialog onClose={() => setAdding(false)} />}
    </>
  )
}

function Places() {
  const mayWrite = useCan('kanzlei:write')
  const thisMonday = addDays(today(), 1 - weekday(today()))
  const [monday, setMonday] = useState(thisMonday)
  const { data } = api.practice.places.use({ from: monday, to: addDays(monday, 4) })
  const set = api.practice.setPlace.useMutation()
  const there = (n: number) => data?.filter((p) => p.days[n]?.place === 'office').length ?? 0
  return (
    <>
      <Toolbar>
        <Button icon={ChevronLeft} aria-label="Vorige Woche" onClick={() => setMonday(addDays(monday, -7))} />
        <span className="font-semibold min-w-44 text-center">{formatDate(monday).slice(0, 6)} bis {formatDate(addDays(monday, 4))}</span>
        <Button icon={ChevronRight} aria-label="Nächste Woche" onClick={() => setMonday(addDays(monday, 7))} />
        {monday !== thisMonday && <Button look="quiet" onClick={() => setMonday(thisMonday)}>Diese Woche</Button>}
      </Toolbar>
      <Card flush title="Wer ist wo">
        {!data ? <Spinner /> : (
          <div className="overflow-x-auto">
            <table className="grid-table">
              <thead><tr><th>Wer</th>{data[0]?.days.map((d) => <th key={d.date} className={cx('text-center!', d.date === today() && 'text-accent!')}>{weekdays[weekday(d.date) - 1]!.slice(0, 2)} {formatDate(d.date).slice(0, 6)}</th>)}</tr></thead>
              <tbody>
                {data.map((p) => (
                  <tr key={p.id}>
                    <td className="whitespace-nowrap">{p.name}</td>
                    {p.days.map((d) => {
                      const cell = cx('w-full min-w-20 h-7 rounded-sm text-xs font-medium', look[d.place])
                      return (
                        <td key={d.date} className="px-0.5!">
                          {p.mine && mayWrite && d.place !== 'away' ? <Menu align="start" trigger={(t) => <button type="button" {...t} className={cell} aria-label={`${p.name}, ${formatDate(d.date)}: ${places[d.place] || 'frei'}`}>{places[d.place]}</button>} items={[{ label: 'Kanzlei', onSelect: () => set.mutate({ userId: p.id, date: d.date, place: 'office' }) }, { label: 'Zuhause', onSelect: () => set.mutate({ userId: p.id, date: d.date, place: 'home' }) }, { label: 'Wie üblich', onSelect: () => set.mutate({ userId: p.id, date: d.date, place: null }) }]} />
                            : <span className={cx(cell, 'grid place-items-center')}>{places[d.place]}</span>}
                        </td>
                      )
                    })}
                  </tr>
                ))}
                <tr><td className="text-muted">In der Kanzlei</td>{data[0]?.days.map((d, n) => <td key={d.date} className={cx('text-center', there(n) === 0 ? 'text-warn font-medium' : 'text-muted')}>{there(n) || (data.some((p) => p.days[n]?.place === 'home') ? 'niemand' : '')}</td>)}</tr>
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  )
}

function PersonSheet({ person: p, year, onClose }: { person: Person; year: number; onClose: () => void }) {
  const me = useMe()
  const mayWrite = useCan('kanzlei:write') && p.full
  const [plan, setPlan] = useState(false)
  const [qualification, setQualification] = useState<Partial<Qualification> | null>(null)
  const [training, setTraining] = useState<Training | 'new' | null>(null)
  return (
    <>
      <Sheet open onClose={onClose} title={p.name} hint={p.homeDays.length ? `Meist zuhause: ${p.homeDays.map((d) => weekdays[d - 1]).join(', ')}` : undefined} footer={me.chief && <Button onClick={() => setPlan(true)}>Einsatz festlegen</Button>}>
        <Heading actions={mayWrite && <Button size="sm" look="quiet" icon={Plus} onClick={() => setQualification({})}>Qualifikation</Button>}>Qualifikationen</Heading>
        {p.qualifications.length === 0 && <p className="text-muted">Berufstitel, Fachberater, Zertifikate und Abschlüsse stehen hier. Was abläuft, kommt ins Fristenbuch.</p>}
        <ul>{p.qualifications.map((q) => <li key={q.id} className="flex items-center gap-3 py-2 border-b border-line last:border-0"><span className="min-w-0 flex-1">{q.title}<span className="block text-sm text-muted">{[qualificationKinds[q.kind], q.since && `seit ${formatDate(q.since)}`, q.validUntil && `gültig bis ${formatDate(q.validUntil)}`, q.note].filter(Boolean).join(', ')}</span></span>{q.validUntil && q.validUntil < today() && <Badge tone="bad">Abgelaufen</Badge>}{mayWrite && <Button size="sm" look="quiet" onClick={() => setQualification(q)}>Ändern</Button>}</li>)}</ul>
        {p.full && (
          <>
            <Heading actions={mayWrite && <Button size="sm" look="quiet" icon={Plus} onClick={() => setTraining('new')}>Fortbildung</Button>}>Fortbildungen {year}</Heading>
            <p className="text-muted">{formatMinutes(p.minutes)} Stunden besucht{p.planned > 0 && `, ${formatMinutes(p.planned)} geplant`}{p.trainingHours > 0 && `. Ziel: ${p.trainingHours} Stunden im Jahr`}.</p>
            <ul>{p.trainings.map((t) => <li key={t.id} className="flex items-center gap-3 py-2 border-b border-line last:border-0"><span className="min-w-0 flex-1">{t.title}<span className="block text-sm text-muted">{[formatDate(t.date), `${formatMinutes(t.minutes)} Stunden`, trainingKinds[t.kind], t.provider].filter(Boolean).join(', ')}</span></span>{Boolean(t.aml) && <Badge>GwG</Badge>}{t.date > today() && <Badge tone="accent">geplant</Badge>}{mayWrite && <Button size="sm" look="quiet" onClick={() => setTraining(t)}>Ändern</Button>}</li>)}</ul>
          </>
        )}
      </Sheet>
      {plan && <PlanDialog person={p} onClose={() => setPlan(false)} />}
      {qualification && <QualificationDialog userId={p.id} qualification={qualification} onClose={() => setQualification(null)} />}
      {training && <TrainingDialog userId={p.id} training={training === 'new' ? undefined : training} onClose={() => setTraining(null)} />}
    </>
  )
}

const chip = (on: boolean) => cx('h-8 px-3 rounded-full border text-sm', on ? 'border-accent bg-accent-soft text-accent' : 'border-line-strong text-muted')
const toggle = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item])

function PlanDialog({ person: p, onClose }: { person: Person; onClose: () => void }) {
  const [form, setForm] = useState({ homeDays: p.homeDays, skills: p.skills, trainingHours: p.trainingHours })
  const save = api.practice.saveStaffPlan.useMutation({ success: 'Gespeichert.', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title={`Einsatz: ${p.name}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} onClick={() => save.mutate({ userId: p.id, ...form })}>Speichern</Button></>}>
      <div className="grid gap-4">
        <Field label="Übernimmt" hint="Die Kapazität warnt, wenn jemand Arbeit hat, die hier fehlt."><div className="flex flex-wrap gap-1.5">{(Object.keys(engagementKinds) as EngagementKind[]).map((k) => <button key={k} type="button" aria-pressed={form.skills.includes(k)} className={chip(form.skills.includes(k))} onClick={() => setForm({ ...form, skills: toggle(form.skills, k) })}>{engagementKinds[k]}</button>)}</div></Field>
        <Field label="Meist zuhause am"><div className="flex flex-wrap gap-1.5">{weekdays.slice(0, 5).map((d, n) => <button key={d} type="button" aria-pressed={form.homeDays.includes(n + 1)} className={chip(form.homeDays.includes(n + 1))} onClick={() => setForm({ ...form, homeDays: toggle(form.homeDays, n + 1) })}>{d}</button>)}</div></Field>
        <Field label="Fortbildung im Jahr, Stunden" hint="Ihr eigenes Ziel. Steuerberater müssen sich fortbilden (§ 57 Abs. 2a StBerG), eine Stundenzahl nennt das Gesetz nicht."><NumberInput className="w-32!" digits={0} value={form.trainingHours} onChange={(n) => setForm({ ...form, trainingHours: n ?? 0 })} /></Field>
      </div>
    </Dialog>
  )
}

function QualificationDialog({ userId, qualification: q, onClose }: { userId: number; qualification: Partial<Qualification>; onClose: () => void }) {
  const [form, setForm] = useState({ kind: q.kind ?? ('certificate' as Qualification['kind']), title: q.title ?? '', since: q.since ?? null, validUntil: q.validUntil ?? null, note: q.note ?? '' })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveQualification.useMutation({ success: 'Qualifikation gespeichert.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const remove = api.practice.removeQualification.useMutation({ success: 'Qualifikation gelöscht.', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title={q.id ? 'Qualifikation ändern' : 'Neue Qualifikation'} footer={<>{q.id && <Button look="danger" icon={Trash2} onClick={() => remove.mutate({ id: q.id! })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="qualification" look="primary" busy={save.isPending}>Speichern</Button></>}>
      <Form id="qualification" onSubmit={() => save.mutate({ id: q.id, userId, ...form, note: form.note || null })}>
        <Fields>
          <Field label="Bezeichnung" error={error && error.field !== 'validUntil' && error.message}><TextInput autoFocus value={form.title} onChange={(title) => set({ title })} placeholder="Fachassistentin Lohn und Gehalt" /></Field>
          <Field label="Art"><Select value={form.kind} onChange={(kind) => set({ kind })} options={qualificationKinds} /></Field>
          <Field label="Seit"><DateInput value={form.since} onChange={(since) => set({ since })} /></Field>
          <Field label="Gültig bis" error={error?.field === 'validUntil' && error.message}><DateInput value={form.validUntil} onChange={(validUntil) => set({ validUntil })} /></Field>
          <Field label="Notiz" className="sm:col-span-2"><TextInput value={form.note} onChange={(note) => set({ note })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

export function TrainingDialog({ training: t, userId, aml = false, onClose }: { training?: Training; userId?: number; /** Opened from the duties under the money laundering act. */ aml?: boolean; onClose: () => void }) {
  const me = useMe()
  const staff = useStaff()
  const [people, setPeople] = useState<number[] | null>(userId ? [userId] : aml ? null : [me.id])
  const [form, setForm] = useState({ date: (t?.date ?? today()) as string | null, title: t?.title ?? (aml ? 'Geldwäscheprävention in der Kanzlei' : ''), kind: t?.kind ?? ((aml ? 'internal' : 'online') as Training['kind']), provider: t?.provider ?? '', aml: t ? Boolean(t.aml) : aml })
  const [duration, setDuration] = useState(t ? formatMinutes(t.minutes) : '')
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveTraining.useMutation({ success: 'Fortbildung gespeichert.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const remove = api.practice.removeTraining.useMutation({ success: 'Fortbildung gelöscht.', onSuccess: onClose })
  const chosen = people ?? staff.map((s) => s.id)
  const wrong = (field: string) => error?.field === field && error.message
  const submit = () => {
    const minutes = parseMinutes(duration)
    if (!form.date) return setError({ field: 'date', message: 'Datum fehlt.' })
    if (minutes === null) return setError({ field: 'minutes', message: 'Dauer als 1:30 oder 1,5' })
    save.mutate({ id: t?.id, userIds: chosen, ...form, date: form.date, minutes, provider: form.provider || null })
  }
  return (
    <Dialog open onClose={onClose} title={t ? 'Fortbildung ändern' : 'Fortbildung eintragen'} footer={<>{t && <Button look="danger" icon={Trash2} onClick={() => remove.mutate({ id: t.id })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="training" look="primary" icon={GraduationCap} busy={save.isPending}>Speichern</Button></>}>
      <Form id="training" className="grid gap-3.5" onSubmit={submit}>
        {error && !['date', 'minutes', 'title'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        <Field label="Thema" error={wrong('title')}><TextInput autoFocus value={form.title} onChange={(title) => set({ title })} /></Field>
        <Fields>
          <Field label="Datum" error={wrong('date')} hint="Kommende Termine mindern die Kapazität."><DateInput value={form.date} onChange={(date) => set({ date })} /></Field>
          <Field label="Dauer" error={wrong('minutes')}><TextInput value={duration} onChange={(v) => (setDuration(v), setError(null))} placeholder="1:30" /></Field>
          <Field label="Art"><Select value={form.kind} onChange={(kind) => set({ kind })} options={trainingKinds} /></Field>
          <Field label="Anbieter"><TextInput value={form.provider} onChange={(provider) => set({ provider })} /></Field>
        </Fields>
        {!userId && me.chief && <Field label="Wer"><div className="flex flex-wrap gap-x-5">{staff.map((s) => <Checkbox key={s.id} label={s.name} checked={chosen.includes(s.id)} onChange={() => setPeople(toggle(chosen, s.id))} />)}</div></Field>}
        <Switch checked={form.aml} onChange={(on) => set({ aml: on })} label="Unterrichtung nach dem Geldwäschegesetz" hint="Zählt als Nachweis nach § 6 Abs. 2 Nr. 6 GwG." />
      </Form>
    </Dialog>
  )
}
