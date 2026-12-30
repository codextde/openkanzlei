import { MailCheck, Send } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { type PublicReason, publicReasons, type ServiceWay, serviceWays } from '~/core/public/service.ts'
import { type ApiError, api, documentUrl, type Out, upload } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, Combobox, DateInput, DropZone, Empty, Field, Fields, Menu, Select, Table, TextInput, toast } from '../../kit/index.ts'
import { AddressFields, CashOnly, FormDialog, hasRole, noAddress, type TownScope } from './shared.tsx'

type Service = Out<'public', 'services'>[number]
const names = Object.fromEntries(Object.entries(serviceWays).map(([key, w]) => [key, w.name])) as Record<ServiceWay, string>
const state = (s: Service, day: string) => s.servedOn ? <Badge tone="good">Zugestellt {formatDate(s.servedOn)}</Badge> : s.failedOn ? <Badge tone="bad">Nicht angekommen</Badge> : s.deemedOn ? <Badge tone={s.deemedOn <= day ? 'warn' : 'accent'}>{s.deemedOn <= day ? 'Nachweis eintragen' : `Gilt ab ${formatDate(s.deemedOn)}`}</Badge> : <Badge tone="warn">Nachweis fehlt</Badge>

/** Documents that have to be served, the way they go and what proves that they arrived. */
export function Services(scope: TownScope) {
  const { clientId, day, info } = scope
  const { data } = api.public.services.use({ clientId })
  const [asked, setAsked] = useState<{ step: 'prove' | 'fail'; s: Service } | null>(null)
  const [sending, setSending] = useState(false)
  const may = useCan('bank:write') && hasRole(info, 'cash')
  const open = (id: number | null) => id && window.open(documentUrl(clientId, id), '_blank')
  return (
    <>
      <CashOnly info={info} />
      <Card title="Zustellungen" flush actions={may && <Button size="sm" look="primary" icon={Send} onClick={() => setSending(true)}>Dokument zustellen</Button>}>
        <Table<Service>
          rows={data} rowKey={(s) => s.id} height={520}
          columns={[
            { key: 'title', label: 'Dokument', render: (s) => <span className="block py-1">{s.title}<span className="block text-sm text-muted">{[s.receiver.name, names[s.way], s.failedOn && s.note].filter(Boolean).join(', ')}</span></span> },
            { key: 'sentOn', label: 'Auf dem Weg seit', type: 'date', wide: true }, { key: 'state', label: 'Stand', sortable: false, render: (s) => state(s, day) },
            { key: 'x', label: '', sortable: false, width: 60, render: (s) => <Menu trigger={(props) => <Button size="sm" look="quiet" aria-label={`Zustellung an ${s.receiver.name} bearbeiten`} {...props}>…</Button>} items={[
              { label: 'Dokument ansehen', onSelect: () => open(s.subjectId) }, s.documentId !== null && { label: s.way === 'public' ? 'Benachrichtigung zum Aushang' : s.way === 'registered' ? 'Vermerk zur Aufgabe' : 'Empfangsbekenntnis', onSelect: () => open(s.documentId) }, s.proofId !== null && { label: 'Nachweis ansehen', onSelect: () => open(s.proofId) },
              may && !s.servedOn && { label: 'Zustellung eintragen', onSelect: () => setAsked({ step: 'prove', s }) }, may && s.servedOn !== null && s.proofId === null && { label: 'Nachweis ablegen', onSelect: () => setAsked({ step: 'prove', s }) }, may && !s.servedOn && !s.failedOn && { label: 'Kam nicht an', onSelect: () => setAsked({ step: 'fail', s }) },
            ]} /> },
          ]}
          empty={<Empty icon={MailCheck} title="Noch nichts zugestellt">Ladungen, Pfändungen, Arreste und Anordnungen wirken erst, wenn sie nachweisbar zugestellt sind. Wählen Sie das Dokument und den Weg, das Programm schreibt den passenden Vordruck.</Empty>}
        />
      </Card>
      {sending && <SendDialog scope={scope} onClose={() => setSending(false)} />}
      {asked?.step === 'prove' && <ProveDialog clientId={clientId} day={day} s={asked.s} onClose={() => setAsked(null)} />}
      {asked?.step === 'fail' && <FailDialog clientId={clientId} day={day} s={asked.s} onClose={() => setAsked(null)} />}
    </>
  )
}

const hints: Partial<Record<ServiceWay, string>> = {
  deed: 'Der Post geben Sie das Dokument im verschlossenen Umschlag, dazu ihren Zustellungsauftrag und den amtlichen Vordruck der Urkunde. Diese Vordrucke druckt das Programm nicht.',
  registered: 'Einwurf-Einschreiben genügt nicht. Das Dokument gilt am vierten Tag nach der Aufgabe als zugestellt, außer es ist nicht oder später angekommen.',
  person: 'Ihr Bediensteter übergibt das Dokument und lässt sich den Empfang unterschreiben. Das Programm schreibt das Empfangsbekenntnis mit dem Vermerk für die Ersatzzustellung.',
  office: 'Geht nur an Behörden und an Kanzleien der Rechts- und Steuerberatung und Wirtschaftsprüfung.',
  electronic: 'De-Mail, das Postfach von BundID und das besondere Behördenpostfach mit eBO brauchen einen eigenen Vertrag oder eine Registrierung der Gemeinde. Das Programm sendet dort nicht. Es hält Zugang und Bestätigung fest. Der Empfänger muss den Zugang eröffnet haben, und das Dokument braucht eine qualifizierte elektronische Signatur.',
  abroad: 'Mit Rückschein, soweit das im Zielland zulässig ist, sonst über die Behörden dort oder die deutsche Vertretung.',
  public: 'Das Programm schreibt die Benachrichtigung für den Aushang oder den Bundesanzeiger. Eine Person mit Zeichnungsbefugnis muss die öffentliche Zustellung anordnen.',
}
function SendDialog({ scope: { clientId, day }, onClose }: { scope: TownScope; onClose: () => void }) {
  const { data = [] } = api.public.servable.use({ clientId })
  const plain = (l: (typeof data)[number]) => [l.title, l.receiver.name].filter(Boolean).join(', ')
  const times = Map.groupBy(data, plain)
  const letters = data.map((l) => ({ ...l, label: times.get(plain(l))!.length > 1 ? `${plain(l)} (${l.id})` : plain(l) }))
  const [form, setForm] = useState({ subject: '', way: 'deed' as ServiceWay, date: day as string | null, receiver: noAddress, reason: 'unknown' as PublicReason, place: '', note: '' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const send = api.public.sendService.useMutation({ success: (r) => (r.documentId ? 'Eingetragen, der Vordruck liegt bereit' : 'Eingetragen'), onSuccess: (r) => { if (r.documentId) window.open(documentUrl(clientId, r.documentId), '_blank'); onClose() } })
  const { way, receiver } = form
  const isPublic = way === 'public'
  const chosen = letters.find((l) => l.label === form.subject)
  return (
    <FormDialog title="Dokument zustellen" action="Eintragen" busy={send.isPending} onClose={onClose}
      disabled={!chosen || !form.date || !receiver.name || (isPublic ? form.place.length < 5 : way === 'electronic' ? form.note.length < 3 : !receiver.street || !receiver.city)}
      onSubmit={() => send.mutate({ clientId, subjectId: chosen!.id, receiver, way, date: form.date!, reason: isPublic ? form.reason : null, place: form.place, note: form.note })}>
      <Field label="Dokument"><Combobox value={form.subject} onChange={(subject) => set({ subject, receiver: letters.find((l) => l.label === subject)?.receiver ?? receiver })} placeholder="Name, Kassenzeichen oder Titel" options={letters.map((l) => ({ value: l.label, label: l.label, note: formatDate(l.date) }))} /></Field>
      <Fields><Field label="Weg"><Select value={way} onChange={(v) => set({ way: v })} options={names} /></Field><Field label={isPublic ? 'Bekannt gemacht am' : way === 'person' ? 'Beauftragt am' : 'Abgesendet am'}><DateInput max={day} value={form.date} onChange={(date) => set({ date })} /></Field></Fields>
      {hints[way] && <Callout>{hints[way]}</Callout>}
      <AddressFields label={isPublic ? 'Empfänger, letzte bekannte Anschrift' : 'Empfänger'} value={receiver} onChange={(v) => set({ receiver: v })} />
      {isPublic && <><Field label="Warum öffentlich"><Select value={form.reason} onChange={(reason) => set({ reason })} options={publicReasons} /></Field><Field label="Wo liegt das Dokument zur Einsicht?"><TextInput value={form.place} onChange={(place) => set({ place })} placeholder="Rathaus, Marktplatz 1, Zimmer 12" /></Field></>}
      {!isPublic && <Field label={way === 'electronic' ? 'Zugang, an den Sie gesendet haben' : 'Sendungsnummer oder Hinweis'}><TextInput value={form.note} onChange={(note) => set({ note })} /></Field>}
    </FormDialog>
  )
}

function ProveDialog({ clientId, day, s, onClose }: { clientId: number; day: string; s: Service; onClose: () => void }) {
  const [date, setDate] = useState(s.servedOn ?? s.deemedOn ?? day)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const prove = api.public.proveService.useMutation()
  const save = async () => {
    setBusy(true)
    try {
      const steps = s.servedOn ? 0 : (await prove.mutateAsync({ clientId, id: s.id, servedOn: date })).steps
      if (file) await upload(`public/${clientId}/proof/${s.id}`, [file])
      toast(steps ? 'Zustellung eingetragen, auch bei der Maßnahme' : 'Eingetragen')
      onClose()
    } catch (e) {
      toast((e as ApiError).message, 'bad')
      setBusy(false)
    }
  }
  return (
    <FormDialog title={s.servedOn ? 'Nachweis ablegen' : 'Zustellung eintragen'} hint={s.title} action="Eintragen" busy={busy} disabled={!date || (s.servedOn !== null && !file)} onClose={onClose} onSubmit={() => void save()}>
      {!s.servedOn && <Field label="Zugestellt am" hint={s.deemedOn ? `${s.way === 'public' ? 'Zwei Wochen nach der Bekanntmachung' : 'Vierter Tag nach der Aufgabe zur Post'}, frühestens am ${formatDate(s.deemedOn)}` : serviceWays[s.way].proof}><DateInput min={s.sentOn} value={date} onChange={(d) => setDate(d ?? '')} /></Field>}
      <DropZone compact multiple={false} accept=".pdf,.png,.jpg,.jpeg" onFiles={([f]) => f && setFile(f)}>{file?.name ?? 'Scan des Nachweises wählen oder hierher ziehen'}</DropZone>
    </FormDialog>
  )
}
function FailDialog({ clientId, day, s, onClose }: { clientId: number; day: string; s: Service; onClose: () => void }) {
  const [date, setDate] = useState<string | null>(day)
  const [note, setNote] = useState('')
  const fail = api.public.failService.useMutation({ success: 'Eingetragen. Wählen Sie jetzt einen anderen Weg.', onSuccess: onClose })
  return (
    <FormDialog size="sm" title="Kam nicht an" hint={s.title} action="Eintragen" busy={fail.isPending} disabled={!date || note.trim().length < 3} onClose={onClose} onSubmit={() => fail.mutate({ clientId, id: s.id, date: date!, note })}>
      <Field label="Zurück am"><DateInput min={s.sentOn} value={date} onChange={setDate} /></Field>
      <Field label="Grund"><TextInput value={note} onChange={setNote} placeholder="Unbekannt verzogen" /></Field>
    </FormDialog>
  )
}
