import { Plus, Trash2 } from 'lucide-react'
import { formatEuro } from '~/core/money.ts'
import type { Farm, FarmResult } from '~/core/tax/estate/farm.ts'
import { type FarmJoint, type FarmPartner, jointKinds } from '~/core/tax/estate/farmJoint.ts'
import { Button, Card, Field, Fields, Select } from '../../kit/index.ts'
import { Cash, Num } from '../advisory/shared.tsx'
import { newId, replaced, Text } from './shared.tsx'

const blank = (): FarmPartner => ({ id: newId(), name: '', share: 0, goods: 0, debts: 0, area: 0, units: 0 })
const start = (kind: FarmJoint['kind']): FarmJoint => {
  const partners = [{ ...blank(), share: 50 }, { ...blank(), share: 50 }]
  return { kind, goods: 0, partners, mine: partners[0]!.id, given: 100, givenOwn: 100 }
}
export const partnerOptions = (j: FarmJoint) => [{ value: '', label: 'Gesellschaft' }, ...j.partners.map((p, n) => ({ value: p.id, label: p.name || `Beteiligter ${n + 1}` }))]

/** Partners of a shared farm and the part that passes. */
export function JointFarm({ f, r, locked, onChange }: { f: Farm; r: FarmResult; locked: boolean; onChange: (change: Partial<Farm>) => void }) {
  const j = f.joint ?? null
  const set = (change: Partial<FarmJoint>) => j && onChange({ joint: { ...j, ...change } })
  const partner = (id: string, change: Partial<FarmPartner>) => set({ partners: replaced(j!.partners, id, change) })
  const herd = j?.kind === 'livestock'
  return (
    <Card title="Gemeinsamer Betrieb, § 168 BewG" actions={!locked && j && <Button size="sm" icon={Plus} onClick={() => set({ partners: [...j.partners, blank()] })}>Beteiligter</Button>}>
      <div className="grid gap-3.5">
        <Fields>
          <Field label="Betrieb gehört"><Select value={j?.kind ?? 'none'} onChange={(kind) => onChange({ joint: kind === 'none' ? null : j ? { ...j, kind } : start(kind) })} options={{ none: 'einer Person oder Ehegatten', ...jointKinds }} /></Field>
          {j && <Cash label="Maschinen, Gebäude, Vieh der Gesellschaft" hint="Buchwert ohne Boden" value={j.goods} onChange={(goods) => set({ goods })} />}
        </Fields>
        {j?.partners.map((p, n) => {
          const value = r.portions.find((x) => x.id === p.id)?.value
          return (
            <div key={p.id} className="border border-line rounded-lg p-4 grid gap-3.5">
              <Fields>
                <Text label="Beteiligter" value={p.name} placeholder={`Beteiligter ${n + 1}`} onChange={(name) => partner(p.id, { name })} />
                <Num label="Anteil, %" value={p.share} onChange={(share) => partner(p.id, { share })} />
                <Cash label="Eigene Maschinen, Gebäude, Vieh" hint="Buchwert, dem Betrieb überlassen" value={p.goods} onChange={(goods) => partner(p.id, { goods })} />
                <Cash label="Eigene Schulden für den Betrieb" value={p.debts} onChange={(debts) => partner(p.id, { debts })} />
                {herd && <Num label="Eigene landwirtschaftliche Fläche, ha" digits={4} value={p.area / 10_000} onChange={(ha) => partner(p.id, { area: Math.round(ha * 10_000) })} />}
                {herd && <Num label="Übertragene Vieheinheiten" value={p.units} onChange={(units) => partner(p.id, { units })} />}
              </Fields>
              <div className="flex items-center justify-between gap-3"><span className="text-muted">{value === undefined ? '' : `Teil am Betrieb: ${formatEuro(value)}`}</span>{!locked && j.partners.length > 1 && <Button size="sm" look="quiet" icon={Trash2} onClick={() => set({ partners: j.partners.filter((x) => x.id !== p.id) })}>Entfernen</Button>}</div>
            </div>
          )
        })}
        {j && (
          <Fields columns={3}>
            <Field label="Es geht über der Anteil von"><Select value={j.mine} onChange={(mine) => set({ mine })} options={partnerOptions(j).slice(1)} /></Field>
            <Num label="Davon, %" hint="vom Anteil an der Gesellschaft" value={j.given} onChange={(given) => set({ given })} />
            <Num label="Von eigenen Gütern, %" hint="Boden, Maschinen, Schulden" value={j.givenOwn} onChange={(givenOwn) => set({ givenOwn })} />
          </Fields>
        )}
        {!j && <p className="text-muted">Bei einer Gesellschaft, Erbengemeinschaft oder gemeinschaftlichen Tierhaltung wird der ganze Betrieb bewertet und dann aufgeteilt.</p>}
      </div>
    </Card>
  )
}
