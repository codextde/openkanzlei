import { Plus, X } from 'lucide-react'
import { animals, farmUses, forests } from '~/core/tax/property/tables.ts'
import type { Farm, FarmRow } from '~/core/tax/property/types.ts'
import { Button, Field, Fields, NumberInput, Select } from '../../kit/index.ts'
import { Count, Section } from './FactsForm.tsx'

const USES = farmUses.map((u) => ({ value: u.key, label: u.name }))
const FORESTS = forests.map((f, i) => ({ value: i, label: `${i + 1} ${f.name}` }))
const ANIMALS = animals.map((a, i) => ({ value: i, label: `${a.group}: ${a.name}${a.basis === 'produced' ? ' (im Jahr erzeugt)' : ''}` }))
const measured = (use: string) => use === 'land' || use === 'shortRotation' || use === 'seed'

/** Land, livestock and buildings of a farm; areas in square metres as in the register. */
export function FarmForm({ farm, onChange }: { farm: Farm; onChange: (farm: Farm) => void }) {
  const set = (change: Partial<Farm>) => onChange({ ...farm, ...change })
  const row = (i: number, change: Partial<FarmRow>) => set({ rows: farm.rows.map((r, n) => (n === i ? { ...r, ...change } : r)) })
  return (
    <>
      <Section title="Eigene Flächen" action={<Button size="sm" icon={Plus} onClick={() => set({ rows: [...farm.rows, { use: farm.rows.length ? 'yard' : 'land', area: 0, yield: 0, forest: null }] })}>Fläche</Button>}>
        {farm.rows.length === 0 && <p className="text-muted">Tragen Sie die Flächen je Nutzung ein. Fläche und Ertragsmesszahl stehen im Liegenschaftskataster.</p>}
        {farm.rows.map((r, i) => (
          <div key={i} className="flex flex-wrap items-end gap-3">
            <Field label="Nutzung" className="flex-[2] min-w-52"><Select value={r.use} onChange={(use) => row(i, { use, yield: measured(use) ? r.yield : 0, forest: use === 'wood' ? r.forest : null })} options={USES} /></Field>
            <Field label="Fläche in m²" className="flex-1 min-w-28"><Count value={r.area} onChange={(area) => row(i, { area })} /></Field>
            {measured(r.use) && <Field label="Ertragsmesszahl" className="flex-1 min-w-28"><Count value={r.yield} onChange={(n) => row(i, { yield: n })} /></Field>}
            {r.use === 'wood' && <Field label="Wuchsgebiet" className="flex-[2] min-w-52"><Select value={r.forest} onChange={(forest) => row(i, { forest })} options={FORESTS} /></Field>}
            <Button look="quiet" icon={X} aria-label="Fläche entfernen" onClick={() => set({ rows: farm.rows.filter((_, n) => n !== i) })} />
          </div>
        ))}
      </Section>
      <Section title="Tierbestand" action={<Button size="sm" icon={Plus} onClick={() => set({ animals: [...farm.animals, { index: 14, count: 0 }] })}>Tierart</Button>}>
        {farm.animals.map((a, i) => (
          <div key={i} className="flex items-end gap-3">
            <Field label="Tierart" className="flex-1 min-w-0"><Select value={a.index} onChange={(index) => set({ animals: farm.animals.map((x, n) => (n === i ? { ...x, index } : x)) })} options={ANIMALS} /></Field>
            <Field label="Anzahl" className="w-24"><NumberInput value={a.count || null} onChange={(count) => set({ animals: farm.animals.map((x, n) => (n === i ? { ...x, count: count ?? 0 } : x)) })} /></Field>
            <Button look="quiet" icon={X} aria-label="Tierart entfernen" onClick={() => set({ animals: farm.animals.filter((_, n) => n !== i) })} />
          </div>
        ))}
        <Fields columns={2}>
          <Field label="Davon verpachtet in m²"><Count value={farm.leasedOut} onChange={(leasedOut) => set({ leasedOut })} /></Field>
          <Field label="Zugepachtet in m²"><Count value={farm.leasedIn} onChange={(leasedIn) => set({ leasedIn })} /></Field>
        </Fields>
      </Section>
      <Section title="Gebäude und Windkraft">
        <Fields columns={2}>
          <Field label="Wirtschaftsgebäude, Bruttogrundfläche in m²" hint="Nur Weinkeller, Nebenbetriebe und Nutzungen ohne eigenen Faktor"><Count value={farm.buildings} onChange={(buildings) => set({ buildings })} /></Field>
          <Field label="Standort Windenergieanlage in m²"><Count value={farm.wind} onChange={(wind) => set({ wind })} /></Field>
          <Field label="Fischzucht am Fließgewässer, Durchfluss in Liter je Sekunde"><Count value={farm.flow ?? 0} onChange={(flow) => set({ flow })} /></Field>
        </Fields>
      </Section>
    </>
  )
}
