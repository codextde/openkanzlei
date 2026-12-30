import { useState } from 'react'
import { FileCheck2, Plus, ShieldCheck } from 'lucide-react'
import { useLocation } from 'wouter'
import { api, type Out } from '../../api.ts'
import { useClient, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Dialog, Empty, Field, Fields, Page, Select, Switch, Table, TextArea, TextInput, toast } from '../../kit/index.ts'
import { ApprovalBadge, Attach, type Attached, Due, when } from './parts.tsx'

export type ApprovalLine = Out<'portal', 'approvals'>[number]

export default function Approvals() {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const [, navigate] = useLocation()
  const [asking, setAsking] = useState(false)
  const rows = api.portal.approvals.use({ clientId: client.id })
  const verify = api.portal.verifyApprovals.useMutation({ onSuccess: (r) => toast(r.brokenAt ? `Freigabe ${r.brokenAt}: ${r.reason}` : `${r.checked} Entscheidungen geprüft, keine wurde verändert.${r.imported ? ` ${r.imported} davon kommen aus einer anderen Installation: Geprüft ist, dass sie seit dem Einlesen unverändert sind. Die Prüfsummenkette davor lässt sich nur dort nachrechnen.` : ''}`, r.brokenAt ? 'bad' : 'plain') })
  const open = rows.data?.filter((r) => r.status === 'open') ?? []
  const done = rows.data?.filter((r) => r.status !== 'open') ?? []
  const go = (r: ApprovalLine) => navigate(`/freigaben/${r.id}`)
  return (
    <Page title="Freigaben" hint={staff ? 'Was der Mandant prüfen und freigeben soll' : 'Was wir für Sie vorbereitet haben. Ohne Ihre Freigabe geht nichts an das Finanzamt.'}
      actions={staff && <><Button icon={ShieldCheck} busy={verify.isPending} onClick={() => verify.mutate({ clientId: client.id })}>Nachweise prüfen</Button><Button look="primary" icon={Plus} onClick={() => setAsking(true)}>Freigabe anfordern</Button></>}>
      {open.length > 0 ? (
        <div className="grid gap-2">
          {open.map((r) => (
            <button key={r.id} type="button" onClick={() => go(r)} className="w-full text-left bg-surface border border-line rounded-lg px-4 py-3 hover:border-line-strong flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="min-w-0 flex-1 basis-60"><span className="block font-medium">{r.title}</span><span className="block text-sm text-muted">{staff ? `Angefordert am ${when(r.requestedAt)}${r.requestedByName ? ` von ${r.requestedByName}` : ''}` : `Von ${r.requestedByName ?? 'Ihrer Kanzlei'}, ${when(r.requestedAt)}`}</span></span>
              {r.needed > 1 && <Badge>{r.answers.length} von {r.needed} Personen</Badge>}
              <Due date={r.due} />
              {!staff && <span className="font-medium text-accent">{r.answers.some((a) => a.mine) ? 'Ansehen' : 'Prüfen'}</span>}
            </button>
          ))}
        </div>
      ) : rows.data && <Card><Empty icon={FileCheck2} title="Nichts zu entscheiden">{staff ? 'Fordern Sie eine Freigabe an, zum Beispiel für eine Steuererklärung. Der Mandant entscheidet im Portal, der Nachweis kommt als PDF zu den Dokumenten.' : 'Sobald etwas zu prüfen ist, steht es hier.'}</Empty></Card>}
      {done.length > 0 && (
        <Card title="Bisherige Entscheidungen" flush>
          <Table rows={done} rowKey={(r) => r.id} onRow={go} columns={[
            { key: 'title', label: 'Gegenstand' },
            { key: 'status', label: 'Entscheidung', width: 140, render: (r) => <ApprovalBadge status={r.status} /> },
            { key: 'by', label: 'Von', wide: true, value: (r) => r.answers.map((a) => a.name).join(', ') },
            { key: 'at', label: 'Am', width: 110, value: (r) => r.answers.at(-1)?.at ?? r.requestedAt, render: (r) => when(r.answers.at(-1)?.at ?? r.requestedAt) },
          ]} />
        </Card>
      )}
      {asking && <Ask onClose={() => setAsking(false)} onDone={(id) => (setAsking(false), navigate(`/freigaben/${id}`))} />}
    </Page>
  )
}

function Ask({ onClose, onDone }: { onClose: () => void; onDone: (id: number) => void }) {
  const client = useClient()
  const areas = api.portal.areas.use({ clientId: client.id })
  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')
  const [area, setArea] = useState<ApprovalLine['area']>('steuern')
  const [due, setDue] = useState<string | null>(null)
  const [two, setTwo] = useState(false)
  const [files, setFiles] = useState<Attached[]>([])
  const [error, setError] = useState<{ field?: string; text: string }>()
  const ask = api.portal.askApproval.useMutation({ success: 'Der Mandant wurde benachrichtigt', onSuccess: (r) => onDone(r.id), onError: (e) => (setError({ field: e.field, text: e.message }), true) })
  const submit = () => {
    setError(undefined)
    ask.mutate({ clientId: client.id, title, message: message || undefined, area, due, needed: two ? 2 : 1, documentId: files[0]?.id ?? null })
  }
  return (
    <Dialog open title="Freigabe anfordern" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={ask.isPending} onClick={submit}>Anfordern</Button></>}>
      <div className="grid gap-3.5">
        <Field label="Was soll freigegeben werden?" error={error?.field === 'title' && error.text}><TextInput autoFocus value={title} onChange={setTitle} placeholder="Einkommensteuererklärung 2025" /></Field>
        <Field label="Erklärung für den Mandanten" hint="Zum Beispiel, was sich geändert hat und was zu zahlen ist."><TextArea rows={4} value={message} onChange={setMessage} /></Field>
        <Field label="Dokument (PDF)" error={error?.field === 'documentId' && error.text}><Attach clientId={client.id} files={files} onChange={setFiles} label="PDF wählen" accept="application/pdf" single /></Field>
        <Fields>
          <Field label="Bereich" hint="Wer diesen Bereich nicht sehen darf, sieht auch die Freigabe nicht."><Select value={area} onChange={setArea} options={areas.data ?? []} /></Field>
          <Field label="Bitte bis"><DateInput value={due} onChange={setDue} /></Field>
        </Fields>
        <Switch checked={two} onChange={setTwo} label="Zwei Personen müssen freigeben" hint="Für Unternehmen, bei denen nur zwei gemeinsam unterschreiben dürfen." />
        <p className="text-sm text-muted">Die Freigabe ersetzt keine Unterschrift, die das Gesetz verlangt, zum Beispiel unter dem Jahresabschluss (§ 245 HGB). Eine qualifizierte elektronische Signatur gibt es nur bei zugelassenen Anbietern, OpenKanzlei enthält keine.</p>
        {error && !error.field && <Callout tone="bad">{error.text}</Callout>}
      </div>
    </Dialog>
  )
}
