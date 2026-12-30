import { useState } from 'react'
import { CalendarPlus, Paperclip, Thermometer, Undo2 } from 'lucide-react'
import { addDays, formatDate, today, year } from '~/core/dates.ts'
import { api, type ApiError, type Out, upload } from '../../../api.ts'
import { Badge, Button, Callout, Card, Checkbox, confirm, DateInput, Dialog, DropZone, Empty, Facts, Field, Fields, Form, Segmented, Select, Spinner, TextInput, toast } from '../../../kit/index.ts'
import { receiptTypes } from '../ExpenseDialog.tsx'
import { daysText, dayText, type LeaveKind, spanText, statusText, statusTone } from '../parts.tsx'
import { SelfPage, useJob } from './frame.tsx'

type Data = Out<'hr', 'myLeave'>
type Entry = Data['entries'][number]

export default function Leave() {
  const jobs = useJob()
  const { data } = api.hr.myLeave.use({ job: jobs.job })
  const [open, setOpen] = useState<'leave' | 'sick' | null>(null)
  const [entry, setEntry] = useState<Entry | null>(null)
  if (!data) return <Spinner />
  const now = data.accounts.find((a) => a.year === year(today()))
  const next = data.accounts.find((a) => a.year === year(today()) + 1)
  return (
    <SelfPage jobs={jobs} title="Urlaub und Krankheit" actions={<><Button icon={Thermometer} onClick={() => setOpen('sick')}>Krank melden</Button><Button look="primary" icon={CalendarPlus} onClick={() => setOpen('leave')}>Urlaub beantragen</Button></>}>
      {now && (
        <Card title={`Urlaub ${now.year}`}>
          <Facts columns={2} items={[['Anspruch', daysText(now.entitlement + now.adjustment)], ['Aus dem Vorjahr', now.carried ? daysText(now.carried) : null], ['Genommen', daysText(now.taken)], ['Geplant', now.planned ? daysText(now.planned) : null], ['Beantragt', now.asked ? daysText(now.asked) : null], [<b key="l">Noch frei</b>, <b key="v">{daysText(now.rest)}</b>], [`Schon beantragt für ${now.year + 1}`, next && next.planned + next.asked > 0 ? daysText(next.planned + next.asked) : null]]} />
          {now.carriedUntil && <p className="text-sm text-warn mt-2">Der Rest aus dem Vorjahr muss bis {formatDate(now.carriedUntil)} genommen werden.</p>}
        </Card>
      )}
      <Card title="Ihre Einträge" flush>
        {data.entries.length === 0 && <Empty title="Noch nichts eingetragen" />}
        <ul>
          {data.entries.map((a) => (
            <li key={a.id} className="border-t border-line first:border-0">
              <button type="button" className="w-full flex items-center gap-3 px-4 py-2.5 min-h-13 text-left hover:bg-hover" onClick={() => setEntry(a)}>
                <span className="min-w-0 flex-1"><span className="block">{a.label}</span><span className="block text-sm text-muted">{spanText(a.start, a.end)}, {daysText(a.days)}</span></span>
                <Badge tone={a.kind === 'sick' || a.kind === 'childSick' ? 'plain' : statusTone[a.status]}>{a.cancelAsked ? 'Rücknahme beantragt' : a.kind === 'sick' || a.kind === 'childSick' ? (a.status === 'cancelled' ? 'gestrichen' : 'gemeldet') : statusText[a.status]}</Badge>
              </button>
            </li>
          ))}
        </ul>
      </Card>
      {data.team.length > 0 && <Card title="Kollegen, die weg sind"><ul className="grid grid-cols-1 gap-1.5">{data.team.map((t) => <li key={t.id} className="flex justify-between gap-4"><span className="truncate">{t.name}</span><span className="text-muted whitespace-nowrap">{spanText(t.start, t.end)}</span></li>)}</ul></Card>}
      {open === 'leave' && <Ask data={data} job={jobs.job} onClose={() => setOpen(null)} />}
      {open === 'sick' && <Sick data={data} job={jobs.job} jobId={jobs.id} onClose={() => setOpen(null)} />}
      {entry && <EntryDialog entry={entry} job={jobs.job} jobId={jobs.id} onClose={() => setEntry(null)} />}
    </SelfPage>
  )
}

function Ask({ data, job, onClose }: { data: Data; job?: number; onClose: () => void }) {
  const kinds = data.kinds.filter((k) => k.by === 'ask')
  const [kind, setKind] = useState<LeaveKind>('vacation')
  const [start, setStart] = useState<string | null>(null)
  const [end, setEnd] = useState<string | null>(null)
  const [half, setHalf] = useState({ start: false, end: false })
  const [note, setNote] = useState('')
  const [childBorn, setBorn] = useState<string | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const to = end ?? start
  const span = { job, kind: kind as 'vacation', start: start!, end: to!, halfStart: half.start, halfEnd: half.end }
  const preview = api.hr.myLeaveDays.use(start && to && to >= start ? span : false)
  const ask = api.hr.myRequest.useMutation({ success: 'Der Antrag ist beim Arbeitgeber', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const free = data.holidays.filter((h) => start && to && h.date >= start && h.date <= to)
  return (
    <Dialog open size="sm" title="Freie Tage beantragen" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="ask" busy={ask.isPending} disabled={!start || (kind === 'parental' && !childBorn)}>Beantragen</Button></>}>
      <Form id="ask" className="grid grid-cols-1 gap-3.5" onSubmit={() => start && ask.mutate({ ...span, note: note || null, data: kind === 'parental' ? { childBorn: childBorn!, asked: today() } : kind === 'special' ? { occasion: note } : {} })}>
        <Field label="Was?"><Select value={kind} onChange={setKind} options={kinds.map((k) => ({ value: k.kind, label: k.label }))} /></Field>
        <Fields>
          <Field label="Erster freier Tag" error={error?.field === 'start' && error.message}><DateInput autoFocus value={start} onChange={(d) => (setStart(d), end && d && d > end && setEnd(d))} /></Field>
          <Field label="Letzter freier Tag" error={error?.field === 'end' && error.message}><DateInput value={end} reference={start ?? today()} onChange={setEnd} /></Field>
        </Fields>
        {kind !== 'parental' && start && <div className="flex flex-wrap gap-x-6"><Checkbox checked={half.start} onChange={(v) => setHalf({ ...half, start: v })} label={to === start ? 'Nur ein halber Tag' : 'Erster Tag halb'} />{to !== start && <Checkbox checked={half.end} onChange={(v) => setHalf({ ...half, end: v })} label="Letzter Tag halb" />}</div>}
        {kind === 'parental' && <Field label="Geburtstag des Kindes" hint="Antrag spätestens sieben Wochen vorher, ab dem dritten Geburtstag 13 Wochen."><DateInput value={childBorn} onChange={setBorn} /></Field>}
        <Field label={kind === 'special' ? 'Anlass' : 'Nachricht (freiwillig)'}><TextInput value={note} onChange={setNote} placeholder={kind === 'special' ? 'Umzug, Hochzeit' : ''} /></Field>
        {preview.data && start && <Callout tone={preview.data.rest !== null && preview.data.rest < 0 ? 'warn' : 'accent'}>{daysText(preview.data.days)}{preview.data.rest !== null && (preview.data.rest < 0 ? `. Das sind ${daysText(-preview.data.rest)} mehr, als Sie haben.` : `. Danach haben Sie noch ${daysText(preview.data.rest)}.`)}{free.length > 0 && ` Frei wegen Feiertag: ${free.map((h) => `${formatDate(h.date).slice(0, 6)} ${h.name}`).join(', ')}.`}</Callout>}
        {error && error.field !== 'start' && error.field !== 'end' && <Callout tone="bad">{error.message}</Callout>}
      </Form>
    </Dialog>
  )
}

const usePaper = (jobId: number) => {
  const [paper, setPaper] = useState<{ id: number; name: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const take = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    await upload<{ id: number }>(`/hr/me/upload/${jobId}`, [file], { for: 'sick' }).then((r) => setPaper({ id: r.id, name: file.name }), (e: Error) => toast(e.message, 'bad'))
    setBusy(false)
  }
  return { paper, field: paper ? <Badge tone="good">{paper.name}</Badge> : <DropZone compact multiple={false} accept={receiptTypes} busy={busy} onFiles={([f]) => void take(f)}>Bescheinigung fotografieren (freiwillig)</DropZone> }
}

function Sick({ data, job, jobId, onClose }: { data: Data; job?: number; jobId: number; onClose: () => void }) {
  const [kind, setKind] = useState<'sick' | 'childSick'>('sick')
  const [start, setStart] = useState<string | null>(today())
  const [end, setEnd] = useState<string | null>(today())
  const [doctor, setDoctor] = useState(false)
  const [child, setChild] = useState('')
  const [alone, setAlone] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const { paper, field } = usePaper(jobId)
  const send = api.hr.myRequest.useMutation({ success: 'Ihr Arbeitgeber weiß Bescheid. Gute Besserung!', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const from = start && data.certificateDays ? addDays(start, data.certificateDays) : start
  return (
    <Dialog open size="sm" title="Krank melden" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="sick" busy={send.isPending} disabled={!start || (kind === 'childSick' && !child.trim())}>Melden</Button></>}>
      <Form id="sick" className="grid grid-cols-1 gap-3.5" onSubmit={() => start && send.mutate({ job, kind, start, end: end ?? start, certificate: doctor ? 'received' : 'none', documentId: paper?.id ?? null, data: kind === 'childSick' ? { child, alone } : {} })}>
        <Segmented value={kind} onChange={setKind} items={[{ value: 'sick', label: 'Ich bin krank' }, { value: 'childSick', label: 'Mein Kind ist krank' }]} />
        <Fields><Field label="Seit" error={error?.field === 'start' && error.message}><DateInput value={start} onChange={(d) => (setStart(d), d && end && d > end && setEnd(d))} /></Field><Field label="Voraussichtlich bis" error={error?.field === 'end' && error.message}><DateInput value={end} onChange={setEnd} /></Field></Fields>
        {kind === 'childSick' && <><Field label="Name des Kindes"><TextInput value={child} onChange={setChild} /></Field><Checkbox checked={alone} onChange={setAlone} label="Ich bin alleinerziehend" /><p className="text-sm text-muted">In diesem Jahr schon {daysText(data.child.used)} von {data.child.total}. Kinderkrankengeld beantragen Sie bei Ihrer Krankenkasse.</p></>}
        {kind === 'sick' && <Checkbox checked={doctor} onChange={setDoctor} label="Der Arzt hat mich krankgeschrieben" />}
        {(kind === 'childSick' || doctor) && field}
        {kind === 'sick' && <p className="text-sm text-muted">{doctor ? 'Den Rest erledigt Ihr Arbeitgeber mit der Krankenkasse. Die Diagnose sieht er nicht.' : from && `Wenn Sie am ${dayText(from)} noch krank sind, brauchen Sie eine Krankschreibung vom Arzt.`}</p>}
        {error && error.field !== 'start' && error.field !== 'end' && <Callout tone="bad">{error.message}</Callout>}
      </Form>
    </Dialog>
  )
}

function EntryDialog({ entry: a, job, jobId, onClose }: { entry: Entry; job?: number; jobId: number; onClose: () => void }) {
  const [end, setEnd] = useState<string | null>(a.end)
  const [doctor, setDoctor] = useState(a.certificate !== 'none')
  const { paper, field } = usePaper(jobId)
  const cancel = api.hr.myCancel.useMutation({ success: (r) => (r.result === 'asked' ? 'Ihr Arbeitgeber entscheidet darüber' : 'Zurückgenommen'), onSuccess: onClose })
  const update = api.hr.mySickUpdate.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const ill = a.kind === 'sick' || a.kind === 'childSick'
  const open = a.status === 'requested' || (a.status === 'approved' && !a.cancelAsked && a.end >= today())
  const extend = ill && a.status === 'approved' && a.end >= addDays(today(), -7)
  const changed = end !== a.end || doctor !== (a.certificate !== 'none') || paper !== null
  const back = async () => (a.status === 'requested' || (await confirm({ title: 'Urlaub zurückgeben?', text: 'Er ist schon genehmigt. Ihr Arbeitgeber muss zustimmen.', action: 'Zurückgeben' }))) && cancel.mutate({ job, id: a.id })
  return (
    <Dialog open size="sm" title={a.label} onClose={onClose} footer={<>{!ill && open && <Button icon={Undo2} busy={cancel.isPending} onClick={back}>{a.status === 'requested' ? 'Antrag zurücknehmen' : 'Urlaub zurückgeben'}</Button>}{extend && <Button look="primary" busy={update.isPending} disabled={!changed || !end} onClick={() => update.mutate({ job, id: a.id, end: end!, certificate: doctor, documentId: paper?.id ?? null })}>Speichern</Button>}{!extend && !(open && !ill) && <Button onClick={onClose}>Schließen</Button>}</>}>
      <div className="grid grid-cols-1 gap-3.5">
        <Facts items={[['Zeitraum', spanText(a.start, a.end)], ['Arbeitstage', daysText(a.days)], ['Stand', ill ? null : <Badge key="s" tone={statusTone[a.status]}>{statusText[a.status]}</Badge>], ['Nachricht', a.note], ['Antwort', a.reason], ['Krankschreibung', ill ? { none: 'fehlt', asked: 'gemeldet', received: 'liegt vor' }[a.certificate] : null], ['Krankengeld der Kasse ab', a.insurerFrom && formatDate(a.insurerFrom)]]} />
        {a.documentId && <span className="flex items-center gap-1.5 text-muted"><Paperclip size={15} />Bescheinigung ist angehängt</span>}
        {extend && <><Field label="Krank bis"><DateInput value={end} onChange={setEnd} /></Field><Checkbox checked={doctor} disabled={a.certificate !== 'none'} onChange={setDoctor} label="Der Arzt hat mich krankgeschrieben" />{doctor && !a.documentId && field}</>}
      </div>
    </Dialog>
  )
}
