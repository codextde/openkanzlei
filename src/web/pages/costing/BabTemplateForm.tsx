import { type ReactNode, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react'
import { rateBases, type RateBase, type TemplateData, type TemplateRate, type TemplateStep } from '~/core/costing/babTemplate.ts'
import { bwaRow, costRows } from '~/core/costing/bwa.ts'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Combobox, Dialog, Field, NumberInput, Segmented, Select, Spinner, Switch, Tabs, TextInput } from '../../kit/index.ts'

export type Template = Out<'costing', 'babTemplates'>[number]
export interface Draft {
  id?: number
  name: string
  data: TemplateData
  updatedAt?: string
}
type Tab = 'rows' | 'columns' | 'allocation' | 'rates'
const uses = { none: 'Nicht übernehmen', material: 'Material', production: 'Fertigung', admin: 'Verwaltung', sales: 'Vertrieb' }

const nextId = (prefix: string, list: { id: string }[]) => `${prefix}${Math.max(0, ...list.map((x) => Number(/\d+$/.exec(x.id)?.[0] ?? 0))) + 1}`
const move = <T,>(list: T[], from: number, by: number) => {
  const copy = [...list]
  copy.splice(from + by, 0, ...copy.splice(from, 1))
  return copy
}

/** A new template starts as the standard form, so only what differs has to be changed. */
export function NewTemplate({ onClose, onSaved }: { onClose: () => void; onSaved: (id: number) => void }) {
  const { id: clientId } = useClient()
  const { data } = api.costing.newBabTemplate.use({ clientId })
  return data ? <TemplateForm draft={{ name: '', data: data.data }} onClose={onClose} onSaved={onSaved} /> : null
}

export function TemplateForm({ draft, onClose, onSaved }: { draft: Draft; onClose: () => void; onSaved: (id: number) => void }) {
  const { id: clientId } = useClient()
  const [name, setName] = useState(draft.name)
  const [data, setData] = useState(draft.data)
  const [tab, setTab] = useState<Tab>('rows')
  const centers = api.costing.centers.use({ clientId, dimension: 1 })
  const keys = api.costing.keys.use({ clientId })
  const allocations = api.costing.allocations.use({ clientId })
  const accounts = api.ledger.accounts.use({ clientId })
  const settings = api.costing.settings.use({ clientId })
  const save = api.costing.saveBabTemplate.useMutation({ success: 'Vorlage gespeichert', onSuccess: (r) => onSaved(r.id) })
  const set = (change: Partial<TemplateData>) => setData({ ...data, ...change })
  const change = <K extends 'rows' | 'columns' | 'rates'>(key: K, i: number, values: Partial<TemplateData[K][number]>) => set({ [key]: data[key].map((x, n) => (n === i ? { ...x, ...values } : x)) } as Partial<TemplateData>)
  const nameOf = (nr: string) => centers.data?.find((c) => c.nr === nr)?.name ?? 'nicht angelegt'
  const steps = data.allocation.source === 'own' ? data.allocation.steps : []
  const setSteps = (next: TemplateStep[]) => set({ allocation: { source: 'own', steps: next } })

  const bwaNames = [...costRows.filter((id) => id !== 'material'), ...(settings.data?.interest ? ['zinsaufwand'] : [])].map((id) => ({ id, label: bwaRow(id)!.label }))
  const usedRows = new Set(data.rows.flatMap((r) => r.bwa))
  const free = bwaNames.filter((b) => !usedRows.has(b.id))
  const usedCenters = new Set(data.columns.flatMap((c) => c.centers))
  const freeCenters = (centers.data ?? []).filter((c) => c.active && !usedCenters.has(c.nr))
  const inherits = (nr: string) => {
    for (let parent = centers.data?.find((c) => c.nr === nr)?.parent, n = 0; parent && n < 5; parent = centers.data?.find((c) => c.nr === parent)?.parent, n++) if (usedCenters.has(parent)) return true
    return false
  }
  const loose = freeCenters.filter((c) => !inherits(c.nr))

  const addToRow = (i: number, text: string) => {
    const row = data.rows[i]!
    const bwa = free.find((b) => b.label === text)
    const label = row.label || bwa?.label || accounts.data?.find((a) => a.nr === text)?.name || ''
    if (bwa) change('rows', i, { bwa: [...row.bwa, bwa.id], label })
    else if (text) change('rows', i, { accounts: [...new Set([...row.accounts, text.replace(/\s/g, '')])], label })
  }
  const removeColumn = (id: string) =>
    set({
      columns: data.columns.filter((c) => c.id !== id), rates: data.rates.map((r) => ({ ...r, columns: r.columns.filter((c) => c !== id) })).filter((r) => r.columns.length > 0),
      ...(data.allocation.source === 'own' ? { allocation: { source: 'own' as const, steps: steps.filter((s) => s.column !== id) } } : {}),
    })
  /** Own steps start as the allocations of the client, as far as their sender has a column. */
  const startSteps = () =>
    setSteps((allocations.data ?? []).filter((a) => a.active && a.method !== 'price').flatMap((a) => {
      const column = data.columns.find((c) => c.centers.includes(a.sender))
      return column ? [{ name: a.name, column: column.id, keyId: a.keyId, percent: a.method === 'percent' ? a.percent : null }] : []
    }))
  const submit = () => save.mutate({ clientId, ...(draft.id ? { id: draft.id, updatedAt: draft.updatedAt } : {}), name, data })

  return (
    <Dialog open size="xl" onClose={onClose} title={draft.id ? 'Vorlage bearbeiten' : 'Vorlage anlegen'} hint="Was in keiner Zeile oder Spalte steht, erscheint im BAB gesammelt. So fehlt nichts."
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!name.trim()} busy={save.isPending} onClick={submit}>Speichern</Button></>}>
      <div className="grid gap-4 content-start min-h-[min(520px,60dvh)]">
        <Field label="Name der Vorlage" className="max-w-[420px]"><TextInput value={name} onChange={setName} placeholder="zum Beispiel Werkstattbogen" /></Field>
        <Tabs value={tab} onChange={setTab} items={[{ value: 'rows', label: 'Zeilen', count: data.rows.length }, { value: 'columns', label: 'Spalten', count: data.columns.length }, { value: 'allocation', label: 'Umlage' }, { value: 'rates', label: 'Zuschlagssätze', count: data.rates.length }]} />
        {!centers.data || !keys.data || !accounts.data || !allocations.data ? <Spinner /> : tab === 'rows' ? (
          <List note={free.length > 0 && `Ohne eigene Zeile: ${free.map((b) => b.label).join(', ')}`} add={<><Button icon={Plus} onClick={() => set({ rows: [...data.rows, { id: nextId('r', data.rows), label: '', kind: 'cost', bwa: [], accounts: [] }] })}>Zeile</Button><Button icon={Plus} onClick={() => set({ rows: [...data.rows, { id: nextId('r', data.rows), label: 'Zwischensumme', kind: 'sum', bwa: [], accounts: [] }] })}>Zwischensumme</Button></>}>
            {data.rows.map((r, i) => (
              <Line key={r.id} index={i} count={data.rows.length} name={r.label} onMove={(by) => set({ rows: move(data.rows, i, by) })} onRemove={() => set({ rows: data.rows.filter((x) => x !== r) })}
                label={<TextInput aria-label="Bezeichnung der Zeile" placeholder="Bezeichnung" className={r.kind === 'sum' ? 'font-semibold' : ''} value={r.label} onChange={(label) => change('rows', i, { label })} />}>
                {r.kind === 'sum' ? <span className="text-muted">Summe der Zeilen seit der letzten Zwischensumme</span> : (
                  <>
                    {r.bwa.map((id) => <Chip key={id} onRemove={() => change('rows', i, { bwa: r.bwa.filter((x) => x !== id) })}>{bwaRow(id)!.label}</Chip>)}
                    {r.accounts.map((nr) => <Chip key={nr} title={accounts.data.find((a) => a.nr === nr)?.name} onRemove={() => change('rows', i, { accounts: r.accounts.filter((x) => x !== nr) })}>{nr}</Chip>)}
                    <Combobox className="flex-1 min-w-52" aria-label={`Kostenart oder Konto zu ${r.label || 'dieser Zeile'}`} value="" placeholder="Kostenart, Konto oder 4500-4599" free={(text) => /^\d{4,8}\s*-\s*\d{4,8}$/.test(text)} onChange={(text) => addToRow(i, text)}
                      options={[...free.map((b) => ({ value: b.label, label: b.label, note: 'ganze Kostenart' })), ...accounts.data.filter((a) => a.kind === 'expense').map((a) => ({ value: a.nr, label: a.name }))]} />
                  </>
                )}
              </Line>
            ))}
          </List>
        ) : tab === 'columns' ? (
          <List note={loose.length > 0 && `Unter „Übrige Kostenstellen“: ${loose.map((c) => `${c.nr} ${c.name}`).join(', ')}`} add={<Button icon={Plus} onClick={() => set({ columns: [...data.columns, { id: nextId('c', data.columns), label: '', centers: [] }] })}>Spalte</Button>}>
            {data.columns.map((c, i) => (
              <Line key={c.id} index={i} count={data.columns.length} name={c.label} onMove={(by) => set({ columns: move(data.columns, i, by) })} onRemove={() => removeColumn(c.id)}
                label={<TextInput aria-label="Bezeichnung der Spalte" placeholder="Bezeichnung" value={c.label} onChange={(label) => change('columns', i, { label })} />}>
                {c.centers.map((nr) => <Chip key={nr} onRemove={() => change('columns', i, { centers: c.centers.filter((x) => x !== nr) })}>{nr} {nameOf(nr)}</Chip>)}
                <Combobox className="flex-1 min-w-52" aria-label={`Kostenstelle zu ${c.label || 'dieser Spalte'}`} value="" placeholder="Kostenstelle, mit allen darunter" options={freeCenters.map((x) => ({ value: x.nr, label: x.name }))} onChange={(nr) => nr && change('columns', i, { centers: [...c.centers, nr], label: c.label || nameOf(nr) })} />
              </Line>
            ))}
          </List>
        ) : tab === 'allocation' ? (
          <div className="grid gap-4">
            <div><Segmented label="Umlage" value={data.allocation.source} onChange={(source) => (source === 'runs' ? set({ allocation: { source } }) : data.allocation.source === 'runs' && startSteps())} items={[{ value: 'runs', label: 'Monatliche Läufe' }, { value: 'own', label: 'Eigene Umlage' }]} /></div>
            {data.allocation.source === 'runs' ? <p className="text-muted max-w-[70ch]">Der BAB zeigt, was die Umlageläufe je Monat verteilt haben. Mit einer eigenen Umlage rechnet die Vorlage selbst, über den ganzen Zeitraum und ohne etwas zu buchen.</p> : keys.data.length === 0 ? <p className="text-muted">Es gibt noch keinen Schlüssel. Legen Sie ihn unter „Umlagen und Schlüssel“ an.</p> : (
              <List note="Die Schritte laufen von oben nach unten. Rechts steht der Anteil in Prozent, leer heißt alles. Eine Spalte, die alles abgegeben hat, bekommt danach nichts mehr." add={<Button icon={Plus} disabled={!data.columns.length} onClick={() => setSteps([...steps, { name: `Umlage ${steps.length + 1}`, column: data.columns[0]!.id, keyId: keys.data[0]!.id, percent: null }])}>Schritt</Button>}>
                {steps.map((s, i) => {
                  const put = (values: Partial<TemplateStep>) => setSteps(steps.map((x, n) => (n === i ? { ...x, ...values } : x)))
                  return (
                    <Line key={i} index={i} count={steps.length} name={s.name} onMove={(by) => setSteps(move(steps, i, by))} onRemove={() => setSteps(steps.filter((_, n) => n !== i))} label={<TextInput aria-label="Name der Umlage" value={s.name} onChange={(text) => put({ name: text })} />}>
                      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_110px] w-full">
                        <Select aria-label="Von Spalte" value={s.column} onChange={(column) => put({ column })} options={data.columns.map((c) => ({ value: c.id, label: `von ${c.label || 'Spalte ohne Namen'}` }))} />
                        <Select aria-label="Schlüssel" value={s.keyId} onChange={(keyId) => put({ keyId })} options={keys.data.map((k) => ({ value: k.id, label: `nach ${k.name}` }))} />
                        <NumberInput aria-label="Anteil in Prozent, leer ist alles" placeholder="alles" value={s.percent} onChange={(percent) => put({ percent })} />
                      </div>
                    </Line>
                  )
                })}
              </List>
            )}
          </div>
        ) : (
          <List note="Zu den Herstellkosten zählen Material, Löhne und alle Spalten, die nicht selbst auf Herstellkosten gerechnet werden." add={<Button icon={Plus} onClick={() => set({ rates: [...data.rates, { id: nextId('s', data.rates), label: 'Neuer Satz', columns: [], base: 'wages', keyId: null, perMonth: false, use: null }] })}>Satz</Button>}>
            {data.rates.map((r, i) => (
              <Line key={r.id} index={i} count={data.rates.length} name={r.label} onMove={(by) => set({ rates: move(data.rates, i, by) })} onRemove={() => set({ rates: data.rates.filter((x) => x !== r) })} label={<TextInput aria-label="Name des Satzes" value={r.label} onChange={(label) => change('rates', i, { label })} />}>
                <RateFields rate={r} columns={data.columns} keys={keys.data} onChange={(values) => change('rates', i, values)} />
              </Line>
            ))}
          </List>
        )}
      </div>
    </Dialog>
  )
}

function RateFields({ rate: r, columns, keys, onChange }: { rate: TemplateRate; columns: TemplateData['columns']; keys: Out<'costing', 'keys'>; onChange: (values: Partial<TemplateRate>) => void }) {
  const counted = keys.filter((k) => k.kind !== 'fixed' && k.kind !== 'costs')
  const open = columns.filter((c) => !r.columns.includes(c.id))
  return (
    <div className="grid gap-2 w-full">
      <div className="flex flex-wrap items-center gap-2">
        {r.columns.map((id) => <Chip key={id} onRemove={() => onChange({ columns: r.columns.filter((x) => x !== id) })}>{columns.find((c) => c.id === id)?.label || 'Spalte ohne Namen'}</Chip>)}
        {open.length > 0 && <div className="w-52"><Select aria-label="Spalte hinzufügen" value="" empty="Spalte hinzufügen" options={open.map((c) => ({ value: c.id, label: c.label || 'Spalte ohne Namen' }))} onChange={(id) => id && onChange({ columns: [...r.columns, id] })} /></div>}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <Select aria-label="Basis" value={r.base} onChange={(base) => onChange(base === 'key' ? { base: 'key', keyId: counted[0]?.id ?? null, use: null } : { base: base as RateBase, keyId: null, perMonth: false })} options={Object.entries(rateBases).map(([value, label]) => ({ value, label: `auf ${label}` }))} />
        {r.base === 'key' ? <Select aria-label="Schlüssel mit Mengen" value={r.keyId} empty="Schlüssel wählen" onChange={(keyId) => onChange({ keyId })} options={counted.map((k) => ({ value: k.id, label: k.unit ? `${k.name} (${k.unit})` : k.name }))} />
          : <Select aria-label="In die Kalkulation" value={r.use ?? 'none'} onChange={(use) => onChange({ use: use === 'none' ? null : (use as TemplateRate['use']) })} options={Object.entries(uses).map(([value, label]) => ({ value, label: value === 'none' ? 'nicht in die Kalkulation' : `Kalkulation: ${label}` }))} />}
      </div>
      {r.base === 'key' && keys.find((k) => k.id === r.keyId)?.kind === 'quantity' && <Switch checked={r.perMonth} onChange={(perMonth) => onChange({ perMonth })} label="Die Menge im Schlüssel gilt je Monat" />}
    </div>
  )
}

const List = ({ children, add, note }: { children: ReactNode; add: ReactNode; note?: ReactNode }) => (
  <div className="grid gap-3">
    <div className="divide-y divide-line border-b border-line empty:hidden">{children}</div>
    <div className="flex flex-wrap gap-2">{add}</div>
    {note && <p className="text-muted text-sm max-w-[90ch]">{note}</p>}
  </div>
)
const Line = ({ index, count, name, label, children, onMove, onRemove }: { index: number; count: number; name: string; label: ReactNode; children: ReactNode; onMove: (by: 1 | -1) => void; onRemove: () => void }) => (
  <div className="grid gap-x-3 gap-y-2 py-2 items-start grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[220px_minmax(0,1fr)_auto]">
    <div>{label}</div>
    <div className="flex flex-wrap items-center gap-2 min-h-9 min-w-0 max-md:order-last max-md:col-span-2">{children}</div>
    <div className="flex">
      <Button size="sm" look="quiet" icon={ArrowUp} aria-label={`${name} nach oben`} disabled={index === 0} onClick={() => onMove(-1)} />
      <Button size="sm" look="quiet" icon={ArrowDown} aria-label={`${name} nach unten`} disabled={index === count - 1} onClick={() => onMove(1)} />
      <Button size="sm" look="quiet" icon={Trash2} aria-label={`${name} löschen`} onClick={onRemove} />
    </div>
  </div>
)
const Chip = ({ children, onRemove, title }: { children: ReactNode; onRemove: () => void; title?: string }) => (
  <button type="button" title={title} onClick={onRemove} className="inline-flex items-center gap-1 h-7 pointer-coarse:h-9 px-2 rounded-md border border-line bg-sunken text-sm hover:border-line-strong max-w-full">
    <span className="truncate">{children}</span><X size={13} className="text-faint shrink-0" aria-label="entfernen" />
  </button>
)
