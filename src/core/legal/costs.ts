import { courtFee, gkgFee, type Position, rvg, type RvgLine } from '../fees/rvg.ts'
import { type Cents, percentOf, round, sum } from '../money.ts'

export interface CostRiskInput {
  value: Cents
  /** Value in the second and third instance when it is lower. */
  value2?: Cents | null
  value3?: Cents | null
  /** Pre-court fee 2300 of each side with this rate, credited in court; 0: none. */
  preCourt: number
  settlement: boolean
  /** Percent; 0 for a client who deducts input tax. */
  vatOwn: number
  vatOther: number
  /** Persons on each side (Nr. 1008). */
  clients: number
  opponents: number
  /** Witnesses and experts per instance. */
  evidence: Cents
  /** Labour court, first instance: everybody pays the own lawyer (§ 12a ArbGG). */
  labour: boolean
}
export interface InstanceCost {
  no: 1 | 2 | 3
  label: string
  value: Cents
  court: Cents
  evidence: Cents
  own: Cents
  other: Cents
  ownLines: RvgLine[]
  courtLabel: string
  /** Everything when this instance is lost as well. */
  total: Cents
  /** Sum with the instances before. */
  running: Cents
}
/** Nr. 3208 VV RVG: only a lawyer admitted to the Bundesgerichtshof may appear in the third instance of civil cases. */
const bgh = { no: 3208, label: 'Verfahrensgebühr im Revisionsverfahren, Anwalt beim Bundesgerichtshof', rate: 2.3 }

/** Part 8 KV GKG; a settlement before the court takes the fee away (Vorbemerkung 8). */
const labourFees = { 1: { no: 8210, rate: 2 }, 2: { no: 8220, rate: 3.2 }, 3: { no: 8230, rate: 4 } } as const
function courtOf(i: Pick<CostRiskInput, 'labour' | 'settlement'>, no: 1 | 2 | 3, value: Cents): { fee: Cents; label: string } {
  const text = (label: string, rate: number) => `${label}, ${rate.toLocaleString('de-DE')} Gebühren`
  if (i.labour) {
    if (no === 1 && i.settlement) return { fee: 0, label: 'Keine Gerichtsgebühr nach einem Vergleich (Vorbemerkung 8 KV GKG)' }
    const { no: kv, rate } = labourFees[no]
    return { fee: Math.max(round(gkgFee(value) * rate), 15_00), label: text(`Verfahren vor dem ${no === 1 ? 'Arbeitsgericht' : no === 2 ? 'Landesarbeitsgericht' : 'Bundesarbeitsgericht'}, Nr. ${kv}`, rate) }
  }
  const f = courtFee(value, no === 1 ? (i.settlement ? 1211 : 1210) : no === 2 ? 1220 : 1230)
  return { fee: f.fee, label: text(f.label, f.rate) }
}

/** Costs of up to three instances of civil or labour proceedings when the case is lost. */
export function costRisk(i: CostRiskInput): InstanceCost[] {
  let running = 0
  return ([1, 2, 3] as const).map((no) => {
    const value = no === 1 ? i.value : no === 2 ? (i.value2 ?? i.value) : (i.value3 ?? i.value2 ?? i.value)
    const positions = (): Position[] => [
      ...(no === 1 && i.preCourt ? [{ no: 2300, rate: i.preCourt }] : []),
      ...(no === 1 ? [{ no: 3100 }, { no: 3104 }] : no === 2 ? [{ no: 3200 }, { no: 3202 }] : [{ no: 3206, rate: i.labour ? undefined : bgh.rate }, { no: 3210 }]),
      ...(no === 1 && i.settlement ? [{ no: 1003 }] : []),
      { no: 7002 },
    ]
    const side = (clients: number, vat: number) => {
      const r = rvg({ value, positions: positions(), clients, vatPercent: vat })
      return { total: r.total, lines: r.lines.map((l) => (l.no === 3206 && !i.labour ? { ...l, no: bgh.no, label: bgh.label, law: l.law.replace('3206', '3208') } : l)) }
    }
    const own = side(i.clients, i.vatOwn)
    const other = no === 1 && i.labour ? 0 : side(i.opponents, i.vatOther).total
    const fee = courtOf(i, no, value)
    const total = fee.fee + i.evidence + own.total + other
    running += total
    return { no, label: no === 1 ? 'Erste Instanz' : no === 2 ? 'Berufung' : 'Revision', value, court: fee.fee, evidence: i.evidence, own: own.total, other, ownLines: own.lines, courtLabel: fee.label, total, running }
  })
}

/** Share of the costs of an instance after a partial win (§ 92 Abs. 1 ZPO): what the client bears in the end. */
export function costShare(c: Pick<InstanceCost, 'court' | 'evidence' | 'own' | 'other'>, wonPercent: number): Cents {
  return percentOf(sum([c.court, c.evidence, c.own, c.other]), 100 - wonPercent)
}
