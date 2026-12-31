import { useState } from 'react'
import { caseLabel } from '~/core/cash/report.ts'
import { cashLimit, limitLaw } from '~/core/cash/limit.ts'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import type { previewUpload } from '~/server/modules/cash/import.ts'
import { upload } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { AccountInput, Badge, Button, Callout, Dialog, DropZone, Facts, Switch, Table, toast } from '../../kit/index.ts'
import type { Book } from './shared.ts'

type Preview = ReturnType<typeof previewUpload>
const count = (n: number, one: string, many: string) => `${n.toLocaleString('de-DE')} ${n === 1 ? one : many}`

/** Takes every export a till can make and says what is in it before anything is written. Without a book it only files. */
export function ImportDialog({ book, onClose }: { book: Book | null; onClose: () => void }) {
  const client = useClient()
  const accountant = useCan('rewe:read')
  const [files, setFiles] = useState<File[]>([])
  const [preview, setPreview] = useState<Preview | null>(null)
  const [accounts, setAccounts] = useState<Record<string, string | null>>({})
  const [wanted, setBooking] = useState(true)
  const [busy, setBusy] = useState(false)
  const read = async (chosen: File[]) => {
    setBusy(true)
    setFiles(chosen)
    setPreview(await upload<Preview>(book ? `cash/${client.id}/${book.id}/import` : `cash/${client.id}/import`, chosen).catch((e: Error) => (toast(e.message, 'bad'), null)))
    setBusy(false)
  }
  const unbooked = preview?.closings.filter((c) => !c.known).length ?? 0
  const bookable = Boolean(book) && unbooked > 0 && !preview?.refused
  const booking = bookable && wanted
  const devices = preview?.devices.filter((d) => !d.known).length ?? 0
  const something = booking || Boolean(preview?.fresh) || devices > 0
  const run = async () => {
    setBusy(true)
    const mapping = Object.fromEntries(preview!.cases.filter((c) => c.key in accounts).map((c) => [c.key, { account: accounts[c.key], taxKey: null }]))
    const done = (r: { imported: number; receipts: number; devices: number }) => {
      toast([r.imported && `${count(r.imported, 'Abschluss', 'Abschlüsse')} übernommen`, r.receipts && `${count(r.receipts, 'Beleg', 'Belege')} archiviert`, r.devices && 'TSE-Export geladen'].filter(Boolean).join(', '))
      onClose()
    }
    await upload<Parameters<typeof done>[0]>(booking ? `cash/${client.id}/${book!.id}/import` : `cash/${client.id}/import`, files, { mapping: JSON.stringify(mapping) }).then(done).catch((e: Error) => toast(e.message, 'bad'))
    setBusy(false)
  }
  return (
    <Dialog open size="lg" title="Kassendaten einlesen" hint="Das Programm erkennt selbst, was in der Datei steckt." onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!something} busy={busy && Boolean(preview)} onClick={() => void run()}>{booking ? `${count(unbooked, 'Abschluss', 'Abschlüsse')} übernehmen` : preview ? 'Archivieren' : 'Übernehmen'}</Button></>}>
      {!preview ? (
        <div className="grid grid-cols-1 gap-4">
          <DropZone onFiles={(f) => void read(f)} accept=".zip,.csv,.xml,.json,.tar,.001,.002,.003" busy={busy}>Datei der Kasse oder der TSE hierher ziehen</DropZone>
          <Facts items={[['DSFinV-K', 'Export für das Finanzamt, als ZIP oder alle CSV-Dateien'], ['DFKA-Taxonomie', 'JSON-Dateien, einzeln oder als ZIP'], ['TSE-Export', 'TAR-Datei der Sicherheitseinrichtung, auch als ZIP']]} />
          <p className="text-muted">Höchstens 60 MB auf einmal. Große TSE-Exporte bitte als ZIP packen oder nach Zeiträumen teilen. Das Original wird zehn Jahre aufbewahrt.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5">
          {!something && <Callout title="Alles in dieser Datei ist schon geladen" />}
          {preview.refused && preview.fresh > 0 && <Callout tone="warn" title="Nur für das Kassenarchiv">{preview.refused} Die Belege lassen sich trotzdem archivieren und prüfen.</Callout>}
          {preview.devices.map((d) => (
            <div key={d.serial + d.name} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg bg-sunken px-4 py-3">
              <div className="min-w-0"><div className="font-semibold break-all">{d.name}</div><div className="text-muted">TSE {d.serial.slice(0, 12)}…, {count(d.messages, 'Nachricht', 'Nachrichten')}{d.from && ` vom ${formatDate(d.from)} bis ${formatDate(d.to)}`}</div></div>
              {d.known ? <Badge>schon geladen</Badge> : <Badge tone="good">lesbar</Badge>}
            </div>
          ))}
          {preview.closings.length > 0 && <div>
            <h3 className="font-semibold mb-1">{preview.formats.join(' und ')}: {count(preview.closings.length, 'Abschluss', 'Abschlüsse')}</h3>
            <Table rows={preview.closings} rowKey={(c) => `${c.register}${c.number}${c.date}`} height={260} columns={[
              { key: 'date', label: 'Tag', type: 'date', width: 100 }, { key: 'number', label: 'Nr.', render: (c) => <span className="whitespace-nowrap">Z {c.number} <span className="text-muted hidden md:inline">{c.register}</span></span> }, { key: 'total', label: 'Zahlungen', type: 'money', width: 90 }, { key: 'cards', label: 'Nicht bar', type: 'money', width: 110, wide: true }, { key: 'cash', label: 'Änderung bar', type: 'money', width: 120, wide: true },
              { key: 'known', label: 'Prüfung', width: 100, render: (c) => (c.known ? <Badge>schon erfasst</Badge> : c.problems.length ? <Badge tone="warn">prüfen</Badge> : <Badge tone="good">geht auf</Badge>) },
            ]} />
          </div>}
          {preview.closings.some((c) => c.problems.length > 0) && <Callout tone="warn" title="Bitte ansehen">{[...new Set(preview.closings.flatMap((c) => c.problems.map((p) => `Z ${c.number}: ${p}`)))].slice(0, 12).map((p) => <div key={p}>{p}</div>)}</Callout>}
          {preview.overLimit.length > 0 && <Callout tone="warn" title="Mehr als 10.000 € in bar">
            {preview.overLimit.map((r) => <div key={`${r.date}${r.closing}${r.receipt}`}>Beleg {r.receipt} vom {formatDate(r.date)}: {formatEuro(r.cash)}</div>)}
            <p className="mt-1">Seit dem {formatDate(cashLimit.from)} dürfen Betriebe höchstens 10.000 € in bar annehmen, auch in Teilbeträgen ({limitLaw}). Einlesen können Sie die Datei trotzdem.</p>
          </Callout>}
          {bookable && <Switch label="Auch in das Kassenbuch übernehmen" hint="Aus: Belege und Abschlüsse kommen nur in das Kassenarchiv, gebucht wird nichts." checked={wanted} onChange={setBooking} />}
          {booking && <div>
            <h3 className="font-semibold mb-1">Wohin gebucht wird</h3>
            <Table rows={preview.cases} rowKey={(c) => c.key} columns={[
              { key: 'type', label: 'Geschäftsvorfall', render: (c) => <>{caseLabel(c)}{c.ask && <span className="ml-2"><Badge tone="warn">bitte prüfen</Badge></span>}</> }, { key: 'amount', label: 'Summe', type: 'money', width: 120 },
              { key: 'account', label: 'Konto', width: 280, sortable: false, className: 'py-1!', render: (c) => (accountant ? <AccountInput aria-label={`Konto für ${caseLabel(c)}`} value={c.key in accounts ? accounts[c.key] : c.account} onChange={(v) => setAccounts({ ...accounts, [c.key]: v || null })} /> : (c.account ?? 'ordnet die Kanzlei zu')) },
            ]} />
            <p className="text-muted mt-2">Die Auswahl gilt auch für die nächsten Einspielungen in diese Kasse.</p>
          </div>}
        </div>
      )}
    </Dialog>
  )
}
