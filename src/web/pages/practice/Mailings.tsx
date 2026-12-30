import { useDeferredValue, useState } from 'react'
import { Plus, Send, Trash2 } from 'lucide-react'
import { emptyFilter, type MailingFilter, type Purpose, purposes } from '~/core/practice/mailing.ts'
import { engagementKinds, mailingStates } from '~/server/modules/practice/kinds.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { legalForms } from '../admin/legal.ts'
import { Badge, Button, Callout, Card, confirm, Dialog, downloadCsv, Empty, Facts, Field, Fields, Form, Output, Segmented, Select, Sheet, Spinner, Table, TextArea, TextInput } from '../../kit/index.ts'
import { Actions, Heading, StaffSelect, useParam, when } from './parts.tsx'

type Row = Out<'practice', 'mailings'>[number]
type Mailing = Out<'practice', 'mailing'>
const count = (n: number) => (n === 1 ? 'eine Person' : `${n} Personen`)
const State = ({ row: m }: { row: Pick<Row, 'status' | 'failed'> }) => (m.failed ? <Badge tone="bad">{m.failed} nicht zugestellt</Badge> : <Badge tone={m.status === 'sent' ? 'good' : m.status === 'sending' ? 'accent' : 'plain'}>{mailingStates[m.status]}</Badge>)

export function Mailings() {
  const mayWrite = useCan('kanzlei:write')
  const [open, setOpen] = useParam('rundschreiben')
  const [adding, setAdding] = useState(false)
  const { data } = api.practice.mailings.use()
  const row = data?.find((m) => m.id === Number(open))
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-muted">Eine E-Mail an viele. Neuigkeiten bekommt nur, wer zugestimmt hat.</p>{mayWrite && <Button icon={Plus} onClick={() => setAdding(true)}>Neues Rundschreiben</Button>}</div>
      <Card flush>
        <Table rows={data} rowKey={(m) => m.id} onRow={(m) => setOpen(String(m.id))}
          empty={<Empty icon={Send} title="Noch kein Rundschreiben" action={mayWrite && <Button onClick={() => setAdding(true)}>Erstes Rundschreiben schreiben</Button>}>Steueränderungen, eine Einladung oder geänderte Öffnungszeiten: an alle oder nur an die, die es betrifft.</Empty>}
          columns={[
            { key: 'subject', label: 'Betreff', render: (m) => <span className="block truncate max-w-[min(60ch,56vw)]">{m.subject}</span> }, { key: 'purpose', label: 'Art', wide: true, render: (m) => purposes[m.purpose], className: 'text-muted whitespace-nowrap' }, { key: 'delivered', label: 'Verschickt an', type: 'number', wide: true, value: (m) => (m.status === 'draft' ? null : m.delivered) },
            { key: 'sentAt', label: 'Am', wide: true, width: 160, render: (m) => when(m.sentAt) }, { key: 'userName', label: 'Von', wide: true, className: 'whitespace-nowrap' }, { key: 'status', label: 'Stand', width: 150, render: (m) => <State row={m} /> },
          ]} />
      </Card>
      {adding && <Editor onClose={() => setAdding(false)} />}
      {row && (row.status === 'draft' ? <Draft id={row.id} onClose={() => setOpen(null)} /> : <Log id={row.id} row={row} onClose={() => setOpen(null)} />)}
    </>
  )
}

function Draft({ id, onClose }: { id: number; onClose: () => void }) {
  const { data } = api.practice.mailing.use({ id }, { keepPrevious: false })
  return data ? <Editor mailing={data} onClose={onClose} /> : <Dialog open size="xl" onClose={onClose} title="Rundschreiben"><Spinner /></Dialog>
}

/** Picks several of a list; the chosen ones stand in front as buttons. */
function Several<K extends string>({ label, all, options, value, onChange }: { label: string; all: string; options: Record<K, string>; value: K[]; onChange: (next: K[]) => void }) {
  const left = Object.fromEntries(Object.entries(options).filter(([k]) => !value.includes(k as K))) as Record<K, string>
  return (
    <Field label={label}>
      <div className="grid gap-1.5">
        <Select aria-label={label} value={undefined} empty={value.length ? 'Weitere hinzufügen' : all} options={left} onChange={(k) => k && onChange([...value, k as K])} />
        {value.length > 0 && <div className="flex flex-wrap gap-1.5">{value.map((k) => <button key={k} type="button" aria-label={`${options[k] ?? k} entfernen`} onClick={() => onChange(value.filter((x) => x !== k))} className="h-6 px-2 rounded-md bg-sunken text-sm hover:text-bad">{options[k] ?? k} ×</button>)}</div>}
      </div>
    </Field>
  )
}

function Editor({ mailing: m, onClose }: { mailing?: Mailing; onClose: () => void }) {
  const maySend = useCan('kanzlei:commit')
  const [id, setId] = useState(m?.id)
  const [form, setForm] = useState({ purpose: m?.purpose ?? ('news' as Purpose), subject: m?.subject ?? '', body: m?.body ?? '{{anrede}},\n\n' })
  const [filter, setFilter] = useState<MailingFilter>(m?.filter ?? emptyFilter)
  const [view, setView] = useState<'text' | 'to' | 'out'>('text')
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const choose = (change: Partial<MailingFilter>) => (setFilter({ ...filter, ...change }), setError(null))
  const clients = api.practice.clientList.use({}).data
  const tags = Object.fromEntries([...new Set(clients?.flatMap((c) => c.tags))].sort((a, b) => a.localeCompare(b, 'de')).map((t) => [t, t]))
  const text = useDeferredValue(form)
  const who = useDeferredValue(filter)
  const { data: preview } = api.practice.previewMailing.use({ ...text, filter: who })
  const fail = { onError: (e: { field?: string; message: string }) => (setError(e), true) }
  const save = api.practice.saveMailing.useMutation({ ...fail, onSuccess: (o) => setId(o.id) })
  const send = api.practice.sendMailing.useMutation({ ...fail, success: (o) => `Unterwegs an ${count(o.to)}. Je Minute gehen etwa 30 hinaus.`, onSuccess: onClose })
  const trial = api.practice.testMailing.useMutation({ ...fail, success: (o) => `Probe an ${o.to} geschickt.` })
  const remove = api.practice.removeMailing.useMutation({ success: 'Entwurf gelöscht.', onSuccess: onClose })
  const row = () => ({ id, ...form, filter })
  const wrong = (field: string) => error?.field === field && error.message
  const start = async () => {
    const saved = await save.mutateAsync(row()).catch(() => null)
    if (!saved || !preview) return
    if (await confirm({ title: `An ${count(preview.to.length)} verschicken?`, text: 'Zurückholen lässt sich eine E-Mail nicht.', action: 'Verschicken' })) send.mutate({ id: saved.id, expected: preview.to.length })
  }
  return (
    <Dialog open size="xl" onClose={onClose} title={m ? 'Rundschreiben bearbeiten' : 'Neues Rundschreiben'} footer={<Actions>
      {id && <Button look="quiet" icon={Trash2} aria-label="Entwurf löschen" onClick={async () => (await confirm({ title: 'Entwurf löschen?', action: 'Löschen', danger: true })) && remove.mutate({ id })} />}
      <Button busy={trial.isPending} disabled={!preview?.mailReady || !preview.to.length} onClick={() => save.mutate(row(), { onSuccess: (o) => trial.mutate({ id: o.id }) })}>Probe an mich</Button>
      <Button busy={save.isPending} onClick={() => save.mutate(row(), { onSuccess: onClose })}>Entwurf speichern</Button>
      {maySend && <Button look="primary" busy={send.isPending} disabled={!preview?.to.length || !preview.mailReady} onClick={start}>Verschicken</Button>}
    </Actions>}>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Form className="grid gap-3.5 content-start" onSubmit={() => undefined}>
          {error && !['subject', 'body'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
          {preview && !preview.mailReady && <Callout tone="warn">Es ist noch kein Postausgang eingerichtet. Das geht in der Verwaltung unter E-Mail. Entwürfe können Sie schon speichern.</Callout>}
          <Field label="Art" hint={form.purpose === 'news' ? 'Werbung im Sinne des Gesetzes: nur an Personen mit Einwilligung, immer mit Abmeldung (§ 7 UWG).' : 'Nur, was für das laufende Mandat nötig ist, zum Beispiel Termine und Unterlagen. Mit Werbung darin gilt die Einwilligung.'}><Segmented label="Art" value={form.purpose} onChange={(purpose) => set({ purpose })} items={(Object.keys(purposes) as Purpose[]).map((value) => ({ value, label: value === 'news' ? 'Neuigkeiten' : 'Zum Mandat' }))} /></Field>
          <Field label="Betreff" error={wrong('subject')}><TextInput autoFocus value={form.subject} onChange={(subject) => set({ subject })} /></Field>
          <Field label="Text" error={wrong('body')} hint="{{anrede}}, {{mandant}} und {{mandant.nummer}} füllt die Software aus. Die Anschrift der Kanzlei kommt von selbst dazu."><TextArea rows={10} value={form.body} onChange={(body) => set({ body })} /></Field>
          <Heading>Für wen?</Heading>
          <Fields>
            <Several label="Merkmal" all="Alle" options={tags} value={filter.tags} onChange={(next) => choose({ tags: next })} />
            <Several label="Rechtsform" all="Alle" options={legalForms as Record<string, string>} value={filter.legalForms} onChange={(next) => choose({ legalForms: next })} />
            <Several label="Mit Auftrag für" all="Alle" options={engagementKinds} value={filter.kinds as (keyof typeof engagementKinds)[]} onChange={(kinds) => choose({ kinds })} />
            <Field label="Verantwortlich"><StaffSelect value={filter.leadId} onChange={(leadId) => choose({ leadId })} empty="Alle" /></Field>
          </Fields>
        </Form>
        <section className="min-w-0 content-start grid gap-3">
          {!preview ? <Spinner /> : (
            <>
              <div><Segmented label="Vorschau" value={view} onChange={setView} items={[{ value: 'text', label: 'Vorschau' }, { value: 'to', label: `Empfänger ${preview.to.length}` }, { value: 'out', label: `Ohne ${preview.out.length}` }]} /></div>
              {view === 'text' && (preview.text ? <div className="rounded-lg border border-line bg-sunken p-4"><div className="font-medium mb-2">{form.subject || 'Ohne Betreff'}</div><div className="whitespace-pre-wrap break-words">{preview.text}</div></div> : <p className="text-muted">Mit dieser Auswahl bekommt es niemand. Unter „Ohne“ steht, warum.</p>)}
              {view !== 'text' && (
                <ul className="max-h-[52vh] overflow-y-auto">
                  {(view === 'to' ? preview.to : preview.out).map((r) => (
                    <li key={`${r.clientId}:${r.contactId}`} className="flex items-center gap-3 py-2 border-b border-line last:border-0">
                      <span className="min-w-0 flex-1"><span className="block truncate">{r.client}{r.name !== r.client && <span className="text-muted">, {r.name}</span>}</span><span className="block text-sm text-muted truncate">{'reason' in r ? (r.reason as string) : r.email}</span></span>
                      {view === 'to' ? <Button size="sm" look="quiet" onClick={() => choose({ without: [...filter.without, r.clientId] })}>Herausnehmen</Button> : filter.without.includes(r.clientId) && <Button size="sm" look="quiet" onClick={() => choose({ without: filter.without.filter((x) => x !== r.clientId) })}>Doch</Button>}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>
      </div>
    </Dialog>
  )
}

const outcome = { waiting: 'Wartet', sent: 'Verschickt', failed: 'Fehler', skipped: 'Nicht verschickt' } as const
function Log({ id, row, onClose }: { id: number; row: Row; onClose: () => void }) {
  const maySend = useCan('kanzlei:commit')
  const { data } = api.practice.mailing.use({ id }, { keepPrevious: false })
  const retry = api.practice.retryMailing.useMutation({ success: 'Wird noch einmal versucht.' })
  return (
    <Sheet open size="lg" onClose={onClose} title={row.subject} hint={purposes[row.purpose]} footer={<Actions>
      {data && <Output files={[{ label: 'CSV', onSelect: () => downloadCsv(`Rundschreiben ${row.id}.csv`, ['Mandant', 'Person', 'E-Mail', 'Ergebnis', 'Grund', 'Zeit'], data.log.map((r) => [r.clientName, r.name, r.email, outcome[r.state], r.reason, when(r.sentAt)])) }]} />}
      {maySend && row.failed > 0 && <Button look="primary" busy={retry.isPending} onClick={() => retry.mutate({ id })}>Noch einmal versuchen</Button>}
    </Actions>}>
      {!data ? <Spinner /> : (
        <>
          <Facts columns={2} items={[['Verschickt', when(row.sentAt)], ['Von', row.userName], ['Dem Mailserver übergeben', String(row.delivered)], ['Wartet', row.waiting ? String(row.waiting) : null]]} />
          <Heading>Text</Heading>
          <div className="whitespace-pre-wrap text-muted">{data.example ?? data.body}</div>
          <Heading>Protokoll</Heading>
          <ul>{data.log.map((r) => <li key={r.id} className="flex items-center justify-between gap-3 py-2 border-b border-line last:border-0"><span className="min-w-0"><span className="block truncate">{r.clientName}{r.name !== r.clientName && <span className="text-muted">, {r.name}</span>}</span><span className="block text-sm text-muted truncate">{r.reason ?? r.email}</span></span><Badge tone={r.state === 'sent' ? 'good' : r.state === 'failed' ? 'bad' : 'plain'}>{outcome[r.state]}</Badge></li>)}</ul>
        </>
      )}
    </Sheet>
  )
}
