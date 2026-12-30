import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Play, Trash2 } from 'lucide-react'
import { addDays, formatDate, today, weekday } from '~/core/dates.ts'
import { formatMinutes, parseMinutes } from '~/core/practice/schedule.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Badge, Button, Card, Checkbox, cx, DateInput, Field, Form, Page, Select, Spacer, Spinner, Stat, Stats, Tabs, TextInput, Toolbar } from '../../kit/index.ts'
import { ClientInput, ClientName, EngagementSelect, StaffSelect, useParam, weekdays } from './parts.tsx'
import { Absences, Capacity, TimeSettings } from './Capacity.tsx'
import { Team } from './Staff.tsx'
import { RunningTimer, useActivities } from './Timer.tsx'

type Time = Out<'practice', 'times'>[number]

export default function Times() {
  const me = useMe()
  const [tab, setTab] = useParam('ansicht')
  return (
    <Page title="Zeiten">
      <TimerBar />
      <Tabs value={tab ?? 'woche'} onChange={(t) => setTab(t === 'woche' ? null : t)} items={[{ value: 'woche', label: 'Woche' }, { value: 'abwesenheit', label: 'Abwesenheit' }, { value: 'kapazitaet', label: 'Kapazität' }, { value: 'team', label: 'Team' }, ...(me.chief ? [{ value: 'einstellungen', label: 'Tätigkeiten und Sätze' }] : [])]} />
      {tab === 'abwesenheit' ? <Absences /> : tab === 'kapazitaet' ? <Capacity /> : tab === 'team' ? <Team /> : tab === 'einstellungen' && me.chief ? <TimeSettings /> : <Week />}
    </Page>
  )
}

function TimerBar() {
  const mayWrite = useCan('kanzlei:write')
  const timer = api.practice.timer.use(undefined, { refetchInterval: 60_000 })
  const usual = api.practice.usual.use()
  const start = api.practice.startTimer.useMutation({ success: (o) => (o.saved ? 'Vorige Zeit gespeichert, neue läuft.' : 'Zeit läuft.') })
  if (!mayWrite || timer.isLoading) return null
  return (
    <Card>
      {timer.data ? <RunningTimer timer={timer.data} large /> : <div className="text-muted">Keine Zeit läuft. Ein Klick startet sie, oder tragen Sie unten fertige Zeiten ein.</div>}
      {(usual.data?.length ?? 0) > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-3">
          {usual.data!.filter((u) => !(timer.data && u.clientId === timer.data.clientId && u.engagementId === timer.data.engagementId && u.activity === timer.data.activity)).slice(0, 6).map((u) => (
            <button key={`${u.clientId}:${u.engagementId}:${u.activity}`} type="button" title={[u.clientName ?? 'Kanzlei', u.engagement, u.activityName].filter(Boolean).join(', ')} disabled={start.isPending} onClick={() => start.mutate({ clientId: u.clientId, engagementId: u.engagementId, activity: u.activity })} className="inline-flex items-center gap-1.5 h-8 pointer-coarse:h-10 px-2.5 rounded-md border border-line-strong hover:bg-hover max-w-64">
              <Play size={13} className="text-accent shrink-0" /><span className="truncate">{u.clientName ?? 'Kanzlei'}</span><span className="text-muted shrink-0">{u.activity}</span>
            </button>
          ))}
        </div>
      )}
    </Card>
  )
}

/** ISO week number. */
function weekNumber(monday: string): number {
  const thursday = addDays(monday, 3)
  const first = `${thursday.slice(0, 4)}-01-04`
  return 1 + Math.round((Date.parse(monday) - Date.parse(addDays(first, 1 - weekday(first)))) / 604_800_000)
}

function Week() {
  const me = useMe()
  const mayWrite = useCan('kanzlei:write')
  const [monday, setMonday] = useState(addDays(today(), 1 - weekday(today())))
  const [userId, setUserId] = useState<number | null>(me.id)
  const [editing, setEditing] = useState<Time | null>(null)
  const span = { from: monday, to: addDays(monday, 6), userId: userId ?? undefined }
  const { data } = api.practice.times.use(span)
  const balance = api.practice.balance.use(span)
  const b = balance.data
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i)).filter((d, i) => i < 5 || data?.some((t) => t.date === d))
  return (
    <>
      <Toolbar>
        <Button icon={ChevronLeft} aria-label="Vorige Woche" onClick={() => setMonday(addDays(monday, -7))} />
        <span className="font-semibold min-w-52 text-center">Woche {weekNumber(monday)}<span className="font-normal text-muted ml-2">{formatDate(monday).slice(0, 6)} bis {formatDate(addDays(monday, 6))}</span></span>
        <Button icon={ChevronRight} aria-label="Nächste Woche" disabled={addDays(monday, 7) > today()} onClick={() => setMonday(addDays(monday, 7))} />
        {monday !== addDays(today(), 1 - weekday(today())) && <Button look="quiet" onClick={() => setMonday(addDays(today(), 1 - weekday(today())))}>Diese Woche</Button>}
        <Spacer />
        {me.chief && <StaffSelect aria-label="Person" className="w-48!" value={userId} empty="Ich" onChange={(id) => setUserId(id ?? me.id)} />}
      </Toolbar>
      <Stats>
        <Stat label="Soll" value={b ? formatMinutes(b.target) : '–'} />
        <Stat label="Erfasst" value={b ? formatMinutes(b.recorded) : '–'} delta={b && b.recorded < b.target && addDays(monday, 6) < today() ? `${formatMinutes(b.target - b.recorded)} fehlen` : undefined} tone="warn" />
        <Stat label="Abrechenbar" value={b ? formatMinutes(b.billable) : '–'} delta={b && b.recorded > 0 ? `${Math.round((b.billable / b.recorded) * 100)} % der erfassten Zeit` : undefined} />
      </Stats>
      {mayWrite && <Entry key={editing?.id ?? 'new'} time={editing} userId={userId} monday={monday} onDone={() => setEditing(null)} />}
      <Card flush>
        {!data ? <Spinner /> : (
          <div className="overflow-x-auto">
            <table className="grid-table">
              {days.map((d, i) => {
                const list = data.filter((t) => t.date === d)
                const total = list.reduce((n, t) => n + t.minutes, 0)
                const target = b?.week[weekday(d) - 1] ?? 0
                return (
                  <tbody key={d}>
                    <tr><td colSpan={5} className="bg-sunken font-semibold">{weekdays[weekday(d) - 1]}<span className="text-muted font-normal ml-2">{formatDate(d).slice(0, 6)}</span></td><td className={cx('bg-sunken text-right font-semibold w-24', total === 0 && 'text-faint')}>{formatMinutes(total)}{total > 0 && total < target && d < today() && <span className="sr-only"> von {formatMinutes(target)}</span>}</td></tr>
                    {list.map((t) => (
                      <tr key={t.id} tabIndex={t.invoiceId || !mayWrite ? undefined : 0} className={cx(!t.invoiceId && mayWrite && 'is-row cursor-pointer outline-offset-[-2px]', editing?.id === t.id && 'is-current')} onClick={() => !t.invoiceId && mayWrite && setEditing(t)} onKeyDown={(e) => e.key === 'Enter' && !t.invoiceId && mayWrite && setEditing(t)}>
                        <td className="w-16 text-muted hidden md:table-cell">{t.startAt}</td>
                        <td className="max-w-0 w-full md:w-[28%] truncate"><ClientName name={t.clientName} number={t.clientNumber} /><span className="md:hidden block truncate text-sm text-muted">{[t.activityName, t.text].filter(Boolean).join(', ')}</span></td>
                        <td className="hidden lg:table-cell text-muted max-w-0 w-[20%] truncate">{t.engagement}</td>
                        <td className="max-w-0 w-[34%] truncate max-md:hidden"><span>{t.activityName}</span>{t.text && <span className="text-muted">, {t.text}</span>}</td>
                        <td className="w-28 hidden md:table-cell">{t.invoiceId ? <Badge>abgerechnet</Badge> : t.clientId && !t.billable ? <Badge>ohne Rechnung</Badge> : null}</td>
                        <td className="w-24 text-right">{formatMinutes(t.minutes)}</td>
                      </tr>
                    ))}
                    {list.length === 0 && i < 5 && d <= today() && <tr><td colSpan={6} className="text-faint">Nichts erfasst</td></tr>}
                  </tbody>
                )
              })}
            </table>
          </div>
        )}
      </Card>
    </>
  )
}

/** One line, all by keyboard: day, duration, client, engagement, activity, text, Enter. */
function Entry({ time, userId, monday, onDone }: { time: Time | null; userId: number | null; monday: string; onDone: () => void }) {
  const activities = useActivities()
  const first = useRef<HTMLInputElement>(null)
  const within = today() >= monday && today() <= addDays(monday, 6) ? today() : addDays(monday, 4)
  const [form, setForm] = useState({ date: time?.date ?? within, clientId: time?.clientId ?? null, engagementId: time?.engagementId ?? null, activity: time?.activity ?? '', text: time?.text ?? '', billable: time ? Boolean(time.billable) : true })
  const [duration, setDuration] = useState(time ? formatMinutes(time.minutes) : '')
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  useEffect(() => void (time && first.current?.focus()), [time])
  const save = api.practice.saveTime.useMutation({
    success: time ? 'Zeit geändert.' : 'Zeit gespeichert.',
    onSuccess: () => (time ? onDone() : (setDuration(''), setForm({ ...form, text: '' }), first.current?.focus())),
    onError: (e) => (setError(e), true),
  })
  const remove = api.practice.removeTime.useMutation({ success: 'Zeit gelöscht.', onSuccess: onDone })
  const minutes = parseMinutes(duration)
  const activity = form.activity || (form.clientId ? (activities.find((a) => a.billable)?.code ?? '') : (activities.find((a) => !a.billable)?.code ?? ''))
  const submit = () => {
    if (minutes === null) return setError({ field: 'minutes', message: 'Dauer als 1:30, 1,5 oder 90m' })
    save.mutate({ ...form, id: time?.id, userId: userId ?? undefined, startAt: time?.startAt, minutes, activity, text: form.text || null })
  }
  const wrong = (field: string) => error?.field === field && error.message
  return (
    <Card>
      <Form onSubmit={submit} className="grid gap-3 grid-cols-2 lg:grid-cols-[110px_90px_minmax(0,1.3fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.5fr)_auto] items-start">
        <Field label="Tag" error={wrong('date')}><DateInput value={form.date} reference={monday} onChange={(date) => date && set({ date })} /></Field>
        <Field label="Dauer" error={wrong('minutes')}><input ref={first} className="control text-right" value={duration} placeholder="1:30" aria-label="Dauer" aria-invalid={error?.field === 'minutes' || undefined} onChange={(e) => (setDuration(e.target.value), setError(null))} /></Field>
        <Field label="Mandant" error={wrong('clientId')}><ClientInput value={form.clientId} onChange={(clientId) => set({ clientId, engagementId: null })} none="Kanzlei" /></Field>
        <Field label="Auftrag" error={wrong('engagementId')}><EngagementSelect clientId={form.clientId} value={form.engagementId} onChange={(engagementId) => set({ engagementId })} /></Field>
        <Field label="Tätigkeit" error={wrong('activity')}><Select value={activity} onChange={(code) => set({ activity: code, billable: Boolean(activities.find((a) => a.code === code)?.billable) })} options={activities.map((a) => ({ value: a.code, label: a.name }))} /></Field>
        <Field label="Was" error={error && !error.field ? error.message : undefined}><TextInput value={form.text} onChange={(text) => set({ text })} /></Field>
        <div className="flex gap-1 lg:pt-6">
          <Button type="submit" look="primary" busy={save.isPending}>{time ? 'Ändern' : 'Eintragen'}</Button>
          {time && <><Button look="quiet" icon={Trash2} aria-label="Zeit löschen" onClick={() => remove.mutate({ id: time.id })} /><Button look="quiet" onClick={onDone}>Abbrechen</Button></>}
        </div>
        {form.clientId !== null && <div className="col-span-full -my-1"><Checkbox label="Abrechenbar" checked={form.billable} onChange={(billable) => set({ billable })} /></div>}
      </Form>
    </Card>
  )
}
