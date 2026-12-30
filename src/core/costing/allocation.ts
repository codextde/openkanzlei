import { allocate, type Cents, percentOf, round, sum } from '../money.ts'

export interface AllocationStep {
  name: string
  sender: string
  /** step: the sender passes on everything and is closed. percent: a part of its costs. price: quantity × internal price. */
  method: 'step' | 'percent' | 'price'
  percent?: number | null
  price?: Cents | null
  /** Reference quantities of the receivers; 'costs' takes what each centre carries at that moment. */
  weights: Record<string, number> | 'costs'
}
export interface AllocationLine {
  position: number
  name: string
  sender: string
  receiver: string
  amount: Cents
}

/** Runs the steps in order. A closed centre receives nothing more (Stufenleiterverfahren). */
export function runAllocations(costs: Record<string, Cents>, steps: AllocationStep[]): { lines: AllocationLine[]; totals: Record<string, Cents>; problems: string[] } {
  const totals = { ...costs }
  const closed = new Set<string>()
  const lines: AllocationLine[] = []
  const problems: string[] = []
  steps.forEach((step, position) => {
    const source = step.weights === 'costs' ? totals : step.weights
    const receivers = Object.entries(source).filter(([nr, weight]) => nr !== step.sender && !closed.has(nr) && weight > 0)
    if (closed.has(step.sender)) return void problems.push(`„${step.name}“: Kostenstelle ${step.sender} ist schon abgerechnet.`)
    if (step.method === 'step') closed.add(step.sender)
    if (receivers.length === 0) return void problems.push(`„${step.name}“: Der Schlüssel hat keinen Empfänger.`)
    const weights = receivers.map(([, weight]) => weight)
    const own = totals[step.sender] ?? 0
    const parts = step.method === 'price' ? weights.map((w) => round(w * (step.price ?? 0))) : allocate(step.method === 'step' ? own : percentOf(own, step.percent ?? 0), weights)
    receivers.forEach(([receiver], i) => {
      if (parts[i] === 0) return
      totals[receiver] = (totals[receiver] ?? 0) + parts[i]!
      lines.push({ position, name: step.name, sender: step.sender, receiver, amount: parts[i]! })
    })
    totals[step.sender] = own - sum(parts)
  })
  return { lines, totals, problems }
}
