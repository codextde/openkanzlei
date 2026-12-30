import { CheckCircle2, Circle, Download, Landmark, MoreHorizontal, Plus } from 'lucide-react'
import { useState } from 'react'
import { addDays, today } from '~/core/dates.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, Card, confirm, cx, DateInput, Details, Dialog, Empty, Field, Fields, Form, Menu, Sheet, Spinner, Switch, TextInput } from '../../kit/index.ts'
import { moment } from './parts.tsx'

type Access = Out<'bank', 'ebics'>[number]

/** Statements and orders without files: EBICS 3.0, set up in four steps. */
export function EbicsTab() {
  const client = useClient()
  const mayCommit = useCan('bank:commit')
  const { data } = api.bank.ebics.use({ clientId: client.id })
  const [open, setOpen] = useState<Access | 'new' | null>(null)
  if (!data) return <Spinner />
  return (
    <>
      <Callout title="Dafür braucht der Mandant einen EBICS-Vertrag mit seiner Bank">
        OpenKanzlei spricht EBICS 3.0 (H005): Auszüge kommen täglich von selbst, Zahlungsdateien gehen direkt zur Bank. Geprüft ist das gegen die amtlichen Schemas und eine nachgestellte Bank, noch nicht gegen eine echte. Fragen Sie vor dem Start nach einem Testzugang und senden Sie als Erstes einen kleinen Betrag. Ohne EBICS geht alles mit Dateien aus dem Onlinebanking.
      </Callout>
      {data.length === 0 ? <Card><Empty icon={Landmark} title="Noch kein Bankzugang" action={mayCommit && <Button look="primary" onClick={() => setOpen('new')}>Bankzugang anlegen</Button>}>Adresse, Host-ID, Kunden-ID und Teilnehmer-ID stehen im Schreiben der Bank.</Empty></Card> : data.map((a) => <AccessCard key={a.id} a={a} onEdit={() => setOpen(a)} />)}
      {data.length > 0 && mayCommit && <div><Button icon={Plus} onClick={() => setOpen('new')}>Weiterer Bankzugang</Button></div>}
      {open && <AccessSheet access={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </>
  )
}

function AccessCard({ a, onEdit }: { a: Access; onEdit: () => void }) {
  const client = useClient()
  const mayCommit = useCan('bank:commit')
  const mayWrite = useCan('bank:write')
  const [range, setRange] = useState(false)
  const id = { clientId: client.id, id: a.id }
  const send = api.bank.sendEbicsKeys.useMutation({ success: (text) => text })
  const keys = api.bank.fetchEbicsKeys.useMutation({ success: (text) => text })
  const accept = api.bank.confirmEbicsKeys.useMutation({ success: 'Der Bankzugang ist fertig.' })
  const fetchNow = api.bank.fetchEbics.useMutation({ success: (text) => text })
  const reset = api.bank.resetEbics.useMutation({ success: 'Die Schlüssel sind gelöscht. Sie können neu beginnen.' })
  const remove = api.bank.removeEbics.useMutation({ success: 'Der Bankzugang ist gelöscht.' })
  const at = ['new', 'sent', 'keys', 'ready'].indexOf(a.state)
  const steps: [string, React.ReactNode, React.ReactNode][] = [
    ['Schlüssel erzeugen und übertragen', 'OpenKanzlei erzeugt drei Schlüsselpaare. Die geheimen Teile bleiben verschlüsselt auf diesem Server.', <Button key="1" look="primary" busy={send.isPending} onClick={() => send.mutate(id)}>Schlüssel übertragen</Button>],
    ['Brief unterschreiben und zur Bank schicken', 'Mit dem Brief weist sich der Teilnehmer aus. Die Bank schaltet ihn danach frei, das dauert meist einige Tage.', <span key="2" className="flex flex-wrap gap-2"><Button look="primary" icon={Download} href={fileUrl(`bank/${client.id}/ebics/${a.id}/letter`)}>Brief als PDF</Button><Button busy={keys.isPending} onClick={() => keys.mutate(id)}>Die Bank hat freigeschaltet</Button></span>],
    ['Schlüssel der Bank vergleichen', 'Die Hashwerte müssen mit denen im Schreiben oder auf der Website der Bank übereinstimmen.', <div key="3" className="grid gap-3">{a.hashes.map((h) => <Hash key={h.name} h={h} />)}<span className="flex gap-2"><Button look="primary" busy={accept.isPending} onClick={() => accept.mutate(id)}>Stimmt überein</Button><Button busy={keys.isPending} onClick={() => keys.mutate(id)}>Neu abholen</Button></span></div>],
  ]
  return (
    <Card title={a.bankName} actions={mayCommit && <Menu trigger={(m) => <Button {...m} size="sm" look="quiet" icon={MoreHorizontal} aria-label="Mehr" />} items={[
      { label: 'Angaben ändern', onSelect: onEdit },
      a.state === 'ready' && { label: 'Schlüssel der Bank neu abholen', onSelect: () => keys.mutate(id) },
      a.state !== 'new' && { label: 'Brief als PDF', href: fileUrl(`bank/${client.id}/ebics/${a.id}/letter`) },
      a.hasKeys && { label: 'Neu beginnen', danger: true, onSelect: async () => (await confirm({ title: 'Mit neuen Schlüsseln beginnen?', text: 'Die Schlüssel werden gelöscht. Die Bank muss den Teilnehmer zurücksetzen und einen neuen Brief bekommen.', action: 'Neu beginnen', danger: true })) && reset.mutate(id) },
      { label: 'Bankzugang löschen', danger: true, onSelect: async () => (await confirm({ title: 'Bankzugang löschen?', text: 'Eingelesene Auszüge bleiben erhalten.', action: 'Löschen', danger: true })) && remove.mutate(id) },
    ]} />}>
      {a.state === 'ready' ? (
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {mayWrite && <Button look="primary" busy={fetchNow.isPending} onClick={() => fetchNow.mutate(id)}>Auszüge jetzt abholen</Button>}
            {mayWrite && <Button onClick={() => setRange(true)}>Zeitraum nachholen</Button>}
            <span className="text-muted">{a.daily ? 'Auszüge kommen einmal am Tag von selbst' : 'Kein täglicher Abruf'}{a.lastFetch && `, zuletzt ${moment(a.lastFetch)}`}.</span>
          </div>
          {a.lastError && <Callout tone="warn" title="Der letzte Abruf ging nicht">{a.lastError}</Callout>}
        </div>
      ) : (
        <ol className="grid gap-4">
          {steps.map(([title, text, action], i) => (
            <li key={title} className="flex gap-3">
              {i < at ? <CheckCircle2 size={18} className="text-good mt-0.5 shrink-0" /> : <Circle size={18} className={cx('mt-0.5 shrink-0', i === at ? 'text-accent' : 'text-faint')} />}
              <div className="min-w-0 grid gap-2 justify-items-start"><div><div className={cx('font-medium', i !== at && 'text-muted')}>{title}</div>{i === at && <div className="text-muted">{text}</div>}</div>{i === at && mayCommit && action}</div>
            </li>
          ))}
        </ol>
      )}
      {a.log.length > 0 && <div className="mt-4"><Details label="Verlauf"><div className="grid gap-1.5">{a.log.map((l) => <div key={l.id} className="flex gap-3"><span className="text-muted whitespace-nowrap">{moment(l.at)}</span><span className={cx('min-w-0', !l.ok && 'text-warn')}><span className="font-medium">{l.action}</span>: {l.text}{l.byName && <span className="text-muted"> ({l.byName})</span>}</span></div>)}</div></Details></div>}
      {range && <RangeDialog busy={fetchNow.isPending} onClose={() => setRange(false)} onFetch={(from, to) => fetchNow.mutate({ ...id, from, to }, { onSuccess: () => setRange(false) })} />}
    </Card>
  )
}

const Hash = ({ h }: { h: Access['hashes'][number] }) => (
  <div>
    <div className="font-medium">{h.name === 'X002' ? 'Authentifikation (X002)' : 'Verschlüsselung (E002)'}</div>
    {h.certificate && <div className="text-sm"><span className="text-muted">Zertifikat, SHA-256</span><div className="font-mono break-words">{h.certificate}</div></div>}
    <div className="text-sm"><span className="text-muted">Öffentlicher Schlüssel, SHA-256</span><div className="font-mono break-words">{h.key}</div></div>
  </div>
)

function RangeDialog({ busy, onFetch, onClose }: { busy: boolean; onFetch: (from: string, to: string) => void; onClose: () => void }) {
  const [from, setFrom] = useState<string | null>(addDays(today(), -30))
  const [to, setTo] = useState<string | null>(today())
  return (
    <Dialog open size="sm" onClose={onClose} title="Zeitraum nachholen" hint="Was schon da ist, wird nicht doppelt angelegt." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="range" busy={busy}>Abholen</Button></>}>
      <Form id="range" onSubmit={() => from && to && onFetch(from, to)}><Fields><Field label="Von"><DateInput value={from} onChange={setFrom} /></Field><Field label="Bis"><DateInput value={to} onChange={setTo} /></Field></Fields></Form>
    </Dialog>
  )
}

function AccessSheet({ access: a, onClose }: { access: Access | null; onClose: () => void }) {
  const client = useClient()
  const [bankName, setBankName] = useState(a?.bankName ?? '')
  const [url, setUrl] = useState(a?.url ?? 'https://')
  const [hostId, setHostId] = useState(a?.hostId ?? '')
  const [partnerId, setPartnerId] = useState(a?.partnerId ?? '')
  const [userId, setUserId] = useState(a?.userId ?? '')
  const [daily, setDaily] = useState(a ? Boolean(a.daily) : true)
  const [transport, setTransport] = useState(a ? Boolean(a.transport) : true)
  const [error, setError] = useState<{ field?: string; text: string } | null>(null)
  const problem = (field: string) => error?.field === field && error.text
  const save = api.bank.saveEbics.useMutation({ success: 'Bankzugang gespeichert.', onSuccess: onClose, onError: (e) => (setError({ field: e.field, text: e.message }), Boolean(e.field)) })
  const fixed = Boolean(a && a.state !== 'new')
  return (
    <Sheet open onClose={onClose} title={a ? a.bankName : 'Bankzugang'} hint="Die Angaben stehen im EBICS-Schreiben der Bank." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="ebics" busy={save.isPending}>Speichern</Button></>}>
      <Form id="ebics" className="grid gap-3.5" onSubmit={() => (setError(null), save.mutate({ clientId: client.id, id: a?.id, bankName, url, hostId, partnerId, userId, daily, transport }))}>
        <Field label="Bank" error={problem('bankName')}><TextInput value={bankName} onChange={setBankName} maxLength={80} /></Field>
        <Field label="Adresse des Bankrechners" error={problem('url')} hint={fixed ? 'Adresse und Kennungen stehen fest, seit die Schlüssel bei der Bank sind.' : undefined}><TextInput value={url} disabled={fixed} onChange={setUrl} maxLength={300} /></Field>
        <Fields columns={3}>
          <Field label="Host-ID" error={problem('hostId')}><TextInput value={hostId} disabled={fixed} onChange={setHostId} maxLength={35} /></Field>
          <Field label="Kunden-ID" error={problem('partnerId')}><TextInput value={partnerId} disabled={fixed} onChange={setPartnerId} maxLength={35} /></Field>
          <Field label="Teilnehmer-ID" error={problem('userId')}><TextInput value={userId} disabled={fixed} onChange={setUserId} maxLength={35} /></Field>
        </Fields>
        <Switch checked={daily} onChange={setDaily} label="Auszüge täglich abholen" />
        <Switch checked={transport} onChange={setTransport} label="Zahlungen nur einreichen" hint="Freigegeben wird in der App oder im Portal der Bank. Aus: Die elektronische Unterschrift von OpenKanzlei gibt den Auftrag gleich frei, wenn der Vertrag das zulässt." />
      </Form>
    </Sheet>
  )
}
