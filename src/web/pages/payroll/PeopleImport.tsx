import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { upload } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Callout, Dialog, DropZone, Table, toast } from '../../kit/index.ts'
import { plural } from './parts.tsx'

interface Result {
  rows: { line: number; number: number | null; name: string; start: string | null; problems: string[]; hints: string[]; years: number[]; sumsOnly: boolean }[]
  unknown: string[]
  stored: number
}

/** Employee list as CSV; first shown, then stored. */
export function PeopleImport({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const [files, setFiles] = useState<File[]>([])
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const send = async (list: File[], commit: boolean) => {
    setBusy(true)
    setError(null)
    try {
      const r = await upload<Result>(`payroll/${client.id}/import/people`, list.slice(0, 1), commit ? { commit: '1' } : {})
      if (!commit) return void (setFiles(list), setResult(r))
      toast(`${plural(r.stored, 'Mitarbeiter', 'Mitarbeiter')} übernommen`)
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const good = result?.rows.filter((r) => r.problems.length === 0).length ?? 0
  return (
    <Dialog open size="lg" onClose={onClose} title="Mitarbeiter einlesen" hint="CSV mit Überschriften in der ersten Zeile, zum Beispiel aus dem bisherigen Lohnprogramm"
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={busy} disabled={good === 0} onClick={() => void send(files, true)}>{good ? `${good} übernehmen` : 'Übernehmen'}</Button></>}>
      <div className="flex flex-col gap-4">
        <DropZone compact multiple={false} accept=".csv,.txt" busy={busy} onFiles={(f) => void send(f, false)}>{files[0]?.name ?? 'CSV-Datei hierher ziehen oder auswählen'}</DropZone>
        {error && <Callout tone="bad">{error}</Callout>}
        {!result && <p className="text-muted">Nötig sind Nachname, Vorname und Eintritt. Erkannt werden auch Personalnummer, Geburtsdatum, Anschrift, Gehalt oder Stundenlohn, Wochenstunden, Steuer-ID, Steuerklasse, Konfession, SV-Nummer, Krankenkasse, Beitragsgruppe und IBAN. Jahreswerte aus dem bisherigen Programm stehen in Spalten wie „SV-Tage 2025“, „KV-Brutto 2025“ und „RV-Brutto 2025“, wenn nötig auch „ALV-Brutto 2025“, „Steuerbrutto 2025“ und „Sonstige Bezüge 2025“. Wer die vorhandene Liste als CSV speichert, hat alle Spalten als Muster.</p>}
        {result && result.unknown.length > 0 && <Callout tone="plain">Nicht übernommene Spalten: {result.unknown.join(', ')}</Callout>}
        {result && <Table rows={result.rows} rowKey={(r) => r.line} columns={[
          { key: 'line', label: 'Zeile', width: 60 }, { key: 'number', label: 'Nr.', width: 60 }, { key: 'name', label: 'Name' }, { key: 'start', label: 'Eintritt', width: 110, render: (r) => r.start && formatDate(r.start) },
          { key: 'years', label: 'Jahreswerte', width: 110, value: (r) => r.years.join(', ') },
          { key: 'problems', label: 'Prüfung', value: (r) => r.problems.length * 100 + r.hints.length, render: (r) => (r.problems.length ? <span className="text-bad">{r.problems.join('. ')}</span> : r.hints.length ? <span className="text-warn">{r.hints.join(' ')}</span> : <Badge tone="good">{r.sumsOnly ? 'nur Jahreswerte' : 'bereit'}</Badge>) },
        ]} />}
      </div>
    </Dialog>
  )
}
