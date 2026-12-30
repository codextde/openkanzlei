import { rvg, type RvgInput, type RvgLine } from '../fees/rvg.ts'
import { type Cents, round, sum } from '../money.ts'
import type { MatterArea } from './labels.ts'
import { aidFee, entryOf, type FrameInput, frameFees, frameOf } from './frameFees.ts'

export const assessmentKinds = {
  opponent: { label: 'Gegen die Gegenseite', law: '§§ 103, 104 ZPO' },
  client: { label: 'Gegen den eigenen Mandanten', law: '§ 11 RVG' },
  treasury: { label: 'Aus der Staatskasse', law: '§ 55 RVG' },
} as const
export type AssessmentKind = keyof typeof assessmentKinds
export type FeeSource = { kind: 'rvg'; input: RvgInput } | { kind: 'frame'; input: FrameInput }

export interface AssessmentInput {
  kind: AssessmentKind
  source: FeeSource
  /** The Geschäftsgebühr counts as credited: paid or awarded against the opponent (§ 15a Abs. 3 RVG), or billed to the client. */
  credit: boolean
  /** The party cannot deduct input tax (§ 104 Abs. 2 S. 3 ZPO). */
  vat: boolean
  /** Percent the firm charges, 0 under § 19 UStG; 19 when not given. */
  vatRate?: number
  /** Court fees, bailiff, witnesses: paid by the party, or for § 11 RVG by the firm. */
  court: { text: string; amount: Cents }[]
  /** Percent of the costs the opponent bears. */
  quota: number
  /** Costs of the opponent, for the set-off by quota. */
  others: Cents
  /** What the lawyer has received; for the treasury without VAT. */
  paid: Cents
  /** The client agreed to the amount of the frame fees (§ 11 Abs. 8 RVG). */
  consent: boolean
}
export interface Assessment {
  lines: RvgLine[]
  net: Cents
  vat: Cents
  court: Cents
  /** Lawyer and court together. */
  total: Cents
  /** Part of `paid` that reduces the claim. */
  deducted: Cents
  /** What is to be fixed; negative when the opponent has the claim after the set-off. */
  claim: Cents
  warnings: string[]
}

/** Fees of the court case only: the Geschäftsgebühr is no cost of the case, it lives on in the credit. */
function courtPart(input: RvgInput, credit: boolean): RvgInput {
  const business = input.positions.findLast((p) => p.no >= 2300 && p.no < 2400)
  const raise = Math.min(((input.clients ?? 1) - 1) * 0.3, 2)
  const earlier = business ? { rate: round((business.rate ?? (business.no === 2301 ? 0.3 : 1.3)) + raise, 2), value: business.value } : input.earlier
  return { ...input, vatPercent: 0, positions: input.positions.filter((p) => p.no < 2000 || p.no >= 3000), earlier: credit ? earlier : undefined }
}
/** § 49 RVG instead of § 13; the credit of an earlier fee counts as a payment. */
const aidLines = (input: RvgInput): RvgLine[] =>
  rvg(courtPart(input, false), aidFee).lines.filter((l) => l.no !== 7008).map((l) => (l.rate !== undefined && l.value ? { ...l, law: `${l.law}, § 49 RVG` } : l))
const highest = (i: FrameInput): Cents => frameFees({ ...i, appointed: false, vatPercent: 0, positions: i.positions.filter((p) => p.no < 7000 && entryOf(p).min !== undefined).map((p) => ({ ...p, amount: frameOf(p)!.max })) }).fees

/** Calculation for the application to have costs fixed. */
export function assess(i: AssessmentInput): Assessment {
  const vatRate = i.vatRate ?? 19
  const warnings: string[] = []
  let lines: RvgLine[]
  let deducted = i.kind === 'opponent' ? 0 : i.paid
  const feesOf = (list: RvgLine[]) => sum(list.filter((l) => l.no < 7000).map((l) => l.amount))
  if (i.source.kind === 'rvg') {
    const { input } = i.source
    if (i.kind === 'treasury') {
      lines = aidLines(input)
      deducted = Math.max(0, i.paid - (feesOf(rvg(courtPart(input, false)).lines) - feesOf(lines)))
    } else lines = rvg(courtPart(input, i.credit)).lines
    if (!lines.some((l) => l.no < 7000)) warnings.push('In dieser Berechnung steht keine Gebühr des gerichtlichen Verfahrens.')
  } else {
    const { input } = i.source
    // The administrative procedure before the objection is never part of the costs of the case.
    const positions = input.positions.filter((p) => p.stage !== 'admin')
    const minimum = i.kind === 'client' && !i.consent
    const result = frameFees({ ...input, vatPercent: 0, appointed: i.kind === 'treasury' && input.area !== 'social', positions: minimum ? positions.map((p) => ({ ...p, amount: p.no < 7000 ? frameOf(p)?.min : p.amount })) : positions })
    lines = result.lines
    warnings.push(...result.warnings)
    if (minimum) warnings.push('Ohne Zustimmung des Mandanten setzt das Gericht nur die Mindestgebühren fest (§ 11 Abs. 8 RVG).')
    if (i.kind === 'treasury' && input.area !== 'social') {
      const fees = feesOf(lines)
      deducted = Math.max(0, i.paid - fees)
      deducted += Math.max(0, i.paid + fees - deducted - highest({ ...input, positions }))
    }
  }
  lines = lines.filter((l) => l.no !== 7008 && l.amount !== 0)
  const net = sum(lines.map((l) => l.amount))
  const vat = i.vat || i.kind !== 'opponent' ? round((net * vatRate) / 100) : 0
  const court = sum(i.court.map((x) => x.amount))
  const total = net + vat + court
  const claim = i.kind === 'opponent' ? round(((total + i.others) * i.quota) / 100) - i.others : total - deducted - (i.kind === 'treasury' ? round((deducted * vatRate) / 100) : 0)
  return { lines, net, vat, court, total, deducted, claim, warnings }
}

/** Rule of the court order that applies, and where the interest comes from. */
export function assessmentLaw(area: MatterArea, kind: AssessmentKind): { law: string; interest: string } {
  if (kind === 'client') return { law: '§ 11 RVG', interest: '§ 11 Abs. 2 S. 3 RVG, § 104 Abs. 1 S. 2 ZPO' }
  if (kind === 'treasury') return { law: '§ 55 RVG', interest: '' }
  const interest = '§ 104 Abs. 1 S. 2 ZPO'
  if (area === 'tax') return { law: '§ 149 FGO', interest: `§ 155 FGO, ${interest}` }
  if (area === 'admin') return { law: '§ 164 VwGO', interest: `§ 173 VwGO, ${interest}` }
  if (area === 'criminal') return { law: '§ 464b StPO', interest: '§ 464b S. 2, 3 StPO, § 104 Abs. 1 S. 2 ZPO' }
  return { law: '§§ 103, 104 ZPO', interest }
}
