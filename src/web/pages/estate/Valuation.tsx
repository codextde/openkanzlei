import { useState } from 'react'
import { ChevronLeft, FileDown, Plus, Trash2 } from 'lucide-react'
import { formatEuro } from '~/core/money.ts'
import { emptyFarm } from '~/core/tax/estate/farm.ts'
import { emptyProperty, landKinds } from '~/core/tax/estate/property.ts'
import { emptyAsset } from '~/core/tax/estate/types.ts'
import { Button, Callout, Card, confirm, Empty, Split } from '../../kit/index.ts'
import { FarmForm } from './FarmForm.tsx'
import { PropertyForm } from './PropertyForm.tsx'
import { type Editing, ItemRow, newId, replaced, Steps } from './shared.tsx'

const methods = { land: 'Bodenwert', comparison: 'Vergleichswert', income: 'Ertragswert', cost: 'Sachwert' } as const

export function Valuation(props: Editing) {
  const { e, r, set, locked, open: print } = props
  const [open, setOpen] = useState<string | null>(null)
  // A new valuation belongs to an asset of its own, or it would never reach the tax.
  const addProperty = (withAsset: boolean) => {
    const id = newId()
    set({ properties: [...e.properties, emptyProperty(id)], ...(withAsset ? { assets: [...e.assets, { ...emptyAsset(newId(), 'land'), property: id }] } : {}) })
    setOpen(id)
  }
  const addFarm = () => {
    const id = newId()
    set({ farms: [...e.farms, emptyFarm(id)], assets: [...e.assets, { ...emptyAsset(newId(), 'farm'), farm: id }] })
    setOpen(id)
  }
  const p = e.properties.find((x) => x.id === open)
  const f = e.farms.find((x) => x.id === open)
  const result = p ? r.properties[p.id] : f ? r.farms[f.id] : undefined
  if ((p || f) && result) {
    const name = p ? p.name || landKinds[p.kind] : f!.name || 'Hof'
    const used = p ? e.assets.some((a) => a.property === p.id) || e.farms.some((x) => x.homes.some((h) => h.property === p.id)) : e.assets.some((a) => a.farm === f!.id)
    const remove = async () => {
      if (!(await confirm({ title: `Bewertung „${name}“ löschen?`, text: used ? 'Der Gegenstand unter „Vermögen“ bleibt, dann ohne Wert.' : undefined, action: 'Löschen', danger: true }))) return
      setOpen(null)
      if (p) set({ properties: e.properties.filter((x) => x.id !== p.id), assets: e.assets.map((a) => (a.property === p.id ? { ...a, property: '' } : a)), farms: e.farms.map((x) => ({ ...x, homes: x.homes.filter((h) => h.property !== p.id) })) })
      else set({ farms: e.farms.filter((x) => x.id !== f!.id), assets: e.assets.map((a) => (a.farm === f!.id ? { ...a, farm: '' } : a)) })
    }
    return (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <Button look="quiet" icon={ChevronLeft} onClick={() => setOpen(null)}>Alle Bewertungen</Button>
          <span className="flex-1" />
          {!locked && <Button look="quiet" icon={Trash2} onClick={() => void remove()}>Löschen</Button>}
          <Button icon={FileDown} onClick={() => print(`valuation.pdf?unit=${open}`)}>Bewertungsblatt</Button>
        </div>
        {!used && <Callout tone="warn" title="Noch keinem Gegenstand zugeordnet">Wählen Sie diese Bewertung unter „Vermögen“ beim Grundstück aus, damit sie in die Steuer eingeht.</Callout>}
        <Split wide side={
          <div className="lg:sticky lg:top-4 grid gap-4">
            <Card flush title={`${name}: ${result.value === null ? 'noch kein Wert' : formatEuro(result.value)}`}>
              {result.missing.length > 0 && <div className="px-4 pb-3 text-warn">Es fehlt noch: {result.missing.join('; ')}.</div>}
              <Steps steps={result.steps} />
            </Card>
            {result.notes.length > 0 && <Callout title="Hinweise"><ul className="list-disc pl-4 grid gap-1">{result.notes.map((n) => <li key={n}>{n}</li>)}</ul></Callout>}
          </div>
        }>
          {p ? <PropertyForm key={p.id} p={p} date={e.date} r={r.properties[p.id]!} locked={locked} onChange={(c) => set({ properties: replaced(e.properties, p.id, c) })} />
            : <FarmForm key={f!.id} f={f!} r={r.farms[f!.id]!} properties={e.properties} locked={locked} onChange={(c) => set({ farms: replaced(e.farms, f!.id, c) })} />}
        </Split>
      </>
    )
  }
  const none = !e.properties.length && !e.farms.length
  const buttons = !locked && <><Button size="sm" icon={Plus} onClick={() => addProperty(true)}>Grundstück</Button><Button size="sm" icon={Plus} onClick={addFarm}>Hof, Wald, Weinbau</Button></>
  return (
    <>
      <Card flush title="Grundbesitz bewerten" actions={!none && <>{buttons}<Button look="quiet" size="sm" icon={FileDown} aria-label="Alle Bewertungsblätter" onClick={() => print('valuation.pdf')} /></>}>
        {none && <Empty title="Noch nichts bewertet" action={buttons}>Vergleichs-, Ertrags- oder Sachwert nach §§ 157 bis 198 BewG, mit Werten des Gutachterausschusses oder den gesetzlichen Ersatzwerten.</Empty>}
        <ul>
          {e.properties.map((x) => {
            const v = r.properties[x.id]!
            return <ItemRow key={x.id} title={x.name || landKinds[x.kind]} sub={[landKinds[x.kind], v.value === null ? '' : methods[v.method], x.place].filter(Boolean).join(', ')} value={v.value === null ? <span className="text-warn">unvollständig</span> : formatEuro(v.value)} onClick={() => setOpen(x.id)} />
          })}
          {e.farms.map((x) => {
            const v = r.farms[x.id]!
            return <ItemRow key={x.id} title={x.name || 'Hof'} sub={['Land- und Forstwirtschaft', x.place].filter(Boolean).join(', ')} value={v.value === null ? <span className="text-warn">unvollständig</span> : formatEuro(v.value)} onClick={() => setOpen(x.id)} />
          })}
        </ul>
        {!locked && e.farms.length > 0 && <div className="px-4 py-3 border-t border-line"><Button size="sm" look="quiet" icon={Plus} onClick={() => addProperty(false)}>Wohnhaus eines Hofs</Button></div>}
      </Card>
      <Callout title="Was hier nicht gerechnet wird">
        Nebenbetriebe eines Hofs, gemeinschaftliche Tierhaltung, die Aufteilung eines Hofs auf mehrere Eigentümer (§ 168 Abs. 3 bis 6 BewG), Grundbesitz im Ausland und Stichtage vor 2023. Verbindlich ist am Ende die Feststellung des Lagefinanzamts (§ 151 BewG).
      </Callout>
    </>
  )
}
