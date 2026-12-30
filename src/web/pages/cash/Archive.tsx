import { useState } from 'react'
import { AlertTriangle, Archive as ArchiveIcon, CheckCircle2, ChevronLeft, ChevronRight, FileUp, Info, Trash2 } from 'lucide-react'
import { receiptTypes } from '~/core/cash/export.ts'
import type { Remark } from '~/core/cash/tse/words.ts'
import { formatDate } from '~/core/dates.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { allPages, Badge, Button, Card, confirm, cx, Empty, Facts, SearchInput, Select, Sheet, Spinner, Table, Toolbar } from '../../kit/index.ts'
import { ImportDialog } from './Import.tsx'
import { ReceiptSheet } from './ReceiptSheet.tsx'
import { type Book, type Finding, formats, type TillFile } from './shared.ts'
import { TseTrust } from './TseTrust.tsx'

const n = (value: number) => value.toLocaleString('de-DE')
const span = (f: { start: string | null; end: string | null }) => (!f.start ? '' : f.start === f.end ? formatDate(f.start) : `${formatDate(f.start)} bis ${formatDate(f.end)}`)

/** Single receipts and security devices of the client's tills, with ready-made checks. */
export function Archive({ book }: { book: Book | null }) {
  const client = useClient()
  const mayWrite = useCan('bank:write')
  const { data } = api.cash.archive.use({ clientId: client.id })
  const [importing, setImporting] = useState(false)
  const [file, setFile] = useState<TillFile | null>(null)
  const [receipt, setReceipt] = useState<number | null>(null)
  if (!data) return <Spinner />
  const add = mayWrite && <Button icon={FileUp} onClick={() => setImporting(true)}>Kassendaten einlesen</Button>
  return (
    <>
      <Card flush title={data.files.length > 0 && 'Geladene Dateien'} actions={data.files.length > 0 && add}>
        <Table rows={data.files} rowKey={(f) => f.id} onRow={setFile} height={300} empty={<Empty icon={ArchiveIcon} title="Noch keine Kassendaten archiviert" action={add}>Lesen Sie den Export der Kasse (DSFinV-K oder DFKA-Taxonomie) und den TAR-Export der TSE ein. Das Programm prüft Nummern, Zeiten, Stornos und Signaturen.</Empty>} columns={[
          { key: 'name', label: 'Datei', render: (f) => <div className="py-1.5 min-w-0"><span className="font-medium break-all">{f.name}</span> <Badge>{formats[f.format]}</Badge>{f.registers.length > 0 && <div className="text-sm text-muted">{f.registers.join(', ')}</div>}<Verdict file={f} /></div> },
          { key: 'start', label: 'Zeitraum', wide: true, width: 210, render: (f) => <span className="whitespace-nowrap">{span(f)}</span> },
          { key: 'receipts', label: 'Inhalt', wide: true, width: 160, value: (f) => f.receipts, render: (f) => (f.format === 'tse' ? `${n(f.receipts)} Nachrichten` : `${n(f.receipts)} Belege`) },
        ]} />
      </Card>
      {data.files.some((f) => f.pending) && <Watch />}
      {data.registers.length > 0 && <><Findings onReceipt={setReceipt} /><Receipts registers={data.registers} onReceipt={setReceipt} /></>}
      {data.files.length > 0 && <p className="text-muted">OpenKanzlei liest und prüft Kassendaten. Es ist selbst keine Kasse, enthält keine TSE und ersetzt keine: Verkäufe signiert nur die TSE Ihrer Kasse.</p>}
      {importing && <ImportDialog book={book} onClose={() => setImporting(false)} />}
      {file && <FileSheet file={data.files.find((f) => f.id === file.id) ?? file} onClose={() => setFile(null)} />}
      {receipt && <ReceiptSheet id={receipt} onOpen={setReceipt} onClose={() => setReceipt(null)} />}
    </>
  )
}

/** Asks again while signatures are being checked. */
function Watch() {
  api.cash.archive.use({ clientId: useClient().id }, { refetchInterval: 2000 })
  return null
}

const marks = { good: [CheckCircle2, 'text-good'], plain: [Info, 'text-faint'], warn: [AlertTriangle, 'text-warn'], bad: [AlertTriangle, 'text-bad'] } as const
export const Remarks = ({ items }: { items: Remark[] }) => (
  <ul className="grid gap-2">{items.map((r) => { const [Icon, tone] = marks[r.tone]; return <li key={r.text} className="flex gap-2 min-w-0"><Icon size={16} className={cx('shrink-0 mt-0.5', tone)} /><span className="min-w-0 break-words">{r.text}</span></li> })}</ul>
)

/** What is wrong, or that nothing is, right in the list. */
function Verdict({ file }: { file: TillFile }) {
  const all: Remark[] = file.device ? [...file.device.log, ...file.device.trust, ...file.device.comparison] : file.problems.map((text) => ({ tone: 'warn', text }))
  const wrong = all.filter((r) => r.tone === 'bad' || r.tone === 'warn')
  const shown = [...(file.device?.log.slice(0, 1) ?? []), ...wrong.filter((r) => r !== all[0])].slice(0, 3)
  return <>
    {shown.map((r) => <div key={r.text} className={cx('text-sm', r.tone === 'bad' ? 'text-bad' : r.tone === 'warn' ? 'text-warn' : 'text-muted')}>{r.text}</div>)}
    {wrong.length > shown.filter((r) => wrong.includes(r)).length && <div className="text-sm text-muted">Weitere Hinweise in der Datei</div>}
  </>
}

function FileSheet({ file, onClose }: { file: TillFile; onClose: () => void }) {
  const client = useClient()
  const mayWrite = useCan('bank:write')
  const remove = api.cash.removeTillFile.useMutation({ success: 'Aus dem Kassenarchiv genommen', onSuccess: onClose })
  const { device } = file
  const ask = async () => (await confirm({ title: 'Datei aus dem Kassenarchiv nehmen?', text: 'Belege und Prüfergebnisse dieser Datei verschwinden hier. Das Original bleibt bei den Belegen des Mandanten.', action: 'Herausnehmen', danger: true })) && remove.mutate({ clientId: client.id, id: file.id })
  return (
    <Sheet open title={file.name} hint={`${formats[file.format]}, geladen am ${formatDate(file.createdAt.slice(0, 10))}`} onClose={onClose} footer={<>{mayWrite && <Button look="danger" icon={Trash2} className="mr-auto" busy={remove.isPending} onClick={() => void ask()}>Herausnehmen</Button>}<Button href={documentUrl(client.id, file.documentId, true)}>Original herunterladen</Button></>}>
      <div className="grid grid-cols-1 gap-5">
        <Facts items={[['Kasse', file.registers.join(', ')], ['Zeitraum', span(file)], ...(device ? [['Log-Nachrichten', n(file.receipts)] as [string, string]] : [['Abschlüsse', n(file.closings)], ['Belege', n(file.receipts)]] as [string, string][])]} />
        {device && <>
          <div><h3 className="font-semibold mb-2">Prüfung der TSE</h3><Remarks items={device.log} /></div>
          <TseTrust file={{ ...file, device }} />
          {device.comparison.length > 0 && <div><h3 className="font-semibold mb-2">Vergleich mit den Belegen</h3><Remarks items={device.comparison} /></div>}
          <div><h3 className="font-semibold mb-2">Angaben im Export</h3><Facts items={[
            ['Seriennummer', device.serial], ['Verfahren', [device.algorithm, device.curve].filter(Boolean).join(', ')], ['Zertifikat gültig', device.certificate && `${formatDate(device.certificate.from.slice(0, 10))} bis ${formatDate(device.certificate.to.slice(0, 10))}`],
            ...device.components.map((c): [string, string] => [c.type === 'device' || !c.type ? 'Gerät' : c.type, [c.maker, c.model, c.version, c.certification].filter(Boolean).join(', ')]),
          ]} /></div>
        </>}
        {file.problems.length > 0 && <div><h3 className="font-semibold mb-2">Hinweise zu den Abschlüssen</h3><Remarks items={file.problems.map((text) => ({ tone: 'warn', text }))} /></div>}
      </div>
    </Sheet>
  )
}

function Findings({ onReceipt }: { onReceipt: (id: number) => void }) {
  const client = useClient()
  const period = usePeriod()
  const { data } = api.cash.findings.use({ clientId: client.id, from: period.from, to: period.to })
  const [open, setOpen] = useState<Finding | null>(null)
  if (!data?.length) return null
  return (
    <Card flush title={`Prüfungen ${period.label}`}>
      <Table rows={data} rowKey={(f) => f.check} onRow={setOpen} columns={[
        { key: 'label', label: 'Prüfung', render: (f) => <div className="py-1">{f.label}{f.rows.length === 1 && <div className="text-sm text-muted">{f.rows[0]!.closing && `Abschluss ${f.rows[0]!.closing}: `}{f.rows[0]!.text}</div>}{!f.rows.length && f.count > 0 && <div className="text-sm text-muted">{f.text}</div>}</div> },
        { key: 'count', label: 'Ergebnis', width: 130, value: (f) => f.count, render: (f) => <Badge tone={f.tone}>{f.count ? `${n(f.count)} gefunden` : 'nichts gefunden'}</Badge> },
        { key: 'amount', label: 'Summe', type: 'money', width: 120, wide: true, value: (f) => (f.count ? f.amount : null) },
      ]} />
      {open && <Sheet open size="lg" title={open.label} hint={open.text} onClose={() => setOpen(null)}>
        <Table rows={open.rows} rowKey={(r) => `${r.receiptId}${r.closing}${r.text}`} onRow={(r) => r.receiptId && onReceipt(r.receiptId)} empty={<Empty icon={CheckCircle2} title="Nichts gefunden" />} columns={[
          { key: 'date', label: 'Tag', width: 100, render: (r) => <span className="whitespace-nowrap">{formatDate(r.date)}{r.time && <span className="block text-sm text-muted">{r.time} Uhr</span>}</span> },
          { key: 'text', label: 'Befund', render: (r) => <div className="py-1">{r.text}<div className="text-sm text-muted">{[r.register, r.closing && `Z ${r.closing}`, r.receipt && `Beleg ${r.receipt}`].filter(Boolean).join(', ')}</div></div> },
          { key: 'amount', label: 'Betrag', type: 'money', width: 100 },
        ]} />
        {open.count > open.rows.length && open.rows.length > 0 && <p className="text-muted mt-3">Gezeigt werden die ersten {n(open.rows.length)} von {n(open.count)}.</p>}
      </Sheet>}
    </Card>
  )
}

const kinds = { all: 'Alle Vorgänge', sales: 'Verkäufe', voids: 'Stornos und Abbrüche', training: 'Training', other: 'Sonstige Vorgänge' } as const
const pageSize = 200
type Receipt = Out<'cash', 'receipts'>['rows'][number]
function Receipts({ registers, onReceipt }: { registers: Out<'cash', 'archive'>['registers']; onReceipt: (id: number) => void }) {
  const client = useClient()
  const period = usePeriod()
  const [filter, setFilter] = useState<{ kind: keyof typeof kinds; search: string; registerId?: number }>({ kind: 'all', search: '' })
  const [offset, setOffset] = useState(0)
  const wanted = { clientId: client.id, from: period.from, to: period.to, ...filter }
  const { data } = api.cash.receipts.use({ ...wanted, offset, limit: pageSize })
  const set = (change: Partial<typeof filter>) => (setFilter({ ...filter, ...change }), setOffset(0))
  const about = (r: Receipt) => [r.type !== 'Beleg' && (receiptTypes[r.type] ?? r.type), r.void && 'Storno', !r.void && r.voids && 'Rückgabe', r.discount > 0 && 'Rabatt', r.tseError && 'TSE-Fehler'].filter((x): x is string => Boolean(x))
  return (
    <Card flush title="Einzelne Belege">
      <div className="px-4 pb-3"><Toolbar>
        <SearchInput value={filter.search} placeholder="Nummer, Artikel, Bediener, Tisch" onChange={(search) => set({ search })} />
        <div className="w-52"><Select aria-label="Art" value={filter.kind} options={kinds} onChange={(kind) => set({ kind: kind as keyof typeof kinds })} /></div>
        {registers.length > 1 && <div className="w-44"><Select aria-label="Kasse" value={filter.registerId ?? 0} options={[{ value: 0, label: 'Alle Kassen' }, ...registers.map((r) => ({ value: r.id, label: r.name }))]} onChange={(id) => set({ registerId: id || undefined })} /></div>}
      </Toolbar></div>
      <Table rows={data?.rows} all={() => allPages((from) => api.cash.receipts.call({ ...wanted, offset: from, limit: 2000 }))} rowKey={(r) => r.id} onRow={(r) => onReceipt(r.id)} height="calc(100dvh - 260px)" empty={<Empty icon={ArchiveIcon} title="Keine Belege gefunden">{filter.search || filter.kind !== 'all' ? 'Bitte Suche oder Art ändern.' : `Für ${period.label} ist nichts geladen. Den Zeitraum ändern Sie oben.`}</Empty>} columns={[
        { key: 'start', label: 'Zeit', width: 130, sortable: false, render: (r) => <span className="whitespace-nowrap">{formatDate(r.start.slice(0, 10) || r.date)} <span className="text-muted">{r.start.slice(11, 16)}</span></span> },
        { key: 'number', label: 'Beleg', sortable: false, render: (r) => <>{r.number}{about(r).map((x) => <span key={x} className="ml-2"><Badge tone={x === 'TSE-Fehler' ? 'bad' : /^(Storno|Sofortstorno|Rückgabe|Abbruch|Training)$/.test(x) ? 'warn' : 'plain'}>{x}</Badge></span>)}</> },
        { key: 'register', label: 'Kasse', wide: true, sortable: false, render: (r) => <>{r.register} <span className="text-muted">Z {r.closing}</span></> }, { key: 'operator', label: 'Bediener', wide: true, sortable: false },
        { key: 'payments', label: 'Bezahlt', wide: true, sortable: false, render: (r) => <span className="text-muted">{r.payments.map((p) => p.name || p.type).join(', ')}</span> }, { key: 'gross', label: 'Betrag', type: 'money', width: 100, sortable: false },
      ]} />
      {data && data.count > pageSize && <div className="flex items-center justify-end gap-2 px-4 py-2 text-muted">
        {n(offset + 1)} bis {n(Math.min(data.count, offset + pageSize))} von {n(data.count)}
        <Button size="sm" icon={ChevronLeft} aria-label="Neuere" disabled={offset === 0} onClick={() => setOffset(offset - pageSize)} />
        <Button size="sm" icon={ChevronRight} aria-label="Ältere" disabled={offset + pageSize >= data.count} onClick={() => setOffset(offset + pageSize)} />
      </div>}
    </Card>
  )
}
