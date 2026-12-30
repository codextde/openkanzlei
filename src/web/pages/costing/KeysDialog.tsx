import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { round, sum } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, CostInput, Dialog, NumberInput } from '../../kit/index.ts'

interface Part {
  cost1: string
  cost2: string
  share: number | null
}
interface Props {
  dimension: 1 | 2
  entries: number[]
  title: string
  hint?: string
  onClose: () => void
  onDone: () => void
}

/** Cost centre and cost unit of entries, in one or more parts. For a single entry it opens with what it has now. */
export function KeysDialog(props: Props) {
  const client = useClient()
  const single = props.entries.length === 1
  const { data } = api.costing.entryKeys.use(single && { clientId: client.id, id: props.entries[0]! })
  if (single && !data) return null
  const whole = sum((data ?? []).map((k) => k.share))
  const now = (data ?? []).map((k): Part => ({ cost1: k.cost1 ?? '', cost2: k.cost2 ?? '', share: round((k.share * 100) / whole, 2) }))
  return <Parts {...props} initial={now.length ? now : [{ cost1: '', cost2: '', share: 50 }, { cost1: '', cost2: '', share: 50 }]} />
}

function Parts({ dimension, entries, title, hint, onClose, onDone, initial }: Props & { initial: Part[] }) {
  const { id: clientId } = useClient()
  const [parts, setParts] = useState(initial)
  const save = api.costing.assign.useMutation({ success: 'Zugeordnet', onSuccess: onDone })
  const all = round(sum(parts.map((p) => p.share ?? 0)), 2)
  // Shares such as a third do not add up to 100.00 exactly.
  const complete = Math.abs(all - 100) <= 0.05
  const set = (i: number, change: Partial<Part>) => setParts(parts.map((p, k) => (k === i ? { ...p, ...change } : p)))
  const ready = complete && parts.every((p) => (dimension === 1 ? p.cost1 : p.cost2) && p.share)
  // For several entries at once an empty field leaves alone what each of them has.
  const key = (value: string) => value || (entries.length === 1 ? null : undefined)
  const submit = () => ready && save.mutate({ clientId, entries, split: parts.map((p) => ({ cost1: key(p.cost1), cost2: key(p.cost2), share: p.share! })) })
  return (
    <Dialog open title={title} hint={hint} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!ready} busy={save.isPending} onClick={submit}>Speichern</Button></>}>
      <div className="grid gap-2">
        <div className="grid grid-cols-[1fr_1fr_90px_32px] gap-2 text-sm text-muted"><span>Kostenstelle</span><span>Kostenträger</span><span className="text-right">Prozent</span></div>
        {parts.map((p, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_90px_32px] gap-2 items-center">
            <CostInput dimension={1} value={p.cost1} onChange={(cost1) => set(i, { cost1 })} />
            <CostInput dimension={2} value={p.cost2} onChange={(cost2) => set(i, { cost2 })} />
            <NumberInput aria-label="Prozent" value={p.share} onChange={(share) => set(i, { share })} />
            {parts.length > 1 && <Button size="sm" look="quiet" icon={Trash2} aria-label="Zeile löschen" onClick={() => setParts(parts.length === 2 ? [{ ...parts[1 - i]!, share: 100 }] : parts.filter((_, k) => k !== i))} />}
          </div>
        ))}
        <div className="flex justify-between items-center mt-1">
          <Button size="sm" onClick={() => setParts([...parts, { cost1: '', cost2: '', share: Math.max(0, round(100 - all, 2)) }])}>Zeile hinzufügen</Button>
          <span className={complete ? 'text-muted' : 'text-bad'}>{complete ? 'Zusammen 100 %' : `Zusammen ${all.toLocaleString('de-DE')} %, es müssen 100 % sein`}</span>
        </div>
      </div>
    </Dialog>
  )
}
