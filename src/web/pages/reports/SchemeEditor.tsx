import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react'
import { formatMonth } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { type BwaScheme, schemeProblems, schemeRemarks, type SchemeRow, standardParts } from '~/core/reports/scheme.ts'
import { api } from '../../api.ts'
import { Button, Callout, Card, Checkbox, cx, Empty, Field, Fields, Select, Spinner, TextInput } from '../../kit/index.ts'
import { amount } from './parts.tsx'
import type { Draft } from './Schemes.tsx'
import { SumInput } from './TemplateEditor.tsx'

const kinds: Record<SchemeRow['kind'], string> = { accounts: 'Konten', sum: 'Summe', heading: 'Überschrift' }
const newId = () => crypto.randomUUID().slice(0, 8)

export function SchemeEditor({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const [name, setName] = useState(draft.name)
  const [scheme, setScheme] = useState<BwaScheme>(draft.scheme)
  const save = api.reports.saveScheme.useMutation({ success: 'BWA-Aufbau gespeichert', onSuccess: onClose })
  const { rows, base } = scheme
  const problems = schemeProblems(scheme)
  const remarks = problems.length ? [] : schemeRemarks(scheme)
  const setRows = (next: SchemeRow[]) => setScheme({ ...scheme, rows: next })
  const setRow = (id: string, change: Partial<SchemeRow>) => setRows(rows.map((r) => (r.id === id ? { ...r, ...change } : r)))
  const move = (index: number, by: number) => {
    const next = [...rows]
    next.splice(index + by, 0, ...next.splice(index, 1))
    setRows(next)
  }
  const remove = (id: string) => setRows(rows.filter((r) => r.id !== id).map((r) => (r.parts ? { ...r, parts: r.parts.filter((p) => p.row !== id) } : r)))
  const free = [...standardParts.values()].filter((p) => !rows.some((r) => r.takes?.includes(p.id)))
  const options = rows.flatMap((r, i) => (r.kind === 'heading' ? [] : [{ value: r.id, label: `${i + 1} ${r.label}` }]))
  const baseField = (key: keyof BwaScheme['base'], label: string, needed = false) => (
    <Field label={label}><Select value={options.some((o) => o.value === base[key]) ? base[key] : ''} empty={needed ? 'Zeile wählen' : 'keine'} options={options} onChange={(id) => setScheme({ ...scheme, base: { ...base, [key]: id || undefined } })} /></Field>
  )
  return (
    <>
      <Card title={draft.id ? 'BWA-Aufbau bearbeiten' : 'Neuer BWA-Aufbau'} actions={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} disabled={problems.length > 0 || name.trim().length < 2} onClick={() => save.mutate({ id: draft.id, name, scheme })}>Speichern</Button></>}>
        <div className="grid gap-6">
          <Field label="Name" className="max-w-md"><TextInput autoFocus={!draft.id} value={name} onChange={setName} placeholder="Zum Beispiel: BWA Gastronomie" /></Field>
          <section>
            <h3 className="font-semibold">Zeilen</h3>
            <p className="text-sm text-muted mb-2">Eine Zeile übernimmt Zeilen der Standard-BWA. Eigene Kontenbereiche gehen vor: Das Konto steht dann hier und nicht mehr in der anderen Zeile.</p>
            <div className="divide-y divide-line border-y border-line">
              {rows.map((row, i) => (
                <div key={row.id} className="grid gap-x-3 gap-y-2 py-2 items-start grid-cols-[20px_minmax(0,1fr)] md:grid-cols-[20px_minmax(0,1fr)_216px_minmax(0,1.4fr)_92px]">
                  <span className="text-faint text-right pt-1.5 tabular-nums">{i + 1}</span>
                  <TextInput aria-label="Bezeichnung" placeholder="Bezeichnung" title={row.label} value={row.label} onChange={(label) => setRow(row.id, { label })} className={cx(row.kind === 'sum' && 'font-semibold')} />
                  <div className="flex gap-2 max-md:col-start-2">
                    <Select aria-label="Art der Zeile" value={row.kind} options={kinds} onChange={(kind) => setRow(row.id, { kind, ...(kind === 'accounts' ? { side: row.side ?? 'S' } : { takes: undefined, ranges: undefined }) })} />
                    {row.kind === 'accounts' && <Select aria-label="Erlös oder Kosten" value={row.side ?? 'S'} options={{ H: 'Erlös', S: 'Kosten' }} onChange={(side) => setRow(row.id, { side })} />}
                  </div>
                  <div className="max-md:col-start-2 min-w-0">
                    {row.kind === 'accounts' && <Accounts row={row} free={free} onChange={(change) => setRow(row.id, change)} />}
                    {row.kind === 'sum' && <div className="grid gap-1.5"><SumInput row={row} rows={rows.slice(0, i)} onChange={(change) => setRow(row.id, change)} /><Checkbox label="Mehr davon senkt das Ergebnis" checked={row.cost ?? false} onChange={(cost) => setRow(row.id, { cost })} /></div>}
                  </div>
                  <div className="flex justify-end max-md:col-start-2">
                    <Button look="quiet" size="sm" icon={ArrowUp} aria-label="Nach oben" disabled={i === 0} onClick={() => move(i, -1)} />
                    <Button look="quiet" size="sm" icon={ArrowDown} aria-label="Nach unten" disabled={i === rows.length - 1} onClick={() => move(i, 1)} />
                    <Button look="quiet" size="sm" icon={Trash2} aria-label="Zeile löschen" disabled={rows.length === 1} onClick={() => remove(row.id)} />
                  </div>
                </div>
              ))}
            </div>
            <Button className="mt-3" size="sm" icon={Plus} onClick={() => setRows([...rows, { id: newId(), kind: 'accounts', label: '', side: 'S' }])}>Zeile</Button>
          </section>
          <section>
            <h3 className="font-semibold mb-2">Bezugszeilen</h3>
            <Fields columns={3}>{baseField('output', 'Leistung (100 %)', true)}{baseField('costs', 'Gesamtkosten (100 %)')}{baseField('personnel', 'Personalkosten (100 %)')}{baseField('goods', 'Wareneinsatz, für den Aufschlag')}{baseField('result', 'Ergebnis', true)}</Fields>
          </section>
          {problems.length > 0 ? <Callout tone="bad" title="So lässt sich nicht rechnen"><ul>{problems.slice(0, 6).map((p) => <li key={p}>{p}</li>)}</ul></Callout>
            : remarks.length > 0 && <Callout tone="warn" title="Das Ergebnis kann von der Buchführung abweichen"><ul>{remarks.slice(0, 8).map((p) => <li key={p}>{p}</li>)}</ul></Callout>}
        </div>
      </Card>
      {problems.length === 0 && <Try scheme={scheme} />}
    </>
  )
}

/** Rows of the standard BWA as chips, and account ranges for both charts. */
function Accounts({ row, free, onChange }: { row: SchemeRow; free: SchemeRow[]; onChange: (change: Partial<SchemeRow>) => void }) {
  const [open, setOpen] = useState(Boolean(row.ranges?.skr03 || row.ranges?.skr04))
  const taken = row.takes ?? []
  return (
    <div className="grid gap-2">
      {(taken.length > 0 || free.length > 0 || !open) && <div className="flex flex-wrap items-center gap-1.5 min-h-[34px]">
        {taken.map((id) => (
          <span key={id} className="inline-flex items-center gap-1 h-7 pl-2.5 pr-1 rounded-full bg-sunken text-sm">
            {standardParts.get(id)?.label ?? id}
            <button type="button" aria-label={`${standardParts.get(id)?.label} entfernen`} className="grid place-items-center size-5 rounded-full hover:bg-hover" onClick={() => onChange({ takes: taken.filter((t) => t !== id) })}><X size={13} /></button>
          </span>
        ))}
        {free.length > 0 && <div className="w-52"><Select aria-label="Zeile der Standard-BWA hinzufügen" value="" empty="Zeile hinzufügen" options={free.map((p) => ({ value: p.id, label: p.label }))} onChange={(id) => id && onChange({ takes: [...taken, id] })} /></div>}
        {!open && <Button look="quiet" size="sm" onClick={() => setOpen(true)}>Eigene Konten</Button>}
      </div>}
      {open && (
        <div className="grid gap-2 sm:grid-cols-2">
          {(['skr03', 'skr04'] as const).map((chart) => (
            <label key={chart} className="flex items-center gap-2">
              <span className="text-sm text-muted shrink-0">{chart.toUpperCase()}</span>
              <TextInput placeholder={chart === 'skr03' ? '8200-8299, 8310' : '4200-4299, 4310'} value={row.ranges?.[chart]} onChange={(text) => onChange({ ranges: { ...row.ranges, [chart]: text } })} />
            </label>
          ))}
        </div>
      )}
    </div>
  )
}

/** The scheme with the books of a client. */
function Try({ scheme }: { scheme: BwaScheme }) {
  const clients = api.reports.schemeClients.use().data
  const [clientId, setClientId] = useState<number>()
  const [shown, setShown] = useState(scheme)
  useEffect(() => {
    const timer = setTimeout(() => setShown(scheme), 400)
    return () => clearTimeout(timer)
  }, [scheme])
  const chosen = clients?.find((c) => c.id === clientId) ?? clients?.[0]
  if (!clients) return <Spinner />
  return (
    <Card title="Probe" actions={chosen && <div className="w-64"><Select aria-label="Mandant" value={chosen.id} onChange={setClientId} options={clients.map((c) => ({ value: c.id, label: `${c.number} ${c.name}` }))} /></div>}>
      {chosen ? <Preview scheme={shown} clientId={chosen.id} fiscalYearId={chosen.fiscalYearId} /> : <Empty title="Noch keine Buchungen">Sobald ein Mandant gebucht ist, sehen Sie hier den Aufbau mit seinen Zahlen.</Empty>}
    </Card>
  )
}
function Preview({ scheme, clientId, fiscalYearId }: { scheme: BwaScheme; clientId: number; fiscalYearId: number }) {
  const { data, error } = api.reports.previewScheme.use({ clientId, fiscalYearId, scheme })
  if (error) return <Empty title={error.message} />
  if (!data) return <Spinner />
  return (
    <div className="grid gap-3">
      {data.gap !== 0 && <Callout tone="warn" title={`Weicht um ${formatEuro(data.gap)} vom Ergebnis der Buchführung ab`}>{data.unassigned.length > 0 && `Ohne Zeile: ${data.unassigned.map((a) => `${a.nr} ${a.name}`).join(', ')}.`}</Callout>}
      <table className="w-full max-w-3xl [&_td]:py-1 [&_th]:py-1 [&_th]:font-normal">
        <thead className="text-sm text-muted"><tr><th className="text-left">Bezeichnung</th><th className="text-right">{formatMonth(data.month)}</th><th className="text-right">Jahr bis hierher</th></tr></thead>
        <tbody className="tabular-nums">{data.rows.map((r) => <tr key={r.id} className={cx('border-t border-line', r.sum && 'font-semibold', r.heading && 'text-muted')}><td>{r.label}</td><td className="text-right">{amount(r.month)}</td><td className="text-right">{amount(r.cumulated)}</td></tr>)}</tbody>
      </table>
    </div>
  )
}
