import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { channels } from '~/server/modules/practice/kinds.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Button, Callout, confirm, Dialog, Field, Fields, Form, Menu, Preview, Select, Sheet, TextArea, TextInput } from '../../kit/index.ts'
import { Actions, ClientInput } from './parts.tsx'

type Item = Out<'practice', 'postItem'>

/** A draft with its page beside it, or the filed letter. */
export function LetterSheet({ item, onClose }: { item: Item; onClose: () => void }) {
  const mayWrite = useCan('kanzlei:write')
  const draft = item.status === 'draft'
  const [form, setForm] = useState({ address: item.address, email: item.email ?? '', subject: item.subject, body: item.body ?? '' })
  const [dirty, setDirty] = useState(false)
  const [version, setVersion] = useState(0)
  const [mailing, setMailing] = useState(false)
  const [error, setError] = useState('')
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setDirty(true), setError(''))
  const address = (change: Partial<typeof form.address>) => set({ address: { ...form.address, ...change } })
  const fail = { onError: (e: Error) => (setError(e.message), true) }
  const save = api.practice.saveLetter.useMutation({ onSuccess: () => (setDirty(false), setVersion(version + 1)), ...fail })
  const issue = api.practice.issueLetters.useMutation({ success: 'Verschickt. Das PDF liegt in der Akte.', onSuccess: onClose, ...fail })
  const remove = api.practice.removeLetter.useMutation({ success: 'Entwurf gelöscht.', onSuccess: onClose })
  const input = () => ({ id: item.id, ...form, email: form.email || null })
  /** Saves first; false when the server refused. */
  const kept = async () => !dirty || (await save.mutateAsync(input()).then(() => true, () => false))
  const send = async (channel: Item['channel']) => (await kept()) && issue.mutate({ ids: [item.id], channel })
  const file = fileUrl(`/practice/post/${item.id}/file`)
  const missing = dirty ? [] : item.missing
  return (
    <>
      <Sheet open size="xl" title={item.subject.split('\n')[0]} hint={[item.clientName, item.sentAt && `${channels[item.channel]}, ${formatDate(item.sentAt.slice(0, 10))}`].filter(Boolean).join(', ')}
        onClose={async () => (!dirty || (await confirm({ title: 'Änderungen verwerfen?', text: 'Der Entwurf bleibt, wie er zuletzt gespeichert wurde.', action: 'Verwerfen', danger: true }))) && onClose()}
        footer={mayWrite && <Actions>
          {draft && <Button look="quiet" icon={Trash2} aria-label="Entwurf löschen" onClick={async () => (await confirm({ title: 'Entwurf löschen?', action: 'Löschen', danger: true })) && remove.mutate({ ids: [item.id] })} />}
          {draft && <Button disabled={!dirty} busy={save.isPending} onClick={() => save.mutate(input())}>Speichern</Button>}
          <Button onClick={async () => (await kept()) && setMailing(true)}>Per E-Mail senden</Button>
          {draft ? <Menu trigger={(p) => <Button look="primary" busy={issue.isPending} {...p}>Als verschickt ablegen</Button>} items={(['post', 'elster', 'besst', 'portal', 'fax', 'hand'] as const).map((channel) => ({ label: channels[channel], onSelect: () => send(channel) }))} /> : <Button href={`${file}?download=1`}>PDF laden</Button>}
        </Actions>}>
        {draft ? (
          <div className="grid gap-6 lg:grid-cols-2 h-full">
            <Form className="grid gap-3.5 content-start" onSubmit={() => save.mutate(input())}>
              {error && <Callout tone="bad">{error}</Callout>}
              {missing.length > 0 && <Callout tone="warn" title="Im Brief fehlt noch etwas">Bitte die Stellen in eckigen Klammern ausfüllen: {missing.join(', ')}.</Callout>}
              <Fields>
                <Field label="Empfänger"><TextInput value={form.address.name} onChange={(name) => address({ name })} /></Field>
                <Field label="Zu Händen"><TextInput value={form.address.contact} onChange={(contact) => address({ contact })} /></Field>
                <Field label="Straße"><TextInput value={form.address.street} onChange={(street) => address({ street })} /></Field>
                <Field label="Ort"><div className="grid grid-cols-[84px_1fr] gap-2"><TextInput aria-label="Postleitzahl" value={form.address.zip} onChange={(zip) => address({ zip })} /><TextInput value={form.address.city} onChange={(city) => address({ city })} /></div></Field>
              </Fields>
              <Field label="Betreff"><TextArea rows={form.subject.includes('\n') ? 2 : 1} value={form.subject} onChange={(subject) => set({ subject })} /></Field>
              <Field label="Text" hint="Leerzeile trennt Absätze, ein Strich am Zeilenanfang macht eine Aufzählung."><TextArea rows={18} value={form.body} onChange={(body) => set({ body })} /></Field>
            </Form>
            <Preview key={version} url={`${file}?v=${version}`} mime="application/pdf" name={item.subject} className="min-h-[70vh] max-lg:hidden" />
          </div>
        ) : <Preview url={file} mime={item.mime ?? 'application/pdf'} name={item.fileName ?? item.subject} className="min-h-[75vh] h-full" />}
      </Sheet>
      {mailing && <MailLetter item={item} to={form.email} onClose={() => setMailing(false)} onDone={onClose} />}
    </>
  )
}

function MailLetter({ item, to: initial, onClose, onDone }: { item: Item; to: string; onClose: () => void; onDone: () => void }) {
  const [to, setTo] = useState(initial)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const send = api.practice.mailLetter.useMutation({ success: 'E-Mail verschickt.', onSuccess: onDone, onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open onClose={onClose} title="Brief per E-Mail" hint="Das Schreiben hängt als PDF an." footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="letter-mail" look="primary" busy={send.isPending} disabled={!item.mailReady}>Senden</Button></>}>
      <Form id="letter-mail" className="grid gap-3.5" onSubmit={() => send.mutate({ id: item.id, to, text })}>
        {!item.mailReady && <Callout tone="warn">Es ist noch kein Postausgang eingerichtet. Das geht in der Verwaltung unter E-Mail.</Callout>}
        {error && <Callout tone="bad">{error}</Callout>}
        <Field label="An"><TextInput autoFocus type="email" value={to} onChange={(v) => (setTo(v), setError(''))} /></Field>
        <Field label="Nachricht" hint="Leer lassen für einen kurzen Standardtext."><TextArea rows={5} value={text} onChange={setText} /></Field>
        <p className="text-sm text-muted">Vertrauliches besser über das Mandantenportal: Eine E-Mail ist ohne Verschlüsselung für Dritte lesbar.</p>
      </Form>
    </Dialog>
  )
}

/** Picks a template; more than one client makes a serial letter. */
export function NewLetter({ clientId = null, clientIds, postId, deadlineId, suggested, onClose }: { clientId?: number | null; clientIds?: number[]; postId?: number; deadlineId?: number | null; suggested?: string; onClose: () => void }) {
  const [, navigate] = useLocation()
  const [client, setClient] = useState(clientId)
  const [key, setKey] = useState(suggested ?? '')
  const [subject, setSubject] = useState('')
  const [error, setError] = useState('')
  const { data } = api.practice.letterTemplates.use()
  const fail = { onError: (e: Error) => (setError(e.message), true) }
  const create = api.practice.createLetter.useMutation({ onSuccess: (o) => (onClose(), navigate(`/post?ansicht=ausgang&id=${o.id}`)), ...fail })
  const serial = api.practice.serialLetter.useMutation({ success: (o) => `${o.ids.length} Entwürfe liegen im Postausgang.`, onSuccess: () => (onClose(), navigate('/post?ansicht=ausgang')), ...fail })
  const submit = () => {
    if (clientIds) return key ? serial.mutate({ clientIds, templateKey: key }) : setError('Bitte eine Vorlage wählen.')
    if (!key && subject.trim().length < 2) return setError('Bitte einen Betreff nennen.')
    create.mutate(key ? { clientId: client, templateKey: key, postId, deadlineId } : { clientId: client, templateKey: null, subject, body: '{{anrede}},\n\n\n\nMit freundlichen Grüßen\n\n{{unterzeichner}}', postId, deadlineId })
  }
  return (
    <Dialog open onClose={onClose} title={clientIds ? `Serienbrief an ${clientIds.length} Mandanten` : 'Brief schreiben'} hint={clientIds && 'Für jeden Mandanten entsteht ein eigener Entwurf.'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="new-letter" look="primary" busy={create.isPending || serial.isPending}>Entwurf erstellen</Button></>}>
      <Form id="new-letter" className="grid gap-3.5" onSubmit={submit}>
        {error && <Callout tone="bad">{error}</Callout>}
        {!clientIds && <Field label="Mandant"><ClientInput value={client} onChange={(id) => (setClient(id), setError(''))} none="Ohne Mandant" /></Field>}
        <Field label="Vorlage"><Select value={key || undefined} empty={clientIds ? 'Bitte wählen' : 'Freier Brief'} onChange={(k) => (setKey(k), setError(''))} options={(data ?? []).filter((t) => !t.archived).map((t) => ({ value: t.key, label: `${t.name}${t.recipient === 'office' ? ' (an das Finanzamt)' : ''}` }))} /></Field>
        {!clientIds && !key && <Field label="Betreff"><TextInput value={subject} onChange={(v) => (setSubject(v), setError(''))} /></Field>}
      </Form>
    </Dialog>
  )
}
