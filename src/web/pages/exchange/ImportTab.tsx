import { useState } from 'react'
import { FileInput, Play, Undo2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api, type Out, upload } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, Card, confirm, DropZone, Empty, Progress, Table, toast } from '../../kit/index.ts'
import { ImportSheet } from './ImportSheet.tsx'
import { dayOf, ImportState } from './shared.tsx'

type PackageFile = Out<'exchange', 'importPackage'>[number]

export function ImportTab() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [pack, setPack] = useState<string | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const list = api.exchange.imports.use({ clientId: client.id })
  const rows = list.data
  const waiting = rows?.find((r) => r.status === 'new')?.package
  const shown = pack ?? waiting
  const packages = rows && [...Map.groupBy(rows, (r) => r.package)].map(([key, files]) => ({ key, files, at: files[0]!.createdAt, done: files.filter((f) => f.status === 'done').length, name: files.length === 1 ? files[0]!.name : `${files.length} Dateien`, total: files.reduce((n, f) => n + (f.kind === 'documents' ? 0 : f.total), 0) }))
  return (
    <>
      {mayWrite && <UploadZone onDone={setPack} />}
      {shown && <PackageCard key={shown} pack={shown} onOpen={setOpen} />}
      {packages && packages.length > 0 && (
        <Card title="Bisherige Dateien" flush>
          <Table rows={packages} rowKey={(p) => p.key} onRow={(p) => setPack(p.key)} current={shown} columns={[
            { key: 'at', label: 'Hochgeladen', width: 130, render: (p) => dayOf(p.at) },
            { key: 'name', label: 'Paket', render: (p) => <span className="break-all">{p.name}</span> },
            { key: 'total', label: 'Zeilen', type: 'number', width: 100, wide: true },
            { key: 'done', label: 'Stand', width: 170, render: (p) => (p.files.length === 1 ? <ImportState status={p.files[0]!.status} unknown={p.files[0]!.kind === 'unknown'} /> : `${p.done} von ${p.files.length} eingelesen`) },
          ]} />
        </Card>
      )}
      {rows?.length === 0 && <Empty icon={FileInput} title="Noch nichts eingelesen">Buchungsstapel, Debitoren und Kreditoren, Belegpakete, Prüferdaten mit index.xml oder eine Tabelle als Excel oder CSV hier ablegen. Lexware Office und sevDesk geben ihre Buchungen im DATEV-Format aus. Vor dem Buchen sehen Sie, was passiert, und danach lässt sich alles zurücknehmen, solange nichts festgeschrieben ist.</Empty>}
      <ImportSheet id={open} onClose={() => setOpen(null)} />
    </>
  )
}

export function UploadZone({ onDone, children }: { onDone: (pack: string) => void; children?: string }) {
  const client = useClient()
  const [busy, setBusy] = useState(false)
  const send = async (files: File[]) => {
    setBusy(true)
    try {
      onDone((await upload<{ package: string }>(`exchange/${client.id}/import`, files)).package)
    } catch (error) {
      toast((error as Error).message, 'bad')
    }
    setBusy(false)
  }
  return <DropZone compact busy={busy} accept=".csv,.txt,.zip,.asc,.xlsx,.xlsm" onFiles={(files) => void send(files)}>{children ?? 'CSV-, Excel- oder ZIP-Dateien hierher ziehen oder auswählen, höchstens 60 MB'}</DropZone>
}

const detail = (f: PackageFile) => {
  const h = f.info.header
  if (f.info.why) return f.info.why
  if (f.info.gobd) return `${f.info.gobd.name}${f.info.gobd.from && f.info.gobd.to ? `, ${formatDate(f.info.gobd.from)} bis ${formatDate(f.info.gobd.to)}` : ''}`
  if (h?.from && h.to) return `${h.title ? `${h.title}, ` : ''}${formatDate(h.from)} bis ${formatDate(h.to)}`
  return h?.title ?? null
}

/** Files of one upload in the order they have to come in. */
export function PackageCard({ pack, onOpen }: { pack: string; onOpen: (id: number) => void }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [running, setRunning] = useState<number | null>(null)
  const query = api.exchange.importPackage.use({ clientId: client.id, package: pack }, { refetchInterval: running ? 700 : undefined })
  const undo = api.exchange.undoPackage.useMutation({ success: 'Alles zurückgenommen' })
  const files = query.data
  const usable = files?.filter((f) => f.kind !== 'unknown') ?? []
  const left = usable.filter((f) => f.status !== 'done')
  const done = usable.filter((f) => f.status === 'done')
  const busy = files?.find((f) => f.status === 'running')
  /** One after the other; the first file with an open question stops the run and opens. */
  const runAll = async () => {
    for (const f of left) {
      setRunning(f.id)
      try {
        await finishImport(client.id, f.id)
      } catch (error) {
        toast(`${f.name}: ${(error as Error).message}`, 'bad')
        onOpen(f.id)
        break
      }
    }
    setRunning(null)
    void query.refetch()
  }
  const takeBack = async () => {
    if (await confirm({ title: 'Ganzes Paket zurücknehmen?', text: 'Buchungen und Stammdaten aus diesen Dateien verschwinden wieder. Geänderte Adressen bekommen ihren alten Stand.', action: 'Zurücknehmen', danger: true })) undo.mutate({ clientId: client.id, package: pack })
  }
  if (!files?.length) return null
  return (
    <Card title={files.length === 1 ? 'Datei' : `Paket mit ${files.length} Dateien`} flush actions={mayWrite && (
      <>
        {done.length > 0 && <Button look="quiet" icon={Undo2} busy={undo.isPending} disabled={running !== null} onClick={() => void takeBack()}>Zurücknehmen</Button>}
        {left.length > 0 && <Button look="primary" icon={Play} busy={running !== null} onClick={() => void runAll()}>{left.length === 1 ? 'Einlesen' : 'Alle einlesen'}</Button>}
      </>
    )}>
      {busy && <div className="px-4 pb-3 grid gap-1"><div className="text-sm text-muted">{busy.name}: {busy.done.toLocaleString('de-DE')} von {busy.total.toLocaleString('de-DE')} gebucht</div><Progress value={busy.done / Math.max(1, busy.total)} /></div>}
      {files.some((f) => f.status === 'failed') && <div className="px-4 pb-3"><Callout tone="bad">{files.find((f) => f.status === 'failed')!.error}</Callout></div>}
      <Table rows={files} rowKey={(f) => f.id} onRow={(f) => onOpen(f.id)} height={440} columns={[
        { key: 'kind', label: 'Inhalt', render: (f) => <><div>{f.kindName}</div><div className="text-sm text-muted">{detail(f)}</div></> },
        { key: 'name', label: 'Datei', wide: true, render: (f) => <span className="break-all text-muted">{f.name}</span> },
        { key: 'total', label: 'Zeilen', type: 'number', width: 90 },
        { key: 'status', label: 'Stand', width: 130, render: (f) => <ImportState status={f.status} unknown={f.kind === 'unknown'} unneeded={f.info.gobd !== undefined && f.total > 0} /> },
      ]} />
    </Card>
  )
}

/** Starts an import and waits until a large one is through. */
export async function finishImport(clientId: number, id: number): Promise<void> {
  let { status } = await api.exchange.runImport.call({ clientId, id })
  while (status === 'running') {
    await new Promise((resolve) => setTimeout(resolve, 700))
    const { file } = await api.exchange.importCheck.call({ clientId, id })
    if (file.status === 'failed') throw new Error(file.error ?? 'Es ist nichts gebucht.')
    status = file.status
  }
}
