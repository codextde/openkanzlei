import { type ReactNode, useMemo, useState } from 'react'
import { FileUp, ListTree, Plus } from 'lucide-react'
import { api, type ApiError, type Out, upload } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, type Column, confirm, Dialog, DropZone, Empty, Field, Form, Page, Segmented, Select, Switch, Table, TextInput, toast } from '../../kit/index.ts'
import { ChartSheet } from './ChartSheet.tsx'

type OwnChart = Out<'ledger', 'charts'>[number]
export const baseName = (base: 'skr03' | 'skr04') => (base === 'skr03' ? 'SKR03' : 'SKR04')
const bases = [{ value: 'skr03' as const, label: 'SKR03' }, { value: 'skr04' as const, label: 'SKR04' }]

/** Charts of accounts of the firm, and which one this client works with. */
export function Charts({ tabs }: { tabs: ReactNode }) {
  const client = useClient()
  const me = useMe()
  const mayAssign = useCan('rewe:write')
  const mayEdit = me.chief || me.perms.rewe === 'write' || me.perms.rewe === 'commit'
  const [open, setOpen] = useState<number | null>(null)
  const [making, setMaking] = useState<'copy' | 'file' | null>(null)
  const list = api.ledger.charts.use({})
  const now = api.ledger.clientChart.use({ clientId: client.id })
  const assign = api.ledger.assignChart.useMutation({ success: 'Kontenrahmen gewechselt', onSuccess: () => setOpen(null) })
  const change = async (id: number | null, name: string) => {
    if (await confirm({ title: `${client.name} mit „${name}“ führen?`, text: now.data?.booked ? 'Gebuchte Konten müssen dort die gleiche Bedeutung haben. Sonst bleibt alles, wie es ist.' : 'Bankkonten, Vorlagen und Regeln behalten ihre Kontonummern. Bitte sehen Sie diese danach durch.', action: 'Wechseln' })) assign.mutate({ clientId: client.id, chartId: id })
  }
  const columns = useMemo<Column<OwnChart>[]>(
    () => [
      { key: 'name', label: 'Kontenrahmen', className: 'font-medium', render: (c) => <span className="block py-1">{c.name}</span> },
      { key: 'base', label: 'Baut auf', width: 100, wide: true, render: (c) => baseName(c.base) },
      { key: 'accounts', label: 'Konten', type: 'number', width: 90, wide: true },
      { key: 'open', label: 'Stand', width: 170, value: (c) => c.open * 10_000 + c.guesses, render: (c) => (c.open ? <Badge tone="warn">{c.open === 1 ? 'Ein Konto offen' : `${c.open} Konten offen`}</Badge> : c.guesses ? <Badge>{c.guesses === 1 ? 'Ein Vorschlag' : `${c.guesses} Vorschläge`}</Badge> : <Badge tone="good">Vollständig</Badge>) },
      { key: 'clients', label: 'Mandanten', type: 'number', width: 100 },
    ],
    [],
  )
  return (
    <Page title="Konten" hint="Kontenrahmen der Kanzlei" actions={mayEdit && (
      <>
        <Button icon={FileUp} onClick={() => setMaking('file')}>Aus Datei</Button>
        <Button look="primary" icon={Plus} onClick={() => setMaking('copy')}>Neuer Kontenrahmen</Button>
      </>
    )}>
      {tabs}
      {now.data && (
        <Card title={client.name}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="min-w-0 flex-1 basis-60">Arbeitet mit <span className="font-medium">{now.data.own ? `„${now.data.own.name}“` : `dem ${baseName(now.data.base)}`}</span>.{now.data.own && <span className="text-muted"> Baut auf dem {baseName(now.data.base)} auf.</span>}</p>
            {now.data.own && mayAssign && <Button onClick={() => void change(null, baseName(now.data!.base))} busy={assign.isPending}>Zurück zum {baseName(now.data.base)}</Button>}
          </div>
        </Card>
      )}
      <Card flush className="overflow-hidden">
        <Table rows={list.data} columns={columns} rowKey={(c) => c.id} onRow={(c) => setOpen(c.id)}
          empty={<Empty icon={ListTree} title="Noch kein eigener Kontenrahmen" action={mayEdit && <Button look="primary" onClick={() => setMaking('copy')}>Vom SKR03 oder SKR04 ableiten</Button>}>Für Mandanten, die mit anderen Nummern arbeiten als SKR03 und SKR04: Verbände, Vereine, Filialen eines Konzerns. Jedes Konto bekommt gesagt, wie es arbeitet, dann stimmen Steuer, BWA und Bilanz.</Empty>} />
      </Card>
      {open !== null && <ChartSheet id={open} mayEdit={mayEdit} current={now.data?.own?.id === open} onUse={mayAssign ? (name) => void change(open, name) : undefined} onClose={() => setOpen(null)} />}
      {making === 'copy' && <CopyForm charts={list.data ?? []} onClose={() => setMaking(null)} onDone={(id) => (setMaking(null), setOpen(id))} />}
      {making === 'file' && <FileForm onClose={() => setMaking(null)} onDone={(id) => (setMaking(null), setOpen(id))} />}
    </Page>
  )
}

function CopyForm({ charts, onClose, onDone }: { charts: OwnChart[]; onClose: () => void; onDone: (id: number) => void }) {
  const client = useClient()
  const [name, setName] = useState('')
  const [source, setSource] = useState<string>(client.chart)
  const [onlyUsed, setOnlyUsed] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const copy = api.ledger.copyChart.useMutation({ success: 'Kontenrahmen angelegt', onSuccess: ({ id }) => onDone(id), onError: (e) => (setError(e), true) })
  const from = source === 'skr03' || source === 'skr04' ? { from: 'standard' as const, base: source as 'skr03' | 'skr04' } : source === 'client' ? { from: 'client' as const, clientId: client.id, onlyUsed } : { from: 'chart' as const, id: Number(source) }
  return (
    <Dialog open onClose={onClose} title="Neuer Kontenrahmen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="chart-copy" busy={copy.isPending} disabled={name.trim().length < 2}>Anlegen</Button></>}>
      <Form id="chart-copy" className="grid gap-3.5" onSubmit={() => (setError(null), copy.mutate({ name, source: from }))}>
        <Field label="Name" error={error?.message}><TextInput autoFocus maxLength={60} value={name} onChange={setName} placeholder="Zum Beispiel Kontenplan Sportverband" /></Field>
        <Field label="Kopie von"><Select value={source} onChange={setSource} options={[...bases, { value: 'client', label: `Konten von ${client.name}` }, ...charts.map((c) => ({ value: String(c.id), label: c.name }))]} /></Field>
        {source === 'client' && <Switch label="Nur Konten mit Buchungen" hint="Dazu kommen die eigenen Konten des Mandanten." checked={onlyUsed} onChange={setOnlyUsed} />}
      </Form>
    </Dialog>
  )
}

function FileForm({ onClose, onDone }: { onClose: () => void; onDone: (id: number) => void }) {
  const client = useClient()
  const [name, setName] = useState('')
  const [base, setBase] = useState(client.chart)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ id: number; problems: string[] } | null>(null)
  const send = async () => {
    setBusy(true)
    setError('')
    await upload<{ id: number; problems: string[] }>('ledger/charts/import', [file!], { name, base }).then((r) => {
      toast('Kontenrahmen eingelesen')
      if (r.problems.length) setResult(r)
      else onDone(r.id)
    }, (e: ApiError) => setError(e.message))
    setBusy(false)
  }
  if (result) return (
    <Dialog open onClose={() => onDone(result.id)} title="Eingelesen, mit Hinweisen" footer={<Button look="primary" onClick={() => onDone(result.id)}>Weiter</Button>}>
      <ul className="grid gap-1.5 text-sm">{result.problems.slice(0, 200).map((p, i) => <li key={i}>{p}</li>)}</ul>
      {result.problems.length > 200 && <p className="mt-2 text-sm text-muted">Und {result.problems.length - 200} weitere.</p>}
    </Dialog>
  )
  return (
    <Dialog open onClose={onClose} title="Kontenrahmen aus einer Datei" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="chart-file" busy={busy} disabled={!file || name.trim().length < 2}>Einlesen</Button></>}>
      <Form id="chart-file" className="grid gap-3.5" onSubmit={() => void send()}>
        {error && <Callout tone="bad">{error}</Callout>}
        <DropZone compact multiple={false} accept=".xlsx,.csv,.txt" onFiles={([f]) => f && (setFile(f), name || setName(f.name.replace(/\.\w+$/, '').slice(0, 60)))}>{file ? file.name : 'Excel- oder CSV-Datei auswählen'}</DropZone>
        <p className="text-sm text-muted">Nötig sind die Spalten Konto und Bezeichnung. Weitere Spalten sind möglich: Wie Konto, Steuer, Art, Bilanz und GuV, BWA, EÜR, Bank, Kasse. Fehlt „Wie Konto“, sucht das Programm nach dem Namen das passende Konto und legt es Ihnen vor.</p>
        <Field label="Name"><TextInput maxLength={60} value={name} onChange={setName} /></Field>
        <Field label="Funktionen kommen aus"><Segmented value={base} onChange={setBase} items={bases} /></Field>
      </Form>
    </Dialog>
  )
}
