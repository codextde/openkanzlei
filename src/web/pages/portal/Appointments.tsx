import { useState } from 'react'
import { CalendarDays, CalendarPlus, Video } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useClient, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, cx, Dialog, Empty, Field, Page, Select, Spinner, Switch, Table, TextArea, toast } from '../../kit/index.ts'

type Data = Out<'portal', 'appointments'>
type Slot = Data['free'][number]
export type Meeting = Data['coming'][number]

export const dayName = (at: string) => new Date(`${at.slice(0, 10)}T12:00:00Z`).toLocaleDateString('de-DE', { weekday: 'long', timeZone: 'UTC' })
export const timeOf = (at: string) => at.slice(11, 16)
const told = (mail: 'sent' | 'off' | 'failed', done: string) => toast(mail === 'sent' ? `${done}. Die Bestätigung ist unterwegs.` : mail === 'failed' ? `${done}. Die E-Mail ging nicht raus, bitte tragen Sie den Termin selbst in den Kalender ein.` : `${done}.`, mail === 'failed' ? 'bad' : 'plain')

/** Where it takes place; a link to a video call opens in a new window. */
export const Where = ({ place, video }: { place: string | null; video: string | null }) => (
  <>
    {place && <span>{place}</span>}
    {video && (/^https:\/\//.test(video) ? <a href={video} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-accent hover:underline"><Video size={15} />Videogespräch öffnen</a> : <span>Video: {video}</span>)}
  </>
)

/** Appointments with the firm: times on offer, what is agreed, and how to change it. The same page for both sides. */
export default function Appointments() {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const { data } = api.portal.appointments.use({ clientId: client.id }, { refetchInterval: 60_000 })
  const [params, setParams] = useSearchParams()
  const [chosen, setChosen] = useState<Slot | null>(null)
  const [stop, setStop] = useState<Meeting | null>(null)
  const move = api.portal.moveAppointment.useMutation({ onSuccess: (r) => (told(r.mail, 'Termin verschoben'), setParams({}, { replace: true })) })
  if (!data) return <Spinner />
  const moving = data.coming.find((a) => a.id === Number(params.get('verschieben')))
  const shift = async (from: Meeting, to: Slot) =>
    (await confirm({ title: 'Termin verschieben?', text: `Neu: ${dayName(to.at)}, ${formatDate(to.at.slice(0, 10))}, ${timeOf(to.at)} Uhr mit ${to.advisor}.`, action: 'Verschieben' })) && move.mutate({ clientId: client.id, id: from.id, slotId: to.id })
  const free = moving ? data.free.filter((s) => s.userId === moving.userId) : data.free
  return (
    <Page title="Termine" hint={staff ? 'Vereinbarte Termine mit diesem Mandanten' : 'Gespräche mit Ihrer Kanzlei buchen, verschieben und absagen'} actions={staff && <Button icon={CalendarPlus} href="~/termine">Zeiten anbieten</Button>}>
      {data.coming.length > 0 && (
        <Card title="Vereinbart" flush>
          <ul className="divide-y divide-line">
            {data.coming.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
                <span className="min-w-36"><span className="block font-semibold">{timeOf(a.at)} Uhr</span><span className="block text-muted">{dayName(a.at)}, {formatDate(a.at.slice(0, 10))}</span></span>
                <span className="min-w-0 flex-1 basis-56"><span className="block">{a.subject}</span><span className="flex flex-wrap gap-x-3 text-sm text-muted"><span>{staff ? `${a.advisor} mit ${a.guest ?? client.name}` : `mit ${a.advisor}`}, {a.minutes} Minuten</span><Where place={a.place} video={a.video} /></span></span>
                <span className="flex flex-wrap gap-2">
                  <Button size="sm" href={`/api/portal/${client.id}/appointments/${a.id}`}>Für den Kalender</Button>
                  <Button size="sm" onClick={() => setParams({ verschieben: String(a.id) }, { replace: true })}>Verschieben</Button>
                  <Button size="sm" onClick={() => setStop(a)}>Absagen</Button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {moving && <Callout title="Neue Zeit wählen" actions={<Button size="sm" onClick={() => setParams({}, { replace: true })}>Doch nicht</Button>}>Der Termin am {formatDate(moving.at.slice(0, 10))} um {timeOf(moving.at)} Uhr mit {moving.advisor} gilt, bis Sie eine andere Zeit gewählt haben.</Callout>}
      <Card title={moving ? `Freie Zeiten bei ${moving.advisor}` : 'Freie Zeiten'}>
        {free.length === 0 ? <Empty icon={CalendarDays} title="Zurzeit sind keine Zeiten frei" action={!staff && <Button href="/nachrichten">Nachricht schreiben</Button>}>{staff ? 'Bieten Sie Zeiten an, dann bucht der Mandant sie hier selbst.' : 'Schreiben Sie uns, wann es Ihnen passt.'}</Empty>
          : <Times slots={free} onPick={(s) => (moving ? void shift(moving, s) : setChosen(s))} />}
      </Card>
      {data.past.length > 0 && (
        <Card title="Vergangen und abgesagt" flush>
          <Table rows={data.past} rowKey={(a) => a.id} columns={[
            { key: 'at', label: 'Wann', width: 170, render: (a) => `${formatDate(a.at.slice(0, 10))}, ${timeOf(a.at)} Uhr` },
            { key: 'subject', label: 'Thema' },
            { key: 'advisor', label: 'Mit', width: 170, wide: true },
            { key: 'status', label: '', width: 110, render: (a) => a.status === 'cancelled' && <Badge>abgesagt</Badge> },
          ]} />
        </Card>
      )}
      {chosen && <Book slot={chosen} guests={data.guests} mail={data.mail} onClose={() => setChosen(null)} />}
      {stop && <Cancel meeting={stop} onClose={() => setStop(null)} />}
    </Page>
  )
}

/** Days with their times. Names stand there only when there is a choice between people. */
function Times({ slots, onPick }: { slots: Slot[]; onPick: (slot: Slot) => void }) {
  const [more, setMore] = useState(false)
  const [who, setWho] = useState(0)
  const people = [...new Map(slots.map((s) => [s.userId, s.advisor]))]
  const days = [...Map.groupBy(slots.filter((s) => !who || s.userId === who), (s) => s.at.slice(0, 10))]
  return (
    <div className="grid grid-cols-1 gap-4">
      {people.length > 1 && <div className="max-w-72"><Select aria-label="Bei wem" value={who} onChange={setWho} options={[{ value: 0, label: 'Bei allen' }, ...people.map(([value, label]) => ({ value, label }))]} /></div>}
      {(more ? days : days.slice(0, 5)).map(([day, list]) => (
        <section key={day}>
          <h3 className="mb-1.5 font-medium">{dayName(day)}, {formatDate(day)}</h3>
          <div className="flex flex-wrap gap-2">
            {list.map((s) => (
              <button key={s.id} type="button" onClick={() => onPick(s)} className={cx('min-h-9 pointer-coarse:min-h-11 rounded-md border border-line-strong bg-surface px-3 text-left hover:border-accent hover:bg-accent-soft', people.length > 1 && !who && 'py-1')}>
                <span className="font-medium">{timeOf(s.at)}</span>{people.length > 1 && !who && <span className="block text-sm text-muted">{s.advisor}</span>}
              </button>
            ))}
          </div>
        </section>
      ))}
      {!more && days.length > 5 && <div><Button size="sm" onClick={() => setMore(true)}>Weitere {days.length - 5} Tage</Button></div>}
    </div>
  )
}

function Book({ slot, guests, mail, onClose }: { slot: Slot; guests: Data['guests']; mail: boolean; onClose: () => void }) {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const [subject, setSubject] = useState('')
  const [guest, setGuest] = useState(guests[0]?.id ?? 0)
  const book = api.portal.bookAppointment.useMutation({ onSuccess: (r) => (told(r.mail, 'Termin gebucht'), onClose()) })
  return (
    <Dialog open size="sm" title="Termin buchen" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={book.isPending} disabled={subject.trim().length < 3} onClick={() => book.mutate({ clientId: client.id, slotId: slot.id, subject, guestId: staff && guest ? guest : null })}>Verbindlich buchen</Button></>}>
      <div className="grid gap-4">
        <p><span className="block font-semibold">{dayName(slot.at)}, {formatDate(slot.at.slice(0, 10))}, {timeOf(slot.at)} Uhr</span><span className="flex flex-wrap gap-x-3 text-muted"><span>{slot.advisor}, {slot.minutes} Minuten</span>{slot.place && <span>{slot.place}</span>}{slot.video && <span>Videogespräch</span>}</span></p>
        <Field label="Worum geht es?" hint="Das sieht nur Ihre Kanzlei. In E-Mail und Kalender steht es nicht."><TextArea autoFocus rows={3} value={subject} onChange={setSubject} /></Field>
        {staff && <Field label="Wer kommt?"><Select value={guest} onChange={setGuest} options={[...guests.map((g) => ({ value: g.id, label: g.name })), { value: 0, label: `${client.contact ?? client.name}, ohne Zugang` }]} /></Field>}
        <p className="text-sm text-muted">{mail ? 'Die Bestätigung kommt per E-Mail mit einem Eintrag für den Kalender.' : 'Der Termin steht danach hier; den Eintrag für den Kalender laden Sie hier herunter. E-Mails verschickt die Kanzlei zurzeit nicht.'}</p>
      </div>
    </Dialog>
  )
}

export function Cancel({ meeting, clientId, onClose }: { meeting: Meeting; clientId?: number; onClose: () => void }) {
  const staff = useMe().kind === 'staff'
  const [reason, setReason] = useState('')
  const [again, setAgain] = useState(false)
  const cancel = api.portal.cancelAppointment.useMutation({ onSuccess: (r) => (told(r.mail, 'Termin abgesagt'), onClose()) })
  return (
    <Dialog open size="sm" title="Termin absagen" onClose={onClose} footer={<><Button onClick={onClose}>Behalten</Button><Button look="danger" busy={cancel.isPending} onClick={() => cancel.mutate({ clientId: clientId ?? meeting.clientId, id: meeting.id, reason, offerAgain: again })}>Termin absagen</Button></>}>
      <div className="grid gap-4">
        <p>{dayName(meeting.at)}, {formatDate(meeting.at.slice(0, 10))}, {timeOf(meeting.at)} Uhr mit {staff ? (meeting.guest ?? meeting.clientName) : meeting.advisor}</p>
        <Field label="Grund (freiwillig)" hint="Steht in der E-Mail an die andere Seite."><TextArea rows={2} value={reason} onChange={setReason} /></Field>
        {staff && <Switch checked={again} onChange={setAgain} label="Die Zeit wieder anbieten" />}
      </div>
    </Dialog>
  )
}
