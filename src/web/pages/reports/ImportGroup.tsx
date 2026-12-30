import { useState } from 'react'
import { decodeText } from '~/core/bank/csv.ts'
import { compareFigures, comparisonHead, parseComparison } from '~/core/reports/comparison.ts'
import { api } from '../../api.ts'
import { Button, Callout, Dialog, downloadCsv, DropZone, Field, Fields, NumberInput, Spacer, TextInput } from '../../kit/index.ts'
import { figureText } from './Comparison.tsx'
import type { Group } from './Groups.tsx'

type Figures = ReturnType<typeof parseComparison>['figures']
const template = () => downloadCsv('Vergleichszahlen.csv', comparisonHead, Object.values(compareFigures).map((f) => [f.label, '', '', '']))

/** Figures of a trade association, chamber or bank, from a CSV file. */
export function ImportGroup({ group, onClose }: { group: Group | null; onClose: () => void }) {
  const [name, setName] = useState(group?.name ?? '')
  const [year, setYear] = useState<number | null>(group?.year ?? new Date().getFullYear() - 1)
  const [source, setSource] = useState(group?.source ?? '')
  const [read, setRead] = useState<ReturnType<typeof parseComparison>>({ figures: (group?.figures ?? {}) as Figures, problems: [] })
  const save = api.reports.saveGroupFigures.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const lines = Object.entries(read.figures) as [keyof typeof compareFigures, { low: number | null; mid: number; high: number | null }][]
  const load = async (file: File) => setRead(parseComparison(decodeText(new Uint8Array(await file.arrayBuffer()))))
  return (
    <Dialog open onClose={onClose} size="lg" title={group ? 'Vergleichszahlen bearbeiten' : 'Vergleichszahlen einlesen'} hint="Zum Beispiel aus dem Betriebsvergleich eines Verbands, einer Kammer oder Bank. Bitte beachten Sie deren Nutzungsrechte."
      footer={<><Button onClick={template}>Vorlage</Button><Spacer /><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} disabled={lines.length === 0 || name.trim().length < 2 || source.trim().length < 3 || !year} onClick={() => save.mutate({ id: group?.id, name, year: year!, source, figures: read.figures })}>Speichern</Button></>}>
      <div className="grid gap-3.5">
        <Fields>
          <Field label="Name der Gruppe"><TextInput autoFocus value={name} onChange={setName} placeholder="Zum Beispiel: Tischlerhandwerk" /></Field>
          <Field label="Jahr der Zahlen"><NumberInput digits={0} value={year} onChange={setYear} /></Field>
        </Fields>
        <Field label="Quelle"><TextInput value={source} onChange={setSource} placeholder="Herausgeber und Titel" /></Field>
        <DropZone multiple={false} accept=".csv,text/csv,text/plain" compact onFiles={([file]) => file && void load(file)}>CSV-Datei mit Kennzahl, unterem Viertel, Mitte und oberem Viertel</DropZone>
        {read.problems.length > 0 && <Callout tone="warn" title={lines.length ? 'Diese Zeilen fehlen' : 'Nichts gelesen'}><ul>{read.problems.slice(0, 12).map((p) => <li key={p}>{p}</li>)}</ul></Callout>}
        {lines.length > 0 && (
          <table className="w-full [&_td]:py-1.5 [&_th]:py-1.5 [&_th]:font-normal">
            <thead className="text-sm text-muted"><tr><th className="text-left">Kennzahl</th><th className="text-right">Unteres Viertel</th><th className="text-right">Mitte</th><th className="text-right">Oberes Viertel</th></tr></thead>
            <tbody className="tabular-nums">{lines.map(([id, s]) => <tr key={id} className="border-t border-line"><td>{compareFigures[id].label}</td>{[s.low, s.mid, s.high].map((v, i) => <td key={i} className="text-right">{figureText(v, compareFigures[id].unit)}</td>)}</tr>)}</tbody>
          </table>
        )}
      </div>
    </Dialog>
  )
}
