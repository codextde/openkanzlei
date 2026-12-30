import raw from '../../data/recht/rvg-rahmen.json' with { type: 'json' }
import { type Position, rvg, rvgFee, type RvgLine, type RvgResult } from '../fees/rvg.ts'
import { type Cents, formatCents, round, sum } from '../money.ts'

export const frameAreas = { criminal: 'Strafsachen', fine: 'Bußgeldsachen', social: 'Sozialrecht', other: 'Disziplinar-, Unterbringungs- und sonstige Verfahren' } as const
export type FrameArea = keyof typeof frameAreas
export const frameStages: Record<string, string> = {
  any: 'In jedem Abschnitt', advice: 'Rat vor dem Rechtsmittel', admin: 'Verwaltungsverfahren', objection: 'Widerspruchsverfahren', pre: 'Vor dem gerichtlichen Verfahren', first: 'Erster Rechtszug', leave2: 'Nichtzulassung der Berufung', second: 'Zweiter Rechtszug',
  leave3: 'Nichtzulassung der Revision', third: 'Dritter Rechtszug', court: 'In jedem Rechtszug', reopening: 'Wiederaufnahme', execution: 'Strafvollstreckung', detention: 'Freiheitsentziehung und Unterbringung', military: 'Wehrbeschwerde, Truppendienstgericht', military3: 'Wehrbeschwerde, Bundesverwaltungsgericht', complaint: 'Beschwerde und Erinnerung', single: 'Einzeltätigkeiten',
}

export interface FrameEntry {
  no: number
  label: string
  area: FrameArea
  stage: string
  min?: Cents
  max?: Cents
  /** Appointed or assigned lawyer. */
  fixed?: Cents
  /** The same fee for a client who is not at liberty. */
  extra?: { no: number; max: Cents; fixed: Cents }
  raise?: boolean
  perDay?: boolean
  /** Amount above which the work has to be extensive or difficult. */
  threshold?: Cents
  /** As high as another fee: its frame, the middle of its frame, or what is charged for it. */
  like?: 'frame' | 'middle' | 'actual'
  of?: number[]
  rate?: number
  /** Smallest value for which the fee arises. */
  least?: Cents
  /** Credited in full on one of these fees. */
  onto?: number[]
  /** Share of the Verfahrensgebühr when there was no hearing. */
  written?: { percent: number; of: number }
}
export const frameEntries = raw.fees as FrameEntry[]
export const frameSince = raw.since

export interface FramePosition extends Position {
  /** Needed for Nr. 2302, which exists in two stages. */
  stage?: string
  /** Not at liberty: fee with surcharge. */
  extra?: boolean
  days?: number
  of?: number
  written?: boolean
}
export interface FrameInput {
  area: FrameArea
  appointed: boolean
  clients: number
  vatPercent: number
  positions: FramePosition[]
  /** Geschäftsgebühr 2302 or Grundgebühr 5100 of an earlier invoice. */
  earlier?: Cents
}

/** § 49 RVG: fee at a rate of 1.0 paid by the treasury. */
export const aidFee = (value: Cents): Cents => (value <= raw.aidAbove * 100 ? rvgFee(value) : (raw.aid.find(([to]) => to === null || value <= to! * 100)![1] as Cents))
export const entryOf = (p: Pick<FramePosition, 'no' | 'stage'>): FrameEntry => {
  const entry = frameEntries.find((e) => e.no === p.no && (!p.stage || e.stage === p.stage))
  if (!entry) throw new RangeError(`Nr. ${p.no} VV RVG ist nicht erfasst`)
  return entry
}
/** Frame of a position; the raise for several clients is added later. */
export function frameOf(p: FramePosition): { min: Cents; max: Cents; middle: Cents } | null {
  const own = entryOf(p)
  const entry = own.like === 'frame' && p.of ? entryOf({ no: p.of }) : own
  if (entry.min === undefined) return null
  const max = p.extra && entry.extra ? entry.extra.max : entry.max!
  return { min: entry.min, max, middle: round((entry.min + max) / 2) }
}
/** The Verfahrensgebühr a fee "in Höhe der Verfahrensgebühr" follows: the named one, else the latest in the list. */
export const followed = (entry: FrameEntry, positions: FramePosition[], of?: number): FramePosition | undefined => {
  const possible = positions.filter((p) => entry.of?.includes(p.no))
  return (of ? possible.find((p) => p.no === of) : undefined) ?? possible.at(-1) ?? (of ? { no: of } : undefined)
}

/** Fees with a frame in euros or a fixed amount (VV RVG parts 4 to 6 and social law); expenses as in `rvg`. */
export function frameFees(input: FrameInput): RvgResult {
  const warnings: string[] = []
  const lines: RvgLine[] = []
  const social = input.area === 'social'
  const appointed = input.appointed && !social
  const raise = Math.min((input.clients - 1) * raw.raise.percent, raw.raise.maxPercent)
  const list = input.positions.filter((p) => p.no < 7000)
  const stageOf = (p: FramePosition) => entryOf(p).stage
  const firstStage = list.map(stageOf).find((s) => s !== 'any' && s !== 'court') ?? 'any'
  const lastStage = list.map(stageOf).findLast((s) => s !== 'any' && s !== 'court') ?? firstStage
  const perMatter = new Map<string, Cents>()

  /** One fee without the raise. */
  const single = (p: FramePosition): Cents => {
    const entry = entryOf(p)
    if (entry.like === 'middle' || entry.like === 'actual') {
      const base = followed(entry, list, p.of)
      if (!base) throw new RangeError(`Nr. ${entry.no}: Bitte zuerst die Verfahrensgebühr wählen, nach der sich die Höhe richtet.`)
      return entry.like === 'actual' ? single(base) : appointed ? entryOf(base).fixed! : frameOf({ no: base.no })!.middle
    }
    if (entry.like === 'frame' && !p.of) throw new RangeError(`Nr. ${entry.no}: Bitte das Gericht des ersten Rechtszugs wählen.`)
    if (entry.written && p.written) {
      const base = list.find((x) => x.no === entry.written!.of)
      if (!base) throw new RangeError(`Nr. ${entry.no}: Ohne mündliche Verhandlung richtet sich die Höhe nach Nr. ${entry.written.of}. Bitte auch diese wählen.`)
      return round((single(base) * entry.written.percent) / 100)
    }
    if (appointed) {
      const source = entry.like === 'frame' ? entryOf({ no: p.of! }) : entry
      const fixed = p.extra && source.extra ? source.extra.fixed : source.fixed
      if (fixed === undefined) throw new RangeError(`Nr. ${entry.no} erhält nur der Wahlanwalt.`)
      return fixed
    }
    const frame = frameOf(p)
    if (!frame) throw new RangeError(`Nr. ${entry.no} erhält nur der gerichtlich bestellte Anwalt.`)
    return p.amount ?? frame.middle
  }

  let business: Cents | undefined = input.earlier
  const waiting: { onto: number[]; no: number; amount: Cents }[] = []
  for (const p of list) {
    const entry = entryOf(p)
    const no = p.extra && entry.extra ? entry.extra.no : entry.no
    const add = (line: Omit<RvgLine, 'no'>) => {
      lines.push({ no, ...line })
      const matter = entry.stage === 'any' ? firstStage : entry.stage === 'court' ? lastStage : entry.stage
      perMatter.set(matter, (perMatter.get(matter) ?? 0) + line.amount)
    }
    if (entry.rate !== undefined) {
      const value = p.value ?? 0
      const arises = value >= (entry.least ?? 1)
      if (!arises) warnings.push(entry.least ? `Nr. ${entry.no} entsteht nicht bei einem Wert unter ${formatCents(entry.least)} €.` : `Nr. ${entry.no}: Bitte den Wert angeben.`)
      if (input.clients > 1) warnings.push(`Nr. ${entry.no}: ohne Erhöhung nach Nr. 1008 gerechnet; sie setzt denselben Gegenstand voraus.`)
      add({ label: entry.label, law: `Nr. ${entry.no} VV RVG${appointed ? ', § 49 RVG' : ''}`, rate: entry.rate, value, amount: arises ? round((appointed ? aidFee(value) : rvgFee(value)) * entry.rate) : 0 })
      continue
    }
    const one = single(p)
    const frame = appointed || entry.like === 'middle' || entry.like === 'actual' || p.written ? null : frameOf(p)
    if (frame && (one < frame.min || one > frame.max)) warnings.push(`Nr. ${no}: Der Betrag liegt außerhalb des Rahmens von ${formatCents(frame.min)} bis ${formatCents(frame.max)} €.`)
    if (entry.threshold && one > entry.threshold) warnings.push(`Nr. ${no}: mehr als ${formatCents(entry.threshold)} € nur, wenn die Tätigkeit umfangreich oder schwierig war.`)
    const raised = entry.raise && raise > 0
    const days = entry.perDay ? Math.max(1, p.days ?? 1) : 1
    const label = [`${entry.label}${p.extra && entry.extra ? ', mit Zuschlag' : ''}`, raised && `${input.clients} Auftraggeber`, days > 1 && `${days} Tage`, p.written && 'ohne mündliche Verhandlung'].filter(Boolean).join(', ')
    const amount = round((one * (100 + (raised ? raise : 0))) / 100) * days
    add({ label, law: `Nr. ${no}${raised ? ', 1008' : ''} VV RVG`, amount })

    const credited = entry.no === 4100 ? business : social && entry.raise && business !== undefined ? Math.min(round(business / 2), raw.credit.max) : undefined
    if (credited) {
      add({ label: entry.no === 4100 ? 'Anrechnung der Grundgebühr Nr. 5100' : 'Anrechnung der Geschäftsgebühr', law: entry.no === 4100 ? 'Nr. 4100 Abs. 2 VV RVG' : 'Vorbemerkung 2.3 Abs. 4, 3 Abs. 4 VV RVG', amount: -Math.min(credited, amount) })
      business = undefined
    }
    if (entry.no === 2302) business = amount
    const before = waiting.findIndex((w) => w.onto.includes(entry.no))
    if (before >= 0) {
      const [w] = waiting.splice(before, 1)
      add({ label: `Anrechnung der Gebühr Nr. ${w!.no}`, law: `Nr. ${w!.no} VV RVG`, amount: -Math.min(w!.amount, amount) })
    }
    if (entry.onto) waiting.push({ onto: entry.onto, no: entry.no, amount })
  }

  const fees = sum(lines.map((l) => l.amount))
  const names = perMatter.size > 1
  if (input.positions.some((p) => p.no === 7002)) {
    for (const [matter, amount] of perMatter) {
      const flat = Math.min(round(amount / 5), 20_00)
      lines.push({ no: 7002, label: `Pauschale für Post- und Telekommunikationsdienstleistungen${names ? ` (${frameStages[matter]})` : ''}`, law: 'Nr. 7002 VV RVG', amount: flat })
    }
  }
  const others = input.positions.filter((p) => p.no >= 7000 && p.no !== 7002 && p.no !== 7008)
  if (others.length) lines.push(...rvg({ value: 0, positions: others, vatPercent: 0 }).lines.filter((l) => l.no !== 7008))
  const net = sum(lines.map((l) => l.amount))
  const vat = round((net * input.vatPercent) / 100)
  if (vat) lines.push({ no: 7008, label: `Umsatzsteuer ${input.vatPercent} %`, law: 'Nr. 7008 VV RVG', amount: vat })
  return { lines, fees, expenses: net - fees, net, vat, total: net + vat, warnings }
}
