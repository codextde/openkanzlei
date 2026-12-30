import { useState } from 'react'
import { api, upload } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Dialog, DropZone, Table, toast } from '../../kit/index.ts'
import type { ImportPreview } from '~/server/modules/invoicing/import.ts'

const examples = { customers: 'Kundennummer; Name; Straße; PLZ; Ort; Land; E-Mail; USt-IdNr.; Zahlungsziel', articles: 'Artikelnummer; Bezeichnung; Einheit; Preis; Steuersatz; Einkaufspreis; Bestand; Mindestbestand' }

export function ImportDialog({ kind, onClose }: { kind: 'customers' | 'articles'; onClose: () => void }) {
  const client = useClient()
  const [file, setFile] = useState<ImportPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [problems, setProblems] = useState<{ row: number; text: string }[] | null>(null)
  const run = api.invoicing.runImport.useMutation({ success: (r) => `${r.created} neu, ${r.updated} geändert`, onSuccess: (r) => (r.problems.length ? setProblems(r.problems) : onClose()) })
  const read = async (files: File[]) => {
    setBusy(true)
    setFile(await upload<ImportPreview>(`invoicing/${client.id}/import/${kind}`, files.slice(0, 1)).catch((e: Error) => (toast(e.message, 'bad'), null)))
    setBusy(false)
  }
  return (
    <Dialog open size="lg" title={kind === 'customers' ? 'Kunden aus einer CSV-Datei' : 'Artikel aus einer CSV-Datei'} onClose={onClose}
      footer={problems ? <Button look="primary" onClick={onClose}>Fertig</Button> : <><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!file} busy={run.isPending} onClick={() => run.mutate({ clientId: client.id, kind, rows: file!.rows })}>{file ? `${file.rows.length} Zeilen übernehmen` : 'Übernehmen'}</Button></>}>
      {problems ? (
        <div className="grid gap-3"><Callout tone="warn" title={`${problems.length} Zeilen wurden ausgelassen`}>Berichtigen Sie diese Zeilen in der Datei und lesen Sie sie noch einmal ein. Schon übernommene werden dabei nur aktualisiert.</Callout><Table rows={problems} rowKey={(p) => p.row} columns={[{ key: 'row', label: 'Zeile', width: 90 }, { key: 'text', label: 'Grund' }]} height={360} /></div>
      ) : !file ? (
        <div className="grid gap-3">
          <DropZone onFiles={(files) => void read(files)} accept=".csv,.txt" multiple={false} busy={busy}>CSV-Datei hierher ziehen oder auswählen</DropZone>
          <p className="text-muted">Die erste Zeile nennt die Spalten, die Reihenfolge ist egal. Erkannt werden zum Beispiel: {examples[kind]}. Zeilen mit einer schon bekannten Nummer ändern den vorhandenen Eintrag.</p>
        </div>
      ) : (
        <div className="grid gap-3">
          {file.ignored.length > 0 && <Callout title="Nicht übernommene Spalten">{file.ignored.join(', ')}</Callout>}
          <Table rows={file.rows.slice(0, 50).map((r, i) => ({ ...r, i }))} rowKey={(r) => r.i} height={420} columns={file.columns.map((c) => ({ key: c.field, label: c.label, value: (r: { i: number } & Record<string, unknown>) => String(r[c.field] ?? ''), className: 'max-w-[220px] truncate' }))} />
          {file.rows.length > 50 && <p className="text-muted">Gezeigt sind die ersten 50 von {file.rows.length} Zeilen.</p>}
        </div>
      )}
    </Dialog>
  )
}
