import { useState } from 'react'
import { CalendarDays, CalendarPlus, Trash2 } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Combobox, confirm, DateInput, Dialog, Empty, Field, Fields, NumberInput, Page, Select, Table, Tabs, TextInput } from '../../kit/index.ts'
import { Cancel, dayName, type Meeting, timeOf } from './Appointments.tsx'

/** The firm's side: times on offer and what clients have booked, over all clients. */
export default function Offers() {
  const me = useMe()
  const { data } = api.portal.offers.use({}, { refetchInterval: 60_000 })
  const [query, setQuery] = useSearchParams()
  const tab = query.get('ansicht') === 'zeiten' ? 'slots' : 'booked'
  const setTab = (t: 'booked' | 'slots') => setQuery(t === 'slots' ? { ansicht: 'zeiten' } : {}, { replace: true })
  const [who, setWho] = useState(0)
  const [adding, setAdding] = useState(false)
  const [stop, setStop] = useState<Meeting | null>(null)
  const [picked, setPicked] = useState<Set<string | number>>(new Set())
  const withdraw = api.portal.withdrawTimes.useMutation({ success: (r) => (r.gone === 1 ? 'Eine Zeit zurückgenommen' : `${r.gone} Zeiten zurückgenommen`), onSuccess: () => setPicked(new Set()) })
  const people = [...new Map([...(data?.slots ?? []), ...(data?.booked ?? [])].map((s) => [s.userId, s.advisor]))]
  const mine = <T extends { userId: number }>(list: T[] | undefined) => list?.filter((s) => !who || s.userId === who)
  const add = <Button look="primary" icon={CalendarPlus} onClick={() => setAdding(true)}>Zeiten anbieten</Button>
  const clock = (s: { at: string }) => <span className="block py-1.5"><span className="block font-medium">{timeOf(s.at)} Uhr</span><span className="block text-sm text-muted">{dayName(s.at)}, {formatDate(s.at.slice(0, 10))}</span></span>
  return (
    <Page title="Termine" hint="Zeiten anbieten, Mandanten buchen selbst" actions={add}>
      <Tabs value={tab} onChange={setTab} items={[{ value: 'booked', label: 'Vereinbart', count: data?.booked.length }, { value: 'slots', label: 'Angebotene Zeiten', count: data?.slots.length }]} />
      {data && !data.mail && <Callout tone="warn" title="Ohne Postausgang keine Bestätigung per E-Mail">Buchen, verschieben und absagen geht. Ihre Mandanten sehen den Termin im Portal und laden den Kalendereintrag dort herunter. {me.role === 'admin' ? 'Den Postausgang richten Sie unter „E-Mail“ ein.' : 'Den Postausgang richtet die Administration ein.'}</Callout>}
      {people.length > 1 && <div className="max-w-64"><Select aria-label="Person" value={who} onChange={setWho} options={[{ value: 0, label: 'Alle Personen' }, ...people.map(([value, label]) => ({ value, label }))]} /></div>}
      {tab === 'booked' ? (
        <Card flush>
          <Table rows={mine(data?.booked)} rowKey={(a) => a.id} empty={<Empty icon={CalendarDays} title="Noch kein Termin vereinbart" action={add}>Bieten Sie Zeiten an. Mandanten mit Zugang zum Portal buchen dort selbst, und beide Seiten bekommen eine Bestätigung.</Empty>} columns={[
            { key: 'at', label: 'Wann', width: 200, render: clock },
            { key: 'clientName', label: 'Mandant', render: (a) => <span className="block py-1.5"><span className="block">{a.clientName}</span><span className="block text-sm text-muted">{a.guest ?? 'ohne Zugang'}</span></span> },
            { key: 'subject', label: 'Thema', wide: true },
            { key: 'advisor', label: 'Bei', width: 160, wide: true },
            { key: 'id', label: '', width: 190, sortable: false, render: (a) => <span className="flex justify-end gap-2"><Button size="sm" href={`/m/${a.clientId}/termine?verschieben=${a.id}`}>Verschieben</Button><Button size="sm" onClick={() => setStop(a)}>Absagen</Button></span> },
          ]} />
        </Card>
      ) : (
        <Card flush actions={picked.size > 0 && <Button size="sm" icon={Trash2} busy={withdraw.isPending} onClick={async () => (await confirm({ title: picked.size === 1 ? 'Diese Zeit zurücknehmen?' : `${picked.size} Zeiten zurücknehmen?`, text: 'Mandanten können sie dann nicht mehr buchen.', action: 'Zurücknehmen' })) && withdraw.mutate({ ids: [...picked].map(Number) })}>Zurücknehmen</Button>} title={picked.size > 0 ? `${picked.size} gewählt` : undefined}>
          <Table rows={mine(data?.slots)} rowKey={(s) => s.id} selection={{ selected: picked, onChange: setPicked }} empty={<Empty icon={CalendarDays} title="Keine freien Zeiten" action={add}>Legen Sie fest, wann Sie Zeit für Gespräche haben, einmal oder jede Woche.</Empty>} columns={[
            { key: 'at', label: 'Wann', width: 200, render: clock },
            { key: 'minutes', label: 'Dauer', width: 90, render: (s) => `${s.minutes} Min.` },
            { key: 'advisor', label: 'Bei', width: 170 },
            { key: 'place', label: 'Wo', wide: true, value: (s) => [s.place, s.video && 'Video'].filter(Boolean).join(', ') },
            { key: 'clientName', label: 'Für', width: 200, wide: true, render: (s) => (s.clientName ? <Badge tone="accent">{s.clientName}</Badge> : <span className="text-muted">alle betreuten Mandanten</span>) },
          ]} />
        </Card>
      )}
      {adding && <Offer onClose={() => setAdding(false)} onDone={() => (setAdding(false), setTab('slots'))} />}
      {stop && <Cancel meeting={stop} clientId={stop.clientId} onClose={() => setStop(null)} />}
    </Page>
  )
}

function Offer({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const me = useMe()
  const staff = api.portal.advisors.use()
  const clients = api.clients.list.use()
  const [form, setForm] = useState({ userId: me.id, day: addDays(today(), 1) as string | null, from: '09:00', to: '12:00', minutes: 45, pause: 15 as number | null, weeks: 1, clientId: '', place: '', video: '' })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.portal.offerTimes.useMutation({ success: (r) => (r.added === 1 ? 'Eine Zeit angeboten' : `${r.added} Zeiten angeboten`), onSuccess: onDone, onError: (e) => (setError(e), true) })
  const wrong = (field: string) => error?.field === field && error.message
  const time = (key: 'from' | 'to') => <TextInput type="time" value={form[key]} onChange={(v) => set({ [key]: v ?? '' })} />
  return (
    <Dialog open title="Zeiten anbieten" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} disabled={!form.day || !form.from || !form.to} onClick={() => save.mutate({ ...form, day: form.day!, pause: form.pause ?? 0, clientId: form.clientId ? Number(form.clientId) : null })}>Anbieten</Button></>}>
      <div className="grid gap-4">
        {error && !['userId', 'day', 'from', 'to', 'clientId'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        <Fields>
          <Field label="Bei wem" error={wrong('userId')}><Select value={form.userId} onChange={(userId) => set({ userId })} options={(staff.data ?? [{ id: me.id, name: me.name }]).map((p) => ({ value: p.id, label: p.name }))} /></Field>
          <Field label="Tag" error={wrong('day')}><DateInput value={form.day} onChange={(day) => set({ day })} /></Field>
          <Field label="Von" error={wrong('from')}>{time('from')}</Field>
          <Field label="Bis" error={wrong('to')}>{time('to')}</Field>
          <Field label="Dauer"><Select value={form.minutes} onChange={(minutes) => set({ minutes })} options={[15, 20, 30, 45, 60, 90, 120].map((m) => ({ value: m, label: `${m} Minuten` }))} /></Field>
          <Field label="Pause dazwischen (Minuten)"><NumberInput digits={0} value={form.pause} onChange={(pause) => set({ pause })} /></Field>
          <Field label="Wiederholen"><Select value={form.weeks} onChange={(weeks) => set({ weeks })} options={[{ value: 1, label: 'nur an diesem Tag' }, { value: 4, label: 'vier Wochen lang' }, { value: 8, label: 'acht Wochen lang' }, { value: 13, label: 'ein Vierteljahr lang' }, { value: 26, label: 'ein halbes Jahr lang' }]} /></Field>
          <Field label="Nur für einen Mandanten (freiwillig)" error={wrong('clientId')}><Combobox value={form.clientId} onChange={(clientId) => set({ clientId: clientId ?? '' })} options={(clients.data ?? []).map((c) => ({ value: String(c.id), label: `${c.number} ${c.name}` }))} /></Field>
          <Field label="Ort (freiwillig)"><TextInput value={form.place} onChange={(place) => set({ place })} placeholder="Kanzlei, 2. Stock" /></Field>
          <Field label="Link zum Videogespräch (freiwillig)" hint="Aus dem Programm, das Sie dafür nutzen."><TextInput value={form.video} onChange={(video) => set({ video })} placeholder="https://" /></Field>
        </Fields>
        <p className="text-sm text-muted">Buchen können Mandanten, die diese Person betreut, spätestens zwei Stunden vorher.</p>
      </div>
    </Dialog>
  )
}
