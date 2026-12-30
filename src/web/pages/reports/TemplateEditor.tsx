import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import type { Reading } from '~/core/input.ts'
import { type ColumnKind, columnKinds, type CustomColumn, type CustomDefinition, type CustomRow, parseRanges } from '~/core/reports/custom.ts'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Card, Field, Fields, ParsedInput, Select, Switch, TextInput } from '../../kit/index.ts'
import { Preview } from './Templates.tsx'

const rowKinds: Record<CustomRow['kind'], string> = { accounts: 'Konten', sum: 'Summe', percent: 'Prozent', heading: 'Überschrift' }
const newId = () => crypto.randomUUID().slice(0, 8)

/** A start that already shows figures in both charts. */
const starter = (chart: 'skr03' | 'skr04'): CustomDefinition => ({
  rows: [
    { id: 'a', kind: 'accounts', label: 'Umsatzerlöse', ranges: chart === 'skr03' ? '8000-8799' : '4000-4799', side: 'H' },
    { id: 'b', kind: 'accounts', label: 'Wareneinkauf', ranges: chart === 'skr03' ? '3000-3959' : '5000-5999', side: 'S' },
    { id: 'c', kind: 'sum', label: 'Rohertrag', parts: [{ row: 'a', sign: 1 }, { row: 'b', sign: -1 }] },
    { id: 'd', kind: 'percent', label: 'Rohertrag in % vom Umsatz', of: ['c', 'a'] },
  ],
  columns: [{ id: '1', kind: 'month' }, { id: '2', kind: 'year' }, { id: '3', kind: 'yearLastYear' }],
})

export function TemplateEditor({ template, onClose }: { template: Out<'reports', 'templates'>[number] | null; onClose: (id?: number) => void }) {
  const client = useClient()
  const [name, setName] = useState(template?.name ?? '')
  const [forFirm, setForFirm] = useState(template ? template.clientId === null : false)
  const [draft, setDraft] = useState<CustomDefinition>(template?.definition ?? starter(client.chart))
  const [shown, setShown] = useState(draft)
  useEffect(() => {
    const timer = setTimeout(() => setShown(draft), 400)
    return () => clearTimeout(timer)
  }, [draft])
  const save = api.reports.saveTemplate.useMutation({ success: 'Bericht gespeichert', onSuccess: ({ id }) => onClose(id) })
  const centers = api.ledger.costCenters.use({ clientId: client.id }).data?.filter((c) => c.dimension === 1 && c.active) ?? []

  const setRow = (id: string, change: Partial<CustomRow>) => setDraft((d) => ({ ...d, rows: d.rows.map((r) => (r.id === id ? { ...r, ...change } : r)) }))
  const move = <T extends { id: string }>(list: T[], index: number, by: number): T[] => {
    const next = [...list]
    const [item] = next.splice(index, 1)
    next.splice(index + by, 0, item!)
    return next
  }
  const setColumn = (id: string, change: Partial<CustomColumn>) => setDraft((d) => ({ ...d, columns: d.columns.map((c) => (c.id === id ? { ...c, ...change } : c)) }))
  return (
    <>
      <Card title={template ? 'Bericht bearbeiten' : 'Neuer Bericht'} actions={<><Button onClick={() => onClose()}>Abbrechen</Button><Button look="primary" busy={save.isPending} disabled={name.trim().length < 2} onClick={() => save.mutate({ clientId: client.id, id: template?.id, name, forFirm, definition: draft })}>Speichern</Button></>}>
        <div className="grid gap-6">
          <Fields>
            <Field label="Name"><TextInput autoFocus value={name} onChange={setName} placeholder="Zum Beispiel: Deckungsbeitrag Werkstatt" /></Field>
            <div className="self-end"><Switch checked={forFirm} onChange={setForFirm} label="Für alle Mandanten" hint={`mit Kontenrahmen ${client.chart.toUpperCase()}`} /></div>
          </Fields>
          <section>
            <h3 className="font-semibold mb-2">Zeilen</h3>
            <div className="grid gap-2">
              {draft.rows.map((row, i) => (
                <div key={row.id} className="grid gap-2 items-center grid-cols-[24px_minmax(0,1fr)] md:grid-cols-[24px_130px_minmax(0,1fr)_minmax(0,1.3fr)_112px]">
                  <span className="text-faint text-right">{i + 1}</span>
                  <Select aria-label="Art der Zeile" value={row.kind} options={rowKinds} onChange={(kind) => setRow(row.id, { kind, ...(kind === 'accounts' && !row.side ? { side: 'S' } : {}) })} />
                  <TextInput aria-label="Bezeichnung" placeholder="Bezeichnung" value={row.label} onChange={(label) => setRow(row.id, { label })} className="max-md:col-start-2" />
                  <div className="max-md:col-start-2 min-w-0"><Content row={row} rows={draft.rows.slice(0, i)} onChange={(change) => setRow(row.id, change)} /></div>
                  <div className="flex justify-end max-md:col-start-2">
                    <Button look="quiet" size="sm" icon={ArrowUp} aria-label="Nach oben" disabled={i === 0} onClick={() => setDraft({ ...draft, rows: move(draft.rows, i, -1) })} />
                    <Button look="quiet" size="sm" icon={ArrowDown} aria-label="Nach unten" disabled={i === draft.rows.length - 1} onClick={() => setDraft({ ...draft, rows: move(draft.rows, i, 1) })} />
                    <Button look="quiet" size="sm" icon={Trash2} aria-label="Zeile löschen" disabled={draft.rows.length === 1} onClick={() => setDraft({ ...draft, rows: draft.rows.filter((r) => r.id !== row.id).map((r) => ({ ...r, ...(r.parts ? { parts: r.parts.filter((p) => p.row !== row.id) } : {}) })) })} />
                  </div>
                </div>
              ))}
            </div>
            <Button className="mt-3" size="sm" icon={Plus} onClick={() => setDraft({ ...draft, rows: [...draft.rows, { id: newId(), kind: 'accounts', label: '', ranges: '', side: 'S' }] })}>Zeile</Button>
          </section>
          <section>
            <h3 className="font-semibold mb-2">Spalten</h3>
            <div className="grid gap-2">
              {draft.columns.map((column, i) => (
                <div key={column.id} className="grid gap-2 items-center grid-cols-[24px_minmax(0,1fr)] md:grid-cols-[24px_300px_minmax(0,1fr)_220px_112px]">
                  <span className="text-faint text-right">{i + 1}</span>
                  <Select aria-label="Zeitraum" value={column.kind} options={columnKinds as Record<ColumnKind, string>} onChange={(kind) => setColumn(column.id, { kind })} />
                  <TextInput aria-label="Eigene Überschrift" placeholder="Überschrift, sonst automatisch" value={column.label} onChange={(label) => setColumn(column.id, { label })} className="max-md:col-start-2" />
                  {centers.length > 0 && !column.kind.startsWith('difference') && column.kind !== 'balance' ? <Select aria-label="Kostenstelle" className="max-md:col-start-2" value={column.cost1 ?? ''} empty="Alle Kostenstellen" options={centers.map((c) => ({ value: c.nr, label: `${c.nr} ${c.name}` }))} onChange={(cost1) => setColumn(column.id, { cost1: cost1 || null })} /> : <span className="max-md:hidden" />}
                  <div className="flex justify-end max-md:col-start-2">
                    <Button look="quiet" size="sm" icon={ArrowUp} aria-label="Nach vorn" disabled={i === 0} onClick={() => setDraft({ ...draft, columns: move(draft.columns, i, -1) })} />
                    <Button look="quiet" size="sm" icon={ArrowDown} aria-label="Nach hinten" disabled={i === draft.columns.length - 1} onClick={() => setDraft({ ...draft, columns: move(draft.columns, i, 1) })} />
                    <Button look="quiet" size="sm" icon={Trash2} aria-label="Spalte löschen" disabled={draft.columns.length === 1} onClick={() => setDraft({ ...draft, columns: draft.columns.filter((c) => c.id !== column.id) })} />
                  </div>
                </div>
              ))}
            </div>
            <Button className="mt-3" size="sm" icon={Plus} disabled={draft.columns.length >= 12} onClick={() => setDraft({ ...draft, columns: [...draft.columns, { id: newId(), kind: 'monthLastYear' }] })}>Spalte</Button>
          </section>
        </div>
      </Card>
      <Preview definition={shown} />
    </>
  )
}

/** What a row shows, depending on its kind. */
function Content({ row, rows, onChange }: { row: CustomRow; rows: CustomRow[]; onChange: (change: Partial<CustomRow>) => void }) {
  if (row.kind === 'accounts') {
    const wrong = Boolean(row.ranges) && !parseRanges(row.ranges!)
    return (
      <div className="flex gap-2">
        <TextInput aria-label="Konten" aria-invalid={wrong || undefined} placeholder="8000-8999, 2700" value={row.ranges} onChange={(ranges) => onChange({ ranges })} />
        <div className="w-40 shrink-0"><Select aria-label="Vorzeichen" value={row.side ?? 'S'} options={{ S: 'Soll ist plus', H: 'Haben ist plus' }} onChange={(side) => onChange({ side })} /></div>
      </div>
    )
  }
  if (row.kind === 'sum') return <SumInput row={row} rows={rows} onChange={onChange} />
  if (row.kind === 'percent') {
    const options = rows.flatMap((r, i) => (r.kind === 'accounts' || r.kind === 'sum' ? [{ value: r.id, label: `${i + 1} ${r.label}` }] : []))
    const [a, b] = row.of ?? ['', '']
    return (
      <div className="flex items-center gap-2">
        <Select aria-label="Zeile" value={a} empty="Zeile" options={options} onChange={(v) => onChange({ of: [v, b] })} />
        <span className="text-muted shrink-0">von</span>
        <Select aria-label="Bezugszeile" value={b} empty="Zeile" options={options} onChange={(v) => onChange({ of: [a, v] })} />
      </div>
    )
  }
  return null
}

type Parts = NonNullable<CustomRow['parts']>
/** "1 + 2 - 3" with the numbers of earlier rows; stored by row, so moving rows keeps it right. */
export function SumInput({ row, rows, onChange }: { row: Pick<CustomRow, 'parts'>; rows: { id: string }[]; onChange: (change: Pick<CustomRow, 'parts'>) => void }) {
  const show = (parts: Parts) => parts.map((p, i) => `${p.sign < 0 ? (i ? ' - ' : '-') : i ? ' + ' : ''}${rows.findIndex((r) => r.id === p.row) + 1 || '?'}`).join('')
  const read = (text: string): Reading<Parts> => {
    const tokens = text.replace(/\s+/g, '').match(/[-+−]?\d+/g)
    const parts = tokens?.map((t) => ({ row: rows[Math.abs(Number(t.replace('−', '-'))) - 1]?.id ?? '', sign: /^[-−]/.test(t) ? (-1 as const) : (1 as const) }))
    if (!parts || tokens!.join('').length !== text.replace(/\s+/g, '').length) return { problem: 'Bitte Zeilennummern eingeben, zum Beispiel 1 + 2 - 3.' }
    const missing = parts.findIndex((p) => !p.row)
    return missing < 0 ? { value: parts } : { problem: `Zeile ${tokens![missing]!.replace(/\D/g, '')} gibt es hier nicht.` }
  }
  return <ParsedInput<Parts> aria-label="Zeilen der Summe" placeholder="Zeilennummern: 1 + 2 - 3" value={row.parts?.length ? row.parts : null} onChange={(parts) => parts && onChange({ parts })} format={show} read={read} missing="Bitte Zeilennummern eingeben." />
}
