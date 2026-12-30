import { useState } from 'react'
import { ArrowUpRight, Pencil, Plus, Receipt, Trash2 } from 'lucide-react'
import { useLocation } from 'wouter'
import { addMonths, endOfMonth, formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { activities, computeLine } from '~/core/practice/fee.ts'
import { formatMinutes, parseMinutes } from '~/core/practice/schedule.ts'
import { type Billing, billingKinds, type EngagementKind, engagementKinds, type EngagementState, engagementStates, monthlyKinds } from '~/server/modules/practice/kinds.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, confirm, DateInput, Dialog, Facts, Field, Fields, Form, Money, MoneyInput, NumberInput, Select, Sheet, Spinner, Switch, Table, TextArea, TextInput } from '../../kit/index.ts'
import { Budget, StateBadge } from './Engagements.tsx'
import { type EditedService, plain, ServicesEditor } from './OrderTypes.tsx'
import { ClientInput, Due, Heading, StaffSelect } from './parts.tsx'
import { TaskForm } from './TaskSheet.tsx'

type Detail = Out<'practice', 'engagement'>

export function EngagementSheet({ id, onClose, onOpen }: { id: number; onClose: () => void; onOpen: (id: number) => void }) {
  const mayWrite = useCan('kanzlei:write')
  const [, navigate] = useLocation()
  const { data, error } = api.practice.engagement.use({ id }, { keepPrevious: false })
  const tasks = api.practice.tasks.use({ engagementId: id })
  const [dialog, setDialog] = useState<'edit' | 'task' | 'part' | null>(null)
  const move = api.practice.moveEngagements.useMutation()
  const remove = api.practice.removeEngagement.useMutation({ success: 'Auftrag gelöscht.', onSuccess: onClose })
  const bill = api.practice.createInvoice.useMutation({ success: 'Entwurf angelegt.', onSuccess: (o) => navigate(`/honorare?id=${o.id}`) })
  if (!data) return <Sheet open onClose={onClose} title="Auftrag">{error ? error.message : <Spinner />}</Sheet>
  const { row: e } = data
  return (
    <>
      <Sheet open onClose={onClose} title={e.title} hint={[`${e.clientNumber} ${e.clientName}`, e.typeName].filter(Boolean).join(', ')}
        footer={mayWrite && <><Button look="quiet" icon={Trash2} aria-label="Auftrag löschen" onClick={async () => (await confirm({ title: 'Auftrag löschen?', text: `${e.title}, ${e.clientName}`, action: 'Löschen', danger: true })) && remove.mutate({ id })} /><Button icon={Pencil} onClick={() => setDialog('edit')}>Bearbeiten</Button>{e.billing !== 'none' && <Button look="primary" icon={Receipt} busy={bill.isPending} onClick={() => bill.mutate({ clientId: e.clientId, engagementIds: [id], until: today().slice(0, 7) })}>Abrechnen</Button>}</>}>
        <div className="grid gap-4">
          <Field label="Stand"><Select disabled={!mayWrite} value={e.status} onChange={(status) => move.mutate({ ids: [id], status })} options={Object.entries(engagementStates).map(([value, label]) => ({ value: value as EngagementState, label }))} /></Field>
          {Boolean(e.renews) && <div><Badge tone="accent">Jedes Jahr von selbst</Badge></div>}
          <Facts items={[['Teil von', e.parentId && <button key="p" type="button" className="text-accent" onClick={() => onOpen(e.parentId!)}>{e.parentTitle}</button>], ['Zuständig', e.userName ?? 'niemand'], ['Auftrag vom', e.ordered && formatDate(e.ordered)], ['Bearbeiten ab', formatDate(e.start)], ['Fertig bis', <Due key="d" date={e.due} done={e.status === 'done'} />], ['Stunden', <Budget key="b" minutes={e.minutes} budget={e.budgetMinutes} />], ['Abrechnung', billingKinds[e.billing]], ['Pauschale', e.fee && `${formatEuro(e.fee)}${e.billing === 'monthly' ? ' im Monat' : ''}`], ['Stundensatz', e.hourlyRate && formatEuro(e.hourlyRate)], ['Bisher berechnet', formatEuro(e.billed)]]} />
          {e.note && <p className="whitespace-pre-wrap text-muted">{e.note}</p>}
          <div className="flex gap-2"><Button size="sm" icon={ArrowUpRight} href={`~/m/${e.clientId}`}>Zum Mandanten</Button><Button size="sm" icon={ArrowUpRight} href={`~/m/${e.clientId}/dokumente?auftrag=${e.id}`}>Dokumente dazu</Button></div>
        </div>
        {e.billing === 'stbvv' && data.services.length > 0 && (
          <><Heading>Gebühren</Heading>
            <Table rows={data.services.map((s, n) => ({ ...s, n, line: computeLine({ kind: 'stbvv', service: s.service, text: '', value: s.value ?? s.auto, rate: s.rate, hectares: s.hectares ?? s.autoHectares, quantity: s.quantity, ordered: data.ordered, period: data.month }) }))} rowKey={(s) => s.n}
              columns={[{ key: 'service', label: 'Leistung', render: (s) => <div className="py-1">{activities.find((a) => a.id === s.service)?.label}<div className="text-sm text-muted">{s.line.law} · {s.line.detail}</div></div> }, { key: 'amount', label: 'Betrag', type: 'money', value: (s) => s.line.amount, total: true }]} />
            {data.services.some((s) => s.value === null && s.auto !== null) && <p className="text-sm text-faint mt-1.5">Werte aus Büchern und Steuererklärungen {data.valueYear}, wo keiner eingetragen ist.</p>}</>
        )}
        {!e.parentId && (data.children.length > 0 || (mayWrite && e.status !== 'done' && !monthlyKinds.includes(e.kind))) && (
          <><Heading actions={mayWrite && <Button size="sm" look="quiet" icon={Plus} onClick={() => setDialog('part')}>Unterauftrag</Button>}>Unteraufträge</Heading>
            {data.children.length === 0 ? <p className="text-muted">Größere Aufträge lassen sich aufteilen, jeder Teil mit eigenem Termin, eigenen Stunden und eigener Abrechnung.</p> : (
              <>
                <ul>{data.children.map((c) => <li key={c.id} className="flex items-center justify-between gap-3 py-1.5 border-b border-line last:border-0"><button type="button" className="min-w-0 text-left hover:text-accent" onClick={() => onOpen(c.id)}><span className="block truncate">{c.title}</span><span className="block text-sm text-muted">{[c.userName, formatMinutes(c.minutes) + (c.budgetMinutes ? ` von ${Math.round(c.budgetMinutes / 60)} Stunden` : ' Stunden')].filter(Boolean).join(', ')}</span></button><StateBadge state={c.status} /></li>)}</ul>
                <p className="text-sm text-muted mt-2">Mit allen Teilen {formatMinutes(e.minutes + data.children.reduce((n, c) => n + c.minutes, 0))} von {Math.round((e.budgetMinutes + data.children.reduce((n, c) => n + c.budgetMinutes, 0)) / 60)} Stunden, {formatEuro(e.billed + data.children.reduce((n, c) => n + c.billed, 0))} berechnet.</p>
              </>
            )}</>
        )}
        <Heading actions={mayWrite && <Button size="sm" look="quiet" icon={Plus} onClick={() => setDialog('task')}>Aufgabe</Button>}>Aufgaben</Heading>
        {tasks.data?.length ? <ul>{tasks.data.map((t) => <li key={t.id} className="flex justify-between gap-3 py-1.5 border-b border-line last:border-0"><button type="button" className="truncate text-left hover:text-accent" onClick={() => navigate(`/aufgaben?id=${t.id}`)}>{t.title}</button><Due date={t.due} /></li>)}</ul> : <p className="text-muted">Keine offenen Aufgaben.</p>}
        {data.people.length > 0 && <><Heading>Zeiten</Heading><Facts items={data.people.map((p) => [p.name, `${formatMinutes(p.minutes)} Stunden`])} /></>}
        {data.invoices.length > 0 && <><Heading>Rechnungen</Heading><ul>{data.invoices.map((i) => <li key={i.id} className="flex justify-between gap-3 py-1.5 border-b border-line last:border-0"><button type="button" className="hover:text-accent" onClick={() => navigate(`/honorare?id=${i.id}`)}>{i.number ?? 'Entwurf'}<span className="text-muted ml-2">{formatDate(i.date)}</span></button><Money cents={i.amount} signed /></li>)}</ul></>}
      </Sheet>
      {dialog === 'edit' && <EngagementForm detail={data} year={e.year} onClose={() => setDialog(null)} onSaved={() => setDialog(null)} />}
      {dialog === 'part' && <EngagementForm parent={e} year={e.year} clientId={e.clientId} onClose={() => setDialog(null)} onSaved={() => setDialog(null)} />}
      {dialog === 'task' && <TaskForm clientId={e.clientId} engagementId={id} onClose={() => setDialog(null)} onSaved={() => setDialog(null)} />}
    </>
  )
}

export function EngagementForm({ detail, year, clientId = null, parent, onClose, onSaved }: { detail?: Detail; year: number; clientId?: number | null; /** Makes a part of this order. */ parent?: Detail['row']; onClose: () => void; onSaved: (id: number) => void }) {
  const e = detail?.row
  const types = api.practice.orderTypes.use().data?.filter((t) => !t.archived || t.id === e?.orderTypeId) ?? []
  const [form, setForm] = useState({
    clientId: e?.clientId ?? clientId, year: e?.year ?? year, kind: (e?.kind ?? parent?.kind ?? 'bookkeeping') as EngagementKind, title: e?.title ?? '', status: e?.status ?? 'planned', userId: e?.userId ?? parent?.userId ?? null, ordered: e?.ordered ?? null, start: e?.start ?? null, due: e?.due ?? null,
    budgetMinutes: e?.budgetMinutes ?? 0, billing: (e?.billing ?? parent?.billing ?? 'stbvv') as Billing, fee: e?.fee ?? null, hourlyRate: e?.hourlyRate ?? parent?.hourlyRate ?? null, note: e?.note ?? '',
    parentId: e?.parentId ?? parent?.id ?? null, orderTypeId: e?.orderTypeId ?? null, renews: Boolean(e?.renews),
  })
  const [services, setServices] = useState<EditedService[]>(detail?.services ?? [])
  const [budget, setBudget] = useState(e?.budgetMinutes ? formatMinutes(e.budgetMinutes) : '')
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveEngagement.useMutation({ success: e ? 'Auftrag geändert.' : 'Auftrag angelegt.', onSuccess: (o) => onSaved(o.id), onError: (x) => (setError(x), true) })
  const pick = (value: string) => {
    const t = types.find((x) => `type:${x.id}` === value)
    if (!t) return set({ kind: value as EngagementKind, orderTypeId: null, billing: value === 'advice' ? 'hours' : form.billing })
    set({ kind: t.kind, orderTypeId: t.id, title: `${t.name} ${form.year}`, billing: t.billing, fee: t.fee, hourlyRate: t.hourlyRate, renews: t.renews, start: t.dueMonths ? `${form.year + 1}-01-01` : `${form.year}-01-01`, due: endOfMonth(addMonths(`${form.year}-12-01`, t.dueMonths)) })
    setServices(t.services)
    setBudget(t.budgetMinutes ? formatMinutes(t.budgetMinutes) : '')
  }
  const minutes = budget.trim() === '' ? 0 : /^\d+([.,]\d+)?$/.test(budget.trim()) ? Math.round(Number(budget.replace(',', '.')) * 60) : (parseMinutes(budget) ?? (/^\d+:\d\d$/.test(budget.trim()) ? Number(budget.split(':')[0]) * 60 + Number(budget.split(':')[1]) : null))
  const submit = () => {
    if (!form.clientId) return setError({ field: 'clientId', message: 'Bitte einen Mandanten wählen.' })
    if (minutes === null) return setError({ field: 'budgetMinutes', message: 'Bitte Stunden eingeben, z. B. 40 oder 1:30.' })
    save.mutate({ ...form, id: e?.id, clientId: form.clientId, title: form.title.trim() || `${engagementKinds[form.kind]} ${form.year}`, budgetMinutes: minutes, start: form.start ?? undefined, due: form.due ?? undefined, note: form.note || null, services: plain(services) })
  }
  const wrong = (field: string) => error?.field === field && error.message
  return (
    <Dialog open size="lg" onClose={onClose} title={e ? 'Auftrag bearbeiten' : parent ? 'Neuer Unterauftrag' : 'Neuer Auftrag'} hint={parent && `Teil von ${parent.title}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="engagement" look="primary" busy={save.isPending}>{e ? 'Speichern' : 'Anlegen'}</Button></>}>
      <Form id="engagement" onSubmit={submit} className="grid gap-4">
        {error && !['clientId', 'title', 'fee', 'due', 'budgetMinutes'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        <Fields columns={3}>
          <Field label="Mandant" error={wrong('clientId')}><ClientInput disabled={Boolean(form.parentId)} value={form.clientId} onChange={(id) => set({ clientId: id })} /></Field>
          <Field label="Leistung"><Select value={form.orderTypeId ? `type:${form.orderTypeId}` : form.kind} onChange={pick} options={[...Object.entries(engagementKinds).map(([value, label]) => ({ value, label })), ...types.map((t) => ({ value: `type:${t.id}`, label: t.name }))]} /></Field>
          <Field label="Jahr"><NumberInput digits={0} value={form.year} onChange={(y) => set({ year: y ?? year })} /></Field>
          <Field label="Bezeichnung" error={wrong('title')}><TextInput value={form.title} onChange={(title) => set({ title })} placeholder={`${engagementKinds[form.kind]} ${form.year}`} /></Field>
          <Field label="Zuständig"><StaffSelect value={form.userId} onChange={(userId) => set({ userId })} /></Field>
          <Field label="Geplante Stunden" error={wrong('budgetMinutes')}><TextInput value={budget} onChange={(v) => (setBudget(v), setError(null))} inputMode="decimal" placeholder="40" /></Field>
          <Field label="Bearbeiten ab"><DateInput value={form.start} onChange={(start) => set({ start })} /></Field>
          <Field label="Fertig bis" error={wrong('due')}><DateInput value={form.due} onChange={(due) => set({ due })} /></Field>
          <Field label="Abrechnung"><Select value={form.billing} onChange={(billing) => set({ billing })} options={Object.entries(billingKinds).map(([value, label]) => ({ value: value as Billing, label }))} /></Field>
          {form.billing === 'stbvv' && <Field label="Auftrag vom" hint="Bestimmt die Fassung der StBVV (§ 41). Leer: Beginn"><DateInput value={form.ordered} onChange={(ordered) => set({ ordered })} /></Field>}
          {(form.billing === 'flat' || form.billing === 'monthly') && <Field label={form.billing === 'flat' ? 'Pauschale netto' : 'Pauschale netto im Monat'} error={wrong('fee')}><MoneyInput value={form.fee} onChange={(fee) => set({ fee })} /></Field>}
          {form.billing === 'hours' && <Field label="Stundensatz netto" hint="Leer: Satz der Person"><MoneyInput value={form.hourlyRate} onChange={(hourlyRate) => set({ hourlyRate })} /></Field>}
        </Fields>
        {form.billing === 'stbvv' && (
          <div>
            <div className="text-sm font-medium text-muted mb-1">Gebühren nach StBVV</div>
            {services.length === 0 && <p className="text-muted">Ohne Eintrag gelten die üblichen Gebühren für {engagementKinds[form.kind]} mit der Mittelgebühr.</p>}
            <ServicesEditor services={services} onChange={setServices} />
          </div>
        )}
        <Field label="Notiz"><TextArea rows={2} value={form.note} onChange={(note) => set({ note })} /></Field>
        <Switch checked={form.renews} onChange={(renews) => set({ renews })} label="Jedes Jahr von selbst" hint="Der Auftrag des nächsten Jahres entsteht ohne Zutun, mit denselben Gebühren." />
      </Form>
    </Dialog>
  )
}
