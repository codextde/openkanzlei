import { useState } from 'react'
import { KeyRound, Plus, Shuffle } from 'lucide-react'
import { formatMonth, today } from '~/core/dates.ts'
import { formatCents, sum } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Dialog, Empty, Field, Fields, Form, MoneyInput, NumberInput, Select, Spinner, Switch, Table, TextInput, toast } from '../../kit/index.ts'
import { useRange, Whole } from './shared.tsx'

type Allocation = Out<'costing', 'allocations'>[number]
type Key = Out<'costing', 'keys'>[number]
const methods = { step: 'Alles umlegen', percent: 'Teil in Prozent', price: 'Menge mal Preis' }
const kinds: Record<Key['kind'], string> = { fixed: 'Feste Anteile', quantity: 'Bezugsmenge', posted: 'Gebuchte Mengen', space: 'Fläche in m²', staff: 'Mitarbeiter', costs: 'Nach Kosten der Kostenstelle' }

export function Allocations() {
  const { clientId, fiscalYearId } = useRange()
  const period = usePeriod()
  const mayWrite = useCan('rewe:write')
  const allocations = api.costing.allocations.use({ clientId })
  const keys = api.costing.keys.use({ clientId })
  const centers = api.costing.centers.use({ clientId, dimension: 1 })
  const runs = api.costing.runs.use({ clientId, fiscalYearId })
  const [editing, setEditing] = useState<Allocation | 'new' | null>(null)
  const [editingKey, setEditingKey] = useState<Key | 'new' | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const undo = api.costing.undoRun.useMutation({ success: (r) => `${r.runs} ${r.runs === 1 ? 'Lauf' : 'Läufe'} zurückgenommen` })
  const run = api.costing.run.useMutation({ onSuccess: (r) => toast(r.problems.length ? `Umgelegt, mit Hinweis: ${r.problems[0]}` : `${r.months} ${r.months === 1 ? 'Monat' : 'Monate'} umgelegt`, r.problems.length ? 'bad' : 'plain') })
  const nameOf = (nr: string) => `${nr} ${centers.data?.find((c) => c.nr === nr)?.name ?? ''}`
  const done = new Map(runs.data?.map((r) => [r.month, r]))
  const stale = runs.data?.filter((r) => r.stale) ?? []
  const months = period.months.filter((m) => m <= today().slice(0, 7))
  const again = async (month: string) => {
    await undo.mutateAsync({ clientId, from: month, to: month })
    run.mutate({ clientId, from: month, to: month })
  }
  return (
    <>
      <Card flush className="overflow-hidden" title="Umlagen in dieser Reihenfolge" actions={mayWrite && <Button size="sm" icon={Plus} disabled={!keys.data?.length} onClick={() => setEditing('new')}>Umlage anlegen</Button>}>
        <Table<Allocation>
          rows={allocations.data} rowKey={(a) => a.id} onRow={mayWrite ? setEditing : undefined}
          empty={<Empty icon={Shuffle} title="Noch keine Umlage" action={mayWrite && (keys.data?.length ? <Button look="primary" onClick={() => setEditing('new')}>Umlage anlegen</Button> : <Button look="primary" onClick={() => setEditingKey('new')}>Zuerst einen Schlüssel anlegen</Button>)}>Umlagen verteilen die Kosten von Gebäude, Fuhrpark oder Verwaltung auf die Kostenstellen, die sie nutzen.</Empty>}
          columns={[
            { key: 'position', label: 'Nr.', sortable: false, width: 60 },
            { key: 'name', label: 'Umlage', sortable: false, render: (a) => <span className="inline-flex gap-2 items-center">{a.name}{!a.active && <Badge>Ruht</Badge>}</span> },
            { key: 'sender', label: 'Von', sortable: false, render: (a) => nameOf(a.sender) },
            { key: 'method', label: 'Verfahren', sortable: false, wide: true, render: (a) => (a.method === 'percent' ? `${a.percent?.toLocaleString('de-DE')} %` : a.method === 'price' ? `${formatCents(a.price ?? 0)} je Einheit` : methods.step) },
            { key: 'key', label: 'Schlüssel', sortable: false, wide: true, render: (a) => keys.data?.find((k) => k.id === a.keyId)?.name },
          ]}
        />
      </Card>
      <Card title={`Umlagelauf ${period.year.name}`}>
        {stale.length > 0 && <div className="mb-3"><Callout tone="warn">Nach dem Lauf wurde noch gebucht oder zugeordnet: {stale.map((r) => formatMonth(r.month)).join(', ')}. Bitte neu umlegen.</Callout></div>}
        {!runs.data ? <Spinner /> : (
          <div className="grid gap-2 grid-cols-2 sm:grid-cols-4 xl:grid-cols-6">
            {months.map((m) => {
              const r = done.get(m)
              return (
                <button key={m} type="button" disabled={!allocations.data?.length} onClick={() => setPreview(m)} className="text-left rounded-md border border-line px-3 py-2 hover:border-line-strong disabled:opacity-50">
                  <span className="block font-medium">{formatMonth(m)}</span>
                  <span className={r ? (r.stale ? 'text-warn' : 'text-good') : 'text-muted'}>{r ? (r.stale ? 'Neu umlegen' : 'Umgelegt') : 'Offen'}</span>
                </button>
              )
            })}
          </div>
        )}
      </Card>
      <Card flush className="overflow-hidden" title="Verteilungsschlüssel" actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setEditingKey('new')}>Schlüssel anlegen</Button>}>
        <Table<Key>
          rows={keys.data} rowKey={(k) => k.id} onRow={mayWrite ? setEditingKey : undefined}
          empty={<Empty icon={KeyRound} title="Noch kein Schlüssel">Ein Schlüssel sagt, wer welchen Anteil trägt: nach Fläche, Köpfen, Kilometern oder festen Anteilen.</Empty>}
          columns={[
            { key: 'name', label: 'Name' },
            { key: 'kind', label: 'Art', render: (k) => kinds[k.kind] },
            { key: 'shares', label: 'Verteilung', wide: true, sortable: false, className: 'text-muted', render: (k) => (k.kind === 'fixed' || k.kind === 'quantity' ? Object.entries(k.shares).filter(([, v]) => v).map(([nr, v]) => `${nr}: ${v.toLocaleString('de-DE')}${k.unit ? ` ${k.unit}` : ''}`).join(' · ') : k.kind === 'space' || k.kind === 'staff' ? 'aus den Stammdaten der Kostenstellen' : k.kind === 'posted' ? 'aus den Mengen in den Buchungen' : 'aus den Kosten des Monats') },
          ]}
        />
      </Card>
      {editing && <AllocationForm row={editing === 'new' ? null : editing} next={(allocations.data?.at(-1)?.position ?? 0) + 1} keys={keys.data ?? []} onClose={() => setEditing(null)} />}
      {editingKey && <KeyForm row={editingKey === 'new' ? null : editingKey} onClose={() => setEditingKey(null)} />}
      {preview && (
        <RunDialog
          month={preview} state={done.get(preview) ?? null} nameOf={nameOf} open={months.filter((m) => m <= preview && !done.has(m))} onClose={() => setPreview(null)}
          onRun={(from) => (run.mutate({ clientId, from, to: preview }), setPreview(null))}
          onAgain={() => (void again(preview), setPreview(null))}
          onUndo={async () => (await confirm({ title: `Umlage ${formatMonth(preview)} zurücknehmen?`, text: 'Die Kosten stehen danach wieder auf den Kostenstellen, auf denen sie gebucht sind.', action: 'Zurücknehmen' })) && (undo.mutate({ clientId, from: preview, to: preview }), setPreview(null))}
        />
      )}
    </>
  )
}

function RunDialog({ month, state, open, nameOf, onClose, onRun, onAgain, onUndo }: { month: string; state: { stale: boolean } | null; open: string[]; nameOf: (nr: string) => string; onClose: () => void; onRun: (from: string) => void; onAgain: () => void; onUndo: () => void }) {
  const { clientId } = useRange()
  const mayWrite = useCan('rewe:write')
  const { data, error } = api.costing.previewRun.use({ clientId, month })
  const numbers = data && [...new Set([...Object.keys(data.costs), ...Object.keys(data.totals)])].sort((a, b) => a.localeCompare(b, 'de', { numeric: true }))
  // Months in between must not be skipped: the run covers everything open since the first gap.
  const all = open.length > 1
  return (
    <Dialog
      open size="lg" title={`Umlage ${formatMonth(month)}`} hint={state ? 'So sieht die Umlage mit den heutigen Kosten aus.' : 'Vorschau. Gebucht wird dabei nichts, die Umlage gilt nur in der Kostenrechnung.'} onClose={onClose}
      footer={mayWrite && data && (state ? <><Button className="mr-auto" onClick={onUndo}>Zurücknehmen</Button><Button look="primary" onClick={onAgain}>Neu umlegen</Button></> : <>{all && <Button onClick={() => onRun(open[0]!)}>Alle ab {formatMonth(open[0]!)}</Button>}<Button look="primary" onClick={() => onRun(month)}>{formatMonth(month)} umlegen</Button></>)}
    >
      {error ? <Callout tone="bad">{error.message}</Callout> : !data || !numbers ? <Spinner /> : (
        <div className="grid gap-4">
          {data.problems.map((p) => <Callout key={p} tone="warn">{p}</Callout>)}
          <Table
            rows={numbers} rowKey={(nr) => nr}
            columns={[
              { key: 'nr', label: 'Kostenstelle', sortable: false, render: nameOf },
              { key: 'before', label: 'Vorher', type: 'money', sortable: false, value: (nr) => data.costs[nr] ?? 0, total: true },
              ...[...new Set(data.lines.map((l) => l.name))].map((name) => ({ key: name, label: name, type: 'money' as const, sortable: false, value: (nr: string) => sum(data.lines.filter((l) => l.name === name).map((l) => (l.receiver === nr ? l.amount : l.sender === nr ? -l.amount : 0))), render: (nr: string) => { const v = sum(data.lines.filter((l) => l.name === name).map((l) => (l.receiver === nr ? l.amount : l.sender === nr ? -l.amount : 0))); return v ? formatCents(v) : <Whole cents={0} /> } })),
              { key: 'after', label: 'Nachher', type: 'money', sortable: false, value: (nr) => data.totals[nr] ?? 0, total: true },
            ]}
          />
        </div>
      )}
    </Dialog>
  )
}

function AllocationForm({ row, next, keys, onClose }: { row: Allocation | null; next: number; keys: Key[]; onClose: () => void }) {
  const { clientId } = useRange()
  const centers = api.costing.centers.use({ clientId, dimension: 1 })
  const [form, setForm] = useState(() => (row ? { ...row, active: Boolean(row.active) } : { name: '', sender: '', method: 'step' as Allocation['method'], percent: null as number | null, price: null as number | null, keyId: keys[0]?.id ?? 0, position: next, active: true }))
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.costing.saveAllocation.useMutation({ success: 'Umlage gespeichert', onSuccess: onClose })
  const remove = api.costing.removeAllocation.useMutation({ success: 'Umlage gelöscht', onSuccess: onClose })
  const options = (centers.data ?? []).map((c) => ({ value: c.nr, label: `${c.nr} ${c.name}` }))
  return (
    <Dialog
      open title={row ? 'Umlage ändern' : 'Umlage anlegen'} onClose={onClose}
      footer={<>{row && <Button look="danger" className="mr-auto" onClick={() => remove.mutate({ clientId, id: row.id })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="allocation" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="allocation" onSubmit={() => save.mutate({ clientId, id: row?.id, name: form.name || `Umlage ${options.find((o) => o.value === form.sender)?.label ?? ''}`, sender: form.sender, method: form.method, percent: form.percent, price: form.price, keyId: form.keyId, position: form.position, active: form.active })}>
        <Fields>
          <Field label="Kosten von"><Select value={form.sender || null} onChange={(sender) => set({ sender })} options={options} /></Field>
          <Field label="Name"><TextInput value={form.name} onChange={(name) => set({ name })} placeholder="Umlage Gebäude" /></Field>
          <Field label="Verfahren" hint={form.method === 'step' ? 'Die Kostenstelle steht danach auf null und bekommt von späteren Umlagen nichts mehr.' : undefined}><Select value={form.method} onChange={(method) => set({ method })} options={methods} /></Field>
          {form.method === 'percent' && <Field label="Anteil in Prozent"><NumberInput value={form.percent} onChange={(percent) => set({ percent })} /></Field>}
          {form.method === 'price' && <Field label="Preis je Einheit"><MoneyInput value={form.price} onChange={(price) => set({ price })} /></Field>}
          <Field label="Schlüssel"><Select value={form.keyId} onChange={(keyId) => set({ keyId })} options={keys.map((k) => ({ value: k.id, label: k.name }))} /></Field>
          <Field label="Reihenfolge"><NumberInput digits={0} value={form.position} onChange={(v) => set({ position: v ?? 1 })} /></Field>
        </Fields>
        <div className="mt-3"><Switch checked={form.active} onChange={(active) => set({ active })} label="Im nächsten Lauf berücksichtigen" /></div>
      </Form>
    </Dialog>
  )
}

function KeyForm({ row, onClose }: { row: Key | null; onClose: () => void }) {
  const { clientId } = useRange()
  const centers = api.costing.centers.use({ clientId, dimension: 1 })
  const [form, setForm] = useState(() => row ?? { name: '', kind: 'fixed' as Key['kind'], unit: null as string | null, shares: {} as Record<string, number> })
  const save = api.costing.saveKey.useMutation({ success: 'Schlüssel gespeichert', onSuccess: onClose })
  const remove = api.costing.removeKey.useMutation({ success: 'Schlüssel gelöscht', onSuccess: onClose })
  const typed = form.kind === 'fixed' || form.kind === 'quantity'
  const total = sum(Object.values(form.shares))
  const own = (centers.data ?? []).filter((c) => c.active)
  return (
    <Dialog
      open title={row ? 'Schlüssel ändern' : 'Schlüssel anlegen'} onClose={onClose}
      footer={<>{row && <Button look="danger" className="mr-auto" onClick={() => remove.mutate({ clientId, id: row.id })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="key" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="key" onSubmit={() => save.mutate({ clientId, id: row?.id, name: form.name, kind: form.kind, unit: form.unit || null, shares: typed ? Object.fromEntries(Object.entries(form.shares).filter(([, v]) => v)) : {} })}>
        <Fields columns={form.kind === 'quantity' ? 3 : 2}>
          <Field label="Name"><TextInput value={form.name} onChange={(name) => setForm({ ...form, name })} autoFocus /></Field>
          <Field label="Art"><Select value={form.kind} onChange={(kind) => setForm({ ...form, kind })} options={kinds} /></Field>
          {form.kind === 'quantity' && <Field label="Einheit"><TextInput value={form.unit} onChange={(unit) => setForm({ ...form, unit })} placeholder="km, Stunden, kWh" /></Field>}
        </Fields>
        {typed ? (
          <table className="grid-table mt-4">
            <thead><tr><th>Kostenstelle</th><th className="text-right!">{form.kind === 'fixed' ? 'Anteil' : 'Menge'}</th><th className="text-right!">Prozent</th></tr></thead>
            <tbody>
              {own.map((c) => (
                <tr key={c.nr}>
                  <td>{c.nr} {c.name}</td>
                  <td className="w-36 py-0.5!"><NumberInput aria-label={c.name} value={form.shares[c.nr] || null} onChange={(v) => setForm({ ...form, shares: { ...form.shares, [c.nr]: v ?? 0 } })} /></td>
                  <td className="w-24 text-right text-muted">{total && form.shares[c.nr] ? `${((form.shares[c.nr]! / total) * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %` : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="mt-4 text-muted">{{ space: 'Die Quadratmeter stehen in den Stammdaten der Kostenstellen.', staff: 'Die Zahl der Mitarbeiter steht in den Stammdaten der Kostenstellen.', posted: 'Verteilt nach den Mengen, die im Monat auf die Kostenstellen gebucht sind.', costs: 'Verteilt nach den Kosten, die jede Kostenstelle in dem Moment trägt.', fixed: '', quantity: '' }[form.kind]}</p>
        )}
      </Form>
    </Dialog>
  )
}
