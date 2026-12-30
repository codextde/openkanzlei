import { useState } from 'react'
import { type Part, partKeys, partNames, planProblem, shares, type Trade } from '~/core/industry/developer/plan.ts'
import { today } from '~/core/dates.ts'
import { api } from '../../../api.ts'
import { useClient } from '../../../context.tsx'
import { Button, Callout, Dialog, Form, Money, Select } from '../../../kit/index.ts'
import type { SiteRow, UnitRow } from './shared.tsx'

/** Which part of the building belongs to which instalment. */
export function PlanForm({ site, unit: u, onClose }: { site: SiteRow; unit: UnitRow; onClose: () => void }) {
  const { id: clientId } = useClient()
  const date = u.contractOn ?? today()
  const keys = partKeys.filter((p) => !site.missing.includes(p as Trade))
  const [of, setOf] = useState(() => new Map<Part, number>(keys.map((p) => [p, Math.max(0, u.stages.findIndex((s) => s.parts.includes(p)))])))
  const save = api.industry.devSavePlan.useMutation({ success: 'Ratenplan gespeichert', onSuccess: () => onClose() })
  const amounts = shares({ price: u.total, leasehold: Boolean(site.leasehold), missing: site.missing }, date)
  const stages = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ i, parts: keys.filter((p) => of.get(p) === i) })).filter((s) => s.parts.length > 0)
  const problem = planProblem(stages.map((s) => s.parts), site.missing, date)
  // An instalment keeps its invoice as long as its parts stay the same.
  const idOf = (parts: Part[]) => u.stages.find((s) => s.parts.length === parts.length && s.parts.every((p) => parts.includes(p)))?.id
  return (
    <Dialog
      open title="Ratenplan" hint={`${u.nr} ${u.name}`} onClose={onClose}
      footer={<><span className="mr-auto text-muted">{stages.length} von höchstens 7 Raten</span><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="plan" disabled={problem !== null} busy={save.isPending}>Speichern</Button></>}
    >
      <p className="text-muted mb-3">Die Anteile stehen in § 3 Abs. 2 MaBV. Sie entscheiden, welche Abschnitte zusammen eine Rate bilden.</p>
      {problem && <Callout tone="warn">{problem}</Callout>}
      <Form id="plan" onSubmit={() => save.mutate({ clientId, unitId: u.id, stages: stages.map((s) => ({ id: idOf(s.parts), parts: s.parts })) })}>
        <div className="grid gap-2">
          {keys.map((p) => (
            <div key={p} className="grid grid-cols-[1fr_auto_7rem] items-center gap-3">
              <span>{partNames[p]}</span>
              <span className="text-muted"><Money cents={amounts.get(p) ?? 0} /></span>
              <Select aria-label={`Rate für ${partNames[p]}`} value={String(of.get(p) ?? 0)} onChange={(v) => setOf(new Map(of).set(p, Number(v)))} options={[0, 1, 2, 3, 4, 5, 6].map((i) => ({ value: String(i), label: `${i + 1}. Rate` }))} />
            </div>
          ))}
        </div>
      </Form>
    </Dialog>
  )
}
