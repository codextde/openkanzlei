import type { ReactNode } from 'react'
import { ChevronRight, Plus, X } from 'lucide-react'
import type { Reserved } from '~/core/advisory/capital.ts'
import { formatEuro } from '~/core/money.ts'
import type { Place } from '~/core/tax/deadlines.ts'
import type { EstateResult } from '~/core/tax/estate/assess.ts'
import { german, noLifeTable, rightValue, type Step } from '~/core/tax/estate/params.ts'
import type { Estate, Part } from '~/core/tax/estate/types.ts'
import { Button, cx, DateInput, Field, Fields, NumberInput, Select, TextInput } from '../../kit/index.ts'
import { Cash, Num } from '../advisory/shared.tsx'

/** What every tab of a case gets. Changes are saved by themselves. */
export interface Editing {
  id: number
  e: Estate
  r: EstateResult
  set: (change: Partial<Estate>) => void
  locked: boolean
  place: Place
  /** Saves first and then opens a PDF or CSV. */
  open: (path: string) => void
}
export const newId = () => crypto.randomUUID().slice(0, 8)
export const personName = (e: Estate, id: string) => {
  const n = e.acquirers.findIndex((a) => a.id === id)
  return n < 0 ? '' : e.acquirers[n]!.name || `Erwerber ${n + 1}`
}
export const replaced = <T extends { id: string }>(list: T[], id: string, change: Partial<T>): T[] => list.map((x) => (x.id === id ? { ...x, ...change } : x))
export const Text = ({ label, value, onChange, hint, placeholder }: { label: ReactNode; value: string; onChange: (value: string) => void; hint?: ReactNode; placeholder?: string }) => <Field label={label} hint={hint}><TextInput value={value} onChange={onChange} placeholder={placeholder} /></Field>
export const Day = ({ label, value, onChange, hint }: { label: ReactNode; value: string | null; onChange: (value: string | null) => void; hint?: ReactNode }) => <Field label={label} hint={hint}><DateInput value={value} onChange={onChange} /></Field>
/** Number that may stay empty: then the figure of the law counts. */
export const Maybe = ({ label, value, onChange, hint, digits }: { label: ReactNode; value: number | null; onChange: (value: number | null) => void; hint?: ReactNode; digits?: number }) => <Field label={label} hint={hint}><NumberInput digits={digits} value={value} onChange={onChange} placeholder="nach Gesetz" /></Field>
export const Group = ({ title, children }: { title: ReactNode; children: ReactNode }) => <section className="grid gap-3.5"><h3 className="font-semibold">{title}</h3>{children}</section>

/** A calculation line by line with its paragraph. */
export function Steps({ steps }: { steps: Step[] }) {
  return (
    <ul>
      {steps.map((s, n) => (
        <li key={n} className={cx('grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 px-4 py-1.5 border-t border-line first:border-t-0', s.strong && 'font-semibold bg-sunken')}>
          <span className="min-w-0">{s.label}{(s.law || s.text) && <span className="block text-sm font-normal text-faint">{[s.law, s.amount === undefined ? '' : s.text].filter(Boolean).join(', ')}</span>}</span>
          <span className={cx('text-right tabular-nums whitespace-nowrap', s.amount === undefined && 'text-muted')}>{s.amount === undefined ? s.text : formatEuro(s.amount)}</span>
        </li>
      ))}
    </ul>
  )
}

export function ItemRow({ title, sub, value, onClick }: { title: ReactNode; sub?: ReactNode; value?: ReactNode; onClick: () => void }) {
  return (
    <li className="border-t border-line first:border-t-0">
      <button type="button" onClick={onClick} className="w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-hover">
        <span className="min-w-0 flex-1"><span className="block font-medium">{title}</span>{sub && <span className="block text-sm text-muted">{sub}</span>}</span>
        <span className="text-right tabular-nums">{value}</span>
        <ChevronRight size={16} className="text-faint shrink-0" />
      </button>
    </li>
  )
}

export const Share = ({ label, num, den, onChange, hint }: { label: ReactNode; num: number; den: number; onChange: (num: number, den: number) => void; hint?: ReactNode }) => (
  <Field label={label} hint={hint}>
    <div className="flex items-center gap-2">
      <NumberInput aria-label="Zähler" digits={4} value={num} onChange={(n) => onChange(n ?? 0, den)} /><span className="text-muted">/</span><NumberInput aria-label="Nenner" digits={4} value={den} onChange={(n) => onChange(num, n || 1)} />
    </div>
  </Field>
)

/** Who gets or bears something; nobody listed: the heirs by their shares. */
export function PartsInput({ e, value, onChange, none }: { e: Estate; value: Part[]; onChange: (parts: Part[]) => void; none: string }) {
  const people = e.acquirers.map((a) => ({ value: a.id, label: personName(e, a.id) }))
  const free = people.find((p) => !value.some((v) => v.who === p.value))
  return (
    <div className="grid gap-2">
      {value.length === 0 && <p className="text-muted">{none}</p>}
      {value.map((p, n) => {
        const change = (c: Partial<Part>) => onChange(value.map((x, m) => (m === n ? { ...x, ...c } : x)))
        return (
          <div key={n} className="grid grid-cols-[minmax(0,1fr)_64px_8px_64px_32px] items-center gap-2">
            <Select aria-label="Person" value={p.who} onChange={(who) => change({ who })} options={people} />
            <NumberInput aria-label="Zähler" digits={4} value={p.num} onChange={(num) => change({ num: num ?? 0 })} /><span className="text-muted text-center">/</span><NumberInput aria-label="Nenner" digits={4} value={p.den} onChange={(den) => change({ den: den || 1 })} />
            <Button look="quiet" size="sm" icon={X} aria-label="Entfernen" onClick={() => onChange(value.filter((_, m) => m !== n))} />
          </div>
        )
      })}
      {free && <div><Button size="sm" icon={Plus} onClick={() => onChange([...value, { who: free.value, num: 1, den: value.length ? value.length + 1 : 1 }])}>{value.length ? 'Weitere Person' : 'Bestimmte Person'}</Button></div>}
    </div>
  )
}

const sexes = { f: 'Frau', m: 'Mann' }
/** Usufruct, right of residence, annuity with its capital value. `asset`: value whose 18.6th is the ceiling. */
export function RightFields({ value: r, date, asset, onChange }: { value: Reserved; date: string; asset?: number; onChange: (r: Reserved) => void }) {
  const set = (change: Partial<Reserved>) => onChange({ ...r, ...change })
  const known = r.until !== 'life' || (r.birthDate && !noLifeTable(date))
  const v = known ? rightValue(r, date, asset) : null
  return (
    <div className="grid gap-3">
      <Fields columns={2}>
        <Cash label="Wert im Jahr" hint="Miete nach Kosten oder Zahlungen eines Jahres" value={r.yearly} onChange={(yearly) => set({ yearly })} />
        <Field label="Dauer"><Select value={r.until} onChange={(until) => set({ until })} options={{ life: 'lebenslang', years: 'feste Jahre', forever: 'auf Dauer' }} /></Field>
        {r.until === 'years' && <Num label="Jahre" digits={0} value={r.years ?? 0} onChange={(years) => set({ years })} />}
        {r.until === 'life' && <>
          <Day label="Berechtigter geboren am" value={r.birthDate ?? null} onChange={(d) => set({ birthDate: d ?? undefined })} />
          <Field label="Berechtigt"><Select value={r.sex ?? 'f'} onChange={(sex) => set({ sex })} options={sexes} /></Field>
          <Day label="Zweite Person geboren am" hint="Endet mit dem letzten Tod" value={r.secondBirthDate ?? null} onChange={(d) => set({ secondBirthDate: d ?? undefined, secondSex: r.secondSex ?? 'm' })} />
          {r.secondBirthDate && <Field label="Zweite Person"><Select value={r.secondSex ?? 'm'} onChange={(secondSex) => set({ secondSex })} options={sexes} /></Field>}
        </>}
      </Fields>
      {v ? <p className="text-sm text-muted">Kapitalwert {formatEuro(v.value)} = {formatEuro(v.yearly)} × {german(v.factor, 3, 3)}{v.capped && ', Jahreswert auf den 18,6. Teil des Vermögens begrenzt (§ 16 BewG)'}. {v.source}</p>
        : <p className="text-sm text-warn">{r.birthDate ? `Für ${date.slice(0, 4)} ist keine Sterbetafel hinterlegt. Bitte den Kapitalwert als Betrag eintragen.` : 'Für den Kapitalwert fehlt das Geburtsdatum.'}</p>}
    </div>
  )
}
