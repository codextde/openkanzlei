import { useState } from 'react'
import { Copy, Plus, Webhook } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, Checkbox, confirm, Dialog, Empty, Field, Page, Sheet, Switch, Table, Tabs, TextInput } from '../../kit/index.ts'
import { when } from '../portal/parts.tsx'
import { ApiReference } from './ApiReference.tsx'
import { copy } from './InviteDialog.tsx'

type Hooks = Out<'system', 'webhooks'>
type Hook = Hooks['hooks'][number]
type Event = Hook['events'][number]

export default function InterfacesPage() {
  const [tab, setTab] = useState<'api' | 'webhooks'>('api')
  const hooks = api.system.webhooks.use()
  const [open, setOpen] = useState<Hook | 'new' | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  return (
    <Page title="API und Webhooks" hint="Eigene Programme und andere Dienste anbinden" actions={tab === 'webhooks' && <Button look="primary" icon={Plus} onClick={() => setOpen('new')}>Webhook anlegen</Button>}>
      <Tabs value={tab} onChange={setTab} items={[{ value: 'api', label: 'API' }, { value: 'webhooks', label: 'Webhooks', count: hooks.data?.hooks.length }]} />
      {tab === 'api' ? <ApiReference /> : (
        <Card flush>
          <Table rows={hooks.data?.hooks} rowKey={(h) => h.id} onRow={setOpen} empty={<Empty icon={Webhook} title="Noch kein Webhook">OpenKanzlei ruft eine Adresse auf, sobald etwas geschieht, zum Beispiel wenn ein Mandant freigibt. Übertragen werden nur Nummern, keine Inhalte.</Empty>} columns={[
            { key: 'name', label: 'Name', render: (h) => <span className="block py-1.5"><span className="block font-medium">{h.name}</span><span className="block text-sm text-muted truncate max-w-[46ch]">{h.url}</span></span> },
            { key: 'events', label: 'Ereignisse', wide: true, render: (h) => h.events.map((e) => hooks.data!.events[e]).join(', ') },
            { key: 'last', label: 'Zuletzt', width: 190, wide: true, render: (h) => (h.lastAt ? `${when(h.lastAt)}, ${h.lastAnswer}` : 'noch nie') },
            { key: 'state', label: 'Stand', width: 130, render: (h) => (!h.active ? <Badge>aus</Badge> : h.failed ? <Badge tone="bad">{h.failed} fehlgeschlagen</Badge> : h.waiting ? <Badge tone="warn">{h.waiting} warten</Badge> : <Badge tone="good">bereit</Badge>) },
          ]} />
        </Card>
      )}
      {open && <HookSheet hook={open === 'new' ? null : (hooks.data?.hooks.find((h) => h.id === open.id) ?? open)} events={hooks.data!.events} onClose={() => setOpen(null)} onCreated={(s) => (setOpen(null), setSecret(s))} />}
      <Dialog open={secret !== null} title="Schlüssel für die Prüfung" hint="Er wird nur jetzt angezeigt." onClose={() => setSecret(null)} footer={<Button onClick={() => setSecret(null)}>Fertig</Button>}>
        <div className="grid gap-3">
          <TextInput readOnly value={secret} onChange={() => {}} onFocus={(e) => e.target.select()} />
          <div><Button look="primary" icon={Copy} onClick={() => copy(secret!, 'Schlüssel kopiert')}>Kopieren</Button></div>
          <p className="text-muted">Jeder Aufruf trägt den Kopf „X-OpenKanzlei-Signature: t=…,v1=…“. v1 ist HMAC-SHA256 über Zeit, Punkt und Inhalt mit diesem Schlüssel. So erkennt der Empfänger, dass der Aufruf wirklich von hier kommt.</p>
        </div>
      </Dialog>
    </Page>
  )
}

function HookSheet({ hook, events, onClose, onCreated }: { hook: Hook | null; events: Hooks['events']; onClose: () => void; onCreated: (secret: string) => void }) {
  const [name, setName] = useState(hook?.name ?? '')
  const [url, setUrl] = useState(hook?.url ?? 'https://')
  const [chosen, setChosen] = useState<Event[]>(hook?.events ?? [])
  const [active, setActive] = useState(hook?.active ?? true)
  const [error, setError] = useState<{ field?: string; text: string }>()
  const [result, setResult] = useState<{ ok: boolean; answer: string }>()
  const deliveries = api.system.deliveries.use(hook ? { id: hook.id } : false)
  const save = api.system.saveWebhook.useMutation({ success: 'Gespeichert', onSuccess: (r) => (r.secret ? onCreated(r.secret) : onClose()), onError: (e) => (setError({ field: e.field, text: e.message }), true) })
  const test = api.system.testWebhook.useMutation({ onSuccess: setResult })
  const retry = api.system.retryDelivery.useMutation({ success: 'Wird in der nächsten Minute noch einmal versucht' })
  const remove = api.system.deleteWebhook.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  return (
    <Sheet open size="lg" title={hook ? hook.name : 'Webhook anlegen'} onClose={onClose} footer={<>
      {hook && <Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: 'Webhook löschen?', action: 'Löschen', danger: true })) && remove.mutate({ id: hook.id })}>Löschen</Button>}
      <Button onClick={onClose}>Abbrechen</Button>
      <Button look="primary" busy={save.isPending} onClick={() => (setError(undefined), save.mutate({ id: hook?.id, name, url, events: chosen, active }))}>Speichern</Button>
    </>}>
      <div className="grid gap-4">
        <Field label="Name"><TextInput autoFocus value={name} onChange={setName} placeholder="Zapier, eigenes Programm" /></Field>
        <Field label="Adresse" hint="Nur https und nur öffentliche Server, keine Geräte im eigenen Netz." error={error?.field === 'url' && error.text}><TextInput value={url} onChange={setUrl} /></Field>
        <fieldset><legend className="text-sm font-medium text-muted mb-1">Ereignisse</legend>{(Object.entries(events) as [Event, string][]).map(([key, label]) => <Checkbox key={key} checked={chosen.includes(key)} onChange={(on) => setChosen(on ? [...chosen, key] : chosen.filter((e) => e !== key))} label={<>{label} <span className="text-faint text-sm">{key}</span></>} />)}</fieldset>
        <Switch checked={active} onChange={setActive} label="Eingeschaltet" />
        {error && error.field !== 'url' && <Callout tone="bad">{error.text}</Callout>}
        {hook && <div className="grid gap-2"><div><Button busy={test.isPending} onClick={() => (setResult(undefined), test.mutate({ id: hook.id }))}>Test abschicken</Button></div>{result && <Callout tone={result.ok ? 'good' : 'bad'}>{result.answer}</Callout>}</div>}
        {hook && (
          <section>
            <h3 className="font-semibold mb-2">Letzte Aufrufe</h3>
            <div className="border border-line rounded-lg"><Table height={320} rows={deliveries.data} rowKey={(d) => d.id} empty={<Empty title="Noch keine" />} columns={[
              { key: 'at', label: 'Zeit', width: 100, render: (d) => when(d.at) },
              { key: 'event', label: 'Ereignis' },
              { key: 'answer', label: 'Ergebnis', render: (d) => (d.status === 'waiting' && !d.attempts ? 'wartet' : d.answer) },
              { key: 'status', label: '', width: 130, render: (d) => (d.status === 'sent' ? <Badge tone="good">angekommen</Badge> : d.status === 'failed' ? <Button size="sm" onClick={() => retry.mutate({ id: d.id })}>Noch einmal</Button> : <Badge tone="warn">{d.attempts} Versuche</Badge>) },
            ]} /></div>
          </section>
        )}
      </div>
    </Sheet>
  )
}
