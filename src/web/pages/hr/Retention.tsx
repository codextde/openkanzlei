import { useState } from 'react'
import { Archive, Download, Settings2, Trash2, Undo2 } from 'lucide-react'
import { addMonths, formatDate, today } from '~/core/dates.ts'
import { api, type ApiError, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, DateInput, Dialog, Empty, Field, Fields, Form, NumberInput, Segmented, Select, Spacer, Spinner, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { moment, plural } from './parts.tsx'

type Data = Out<'hr', 'retention'>
type Paper = Data['now'][number]
type View = 'now' | 'later' | 'log'

/** What has to go, what stays for how long, and the proof of what has gone. */
export function Retention() {
  const client = useClient()
  const write = useCan('lohn:write')
  const { data } = api.hr.retention.use({ clientId: client.id })
  const [view, setView] = useState<View>('now')
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const [open, setOpen] = useState<'rules' | 'hold' | null>(null)
  const done = { onSuccess: () => (setSelected(new Set()), setOpen(null)) }
  const propose = api.hr.proposeErasure.useMutation({ ...done, success: 'Vorgeschlagen. Eine zweite Person gibt frei.' })
  const withdraw = api.hr.withdrawErasure.useMutation({ ...done, success: 'Zurückgenommen' })
  const hold = api.hr.holdPapers.useMutation({ ...done, success: 'Gespeichert' })
  const erase = api.hr.erase.useMutation({ ...done, success: (n) => `${plural(n, 'Unterlage', 'Unterlagen')} gelöscht` })
  if (!data) return <Spinner />
  const chosen = data.now.filter((p) => selected.has(p.id))
  const ids = { clientId: client.id, ids: chosen.map((p) => p.id) }
  const only = (state: Paper['state']) => chosen.length > 0 && chosen.every((p) => p.state === state)
  const own = chosen.some((p) => p.proposedBy === data.userId)
  const eraseNow = async () => (await confirm({ title: `${plural(chosen.length, 'Unterlage', 'Unterlagen')} endgültig löschen?`, text: 'Datei, Eintrag und Bezeichnung verschwinden. Das lässt sich nicht zurücknehmen. Im Löschprotokoll steht nur, was für eine Unterlage es war.', action: 'Endgültig löschen', danger: true })) && erase.mutate(ids)
  return (
    <>
      <Toolbar>
        <Segmented<View> value={view} onChange={(v) => (setView(v), setSelected(new Set()))} label="Ansicht" items={[{ value: 'now', label: `Fällig ${data.now.length}` }, { value: 'later', label: 'Später' }, { value: 'log', label: 'Protokoll' }]} />
        <Spacer />
        {view === 'log' && data.log.length > 0 && <Button icon={Download} href={`/api/hr/deletions/${client.id}`}>PDF</Button>}
        <Button icon={Settings2} onClick={() => setOpen('rules')}>Fristen</Button>
      </Toolbar>
      {data.hold && <Callout tone="warn" title="Für diesen Mandanten gilt eine Löschsperre">{data.hold}. Solange sie gilt, löscht niemand etwas.</Callout>}
      {view === 'now' && chosen.length > 0 && (
        <Toolbar>
          <span>{plural(chosen.length, 'Unterlage', 'Unterlagen')} gewählt</span>
          {only('locked') && <span className="text-warn">Die Löschsperre hebt die Kanzlei auf: am Dokument im Archiv oder unter „Datenschutz“.</span>}
          {new Set(chosen.map((p) => p.state)).size > 1 && <span className="text-muted">Zum Vorschlagen oder Freigeben bitte nur Unterlagen mit demselben Stand wählen.</span>}
          {only('proposed') && own && <span className="text-warn">Eigene Vorschläge gibt eine andere Person frei.</span>}
          {only('proposed') && !own && !data.mayErase && <span className="text-warn">Zum Freigeben brauchen Sie das Recht „Festschreiben“ im Lohn.</span>}
          <Spacer />
          {only('held') ? <Button icon={Undo2} busy={hold.isPending} onClick={() => hold.mutate({ ...ids, until: null })}>Nicht mehr aufheben</Button> : !chosen.some((p) => p.state === 'locked') && <Button icon={Archive} onClick={() => setOpen('hold')}>Länger aufheben</Button>}
          {only('proposed') && <Button icon={Undo2} busy={withdraw.isPending} onClick={() => withdraw.mutate(ids)}>Vorschlag zurücknehmen</Button>}
          {only('due') && <Button look="primary" icon={Trash2} busy={propose.isPending} onClick={() => propose.mutate(ids)}>Zum Löschen vorschlagen</Button>}
          {only('proposed') && !own && data.mayErase && <Button look="danger" icon={Trash2} busy={erase.isPending} onClick={eraseNow}>Löschen freigeben</Button>}
        </Toolbar>
      )}
      {view === 'log' ? <Log rows={data.log} /> : (
        <Card flush>
          <Table<Paper> key={view} rows={data[view]} rowKey={(p) => p.id} selection={write && view === 'now' ? { selected, onChange: setSelected } : undefined}
            empty={view === 'now' ? <Empty title="Nichts zu löschen">Hier erscheinen Unterlagen, deren Frist abgelaufen ist. Eine Person schlägt vor, eine zweite gibt frei.</Empty> : <Empty title="Keine Fristen im nächsten Jahr">Hier stehen die Unterlagen von Ausgeschiedenen und alles, dessen Frist in den nächsten zwölf Monaten endet.</Empty>}
            columns={[
              { key: 'title', label: 'Unterlage', render: (p) => (p.binned ? <span>{p.title} <span className="text-muted">(im Papierkorb)</span></span> : <a href={`/api/hr/file/${client.id}/${p.employeeId}/${p.id}`} target="_blank" rel="noreferrer" className="hover:underline">{p.title}</a>) },
              { key: 'name', label: 'Mitarbeiter', render: (p) => <><span className="block whitespace-nowrap">{p.name}</span>{p.left && <span className="block text-sm text-muted sm:whitespace-nowrap">ausgeschieden {formatDate(p.left)}</span>}</> }, { key: 'folder', label: 'Ablage', wide: true }, { key: 'date', label: 'Vom', type: 'date', wide: true },
              { key: 'until', label: 'Frist bis', wide: view === 'now', value: (p) => p.until ?? '9999', render: (p) => (p.until ? formatDate(p.until) : <span className="text-muted">{p.open === 'audit' ? 'nach der Betriebsprüfung' : 'läuft'}</span>) },
              ...(view === 'now' ? [{ key: 'state', label: 'Stand', render: (p: Paper) => (p.state === 'proposed' ? <><Badge tone="accent">vorgeschlagen</Badge><span className="block text-sm text-muted">von {p.proposedName}</span></> : p.state === 'locked' ? <><Badge tone="warn">Löschsperre</Badge>{!data.hold && <span className="block text-sm text-muted">{p.lock}</span>}</> : p.state === 'held' ? <><Badge tone="warn">aufheben bis {formatDate(p.holdUntil)}</Badge><span className="block text-sm text-muted">{p.holdReason}</span></> : <Badge>fällig</Badge>) }] : []),
            ]} />
        </Card>
      )}
      {open === 'rules' && <Rules data={data} write={write} onClose={() => setOpen(null)} />}
      {open === 'hold' && <Hold count={chosen.length} busy={hold.isPending} onClose={() => setOpen(null)} onDone={(until, reason) => hold.mutate({ ...ids, until, reason })} />}
    </>
  )
}

const Log = ({ rows }: { rows: Data['log'] }) => (
  <Card flush>
    <Table rows={rows} rowKey={(d) => d.id} empty={<Empty title="Noch nichts gelöscht">Jede Löschung steht hier dauerhaft, ohne Namen und Inhalt.</Empty>}
      columns={[{ key: 'at', label: 'Gelöscht', className: 'whitespace-nowrap', render: (d) => moment(d.at) }, { key: 'folder', label: 'Unterlage' }, { key: 'number', label: 'Pers.-Nr.', type: 'number', wide: true }, { key: 'until', label: 'Frist bis', type: 'date', wide: true }, { key: 'basis', label: 'Grundlage', wide: true, className: 'whitespace-normal!' }, { key: 'proposedName', label: 'Vorgeschlagen', wide: true }, { key: 'approvedName', label: 'Freigegeben' }]} />
  </Card>
)

function Hold({ count, busy, onClose, onDone }: { count: number; busy: boolean; onClose: () => void; onDone: (until: string, reason: string) => void }) {
  const [until, setUntil] = useState<string | null>(addMonths(today(), 12))
  const [reason, setReason] = useState('')
  const ready = until !== null && until > today() && reason.trim().length >= 5
  return (
    <Dialog open size="sm" title={`${plural(count, 'Unterlage', 'Unterlagen')} länger aufheben`} hint="Zum Beispiel, weil ein Rechtsstreit läuft." onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="hold" disabled={!ready} busy={busy}>Speichern</Button></>}>
      <Form id="hold" className="grid grid-cols-1 gap-3.5" onSubmit={() => ready && onDone(until, reason.trim())}><Field label="Grund"><TextInput autoFocus value={reason} onChange={setReason} placeholder="Klage vor dem Arbeitsgericht" /></Field><Field label="Aufheben bis"><DateInput value={until} onChange={setUntil} /></Field></Form>
    </Dialog>
  )
}

function Rules({ data, write, onClose }: { data: Data; write: boolean; onClose: () => void }) {
  const client = useClient()
  const [rules, setRules] = useState(data.rules)
  const [on, setOn] = useState(data.audit?.on ?? null)
  const [until, setUntil] = useState(data.audit?.until ?? null)
  const [error, setError] = useState<ApiError | null>(null)
  const save = api.hr.saveRetention.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const set = (folder: string, patch: { from?: 'leaving' | 'date'; years?: number }) => setRules(rules.map((r) => (r.folder === folder ? { ...r, ...patch } : r)))
  const submit = () => save.mutate({ clientId: client.id, rules: Object.fromEntries(rules.map((r) => [r.folder, { from: r.from, years: r.years }])) as never, audit: on && until ? { on, until } : null })
  return (
    <Dialog open size="lg" title="Wie lange Unterlagen bleiben" hint="Gerechnet wird immer bis zum Ende des Kalenderjahres." onClose={onClose} footer={<><Button onClick={onClose}>{write ? 'Abbrechen' : 'Schließen'}</Button>{write && <Button look="primary" busy={save.isPending} onClick={submit}>Speichern</Button>}</>}>
      <div className="grid grid-cols-1 gap-5">
        <section className="grid grid-cols-1 gap-3">
          <h3 className="font-semibold">Letzte Betriebsprüfung der Rentenversicherung</h3>
          <Fields><Field label="Geprüft am"><DateInput value={on} onChange={setOn} /></Field><Field label="Geprüfter Zeitraum bis"><DateInput value={until} onChange={setUntil} /></Field></Fields>
          <p className="text-sm text-muted">Lohnunterlagen müssen bis zum Ende des Jahres nach der Prüfung bleiben (§ 28f SGB IV). Ohne diese Angabe schlägt OpenKanzlei sie nicht zum Löschen vor.</p>
        </section>
        <ul className="border border-line rounded-lg">
          {rules.map((r) => (
            <li key={r.folder} className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_84px_200px] gap-x-3 gap-y-1.5 items-center px-4 py-2.5 border-t border-line first:border-0">
              <span className="min-w-0"><span className="font-medium">{r.folder}</span>{r.audit && <span className="ml-2"><Badge>Lohnunterlage</Badge></span>}<span className="block text-sm text-muted">{r.basis}</span></span>
              <span className="flex items-center gap-1.5"><NumberInput aria-label={`Jahre ${r.folder}`} digits={0} disabled={!write} value={r.years} onChange={(years) => set(r.folder, { years: years ?? 0 })} /><span className="text-sm text-muted">J.</span></span>
              <Select aria-label={`Beginn ${r.folder}`} disabled={!write} value={r.from} onChange={(from) => set(r.folder, { from })} options={{ leaving: 'nach dem Austritt', date: 'nach dem Datum' }} />
            </li>
          ))}
        </ul>
        {error && <Callout tone="bad">{error.message}</Callout>}
        <Callout tone="plain">Die Vorgaben folgen dem Gesetz und üblichen Verjährungsfristen. Tarifvertrag oder Betriebsvereinbarung können anderes verlangen.</Callout>
      </div>
    </Dialog>
  )
}
