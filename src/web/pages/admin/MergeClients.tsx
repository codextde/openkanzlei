import { useState } from 'react'
import { Merge } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, Combobox, Dialog, Facts, Field, Fields, Form, Spinner, Table, TextInput, toast } from '../../kit/index.ts'
import { describeCounts } from './clientCounts.ts'

type Preview = Out<'system', 'mergePreview'>

/** Joins a client that was created twice. The preview is a real merge that the server rolls back. */
export function MergeClients() {
  const [from, setFrom] = useState('')
  const [into, setInto] = useState('')
  const clients = api.clients.list.use()
  const id = (number: string) => clients.data?.find((c) => String(c.number) === number)?.id
  const pair = id(from) && id(into) ? { from: id(from)!, into: id(into)! } : null
  const preview = api.system.mergePreview.use(pair ?? false, { keepPrevious: false })
  const options = (clients.data ?? []).map((c) => ({ value: String(c.number), label: c.name, note: c.city ?? undefined }))
  return (
    <>
      <Card title="Mandanten zusammenführen">
        <div className="grid gap-4">
          <p className="max-w-[70ch] text-muted">Für einen Mandanten, der versehentlich zweimal angelegt ist. Buchungen, Belege und alles andere ziehen zum einen um, der andere wird archiviert. Das geht nur, solange bei dem, der aufgelöst wird, nichts festgeschrieben, gemeldet oder abgeschlossen ist.</p>
          <Fields>
            <Field label="Wird aufgelöst"><Combobox value={from} onChange={setFrom} options={options.filter((o) => o.value !== into)} placeholder="Nummer oder Name" /></Field>
            <Field label="Bleibt bestehen"><Combobox value={into} onChange={setInto} options={options.filter((o) => o.value !== from)} placeholder="Nummer oder Name" /></Field>
          </Fields>
        </div>
      </Card>
      {pair && preview.error && <Callout tone="bad">{preview.error.message}</Callout>}
      {pair && !preview.data && !preview.error && <Spinner label="Wird zur Probe zusammengeführt" />}
      {pair && preview.data && (preview.data.refused.length > 0 ? <Callout tone="warn" title="Diese beiden lassen sich nicht zusammenführen"><ul className="list-disc pl-4 grid gap-1">{preview.data.refused.map((r) => <li key={r}>{r}</li>)}</ul></Callout> : <Result key={`${pair.from}-${pair.into}`} preview={preview.data} onDone={() => (setFrom(''), setInto(''))} />)}
    </>
  )
}

function Result({ preview: p, onDone }: { preview: Preview; onDone: () => void }) {
  const [asking, setAsking] = useState(false)
  const counts = describeCounts(p.moved)
  const clashes = [
    ...p.partners.renumbered.map((r) => ({ key: `p${r.from}`, what: `Konto ${r.from}`, gone: r.name, result: `bekommt die Nummer ${r.to}` })),
    ...p.accounts.map((a) => ({ key: `a${a.nr}`, what: `Konto ${a.nr}`, gone: a.gone, result: `heißt weiter „${a.kept}“` })),
  ]
  return (
    <>
      <Card title={`Das zieht um zu ${p.into.number} ${p.into.name}`}>
        <div className="grid gap-5">
          {counts.length ? <Facts columns={2} items={counts} /> : <p className="text-muted">Bei {p.from.name} ist noch nichts gebucht oder abgelegt.</p>}
          {p.years.length > 0 && <p>Wirtschaftsjahre: {p.years.map((y) => <span key={y.name} className="inline-flex items-center gap-1.5 mr-3">{y.name} <Badge>{y.both ? 'haben beide' : 'kommt dazu'}</Badge></span>)}</p>}
          {p.filled.length > 0 && <p>Fehlende Stammdaten werden ergänzt: {p.filled.map((f) => `${f.label} ${f.value}`).join(', ')}.</p>}
          {p.settings.length > 0 && <p>Einstellungen, die es bisher nur bei {p.from.name} gibt, kommen mit. Sonst gelten die von {p.into.name}.</p>}
        </div>
      </Card>
      {clashes.length > 0 && (
        <Card title="Gleiche Nummer, anderer Name" flush>
          <Table rows={clashes} rowKey={(c) => c.key} columns={[{ key: 'what', label: 'Konto', width: 130 }, { key: 'gone', label: `Bei ${p.from.name}` }, { key: 'result', label: 'Danach' }]} />
        </Card>
      )}
      <Card title="Das haben beide">
        <div className="grid gap-4">
          {p.partners.same.length > 0 && <p>Gleiche Geschäftspartner werden einer: {p.partners.same.slice(0, 8).join(', ')}{p.partners.same.length > 8 && ` und ${p.partners.same.length - 8} weitere`}.</p>}
          {p.dropped.length > 0 && <p>Hier gilt der Eintrag von {p.into.name}, der andere entfällt: {p.dropped.map((d) => `${d.label} (${d.n})`).join(', ')}.</p>}
          {p.partners.same.length + p.dropped.length === 0 && <p className="text-muted">Nichts. Es entfällt kein Eintrag.</p>}
          {p.access.length > 0 && <Callout tone="warn" title={`Können danach auch ${p.into.name} sehen`}>{p.access.join(', ')}. Bitte prüfen Sie, ob das so sein soll.</Callout>}
          {p.hints.length > 0 && <Callout tone="warn" title="Bitte beachten"><ul className="list-disc pl-4 grid gap-1">{p.hints.map((h) => <li key={h}>{h}</li>)}</ul></Callout>}
          <div><Button look="primary" icon={Merge} onClick={() => setAsking(true)}>Zusammenführen</Button></div>
        </div>
      </Card>
      {asking && <Ask preview={p} onClose={() => setAsking(false)} onDone={onDone} />}
    </>
  )
}

function Ask({ preview: p, onClose, onDone }: { preview: Preview; onClose: () => void; onDone: () => void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<{ field?: string; text: string }>()
  const merge = api.system.mergeClients.useMutation({
    onSuccess: () => (toast(`${p.from.name} ist aufgelöst. Alles steht jetzt bei ${p.into.number} ${p.into.name}.`), onClose(), onDone()),
    onError: (e) => (setError({ field: e.field, text: e.message }), true),
  })
  return (
    <Dialog open size="sm" title={`${p.from.number} ${p.from.name} auflösen?`} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="danger" type="submit" form="merge" busy={merge.isPending}>Zusammenführen</Button></>}>
      <Form id="merge" className="grid gap-3.5" onSubmit={() => (setError(undefined), merge.mutate({ from: p.from.id, into: p.into.id, password }))}>
        <p className="text-muted">Alles zieht um zu {p.into.number} {p.into.name}. Das lässt sich nicht rückgängig machen. Der leere Mandant kommt ins Archiv und kann danach gelöscht werden.</p>
        <Field label="Ihr Passwort" error={error?.field === 'password' && error.text}><TextInput type="password" autoComplete="current-password" value={password} onChange={setPassword} /></Field>
        {error && error.field !== 'password' && <Callout tone="bad">{error.text}</Callout>}
      </Form>
    </Dialog>
  )
}
