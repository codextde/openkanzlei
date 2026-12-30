import { useState } from 'react'
import { FileClock, FileInput, Plus, Target, Trash2 } from 'lucide-react'
import { addMonths, formatDate, makeDate, today } from '~/core/dates.ts'
import { type DemandReason, demandReasons, type Milestone } from '~/core/practice/quota.ts'
import type { Delivery } from '~/core/tax/deadlines.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Dialog, Empty, Field, Fields, Form, NumberInput, Progress, Select, Spacer, Spinner, Stat, Stats, Table, TextArea, TextInput, Toolbar } from '../../kit/index.ts'
import { deliveries } from './IncomingSheet.tsx'
import { ClientInput, ClientName, Due } from './parts.tsx'

type Board = Out<'practice', 'returnsBoard'>
const thisYear = Number(today().slice(0, 4))

/** Annual returns of one tax year: the usual date, early demands, the agreed quota, extensions. */
export function Returns({ onOpen, onPlan }: { onOpen: (id: number) => void; onPlan: () => void }) {
  const mayWrite = useCan('kanzlei:write')
  const [taxYear, setTaxYear] = useState(thisYear - 1)
  const [dialog, setDialog] = useState<'quota' | 'demand' | 'extend' | 'answer' | null>(null)
  const [selected, setSelected] = useState(new Set<string | number>())
  const [dropping, setDropping] = useState<Board['demands'][number] | null>(null)
  const { data } = api.practice.returnsBoard.use({ taxYear })
  const close = () => (setDialog(null), setSelected(new Set()))
  if (!data) return <Spinner />
  const open = data.returns.filter((r) => r.status === 'open')
  const chosen = data.returns.filter((r) => selected.has(r.id))
  const next = data.milestones.find((m) => m.state === 'open')
  const missed = data.milestones.filter((m) => m.state === 'missed')
  return (
    <>
      <Toolbar>
        <Select aria-label="Steuerjahr" className="w-44!" value={taxYear} onChange={(y) => (setTaxYear(y), setSelected(new Set()))} options={[thisYear, thisYear - 1, thisYear - 2, thisYear - 3].map((y) => ({ value: y, label: `Steuerjahr ${y}` }))} />
        <Spacer />
        {mayWrite && <Button icon={Target} onClick={() => setDialog('quota')}>{data.milestones.length ? 'Kontingent ändern' : 'Kontingent eintragen'}</Button>}
        {mayWrite && <Button icon={FileInput} onClick={() => setDialog('demand')}>Vorabanforderung</Button>}
      </Toolbar>
      <Stats>
        <Stat label="Frist mit Steuerberater" value={formatDate(data.due)} delta="§ 149 Abs. 3 AO" />
        <Stat label="Erklärungen" value={data.returns.length} delta={`${data.returns.length - open.length} abgegeben`} />
        <Stat label="Noch offen" value={open.length} delta={open.filter((r) => r.due < today()).length ? `${open.filter((r) => r.due < today()).length} überfällig` : undefined} tone="bad" />
        <Stat label="Vorab angefordert" value={data.demands.length} delta={data.demands[0] ? `nächste zum ${formatDate(data.demands.map((d) => d.due).sort()[0]!)}` : undefined} />
      </Stats>
      {missed.length > 0 && <Callout tone="warn" title="Ein Stichtag wurde nicht erreicht">{missed.map((m) => <div key={m.date}>Zum {formatDate(m.date)} fehlten {m.missing} von {m.needed} Erklärungen.</div>)}</Callout>}
      {data.milestones.length > 0 && (
        <Card title="Kontingent">
          <div className="grid gap-3">
            {data.milestones.map((m) => (
              <div key={m.date} className="grid grid-cols-[88px_minmax(0,1fr)_auto] items-center gap-3">
                <span>{formatDate(m.date)}</span>
                <Progress value={m.needed ? m.filed / m.needed : 1} tone={m.state === 'met' ? 'good' : m.state === 'missed' ? 'warn' : 'accent'} />
                <span className="text-sm text-muted text-right min-w-40">{m.filed} von {m.needed} ({m.percent.toLocaleString('de-DE')} %){m.missing > 0 && m === next ? `, es fehlen ${m.missing}` : ''}</span>
              </div>
            ))}
          </div>
          {data.note && <p className="text-sm text-muted mt-3">{data.note}</p>}
        </Card>
      )}
      {data.demands.length > 0 && (
        <Card flush title="Vorabanforderungen">
          <Table rows={data.demands} rowKey={(d) => d.id} columns={[
            { key: 'clientName', label: 'Mandant', render: (d) => <><span className="block truncate max-w-[34ch]">{d.clientName}</span><span className="md:hidden block text-sm text-muted">{d.reasonText}</span></> }, { key: 'reasonText', label: 'Grund', wide: true, className: 'text-muted' }, { key: 'notice', label: 'Schreiben vom', type: 'date', wide: true, width: 130 },
            { key: 'due', label: 'Frist', width: 110, render: (d) => <Due date={d.due} done={d.open === 0} /> }, { key: 'open', label: 'Offen', type: 'number', width: 80, wide: true },
            { key: 'remove', label: '', width: 48, sortable: false, render: (d) => mayWrite && <Button size="sm" look="quiet" icon={Trash2} aria-label="Anforderung aufheben" onClick={() => setDropping(d)} /> },
          ]} />
        </Card>
      )}
      <Card flush title="Erklärungen">
        <Table rows={data.returns} rowKey={(r) => r.id} onRow={(r) => onOpen(r.id)} selection={mayWrite ? { selected, onChange: setSelected } : undefined}
          empty={<Empty icon={FileClock} title={`Keine Erklärungen für ${taxYear} im Fristenbuch`} action={mayWrite && <Button onClick={onPlan}>Standardfristen des Jahres anlegen</Button>}>Hier stehen die Jahreserklärungen aller Mandanten mit ihrer Abgabefrist.</Empty>}
          columns={[
            { key: 'title', label: 'Erklärung', render: (r) => <><span className="flex items-center gap-2"><span className="truncate max-w-[min(38ch,44vw)]">{r.title}</span>{r.demandId && <span className="max-md:hidden"><Badge tone="warn">Vorab</Badge></span>}</span><span className="md:hidden block text-sm text-muted truncate max-w-[44vw]">{r.demandId && 'Vorab, '}{r.clientName}</span></> },
            { key: 'clientNumber', label: 'Mandant', wide: true, render: (r) => <span className="block max-w-[28ch] truncate"><ClientName name={r.clientName} number={r.clientNumber} /></span> }, { key: 'userName', label: 'Zuständig', wide: true, className: 'whitespace-nowrap' },
            { key: 'due', label: 'Frist', width: 110, render: (r) => <Due date={r.due} done={r.status !== 'open'} /> },
            { key: 'status', label: 'Stand', width: 210, wide: true, value: (r) => r.filed ?? r.extensionState, render: (r) => (r.filed ? <span className="text-muted">Abgegeben am {formatDate(r.filed)}</span> : r.extensionState === 'requested' ? <Badge tone="accent">Verlängerung beantragt</Badge> : r.extensionState === 'granted' ? <Badge tone="good">Verlängert</Badge> : r.extensionState === 'rejected' ? <Badge tone="warn">Verlängerung abgelehnt</Badge> : null) },
          ]} />
      </Card>
      {selected.size > 0 && (
        <div className="sticky bottom-3 pop flex flex-wrap items-center gap-3 px-4 py-2.5 self-center">
          <span>{selected.size} gewählt</span>
          {chosen.every((r) => r.extensionState === 'requested') ? <Button look="primary" onClick={() => setDialog('answer')}>Antwort eintragen</Button> : <Button look="primary" onClick={() => setDialog('extend')}>Verlängerung beantragen</Button>}
          <Button look="quiet" onClick={() => setSelected(new Set())}>Aufheben</Button>
        </div>
      )}
      {dialog === 'quota' && <QuotaDialog taxYear={taxYear} milestones={data.milestones} note={data.note ?? ''} onClose={close} />}
      {dialog === 'demand' && <DemandDialog taxYear={taxYear} onClose={close} />}
      {dialog === 'extend' && <ExtendDialog ids={chosen.map((r) => r.id)} due={chosen.map((r) => r.due).sort().at(-1)!} limit={data.due} onClose={close} />}
      {dialog === 'answer' && <AnswerDialog ids={chosen.map((r) => r.id)} until={chosen[0]?.extensionUntil ?? null} onClose={close} />}
      {dropping && <DropDialog demand={dropping} onClose={() => setDropping(null)} />}
    </>
  )
}

function QuotaDialog({ taxYear, milestones, note: before, onClose }: { taxYear: number; milestones: Milestone[]; note: string; onClose: () => void }) {
  const [list, setList] = useState<{ date: string | null; percent: number | null }[]>(milestones.length ? milestones.map(({ date, percent }) => ({ date, percent })) : [{ date: makeDate(taxYear + 1, 9, 30), percent: null }, { date: makeDate(taxYear + 1, 12, 31), percent: null }])
  const [note, setNote] = useState(before)
  const [error, setError] = useState('')
  const save = api.practice.saveQuota.useMutation({ success: 'Kontingent gespeichert.', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  const change = (n: number, next: Partial<(typeof list)[number]>) => (setList(list.map((m, i) => (i === n ? { ...m, ...next } : m))), setError(''))
  const submit = () => {
    const filled = list.filter((m) => m.date || m.percent)
    if (filled.some((m) => !m.date || !m.percent)) return setError('Bitte zu jedem Stichtag den Anteil eintragen.')
    save.mutate({ taxYear, milestones: filled as Milestone[], note: note.trim() || null })
  }
  return (
    <Dialog open onClose={onClose} title={`Kontingent für ${taxYear}`} hint="Stichtage und Anteile, die Ihre Finanzverwaltung mit der Kanzlei vereinbart hat (§ 149 Abs. 6 AO)." footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="quota" look="primary" busy={save.isPending}>Speichern</Button></>}>
      <Form id="quota" className="grid gap-3.5" onSubmit={submit}>
        {error && <Callout tone="bad">{error}</Callout>}
        {list.map((m, n) => (
          <div key={n} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-3 items-end">
            <Field label="Stichtag"><DateInput value={m.date} onChange={(date) => change(n, { date })} /></Field>
            <Field label="Anteil in Prozent"><NumberInput value={m.percent} onChange={(percent) => change(n, { percent })} placeholder="40" /></Field>
            <Button look="quiet" icon={Trash2} aria-label="Stichtag entfernen" onClick={() => setList(list.filter((_, i) => i !== n))} />
          </div>
        ))}
        <div><Button size="sm" icon={Plus} onClick={() => setList([...list, { date: null, percent: null }])}>Stichtag</Button></div>
        <Field label="Notiz"><TextInput value={note} onChange={setNote} placeholder="Bestätigung vom 12.05., Aktenzeichen" /></Field>
      </Form>
    </Dialog>
  )
}

function DemandDialog({ taxYear, onClose }: { taxYear: number; onClose: () => void }) {
  const [form, setForm] = useState({ clientId: null as number | null, notice: today() as string | null, delivery: 'post' as Delivery, due: null as string | null, reason: 'late' as DemandReason, note: '' })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const preview = api.practice.demandPreview.use(form.clientId && form.notice ? { clientId: form.clientId, taxYear, notice: form.notice, delivery: form.delivery } : false)
  const save = api.practice.saveDemand.useMutation({ success: (o) => `${o.moved === 1 ? 'Eine Frist' : `${o.moved} Fristen`} auf den ${formatDate(o.due)} gelegt.`, onSuccess: onClose, onError: (e) => (setError(e), true) })
  const submit = () => (!form.clientId ? setError({ field: 'clientId', message: 'Bitte einen Mandanten wählen.' }) : !form.notice ? setError({ field: 'notice', message: 'Bitte das Datum des Schreibens eintragen.' }) : save.mutate({ ...form, taxYear, clientId: form.clientId, notice: form.notice, due: form.due ?? undefined, note: form.note || null }))
  const wrong = (field: string) => error?.field === field && error.message
  return (
    <Dialog open onClose={onClose} title={`Vorabanforderung für ${taxYear}`} hint="Das Finanzamt will die Erklärungen früher haben. Die Anordnung gilt für alle Erklärungen des Mandanten für dieses Jahr." footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="demand" look="primary" busy={save.isPending}>Eintragen</Button></>}>
      <Form id="demand" className="grid gap-3.5" onSubmit={submit}>
        {error && !['clientId', 'notice', 'reason'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        <Field label="Mandant" error={wrong('clientId')}><ClientInput value={form.clientId} onChange={(clientId) => set({ clientId })} /></Field>
        <Fields>
          <Field label="Datum des Schreibens" error={wrong('notice')}><DateInput value={form.notice} onChange={(notice) => set({ notice, due: null })} /></Field>
          <Field label="Bekannt gegeben durch"><Select value={form.delivery} onChange={(delivery) => set({ delivery, due: null })} options={Object.entries(deliveries).map(([value, label]) => ({ value: value as Delivery, label }))} /></Field>
          <Field label="Grund im Schreiben" error={wrong('reason')} className="sm:col-span-2"><Select value={form.reason} onChange={(reason) => set({ reason })} options={Object.entries(demandReasons).map(([value, label]) => ({ value: value as DemandReason, label }))} /></Field>
          <Field label="Frist im Schreiben" hint="Nur, wenn sie von der berechneten abweicht."><DateInput value={form.due} onChange={(due) => set({ due })} /></Field>
          <Field label="Notiz"><TextInput value={form.note} onChange={(note) => set({ note })} /></Field>
        </Fields>
        {preview.data && <Callout tone={preview.data.returns ? 'accent' : 'warn'} title={`Abzugeben bis ${formatDate(form.due ?? preview.data.due)}`}>Zugang am {formatDate(preview.data.served)}, dann vier Monate (§ 149 Abs. 4 AO). {preview.data.returns === 0 ? 'Für dieses Jahr steht noch keine offene Erklärung im Fristenbuch.' : preview.data.returns === 1 ? 'Eine Erklärung rückt vor.' : `${preview.data.returns} Erklärungen rücken vor.`}</Callout>}
      </Form>
    </Dialog>
  )
}

function DropDialog({ demand, onClose }: { demand: Board['demands'][number]; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const drop = api.practice.removeDemand.useMutation({ success: 'Die üblichen Fristen gelten wieder.', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open size="sm" onClose={onClose} title="Anforderung aufheben" hint={demand.clientName} footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="drop" look="primary" busy={drop.isPending}>Aufheben</Button></>}>
      <Form id="drop" onSubmit={() => (reason.trim().length < 3 ? setError('Bitte einen Grund nennen.') : drop.mutate({ id: demand.id, reason }))}><Field label="Grund" error={error}><TextInput autoFocus value={reason} onChange={(v) => (setReason(v), setError(''))} placeholder="Anordnung am 12.03. aufgehoben" /></Field></Form>
    </Dialog>
  )
}

function ExtendDialog({ ids, due, limit, onClose }: { ids: number[]; due: string; limit: string; onClose: () => void }) {
  const [until, setUntil] = useState<string | null>(addMonths(due, 1))
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const save = api.practice.extendReturns.useMutation({ success: (o) => (o.letters.length === 1 ? 'Der Antrag liegt als Entwurf im Postausgang.' : `${o.letters.length} Anträge liegen als Entwurf im Postausgang.`), onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open onClose={onClose} title={ids.length === 1 ? 'Verlängerung beantragen' : `Verlängerung für ${ids.length} Erklärungen`} hint="Je Mandant entsteht ein Schreiben." footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="extend" look="primary" busy={save.isPending}>Schreiben erstellen</Button></>}>
      <Form id="extend" className="grid gap-3.5" onSubmit={() => (until ? save.mutate({ ids, until, reason }) : setError('Bitte den neuen Termin eintragen.'))}>
        {error && <Callout tone="bad">{error}</Callout>}
        <Field label="Neuer Termin"><DateInput autoFocus value={until} onChange={(d) => (setUntil(d), setError(''))} /></Field>
        {until && until > limit && <Callout tone="warn" title="Nur ohne Verschulden">Über die gesetzliche Frist hinaus verlängert das Finanzamt nur, wenn weder den Mandanten noch die Kanzlei ein Verschulden trifft (§ 109 Abs. 2 AO). Arbeitsüberlastung reicht nicht.</Callout>}
        <Field label="Begründung für das Finanzamt"><TextArea rows={3} value={reason} onChange={(v) => (setReason(v), setError(''))} placeholder="Der Mandant liegt seit Januar im Krankenhaus, eine Vertretung gibt es nicht." /></Field>
      </Form>
    </Dialog>
  )
}

function AnswerDialog({ ids, until: asked, onClose }: { ids: number[]; until: string | null; onClose: () => void }) {
  const [until, setUntil] = useState(asked)
  const answer = api.practice.answerExtensions.useMutation({ success: (_, i) => (i.granted ? 'Fristen verlängert.' : 'Ablehnung eingetragen.'), onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Antwort des Finanzamts" footer={<><Button busy={answer.isPending} onClick={() => answer.mutate({ ids, granted: false })}>Abgelehnt</Button><Button look="primary" busy={answer.isPending} onClick={() => answer.mutate({ ids, granted: true, until: until ?? undefined })}>Bewilligt</Button></>}>
      <Field label="Bewilligt bis"><DateInput value={until} onChange={setUntil} /></Field>
    </Dialog>
  )
}
