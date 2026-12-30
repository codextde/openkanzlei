import { useRef, useState } from 'react'
import { FileUp, RefreshCw } from 'lucide-react'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Button, Callout, Card, Dialog, Table, toast } from '../../kit/index.ts'

type State = Out<'payroll', 'masterFile'>
const older = (s: Pick<State, 'older'>) => s.older.length > 0 && <Callout tone="bad" title="Das Programm rechnet mit älteren Werten als vorgeschrieben">Bitte das Programm aktualisieren. Anders sind: {s.older.join(', ')}.</Callout>

function Refresh() {
  const input = useRef<HTMLInputElement>(null)
  const mayWrite = useCan('lohn:write')
  const admin = useMe().role === 'admin'
  const [zip, setZip] = useState('')
  const refresh = api.payroll.refreshMasterFile.useMutation({ success: 'Die Beitragssätze sind aktuell' })
  const preview = api.payroll.previewMasterFile.useMutation()
  if (!mayWrite) return null
  const read = async (file: File) => {
    if (file.size > 6_000_000) return toast('Die Datei ist zu groß. Bitte die ZIP-Datei der Stammdatendatei laden.', 'bad')
    const bytes = new Uint8Array(await file.arrayBuffer())
    let text = ''
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
    setZip(btoa(text))
    preview.mutate({ zip: btoa(text) })
  }
  return (
    <>
      {admin && <input ref={input} type="file" accept=".zip" hidden onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void read(file) }} />}
      {admin && <Button size="sm" icon={FileUp} busy={preview.isPending} onClick={() => input.current?.click()}>Datei laden</Button>}
      <Button size="sm" icon={RefreshCw} busy={refresh.isPending} onClick={() => refresh.mutate({})}>Aktualisieren</Button>
      {preview.data && <Preview p={preview.data} zip={zip} onClose={() => preview.reset()} />}
    </>
  )
}

/** A file by hand holds for all clients: what it changes is seen before it does. */
function Preview({ p, zip, onClose }: { p: Out<'payroll', 'previewMasterFile'>; zip: string; onClose: () => void }) {
  const load = api.payroll.loadMasterFile.useMutation({ success: 'Die Beitragssätze sind übernommen', onSuccess: onClose })
  return (
    <Dialog open size="lg" onClose={onClose} title="Stammdatendatei übernehmen?" hint={`Vom ${formatDate(p.created)}, gilt für alle Mandanten`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={load.isPending} onClick={() => load.mutate({ zip })}>Übernehmen</Button></>}>
      <div className="flex flex-col gap-4">
        {older(p)}
        {p.changes.length === 0 ? <p>Alle Werte sind gleich, nur der Stand ändert sich.</p> : (
          <>
            <p className="text-muted">Diese Werte ändern sich. Bitte vergleichen Sie sie, wenn die Datei nicht direkt von stammdatendatei.gkv-ag.de kommt.</p>
            <Table rows={p.changes} rowKey={(c) => [c.id, c.label, c.from].join(' ')} columns={[
              { key: 'name', label: 'Krankenkasse', render: (c) => <><div>{c.name}</div><div className="text-sm text-muted">{[c.label, c.from && `ab ${formatMonth(c.from)}`].filter(Boolean).join(', ')}</div></> },
              { key: 'before', label: 'Bisher', width: 200, render: (c) => c.before || 'keine Angabe' },
              { key: 'after', label: 'Neu', width: 200, render: (c) => c.after || 'keine Angabe' },
            ]} />
          </>
        )}
      </div>
    </Dialog>
  )
}

/** Before a pay run: the official rates are older than this month (§ 95b SGB IV). */
export function MasterFileCallout() {
  const { data } = api.payroll.masterFile.use({})
  if (!data) return null
  return (
    <>
      {older(data)}
      {data.due && <Callout tone="warn" title="Die Beitragssätze der Krankenkassen sind nicht aktuell" actions={<Refresh />}>Stand {formatDate(data.created)}. Vor der ersten Abrechnung im Monat sind sie aus der Stammdatendatei der Sozialversicherung zu übernehmen (§ 95b SGB IV).</Callout>}
    </>
  )
}

export function MasterFileCard() {
  const { data } = api.payroll.masterFile.use({})
  if (!data) return null
  return (
    <Card title="Beitragssätze der Krankenkassen" actions={<Refresh />}>
      <div className="flex flex-col gap-3">
        {older(data)}
        <p>Stand {formatDate(data.created)}{data.checkedAt ? `, zuletzt geprüft am ${formatDate(data.checkedAt)}` : ', wie mit dem Programm geliefert'}. Gilt für alle Mandanten.</p>
        <p className="text-muted">Das Programm holt die Stammdatendatei der Sozialversicherung jeden Tag. Ohne Internet laden Sie sie an einem anderen Rechner von stammdatendatei.gkv-ag.de, ein Administrator liest sie dann hier mit „Datei laden“ ein.</p>
      </div>
    </Card>
  )
}
