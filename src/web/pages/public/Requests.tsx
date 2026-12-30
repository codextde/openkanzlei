import { FileUp, Plus } from 'lucide-react'
import { useState } from 'react'
import { decodeText } from '~/core/bank/csv.ts'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { readRequests, requestColumns, type RequestRow } from '~/core/public/enforcement.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, DateInput, DropZone, Empty, Field, Fields, Menu, MoneyInput, Table, TextArea, TextInput } from '../../kit/index.ts'
import type { Case } from './Enforcement.tsx'
import { FormDialog, PersonInput, type PersonValue, ProductInput, type TownScope } from './shared.tsx'

type Request = Out<'public', 'requests'>[number]
const nobody: PersonValue = { partnerId: null, person: null }
const chosen = (p: PersonValue) => p.partnerId !== null || Boolean(p.person?.name)

/** What other authorities ask of us and we of them. */
export function Requests({ scope, may }: { scope: TownScope; may: boolean }) {
  const { clientId, day, info } = scope
  const { data } = api.public.requests.use({ clientId })
  const [taking, setTaking] = useState<'type' | 'file' | null>(null)
  const [closing, setClosing] = useState<Request | null>(null)
  const forward = api.public.forwardRequest.useMutation({ success: (r) => `${formatEuro(r.amount)} gehen mit dem nächsten Zahlungslauf hinaus` })
  const waiting = (r: Request) => r.collected - r.forwarded
  return (
    <Card title="Vollstreckungsersuchen" flush actions={may && <><Button size="sm" icon={FileUp} onClick={() => setTaking('file')}>Datei einlesen</Button><Button size="sm" icon={Plus} onClick={() => setTaking('type')}>Ersuchen erfassen</Button></>}>
      <Table<Request>
        rows={data} rowKey={(r) => r.id} height={320}
        columns={[
          { key: 'direction', label: 'Richtung', wide: true, width: 110, value: (r) => (r.direction === 'in' ? 'Von' : 'An') },
          { key: 'office', label: 'Behörde', render: (r) => <span className="block py-1">{r.office}<span className="block text-sm text-muted">{r.name}, vom {formatDate(r.date)}{r.theirNr && `, Zeichen ${r.theirNr}`}</span></span> },
          { key: 'amount', label: 'Ersucht', type: 'money', wide: true }, { key: 'open', label: 'Offen', type: 'money' }, { key: 'collected', label: 'Eingezogen', type: 'money', wide: true, value: (r) => (r.direction === 'in' ? r.collected : null) },
          { key: 'state', label: 'Stand', sortable: false, render: (r) => (r.closedOn ? <Badge>Erledigt {formatDate(r.closedOn)}</Badge> : waiting(r) > 0 ? <Badge tone="warn">{formatEuro(waiting(r))} weiterleiten</Badge> : r.open ? <Badge tone="accent">Läuft</Badge> : <Badge tone="good">Gezahlt</Badge>) },
          { key: 'x', label: '', sortable: false, width: 60, render: (r) => <Menu trigger={(props) => <Button size="sm" look="quiet" aria-label={`Ersuchen ${r.nr} bearbeiten`} {...props}>…</Button>} items={[
            r.documentId !== null && { label: r.direction === 'in' ? 'Ergebnis ansehen' : 'Ersuchen ansehen', href: documentUrl(clientId, r.documentId) }, r.direction === 'out' && { label: 'Als Datei', href: `/api/public/${clientId}/request/${r.id}` },
            may && waiting(r) > 0 && r.direction === 'in' && { label: 'Eingezogenes weiterleiten', onSelect: () => forward.mutate({ clientId, id: r.id, date: day }) }, may && !r.closedOn && { label: 'Abschließen', onSelect: () => setClosing(r) },
          ]} /> },
        ]}
        empty={<Empty title="Keine Ersuchen">Bittet eine andere Behörde um Vollstreckung, erfassen Sie das hier. Eigene Ersuchen stellen Sie in einem Fall.{info.assist && ` Von ${info.assist.who} erheben Sie ${formatEuro(info.assist.amount)} je Ersuchen (${info.assist.law}), mit einer Anordnung.`}</Empty>}
      />
      {taking && <TakeDialog scope={scope} file={taking === 'file'} onClose={() => setTaking(null)} />}
      {closing && <CloseDialog clientId={clientId} day={day} request={closing} onClose={() => setClosing(null)} />}
    </Card>
  )
}

const blank = { theirNr: '', name: '', street: '', zip: '', city: '', text: '', noticeDate: null as string | null, due: null as string | null, remindedOn: null as string | null, amount: null as number | null, extra: null as number | null }
function TakeDialog({ scope: { clientId, day, info }, file, onClose }: { scope: TownScope; file: boolean; onClose: () => void }) {
  const [office, setOffice] = useState(nobody)
  const [date, setDate] = useState<string | null>(day)
  const [product, setProduct] = useState('')
  const [read, setRead] = useState<{ rows: RequestRow[]; problems: string[] }>({ rows: [], problems: [] })
  const [form, setForm] = useState(blank)
  const set = (change: Partial<typeof blank>) => setForm({ ...form, ...change })
  const take = api.public.takeRequests.useMutation({ success: (r) => `${r.ids.length} Ersuchen übernommen`, onSuccess: onClose })
  const typed = form.name && form.text && form.noticeDate && form.due && form.remindedOn && form.amount ? [{ ...form, noticeDate: form.noticeDate, due: form.due, remindedOn: form.remindedOn, amount: form.amount, extra: form.extra ?? 0 }] : []
  const rows = file ? read.rows : typed
  const text = (key: 'theirNr' | 'name' | 'street' | 'zip' | 'city' | 'text', label: string) => <Field label={label}><TextInput value={form[key]} onChange={(v) => set({ [key]: v })} /></Field>
  const dated = (key: 'noticeDate' | 'due' | 'remindedOn', label: string) => <Field label={label}><DateInput value={form[key]} onChange={(v) => set({ [key]: v })} /></Field>
  return (
    <FormDialog
      size="lg" title={file ? 'Ersuchen aus einer Datei' : 'Ersuchen erfassen'} hint="Das Geld gehört der anderen Behörde. In Ihren Erträgen erscheinen nur Ihre eigenen Gebühren." action={rows.length > 1 ? `${rows.length} Forderungen übernehmen` : 'Übernehmen'} busy={take.isPending} disabled={!rows.length || !chosen(office) || !date || !product} onClose={onClose}
      onSubmit={() => take.mutate({ clientId, officeId: office.partnerId, office: office.person, date: date!, product, rows })}
    >
      <PersonInput value={office} onChange={setOffice} withIban label="Ersuchende Behörde" />
      <Fields><Field label="Ersuchen vom"><DateInput value={date} onChange={setDate} /></Field><Field label="Produkt für Ihre Gebühren"><ProductInput info={info} value={product} onChange={setProduct} /></Field></Fields>
      {file ? (
        <>
          <DropZone compact multiple={false} accept=".csv,.txt" onFiles={async ([f]) => f && setRead(readRequests(decodeText(new Uint8Array(await f.arrayBuffer()))))}>CSV-Datei mit diesen Spalten: {requestColumns.join(', ')}</DropZone>
          {read.problems.length > 0 && <Callout tone="warn" title={read.rows.length ? 'Diese Zeilen fehlen' : 'Die Datei lässt sich nicht lesen'}>{read.problems.slice(0, 8).map((p) => <span key={p} className="block">{p}</span>)}</Callout>}
          {read.rows.length > 0 && <Table<RequestRow> rows={read.rows} rowKey={(r) => read.rows.indexOf(r)} height={260} columns={[{ key: 'name', label: 'Schuldner' }, { key: 'text', label: 'Forderung', wide: true }, { key: 'due', label: 'Fällig', type: 'date', wide: true }, { key: 'amount', label: 'Betrag', type: 'money', total: true }, { key: 'extra', label: 'Nebenforderungen', type: 'money', wide: true, total: true }]} />}
        </>
      ) : (
        <>
          <Fields>{text('name', 'Schuldnerin oder Schuldner')}{text('theirNr', 'Zeichen der Behörde')}</Fields>
          <Fields columns={3}>{text('street', 'Straße')}{text('zip', 'Postleitzahl')}{text('city', 'Ort')}</Fields>
          {text('text', 'Forderung')}
          <Fields columns={3}>{dated('noticeDate', 'Bescheid vom')}{dated('due', 'Fällig am')}{dated('remindedOn', 'Gemahnt am')}</Fields>
          <Fields><Field label="Betrag"><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field><Field label="Nebenforderungen" hint="Säumniszuschläge und Mahngebühren"><MoneyInput value={form.extra} onChange={(extra) => set({ extra })} /></Field></Fields>
        </>
      )}
    </FormDialog>
  )
}

function CloseDialog({ clientId, day, request: r, onClose }: { clientId: number; day: string; request: Request; onClose: () => void }) {
  const [result, setResult] = useState(r.open ? '' : 'Die Forderung ist gezahlt.')
  const close = api.public.closeRequest.useMutation({ success: r.direction === 'in' ? 'Abgeschlossen, die Mitteilung an die Behörde liegt bereit' : 'Abgeschlossen', onSuccess: onClose })
  return (
    <FormDialog title="Ersuchen abschließen" hint={`${r.office}, ${r.name}`} action="Abschließen" busy={close.isPending} disabled={result.trim().length < 3} onClose={onClose} onSubmit={() => close.mutate({ clientId, id: r.id, date: day, result })}>
      <Field label="Ergebnis" hint={r.direction === 'in' && r.open > 0 ? `${formatEuro(r.open)} gehen offen an die Behörde zurück.` : undefined}><TextArea rows={3} value={result} onChange={setResult} /></Field>
    </FormDialog>
  )
}

/** Asks the authority where the debtor lives. */
export function SendRequestDialog({ scope: { clientId, day }, found, onClose }: { scope: TownScope; found: Case; onClose: () => void }) {
  const [office, setOffice] = useState(nobody)
  const [reason, setReason] = useState('')
  const send = api.public.sendRequest.useMutation({ success: 'Ersuchen geschrieben. Es gibt es auch als Datei.', onSuccess: onClose })
  return (
    <FormDialog title="Andere Behörde ersuchen" hint={`${found.name}, ${formatEuro(found.sums.total)} offen`} action="Ersuchen schreiben" busy={send.isPending} disabled={!chosen(office)} onClose={onClose} onSubmit={() => send.mutate({ clientId, reference: found.reference, officeId: office.partnerId, office: office.person, date: day, reason })}>
      <PersonInput value={office} onChange={setOffice} label="Ersuchte Behörde" />
      <Field label="Hinweis" hint="Steht im Schreiben, zum Beispiel ein bekannter Arbeitgeber"><TextArea rows={2} value={reason} onChange={setReason} /></Field>
    </FormDialog>
  )
}
