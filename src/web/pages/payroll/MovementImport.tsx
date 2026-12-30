import { useState } from 'react'
import { formatMonth } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import { upload } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Callout, Dialog, DropZone, Field, Fields, Table, toast } from '../../kit/index.ts'
import { plural, WageTypeInput } from './parts.tsx'

interface Result {
  format: string
  rows: { line: number; person: string; name: string | null; nr: string; type: string | null; quantity: number | null; amount: number | null; cost: string | null; problem: string | null }[]
  skipped: string[]
  unknown: string[]
  stored: number
}

/** Hours and pay from a time recorder or another program. */
export function MovementImport({ month, onClose }: { month: string; onClose: () => void }) {
  const client = useClient()
  const [files, setFiles] = useState<File[]>([])
  const [map, setMap] = useState<Record<string, string>>({})
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const send = async (list: File[], commit: boolean, mapped = map) => {
    setBusy(true)
    setError(null)
    try {
      const r = await upload<Result>(`payroll/${client.id}/import/movements`, list.slice(0, 1), { month, map: JSON.stringify(mapped), ...(commit ? { commit: '1' } : {}) })
      if (!commit) return void (setFiles(list), setResult(r))
      toast(`${plural(r.stored, 'Posten', 'Posten')} übernommen`)
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const good = result?.rows.filter((r) => !r.problem).length ?? 0
  const open = [...new Set([...(result?.unknown ?? []), ...Object.keys(map)])]
  return (
    <Dialog open size="lg" onClose={onClose} title="Bewegungsdaten einlesen" hint={`${formatMonth(month)}. CSV, LODAS-Datei oder Zeitdatei für Lohn und Gehalt`}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={busy} disabled={good === 0} onClick={() => void send(files, true)}>{good ? `${good} übernehmen` : 'Übernehmen'}</Button></>}>
      <div className="flex flex-col gap-4">
        <DropZone compact multiple={false} accept=".csv,.txt,.asc" busy={busy} onFiles={(f) => void send(f, false)}>{files[0]?.name ?? 'Datei hierher ziehen oder auswählen'}</DropZone>
        {error && <Callout tone="bad">{error}</Callout>}
        {!result && <p className="text-muted">Eine CSV braucht die Spalten Personalnummer, Lohnart und Menge oder Betrag. Satz, Kostenstelle und Text sind möglich. Dieselbe Datei zweimal eingelesen verdoppelt nichts.</p>}
        {result && result.skipped.length > 0 && <Callout tone="warn"><ul>{result.skipped.slice(0, 6).map((s) => <li key={s}>{s}</li>)}</ul>{result.skipped.length > 6 && `Und ${result.skipped.length - 6} weitere.`}</Callout>}
        {open.length > 0 && (
          <div>
            <p className="mb-2">Diese Lohnarten heißen hier anders. Die Zuordnung wird für das nächste Mal gemerkt.</p>
            <Fields>{open.map((nr) => <Field key={nr} label={`Lohnart ${nr} in der Datei`}><WageTypeInput value={map[nr] ?? ''} onChange={(to) => { const next = { ...map, [nr]: to }; setMap(next); void send(files, false, next) }} /></Field>)}</Fields>
          </div>
        )}
        {result && <Table rows={result.rows} rowKey={(r) => r.line} height={360} columns={[
          { key: 'person', label: 'Nr.', width: 60 }, { key: 'name', label: 'Mitarbeiter' }, { key: 'nr', label: 'Lohnart', render: (r) => [r.nr, r.type].filter(Boolean).join(' ') }, { key: 'quantity', label: 'Menge', type: 'number', width: 90 },
          { key: 'amount', label: 'Betrag', type: 'money', width: 110, render: (r) => (r.amount === null ? '' : formatCents(r.amount)) }, { key: 'problem', label: 'Prüfung', width: 260, render: (r) => (r.problem ? <span className="text-bad">{r.problem}</span> : <Badge tone="good">bereit</Badge>) },
        ]} />}
      </div>
    </Dialog>
  )
}
