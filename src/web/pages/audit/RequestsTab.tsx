import { useState } from 'react'
import { BellRing, FileText, MailCheck, MoreHorizontal, Pencil, Plus, Send, Trash2, X } from 'lucide-react'
import { Link } from 'wouter'
import { requestKinds, type RequestKind, requestStates } from '~/core/audit/requests.ts'
import { addDays, today } from '~/core/dates.ts'
import { api, documentUrl, fileUrl, upload } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { AccountInput, Badge, Button, Callout, Card, DateInput, Dialog, DropZone, Empty, Field, Fields, Form, Menu, Money, MoneyInput, Segmented, Table, TextArea, TextInput, toast } from '../../kit/index.ts'
import type { FileData, TabProps } from './AuditPage.tsx'
import { TwoLines } from './shared.tsx'

type Request = FileData['requests'][number]
const tones = { draft: 'plain', open: 'accent', late: 'warn', agreed: 'good', differs: 'bad', none: 'plain' } as const

export function RequestsTab({ file, edit }: TabProps) {
  const client = useClient()
  const [editing, setEditing] = useState<Partial<Request> | null>(null)
  const [answering, setAnswering] = useState<Request | null>(null)
  const send = api.audit.sendRequest.useMutation({ success: (_, i) => (i.reminder ? 'Als erinnert vermerkt' : 'Als verschickt vermerkt') })
  const remove = api.audit.removeRequest.useMutation()
  const letter = (r: Request) => fileUrl(`audit/${client.id}/request/${r.id}/letter.pdf`)
  const add = edit && <Button look="primary" icon={Plus} onClick={() => setEditing({})}>Anfrage</Button>
  const any = file.requests.length > 0
  return (
    <>
      <Card flush title={any && 'Banken, Rechtsanwälte und andere'} actions={any && <><Button icon={FileText} href={fileUrl(`audit/${client.id}/requests/${file.id}/list.pdf`)}>Liste</Button>{add}</>}>
        <Table rows={file.requests} rowKey={(r) => r.id} onRow={edit ? (r) => (r.sentAt ? setAnswering(r) : setEditing(r)) : undefined} empty={<Empty icon={MailCheck} title="Noch keine Bestätigung angefragt" action={add}>Banken und Rechtsanwälte bestätigen dem Prüfer direkt, was am Stichtag bestand. OpenKanzlei schreibt die Briefe im Namen des Mandanten und behält die Antworten im Blick.</Empty>} columns={[
          { key: 'name', label: 'Empfänger', render: (r) => <TwoLines top={r.name}>{[requestKinds[r.kind], ...r.accounts.map((a) => a.account)].join(' · ')}</TwoLines> },
          { key: 'sentAt', label: 'Verschickt', type: 'date', width: 100, wide: true },
          { key: 'replyBy', label: 'Antwort bis', type: 'date', width: 100, wide: true },
          { key: 'diff', label: 'Differenz', type: 'money', width: 120, wide: true, value: (r) => (r.accounts.some((a) => a.theirs !== null) ? r.accounts.reduce((n, a) => n + (a.theirs === null ? 0 : a.ours - a.theirs), 0) : null) },
          { key: 'state', label: 'Stand', width: 170, render: (r) => <Badge tone={tones[r.state]}>{requestStates[r.state]}</Badge> },
          { key: 'menu', label: '', width: 50, render: (r) => (
            <Menu trigger={(p) => <Button look="quiet" size="sm" icon={MoreHorizontal} aria-label="Aktionen" {...p} />} items={[
              { label: 'Brief ansehen', icon: FileText, href: letter(r) },
              r.documentId !== null && { label: 'Antwort ansehen', icon: FileText, href: documentUrl(client.id, r.documentId) },
              edit && !r.sentAt && { label: 'Verschickt', icon: Send, onSelect: () => send.mutate({ clientId: client.id, ids: [r.id], date: today() }) },
              edit && r.sentAt !== null && { label: 'Antwort eintragen', icon: MailCheck, onSelect: () => setAnswering(r) },
              edit && r.sentAt !== null && !r.result && { label: 'Erinnerung schreiben', icon: BellRing, onSelect: () => (send.mutate({ clientId: client.id, ids: [r.id], date: today(), reminder: true }), void window.open(letter(r))) },
              edit && !r.result && { label: 'Ändern', icon: Pencil, onSelect: () => setEditing(r) },
              edit && !r.sentAt && { label: 'Löschen', icon: Trash2, danger: true, onSelect: () => remove.mutate({ clientId: client.id, id: r.id }) },
            ]} />
          ) },
        ]} />
      </Card>
      <p className="text-sm text-muted">Bestätigungen von Kunden und Lieferanten schreiben Sie unter <Link href="/op?ansicht=bestaetigungen" className="text-accent hover:underline">Offene Posten</Link>.</p>
      {editing && <RequestDialog key={editing.id ?? 'new'} fileId={file.id} row={editing} onClose={() => setEditing(null)} />}
      {answering && <AnswerDialog key={answering.id} row={answering} onClose={() => setAnswering(null)} />}
    </>
  )
}

function RequestDialog({ fileId, row, onClose }: { fileId: number; row: Partial<Request>; onClose: () => void }) {
  const client = useClient()
  const { data: banks } = api.audit.requestBanks.use(useCan('rewe:read') ? { clientId: client.id } : false)
  const [draft, setDraft] = useState({ kind: (row.kind ?? 'bank') as RequestKind, name: row.name ?? '', street: row.street ?? '', zip: row.zip ?? '', city: row.city ?? '', replyBy: row.replyBy ?? addDays(today(), 21), accounts: row.accounts?.map((a) => a.account) ?? [] })
  const [error, setError] = useState<string | null>(null)
  const save = api.audit.addRequest.useMutation({ onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  const set = (change: Partial<typeof draft>) => (setDraft({ ...draft, ...change }), setError(null))
  const ready = draft.name.trim() && draft.replyBy
  return (
    <Dialog open onClose={onClose} title={row.id ? 'Anfrage ändern' : 'Bestätigung anfragen'} hint="Der Mandant unterschreibt den Brief, die Antwort geht direkt an die Kanzlei" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="request" disabled={!ready} busy={save.isPending}>Speichern</Button></>}>
      <Form id="request" className="grid gap-3.5" onSubmit={() => ready && save.mutate({ clientId: client.id, fileId, id: row.id, ...draft })}>
        <Segmented label="Art" value={draft.kind} onChange={(kind) => set({ kind })} items={(Object.keys(requestKinds) as RequestKind[]).map((value) => ({ value, label: requestKinds[value] }))} />
        {draft.kind === 'bank' && !row.id && (banks?.length ?? 0) > 0 && <div className="flex flex-wrap gap-2">{banks!.map((b) => <Button key={b.name} size="sm" onClick={() => set({ name: b.name, accounts: b.accounts })}>{b.name}</Button>)}</div>}
        <Field label="Empfänger"><TextInput autoFocus value={draft.name} onChange={(name) => set({ name })} /></Field>
        <Field label="Straße"><TextInput value={draft.street} onChange={(street) => set({ street })} /></Field>
        <Fields><Field label="PLZ"><TextInput value={draft.zip} onChange={(zip) => set({ zip })} /></Field><Field label="Ort"><TextInput value={draft.city} onChange={(city) => set({ city })} /></Field></Fields>
        <Field label="Antwort bis"><DateInput value={draft.replyBy} onChange={(replyBy) => replyBy && set({ replyBy })} /></Field>
        <Field label="Unsere Konten dazu" hint="Ihr Saldo steht später neben der Antwort"><AccountInput value="" onChange={(nr) => nr && !draft.accounts.includes(nr) && set({ accounts: [...draft.accounts, nr] })} /></Field>
        {draft.accounts.length > 0 && <div className="flex flex-wrap gap-2">{draft.accounts.map((nr) => <Button key={nr} size="sm" icon={X} aria-label={`Konto ${nr} entfernen`} onClick={() => set({ accounts: draft.accounts.filter((x) => x !== nr) })}>{nr}</Button>)}</div>}
        {error && <Callout tone="bad">{error}</Callout>}
      </Form>
    </Dialog>
  )
}

const results = { agreed: 'Stimmt überein', differs: 'Weicht ab', none: 'Keine Antwort' } as const
function AnswerDialog({ row, onClose }: { row: Request; onClose: () => void }) {
  const client = useClient()
  const [draft, setDraft] = useState({ result: (row.result ?? 'agreed') as keyof typeof results, answeredAt: row.answeredAt ?? today(), note: row.note ?? '', accounts: row.accounts.map((a) => ({ account: a.account, theirs: a.theirs })) })
  const [document, setDocument] = useState(row.documentId)
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const save = api.audit.answerRequest.useMutation({ onSuccess: onClose, onError: (e) => (setError(e), true) })
  const set = (change: Partial<typeof draft>) => (setDraft({ ...draft, ...change }), setError(null))
  const answered = draft.result !== 'none'
  const attach = ([f]: File[]) => f && upload<{ documentId: number }>(`audit/${client.id}/request/${row.id}/answer`, [f]).then((r) => setDocument(r.documentId), (e: Error) => toast(e.message, 'bad'))
  return (
    <Dialog open onClose={onClose} title={`Antwort: ${row.name}`} hint={requestKinds[row.kind]} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="answer" busy={save.isPending}>Speichern</Button></>}>
      <Form id="answer" className="grid gap-3.5" onSubmit={() => save.mutate({ clientId: client.id, id: row.id, ...draft, answeredAt: answered ? draft.answeredAt : null })}>
        <Segmented label="Ergebnis" value={draft.result} onChange={(result) => set({ result })} items={(Object.keys(results) as (keyof typeof results)[]).map((value) => ({ value, label: results[value] }))} />
        {answered && <Field label="Antwort vom" error={error?.field === 'answeredAt' ? error.message : undefined}><DateInput value={draft.answeredAt} onChange={(answeredAt) => answeredAt && set({ answeredAt })} /></Field>}
        {answered && row.accounts.map((a, n) => (
          <Fields key={a.account}>
            <Field label={`${a.account} ${a.name}, hier`}><div className="h-[34px] flex items-center"><Money cents={a.ours} /></div></Field>
            <Field label="Laut Antwort" hint={n === 0 ? 'Schulden mit Minus' : undefined}><MoneyInput value={draft.accounts[n]!.theirs} onChange={(theirs) => set({ accounts: draft.accounts.map((x, i) => (i === n ? { ...x, theirs } : x)) })} /></Field>
          </Fields>
        ))}
        <Field label={draft.result === 'none' ? 'Wie wurde stattdessen geprüft?' : draft.result === 'differs' ? 'Woher kommt die Differenz?' : 'Vermerk'} error={error?.field === 'note' ? error.message : undefined}><TextArea rows={3} value={draft.note} onChange={(note) => set({ note })} /></Field>
        {document !== null ? <Button icon={FileText} href={documentUrl(client.id, document)}>Antwortschreiben ansehen</Button> : <DropZone compact multiple={false} onFiles={(files) => void attach(files)}>Antwortschreiben ablegen</DropZone>}
        {error && !['answeredAt', 'note'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
      </Form>
    </Dialog>
  )
}
