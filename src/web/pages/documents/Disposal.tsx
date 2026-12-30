import { useState } from 'react'
import { ArrowLeft, FileDown, ShieldCheck, Trash2, Undo2 } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { allPages, Badge, Button, Callout, Card, Checkbox, confirm, Dialog, Empty, Facts, Field, Form, Segmented, Select, Spacer, Spinner, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { atTime, kinds, sizeOf } from './parts.tsx'
import { runStates } from './Retention.tsx'

type Run = Out<'documents', 'disposal'>
type Item = Run['items'][number]
const page = 200
const many = (n: number) => (n === 1 ? 'ein Dokument' : `${n.toLocaleString('de-DE')} Dokumente`)

/** One deletion list: check it, release it, and afterwards its proof. */
export function Disposal({ id, onBack }: { id: number; onBack: () => void }) {
  const [state, setState] = useState<'all' | Item['state']>('all')
  const [clientId, setClientId] = useState<number | null>(null)
  const [offset, setOffset] = useState(0)
  const [selected, setSelected] = useState(new Set<string | number>())
  const [dialog, setDialog] = useState<'keep' | 'submit' | 'return' | null>(null)
  const wanted = { id, state: state === 'all' ? undefined : state, clientId: clientId ?? undefined }
  const { data: run, error } = api.documents.disposal.use({ ...wanted, limit: page, offset }, { refetchInterval: 5000 })
  const clear = () => setSelected(new Set())
  const keep = api.documents.keepInDisposal.useMutation({ onSuccess: clear })
  const release = api.documents.releaseDisposal.useMutation({ success: 'Freigegeben. Das Löschen läuft.' })
  const cancel = api.documents.cancelDisposal.useMutation({ success: 'Löschlauf abgebrochen' })
  if (error) return <Card flush><Empty icon={Trash2} title={error.message} action={<Button onClick={onBack}>Zu den Löschläufen</Button>} /></Card>
  if (!run) return <Spinner />
  const total = (wanted: Item['state']) => run.groups.filter((g) => g.state === wanted).reduce((n, g) => ({ count: n.count + g.count, size: n.size + g.size }), { count: 0, size: 0 })
  const listed = total('listed')
  const ids = [...selected] as number[]
  const draft = run.status === 'draft'
  const open = draft || run.status === 'waiting'
  const clients = new Map(run.groups.map((g) => [g.clientId, g.clientName]))
  const pickState = (s: typeof state) => (setState(s), setOffset(0), clear())
  const go = async () => (await confirm({ title: `${listed.count === 1 ? 'Ein Dokument' : `${listed.count.toLocaleString('de-DE')} Dokumente`} endgültig löschen?`, text: 'Dateien, frühere Fassungen und erkannter Text sind danach weg und nicht wiederherzustellen. Buchungen bleiben.', action: 'Freigeben und löschen', danger: true })) && release.mutate({ id })
  return (
    <>
      <Toolbar>
        <Button look="quiet" icon={ArrowLeft} onClick={onBack}>Löschläufe</Button>
        <Badge tone={runStates[run.status][0]}>{runStates[run.status][1]}</Badge>
        <Spacer />
        {!draft && <Button icon={FileDown} href={`/api/document-disposals/${id}`}>{run.status === 'done' ? 'Löschprotokoll' : 'Liste als CSV'}</Button>}
        {open && <Button onClick={async () => (await confirm({ title: 'Löschlauf abbrechen?', text: 'Es wird nichts gelöscht. Eine neue Liste lässt sich jederzeit anlegen.', action: 'Lauf abbrechen' })) && cancel.mutate({ id })}>Abbrechen</Button>}
        {run.status === 'waiting' && <Button icon={Undo2} onClick={() => setDialog('return')}>Zurückgeben</Button>}
        {draft && <Button look="primary" icon={ShieldCheck} disabled={listed.count === 0} onClick={() => setDialog('submit')}>Geprüft, zur Freigabe</Button>}
        {run.status === 'waiting' && (run.second || run.others.length === 0) && <Button look="danger" icon={Trash2} busy={release.isPending} disabled={listed.count === 0} onClick={() => void go()}>Freigeben und löschen</Button>}
      </Toolbar>
      {run.status === 'waiting' && !run.second && (run.others.length > 0
        ? <Callout title="Wartet auf eine zweite Person">Freigeben {run.others.length === 1 ? 'kann' : 'können'} {run.others.map((p) => p.name).join(', ')}.</Callout>
        : <Callout tone="warn" title="Es gibt keine zweite Person mit diesem Recht">Sie können den Lauf allein freigeben. Das steht dann im Löschprotokoll.</Callout>)}
      {run.status === 'waiting' && run.second && <Callout tone="warn" title={`${run.submitter ?? 'Jemand'} hat die Liste geprüft und bittet um Ihre Freigabe`}>Nehmen Sie heraus, was bleiben soll. Dann geben Sie den Rest frei.</Callout>}
      {run.hidden > 0 && <Callout tone="warn">{run.hidden === 1 ? 'Ein Dokument dieser Liste dürfen' : `${run.hidden} Dokumente dieser Liste dürfen`} Sie nicht sehen. Prüfen und freigeben kann nur, wer alle sieht.</Callout>}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px] items-start">
        <div className="flex flex-col gap-3 min-w-0">
          <Toolbar>
            <Segmented label="Anzeigen" value={state} onChange={pickState} items={[{ value: 'all', label: 'Alle' }, ...(run.status === 'done' ? [{ value: 'deleted' as const, label: 'Gelöscht' }] : [{ value: 'listed' as const, label: 'Zum Löschen' }]), { value: 'kept', label: 'Behalten' }]} />
            {clients.size > 1 && <div className="w-52"><Select aria-label="Mandant" value={clientId} empty="Alle Mandanten" options={[...clients].map(([value, label]) => ({ value, label }))} onChange={(c: number | '') => (setClientId(c || null), setOffset(0), clear())} /></div>}
            <Spacer />
            {open && ids.length > 0 && (
              <>
                <span className="text-sm text-muted">{ids.length} ausgewählt</span>
                <Button size="sm" onClick={() => setDialog('keep')}>Behalten</Button>
                {draft && <Button size="sm" onClick={() => keep.mutate({ id, ids, reason: null })}>Doch löschen</Button>}
              </>
            )}
          </Toolbar>
          <Card flush>
            <Table<Item> rows={run.items} all={() => allPages(async (from) => { const r = await api.documents.disposal.call({ ...wanted, limit: 1000, offset: from }); return { rows: r.items, count: r.count } })} rowKey={(i) => i.documentId} selection={open ? { selected, onChange: setSelected } : undefined} height="calc(100dvh - 300px)" empty={<Empty title="Hier steht nichts" />}
              columns={[
                { key: 'name', label: 'Dokument', render: (i) => <span className="block min-w-0 py-1.5"><span className="flex items-center gap-2"><span className="truncate max-w-[clamp(160px,20vw,360px)]">{i.name || <span className="text-muted">Dokument {i.documentId}</span>}</span>{Boolean(i.bin) && <Badge>Papierkorb</Badge>}</span><span className="block text-sm text-muted">{[i.clientName, kinds[i.kind]].join(', ')}</span></span> },
                { key: 'date', label: 'Datum', type: 'date', wide: true, width: 110 }, { key: 'keepUntil', label: 'Frist bis', type: 'date', wide: true, width: 110 },
                { key: 'state', label: 'Ergebnis', value: (i) => i.reason ?? i.state, render: (i) => (i.state === 'kept' ? <span><Badge>behalten</Badge><span className="block text-sm text-muted max-w-[280px]">{i.reason}</span></span> : <Badge tone={i.state === 'deleted' ? 'good' : 'warn'}>{i.state === 'deleted' ? 'gelöscht' : 'wird gelöscht'}</Badge>) },
                { key: 'open', label: '', width: 90, sortable: false, render: (i) => i.state !== 'deleted' && <Button size="sm" look="quiet" href={`/m/${i.clientId}/dokumente?dokument=${i.documentId}`}>Ansehen</Button> },
              ]} />
          </Card>
          {run.count > page && <div className="flex items-center gap-2 text-sm text-muted">{offset + 1} bis {Math.min(run.count, offset + page)} von {run.count}<Spacer /><Button size="sm" disabled={offset === 0} onClick={() => (setOffset(offset - page), clear())}>Zurück</Button><Button size="sm" disabled={offset + page >= run.count} onClick={() => (setOffset(offset + page), clear())}>Weiter</Button></div>}
        </div>
        <div className="flex flex-col gap-4">
          <Card title={`Löschlauf ${run.year}`}>
            <Facts items={[
              run.status === 'done' ? ['Gelöscht', `${many(run.deleted ?? 0)}, ${sizeOf(run.bytes ?? 0)}`] : ['Zum Löschen', `${many(listed.count)}, ${sizeOf(listed.size)}`], ['Behalten', total('kept').count ? many(total('kept').count) : null],
              ['Angelegt', `${atTime(run.createdAt)}, ${run.creator ?? ''}`], ['Geprüft', run.submittedAt && `${atTime(run.submittedAt)}, ${run.submitter ?? ''}`], ['Freigegeben', run.releasedAt && `${atTime(run.releasedAt)}, ${run.releaser ?? ''}${run.alone ? ', allein' : ''}`],
              ['Fertig', run.doneAt && atTime(run.doneAt)], ['Bemerkung', run.note], ['Prüfsumme', run.hash && <span key="h" className="font-mono text-xs break-all">{run.hash}</span>],
            ]} />
          </Card>
          {run.skipped.length > 0 && <Card title="Nicht auf der Liste"><ul className="flex flex-col gap-1">{run.skipped.map((s) => <li key={s.reason} className="flex justify-between gap-3"><span>{s.reason[0]!.toUpperCase() + s.reason.slice(1)}</span><span className="tabular-nums text-muted">{s.count}</span></li>)}</ul></Card>}
        </div>
      </div>
      {dialog === 'keep' && <ReasonDialog title={ids.length === 1 ? 'Dokument behalten' : `${ids.length} Dokumente behalten`} label="Grund" action="Behalten" placeholder="Prüfung angekündigt, Vertrag läuft noch" onClose={() => setDialog(null)} onSave={(reason) => (keep.mutate({ id, ids, reason }), setDialog(null))} />}
      {dialog === 'return' && <ReturnDialog id={id} onClose={() => setDialog(null)} />}
      {dialog === 'submit' && <SubmitDialog run={run} count={listed.count} onClose={() => setDialog(null)} />}
    </>
  )
}

function ReasonDialog({ title, label, action, placeholder, onClose, onSave }: { title: string; label: string; action: string; placeholder?: string; onClose: () => void; onSave: (reason: string) => void }) {
  const [reason, setReason] = useState('')
  return (
    <Dialog open size="sm" onClose={onClose} title={title} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="disposal-reason" disabled={reason.trim().length < 3}>{action}</Button></>}>
      <Form id="disposal-reason" onSubmit={() => reason.trim().length > 2 && onSave(reason.trim())}><Field label={label}><TextInput value={reason} onChange={setReason} maxLength={200} placeholder={placeholder} /></Field></Form>
    </Dialog>
  )
}
function ReturnDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const back = api.documents.returnDisposal.useMutation({ success: 'Zurückgegeben', onSuccess: onClose })
  return <ReasonDialog title="Liste zurückgeben" label="Was soll geprüft werden?" action="Zurückgeben" onClose={onClose} onSave={(reason) => back.mutate({ id, reason })} />
}
function SubmitDialog({ run, count, onClose }: { run: Run; count: number; onClose: () => void }) {
  const [checked, setChecked] = useState(false)
  const submit = api.documents.submitDisposal.useMutation({ success: 'Zur Freigabe gegeben', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Liste zur Freigabe geben" hint={`${count === 1 ? 'Ein Dokument wird' : `${count.toLocaleString('de-DE')} Dokumente werden`} nach der Freigabe endgültig gelöscht.`}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!checked} busy={submit.isPending} onClick={() => submit.mutate({ id: run.id, checked })}>Zur Freigabe geben</Button></>}>
      <Checkbox checked={checked} onChange={setChecked} label="Ich habe die Liste geprüft. Für diese Jahre läuft keine Betriebsprüfung, kein Einspruch und keine Festsetzungsfrist mehr, und niemand braucht die Dokumente für einen Rechtsstreit." />
      <p className="mt-3 text-muted">{run.others.length > 0 ? `Freigeben ${run.others.length === 1 ? 'kann' : 'können'} dann ${run.others.map((p) => p.name).join(', ')}.` : 'In Ihrer Kanzlei hat sonst niemand dieses Recht. Sie können danach allein freigeben; das steht im Löschprotokoll.'}</p>
    </Dialog>
  )
}
