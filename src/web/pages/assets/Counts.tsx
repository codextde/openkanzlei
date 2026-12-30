import { useState } from 'react'
import { Camera, Check, ClipboardList, FileText, MoreHorizontal, Plus, QrCode, X } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, DateInput, Dialog, Empty, Field, Fields, Form, Menu, Progress, Segmented, Select, Spacer, Spinner, TextInput, toast, Toolbar } from '../../kit/index.ts'
import { useShown } from '../../lib/shown.ts'
import { AssetsFrame } from './parts.tsx'
import { canScan, Scanner } from './Scanner.tsx'

type Count = Out<'assets', 'count'>
type Item = Count['items'][number]
const conditions = ['neu', 'gut', 'gebraucht', 'beschädigt', 'unbrauchbar']
/** A label holds a link that ends with the number. */
const numberOf = (text: string) => decodeURIComponent(text.match(/[?&]nr=([^&]+)/)?.[1] ?? text).trim()

export default function Counts() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [params, setParams] = useSearchParams()
  const [starting, setStarting] = useState(false)
  const { data: counts } = api.assets.counts.use({ clientId: client.id })
  const chosen = useShown<number>((shown) => (counts?.find((c) => c.id === Number(params.get('id'))) ?? counts?.find((c) => c.id === shown) ?? counts?.find((c) => c.status === 'open') ?? counts?.[0])?.id)
  const { data: count } = api.assets.count.use(chosen ? { clientId: client.id, id: chosen } : false)
  const close = api.assets.closeCount.useMutation({ success: 'Inventur abgeschlossen. Orte und Zustände stehen im Verzeichnis.' })
  if (!counts || (chosen && !count)) return <AssetsFrame><Spinner /></AssetsFrame>
  const open = count?.items.filter((i) => !i.result).length ?? 0
  const finish = async () => {
    if (await confirm({ title: 'Inventur abschließen?', text: 'Gefundene Orte und Zustände werden in das Verzeichnis übernommen. Danach lässt sich an dieser Inventur nichts mehr ändern.', action: 'Abschließen' })) close.mutate({ clientId: client.id, id: count!.id })
  }
  return (
    <AssetsFrame actions={count && (
      <>
        <Menu trigger={(p) => <Button {...p} icon={MoreHorizontal} aria-label="Weitere Aktionen" />} items={[
          { label: 'Etiketten drucken', icon: QrCode, href: `/api/assets/${client.id}/labels` },
          mayWrite && { label: 'Neue Inventur', icon: Plus, onSelect: () => setStarting(true) },
        ]} />
        <Button icon={FileText} href={`/api/assets/${client.id}/count/${count.id}`}>Protokoll</Button>
        {mayWrite && count.status === 'open' && <Button look={open ? 'plain' : 'primary'} disabled={open > 0} title={open ? `Noch ${open} zu prüfen` : undefined} busy={close.isPending} onClick={() => void finish()}>Abschließen</Button>}
      </>
    )}>
      {!count ? (
        <Card><Empty icon={ClipboardList} title="Noch keine Inventur" action={mayWrite && <><Button look="primary" onClick={() => setStarting(true)}>Inventur beginnen</Button><Button icon={QrCode} href={`/api/assets/${client.id}/labels`}>Etiketten drucken</Button></>}>Gehen Sie mit dem Telefon durch den Betrieb, scannen Sie die Etiketten und bestätigen Sie Ort und Zustand. Am Ende steht ein Protokoll.</Empty></Card>
      ) : (
        <>
          {counts.length > 1 && <Toolbar><Select className="w-auto!" aria-label="Inventur" value={count.id} onChange={(id) => setParams({ id: String(id) }, { replace: true })} options={counts.map((c) => ({ value: c.id, label: `${c.name}, ${formatDate(c.date)}` }))} /></Toolbar>}
          <Running key={count.id} count={count} scanned={count.status === 'open' ? params.get('nr') : null} onScanned={() => setParams(count.id === counts.find((c) => c.status === 'open')?.id ? {} : { id: String(count.id) }, { replace: true })} />
        </>
      )}
      {starting && <StartDialog onClose={() => setStarting(false)} onDone={(id) => (setStarting(false), setParams({ id: String(id) }))} />}
    </AssetsFrame>
  )
}

function Running({ count, scanned, onScanned }: { count: Count; scanned: string | null; onScanned: () => void }) {
  const mayWrite = useCan('rewe:write') && count.status === 'open'
  const left = count.items.filter((i) => !i.result)
  const missing = count.items.filter((i) => i.result === 'missing')
  const [view, setView] = useState<'open' | 'found' | 'missing'>(left.length ? 'open' : 'found')
  const [typed, setTyped] = useState('')
  const [camera, setCamera] = useState(false)
  const find = (text: string) => count.items.find((i) => i.number.toLowerCase() === numberOf(text).toLowerCase()) ?? null
  const [item, setItem] = useState<Item | null>(() => (scanned ? find(scanned) : null))
  const pick = (text: string) => {
    const hit = find(text)
    if (hit) setItem(hit)
    else toast(`Die Nummer ${numberOf(text)} gehört nicht zu dieser Inventur.`, 'bad')
    setTyped('')
  }
  const done = count.items.length - left.length
  const shown = view === 'open' ? left : count.items.filter((i) => i.result === view)
  return (
    <>
      {scanned && !find(scanned) && <Callout tone="warn" title={`Die Nummer ${numberOf(scanned)} gehört nicht zu dieser Inventur.`}>Vielleicht ist die Anlage schon abgegangen oder erst nach dem Stichtag gekommen.</Callout>}
      <Card title={`${count.name}, Stichtag ${formatDate(count.date)}`} actions={count.status === 'closed' && <Badge tone="good">abgeschlossen am {formatDate(count.closedAt?.slice(0, 10))}</Badge>}>
        <div className="grid grid-cols-1 gap-4">
          <div>
            <div className="flex justify-between mb-1.5"><span className="font-medium">{done} von {count.items.length} geprüft</span>{missing.length > 0 && <span className="text-bad">{missing.length} nicht gefunden</span>}</div>
            <Progress value={count.items.length ? done / count.items.length : 1} tone={left.length ? 'accent' : 'good'} />
          </div>
          {mayWrite && (
            <Form onSubmit={() => typed.trim() && pick(typed)} className="grid grid-cols-1 gap-1.5">
              <div className="flex gap-2">
                <TextInput autoFocus={!scanned} aria-label="Inventarnummer" className="max-w-72" placeholder="Inventarnummer" enterKeyHint="go" value={typed} onChange={setTyped} />
                <Button type="submit">Prüfen</Button>
                {canScan() && <Button icon={Camera} aria-label="Etikett scannen" onClick={() => setCamera(true)} />}
              </div>
              <p className="text-sm text-faint">Am Telefon genügt die Kamera-App: Das Etikett öffnet die Anlage hier. Handscanner tippen die Nummer in das Feld.</p>
            </Form>
          )}
        </div>
      </Card>
      <Toolbar>
        <Segmented value={view} onChange={setView} label="Stand" items={[{ value: 'open', label: `Offen ${left.length}` }, { value: 'found', label: `Gefunden ${done - missing.length}` }, { value: 'missing', label: `Fehlt ${missing.length}` }]} />
        <Spacer />
      </Toolbar>
      <Card flush>
        {shown.length === 0 ? <Empty icon={Check} title={view === 'open' ? 'Alles geprüft' : 'Keine Einträge'} /> : (
          <ul>
            {shown.map((i) => (
              <li key={i.assetId} className="border-b border-line last:border-0">
                <button type="button" disabled={!mayWrite} onClick={() => setItem(i)} className="flex w-full items-center gap-3 text-left px-4 py-2.5 enabled:hover:bg-hover">
                  <span className="w-14 shrink-0 text-muted">{i.number}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium truncate">{i.name}</span>
                    <span className="block text-sm text-muted">{i.result === 'found' ? <>{i.location ?? 'ohne Standort'}{i.expected !== i.location && <span className="text-warn"> statt {i.expected ?? 'ohne Standort'}</span>}{i.condition && `, ${i.condition}`}</> : i.expected ?? 'ohne Standort'}{i.note && ` · ${i.note}`}</span>
                  </span>
                  {i.at && <span className="hidden sm:block text-sm text-faint">{formatDate(i.at.slice(0, 10))} {i.by}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {camera && <Scanner onClose={() => setCamera(false)} onRead={(text) => (setCamera(false), pick(text))} />}
      {item && <ConfirmDialog count={count} item={item} onClose={() => (setItem(null), scanned && onScanned())} />}
    </>
  )
}

function ConfirmDialog({ count, item, onClose }: { count: Count; item: Item; onClose: () => void }) {
  const client = useClient()
  const places = [...new Set(count.items.flatMap((i) => i.location ?? i.expected ?? []))].sort()
  const [i, set] = useState({ location: item.location ?? item.expected ?? '', condition: item.condition ?? 'gut', note: item.note ?? '' })
  const save = api.assets.confirmAsset.useMutation({ success: (r) => `${r.number} ${r.name} geprüft`, onSuccess: onClose })
  const clear = api.assets.clearConfirmation.useMutation({ onSuccess: onClose })
  const send = (result: 'found' | 'missing') => save.mutate({ clientId: client.id, countId: count.id, number: item.number, result, location: i.location || null, condition: result === 'found' ? i.condition : null, note: i.note || null })
  return (
    <Dialog open size="sm" onClose={onClose} title={item.name} hint={`Inventarnummer ${item.number}`}
      footer={
        <>
          {item.result && <Button look="quiet" onClick={() => clear.mutate({ clientId: client.id, countId: count.id, assetId: item.assetId })}>Zurücksetzen</Button>}
          <Button icon={X} busy={save.isPending} onClick={() => send('missing')}>Fehlt</Button>
          <Button look="primary" icon={Check} type="submit" form="found" busy={save.isPending}>Vorhanden</Button>
        </>
      }>
      <Form id="found" className="grid grid-cols-1 gap-3.5" onSubmit={() => send('found')}>
        <Field label="Standort"><TextInput list="places" value={i.location} onChange={(location) => set({ ...i, location })} /></Field>
        <datalist id="places">{places.map((p) => <option key={p} value={p} />)}</datalist>
        <Field label="Zustand"><Select value={i.condition} onChange={(condition) => set({ ...i, condition })} options={conditions.map((c) => ({ value: c, label: c }))} /></Field>
        <Field label="Notiz"><TextInput value={i.note} onChange={(note) => set({ ...i, note })} /></Field>
      </Form>
    </Dialog>
  )
}

function StartDialog({ onClose, onDone }: { onClose: () => void; onDone: (id: number) => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const [i, set] = useState({ name: `Inventur ${year.name}`, date: today() < year.end ? today() : year.end })
  const save = api.assets.startCount.useMutation({ success: 'Inventur begonnen', onSuccess: (r) => onDone(r.id) })
  return (
    <Dialog open size="sm" onClose={onClose} title="Inventur beginnen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="start" busy={save.isPending}>Beginnen</Button></>}>
      <Form id="start" onSubmit={() => save.mutate({ clientId: client.id, ...i })}>
        <Fields columns={1}>
          <Field label="Name"><TextInput value={i.name} onChange={(name) => set({ ...i, name })} /></Field>
          <Field label="Stichtag" hint="Gezählt wird, was an diesem Tag im Bestand war."><DateInput value={i.date} onChange={(d) => d && set({ ...i, date: d })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}
