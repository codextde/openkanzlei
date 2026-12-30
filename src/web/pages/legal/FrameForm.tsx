import { X } from 'lucide-react'
import { entryOf, frameAreas, type FrameArea, type FrameEntry, frameEntries, frameFees, frameOf, frameSince, type FrameInput, type FramePosition } from '~/core/legal/frameFees.ts'
import { formatDate } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import { Button, Card, Checkbox, Field, Fields, MoneyInput, NumberInput, Select, Switch } from '../../kit/index.ts'
import { ExpenseFields, FeeResult } from './RvgForm.tsx'

/** Fees of an ordinary case, one click away. */
const common: Record<FrameArea, string[]> = {
  criminal: ['4100', '4104', '4106', '4108', '4141', '4124'], fine: ['5100', '5103', '5109', '5110', '5115'], social: ['2302admin', '2302objection', '3102', '3106', '1006'], other: ['6200', '6202', '6203', '6204'],
}
const keyOf = (e: Pick<FrameEntry, 'no' | 'stage'>) => (e.no === 2302 ? `${e.no}${e.stage}` : String(e.no))
const byKey = new Map(frameEntries.map((e) => [keyOf(e), e]))
const euros = (n: number) => formatCents(n).replace(/,00$/, '')

export const newFrame = (area: FrameArea = 'criminal'): FrameInput => ({ area, appointed: false, clients: 1, vatPercent: 19, positions: [...common[area].slice(0, 2).map(start), { no: 7002 }] })
function start(key: string): FramePosition {
  const e = byKey.get(key)!
  return { no: e.no, ...(e.no === 2302 ? { stage: e.stage } : {}), ...(e.like === 'frame' ? { of: e.of![0] } : {}) }
}

export function FrameForm({ input, onChange }: { input: FrameInput; onChange: (input: FrameInput) => void }) {
  const set = (change: Partial<FrameInput>) => onChange({ ...input, ...change })
  const chosen = input.positions.filter((p) => p.no < 7000)
  const same = (p: FramePosition, e: FrameEntry) => p.no === e.no && (p.stage ?? e.stage) === e.stage
  const has = (e: FrameEntry) => chosen.some((p) => same(p, e))
  const allowed = (e: FrameEntry) => e.area === input.area && (input.appointed ? e.fixed !== undefined || e.like || e.rate : e.min !== undefined || e.like || e.rate)
  // Kept in the order of the schedule: a credit goes to the fee after it.
  const put = (list: FramePosition[]) => set({ positions: [...list.toSorted((a, b) => frameEntries.indexOf(entryOf(a)) - frameEntries.indexOf(entryOf(b))), ...input.positions.filter((p) => p.no >= 7000)] })
  const toggle = (key: string, on: boolean) => put(on ? [...chosen, start(key)] : chosen.filter((p) => !same(p, byKey.get(key)!)))
  const change = (p: FramePosition, values: Partial<FramePosition>) => set({ positions: input.positions.map((x) => (x === p ? { ...x, ...values } : x)) })
  const social = input.area === 'social'
  return (
    <div className="grid gap-4">
      <Card title="Grundlage">
        <Fields>
          <Field label="Bereich"><Select value={input.area} onChange={(area: FrameArea) => onChange({ ...newFrame(area), appointed: area !== 'social' && input.appointed, clients: input.clients, vatPercent: input.vatPercent })} options={(Object.keys(frameAreas) as FrameArea[]).map((a) => ({ value: a, label: frameAreas[a] }))} /></Field>
          <Field label="Auftraggeber" hint="Je weiterer Person 30 % mehr"><NumberInput digits={0} min={1} value={input.clients} onChange={(v) => set({ clients: v ?? 1 })} /></Field>
        </Fields>
        {!social && <Switch checked={input.appointed} onChange={(appointed) => onChange({ ...input, appointed, positions: input.positions.filter((p) => p.no >= 7000 || (({ fixed, min, like, rate }) => (appointed ? fixed !== undefined : min !== undefined) || like || rate)(entryOf(p))) })} label="Gerichtlich bestellt oder beigeordnet" hint="Festbeträge aus der Staatskasse" />}
      </Card>
      <Card title="Gebühren">
        <div className="grid gap-x-4 mb-3">{common[input.area].filter((k) => allowed(byKey.get(k)!)).map((key) => <Checkbox key={key} checked={has(byKey.get(key)!)} onChange={(on) => toggle(key, on)} label={`${byKey.get(key)!.label} (${byKey.get(key)!.no})`} />)}</div>
        <Field label="Weitere Gebühr"><Select value={undefined} empty="Aus dem Vergütungsverzeichnis wählen" onChange={(key: string) => key && toggle(key, true)} options={frameEntries.filter((e) => allowed(e) && !has(e) && !common[input.area].includes(keyOf(e))).map((e) => ({ value: keyOf(e), label: `${e.no} ${e.label}` }))} /></Field>
        <ul className="grid gap-3 mt-4">{chosen.map((p) => <Chosen key={`${p.no}${p.stage ?? ''}`} p={p} appointed={input.appointed && !social} onChange={(v) => change(p, v)} onRemove={() => put(chosen.filter((x) => x !== p))} />)}</ul>
      </Card>
      <Card title="Auslagen und Umsatzsteuer">
        <ExpenseFields positions={input.positions} onChange={(positions) => set({ positions })} />
        <Switch checked={input.vatPercent !== 0} onChange={(on) => set({ vatPercent: on ? 19 : 0 })} label="Mit 19 % Umsatzsteuer" />
        {(social || input.area === 'criminal') && <Field label={social ? 'Geschäftsgebühr aus einer früheren Rechnung' : 'Grundgebühr 5100 aus einer früheren Rechnung'} hint={social ? 'Wird zur Hälfte angerechnet, höchstens mit 225 €' : 'Wird auf die Grundgebühr 4100 angerechnet'}><MoneyInput value={input.earlier ?? null} onChange={(v) => set({ earlier: v || undefined })} /></Field>}
        <p className="text-sm text-muted mt-3">Beträge seit {formatDate(frameSince)}. Für ältere Aufträge gilt das frühere Recht (§ 60 RVG).</p>
      </Card>
    </div>
  )
}

function Chosen({ p, appointed, onChange, onRemove }: { p: FramePosition; appointed: boolean; onChange: (values: Partial<FramePosition>) => void; onRemove: () => void }) {
  const entry = entryOf(p)
  const frame = frameOf(p)
  const free = !appointed && frame && !p.written
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_120px_28px] gap-x-2 gap-y-1.5 items-start">
      <span className="min-w-0"><span className="block">{entry.label}</span><span className="text-sm text-muted">Nr. {p.extra && entry.extra ? entry.extra.no : p.no}{free && `, ${euros(frame.min)} bis ${euros(frame.max)} €`}{entry.like && entry.like !== 'frame' && ', in Höhe der Verfahrensgebühr'}</span></span>
      {entry.rate !== undefined ? <MoneyInput aria-label={`Wert für ${p.no}`} placeholder="Wert" value={p.value ?? null} onChange={(v) => onChange({ value: v || undefined })} /> : free ? <MoneyInput aria-label={`Betrag ${p.no}`} placeholder={formatCents(frame.middle)} value={p.amount ?? null} onChange={(v) => onChange({ amount: v || undefined })} /> : <span />}
      <Button look="quiet" size="sm" icon={X} aria-label={`${entry.label} entfernen`} onClick={onRemove} />
      {(entry.extra || entry.perDay || entry.written || entry.like === 'frame') && (
        <div className="col-span-3 flex flex-wrap items-center gap-x-5 gap-y-1.5">
          {entry.perDay && <span className="flex items-center gap-2"><span className="w-16"><NumberInput digits={0} aria-label={`Tage ${p.no}`} min={1} value={p.days ?? 1} onChange={(v) => onChange({ days: v ?? 1 })} /></span>Tage</span>}
          {entry.extra && <Checkbox checked={Boolean(p.extra)} onChange={(extra) => onChange({ extra: extra || undefined })} label="Mandant nicht auf freiem Fuß" />}
          {entry.written && <Checkbox checked={Boolean(p.written)} onChange={(written) => onChange({ written: written || undefined })} label="Ohne mündliche Verhandlung" />}
          {entry.like === 'frame' && <span className="w-64"><Select aria-label="Erster Rechtszug" value={p.of} onChange={(of: number) => onChange({ of })} options={entry.of!.map((no) => ({ value: no, label: entryOf({ no }).label.replace(/^[^,]+, /, '') }))} /></span>}
        </div>
      )}
    </li>
  )
}

export function FrameResult({ input }: { input: FrameInput }) {
  try {
    return <FeeResult result={frameFees(input)} />
  } catch (e) {
    return <Card><p className="text-muted">{e instanceof RangeError ? e.message : 'Bitte mindestens eine Gebühr wählen.'}</p></Card>
  }
}
