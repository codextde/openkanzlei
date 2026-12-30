import raw from '../../data/kanzlei/rvg.json'
import { round, sum, type Cents } from '../money.ts'

interface Bracket {
  first: { to: number; fee: Cents }
  steps: { to: number; per: number; fee: Cents }[]
  above: { per: number; fee: Cents }
}

function byBracket(value: Cents, { first, steps, above }: Bracket): Cents {
  const euro = value / 100
  let low = first.to
  let fee = first.fee
  for (const step of [...steps, { to: Infinity, ...above }]) {
    if (euro <= low) break
    fee += Math.ceil((Math.min(euro, step.to) - low) / step.per) * step.fee
    low = step.to
  }
  return fee
}

/** § 13 Abs. 1 RVG: fee at a rate of 1.0. */
export const rvgFee = (value: Cents): Cents => byBracket(value, raw.rvg.fees.value)
/** § 34 Abs. 1 GKG: fee at a rate of 1.0. */
export const gkgFee = (value: Cents): Cents => byBracket(value, raw.gkg.fees.value)

export interface Position {
  /** Number in the Vergütungsverzeichnis. */
  no: number
  /** Rate for a range, e.g. 1.3 for 2300. */
  rate?: number
  /** Value of this position when it differs. */
  value?: Cents
  /** 1000 for an agreement on payment only (Nr. 1000 no. 2): a rate of 0.7 on half the claim (§ 31b RVG). */
  plan?: boolean
  /** 7000: pages, colour pages, files. */
  pages?: number
  colourPages?: number
  files?: number
  /** 7003 */
  km?: number
  /** 7005 */
  hours?: number
  abroad?: boolean
  /** 7001, 7004, 7006, 7007: actual cost. */
  amount?: Cents
}

export interface RvgInput {
  /** Gegenstandswert */
  value: Cents
  positions: Position[]
  /** Persons represented in the same matter (Nr. 1008). */
  clients?: number
  /** Percent for Nr. 7008. */
  vatPercent?: number
  /** Geschäftsgebühr charged earlier in another invoice, credited on the Verfahrensgebühr. */
  earlier?: { rate: number; value?: Cents }
}

export interface RvgLine {
  no: number
  label: string
  law: string
  rate?: number
  value?: Cents
  amount: Cents
}

export interface RvgResult {
  lines: RvgLine[]
  fees: Cents
  expenses: Cents
  net: Cents
  vat: Cents
  total: Cents
  warnings: string[]
}

interface Entry {
  no: number
  label: string
  rate?: number
  min?: number
  max?: number
  threshold?: number
  group: string
  raise?: boolean
}
export const RVG_POSITIONS: readonly Entry[] = raw.rvg.positions.value as Entry[]

const EXPENSES: Record<number, string> = {
  7000: 'Dokumentenpauschale',
  7001: 'Entgelte für Post- und Telekommunikationsdienstleistungen',
  7002: 'Pauschale für Post- und Telekommunikationsdienstleistungen',
  7003: 'Fahrtkosten mit eigenem Kraftfahrzeug',
  7004: 'Fahrtkosten mit anderem Verkehrsmittel',
  7005: 'Tage- und Abwesenheitsgeld',
  7006: 'Sonstige Auslagen der Geschäftsreise',
  7007: 'Prämie für eine Haftpflichtversicherung über 30 Mio. Euro',
}

/** Verfahrensgebühren on which a Geschäftsgebühr is credited. */
const PROCEDURE = [3100, 3101, 3200, 3201, 3305, 3307]
/** Mahnverfahren: its fee is credited on that of the lawsuit after it (notes to Nr. 3305 and 3307). */
const ORDER = [3305, 3307]
/** The same fee for different parts of the claim (§ 15 Abs. 3 RVG). */
const SAME = [[3100, 3101], [3104, 3105], [3200, 3201], [3202, 3203], [3206, 3207], [1000, 1003, 1004]]
/** Separate matters (§§ 17, 18 RVG) in the order they follow each other. */
const MATTERS: Record<string, string> = { outOfCourt: 'außergerichtlich', order: 'Mahnverfahren', court: 'erste Instanz', appeal: 'Berufung oder Finanzgericht', leave: 'Nichtzulassung', revision: 'Revision', complaint: 'Beschwerde', enforcement: 'Zwangsvollstreckung' }

/**
 * Fees and expenses under the RVG, also for tax advisers before authorities and courts (§ 40 StBVV).
 * Work out of court, the Mahnverfahren, each instance and the enforcement are separate matters: the Geschäftsgebühr is
 * credited (Vorbemerkung 3 Abs. 4) and Nr. 7002 counts once for each of them. `feeOf` is the table: § 13, or § 49 for legal aid.
 */
export function rvg(input: RvgInput, feeOf: (value: Cents) => Cents = rvgFee): RvgResult {
  const rules = raw.rvg
  const warnings: string[] = []
  const lines: RvgLine[] = []
  const minimum = rules.minimum.value
  const extra = Math.min(((input.clients ?? 1) - 1) * rules.raise.value.perClient, rules.raise.value.max)
  const charge = (rate: number, value: Cents) => Math.max(round(feeOf(value) * rate), minimum)
  const perMatter = new Map<string, Cents>()
  const charged: { no: number; rate: number; value: Cents; amount: Cents; matter: string }[] = []
  const groups = input.positions.flatMap((x) => (x.no >= 3000 && x.no < 7000 ? [RVG_POSITIONS.find((p) => p.no === x.no)?.group] : []))
  /** Matter of a settlement: the instance it ends, Nr. 1004 one above the first. */
  const settled = (no: number) => (no === 1004 ? ['appeal', 'leave', 'revision'] : ['court', 'appeal', 'leave', 'revision', 'complaint', 'enforcement', 'order']).find((g) => groups.includes(g)) ?? (groups[0] || 'outOfCourt')
  let business: { rate: number; value: Cents } | undefined = input.earlier && { rate: input.earlier.rate, value: input.earlier.value ?? input.value }

  let before: { rate: number; value: Cents } | undefined
  const rank = (no: number) => (no < 3000 ? 0 : no >= 3305 && no <= 3308 ? 1 : 2)
  const ordered = input.positions.filter((x) => x.no < 7000).toSorted((a, b) => rank(a.no) - rank(b.no))
  for (const position of ordered) {
    const entry = RVG_POSITIONS.find((x) => x.no === position.no)
    if (!entry) throw new RangeError(`Nr. ${position.no} VV RVG ist nicht erfasst`)
    const plan = entry.no === 1000 && position.plan
    const value = plan ? round(((position.value ?? input.value) * rules.paymentPlan.value.valuePercent) / 100) : (position.value ?? input.value)
    let rate = plan ? rules.paymentPlan.value.rate : (position.rate ?? entry.rate)
    if (rate === undefined) rate = round((entry.min! + entry.max!) / 2, 2)
    if (entry.min !== undefined && (rate < entry.min || rate > entry.max!)) warnings.push(`Nr. ${entry.no}: Satz außerhalb des Rahmens von ${entry.min} bis ${entry.max}.`)
    if (entry.threshold !== undefined && rate > entry.threshold) warnings.push(`Nr. ${entry.no}: mehr als 1,3 nur, wenn die Tätigkeit umfangreich oder schwierig war (Anmerkung Abs. 1).`)
    if (entry.min === undefined && position.rate !== undefined && position.rate !== entry.rate) warnings.push(`Nr. ${entry.no}: Der Satz ist mit ${entry.rate} festgelegt.`)
    const raised = entry.raise ? round(rate + extra, 2) : rate
    const amount = charge(raised, value)
    lines.push({ no: entry.no, label: plan ? `${entry.label}, Zahlungsvereinbarung` : raised === rate ? entry.label : `${entry.label}, ${input.clients} Auftraggeber`, law: plan ? 'Nr. 1000 Nr. 2 VV RVG, § 31b RVG' : raised === rate ? `Nr. ${entry.no} VV RVG` : `Nr. ${entry.no}, 1008 VV RVG`, rate: raised, value, amount })
    const matter = entry.group === 'common' ? settled(entry.no) : entry.group
    perMatter.set(matter, (perMatter.get(matter) ?? 0) + amount)
    if (!plan) charged.push({ no: entry.no, rate: raised, value, amount, matter })

    if (entry.no === 2300 || entry.no === 2301 || entry.no === 2303) business = { rate: raised, value }
    if (business && PROCEDURE.includes(entry.no)) {
      const { share, max } = rules.credit.value
      const credited = Math.min(round(business.rate * share, 4), max)
      const common = Math.min(business.value, value)
      lines.push({ no: entry.no, label: 'Anrechnung der Geschäftsgebühr', law: 'Vorbemerkung 3 Abs. 4 VV RVG, § 15a RVG', rate: -credited, value: common, amount: -Math.min(round(feeOf(common) * credited), amount) })
      business = undefined
    }
    if (ORDER.includes(entry.no)) before = { rate: raised, value }
    else if (before && (entry.no === 3100 || entry.no === 3101)) {
      const common = Math.min(before.value, value)
      lines.push({ no: entry.no, label: 'Anrechnung der Gebühr des Mahnverfahrens', law: 'Anmerkung zu Nr. 3305, 3307 VV RVG', rate: -before.rate, value: common, amount: -Math.min(charge(before.rate, common), amount) })
      before = undefined
    }
  }
  for (const same of SAME) {
    const parts = charged.filter((x) => same.includes(x.no))
    const over = parts.length < 2 ? 0 : sum(parts.map((x) => x.amount)) - charge(Math.max(...parts.map((x) => x.rate)), sum(parts.map((x) => x.value)))
    if (over <= 0) continue
    lines.push({ no: parts[0]!.no, label: `Obergrenze ${parts.map((x) => `Nr. ${x.no}`).join(' und ')}: höchster Satz aus dem Gesamtwert`, law: '§ 15 Abs. 3 RVG', amount: -over })
    perMatter.set(parts[0]!.matter, perMatter.get(parts[0]!.matter)! - over)
  }
  const fees = sum(lines.map((x) => x.amount))

  for (const position of input.positions.filter((x) => x.no >= 7000 && x.no !== 7008)) {
    const label = EXPENSES[position.no]
    if (!label) throw new RangeError(`Nr. ${position.no} VV RVG ist nicht erfasst`)
    const add = (amount: Cents, suffix = '') => lines.push({ no: position.no, label: label + suffix, law: `Nr. ${position.no} VV RVG`, amount })
    if (position.no === 7000) {
      const { firstPages, black, colour, file, filesMax } = rules.documents.value
      const pages = (count: number, [first, next]: number[]) => Math.min(count, firstPages) * first! + Math.max(0, count - firstPages) * next!
      add(pages(position.pages ?? 0, black) + pages(position.colourPages ?? 0, colour) + Math.min((position.files ?? 0) * file, filesMax))
    } else if (position.no === 7002) {
      const { percent, max } = rules.flatExpenses.value
      for (const [matter, amount] of perMatter) add(Math.min(round((amount * percent) / 100), max), perMatter.size > 1 ? ` (${perMatter.size === 2 && perMatter.has('outOfCourt') && matter !== 'outOfCourt' ? 'gerichtlich' : MATTERS[matter]})` : '')
    } else if (position.no === 7003) add(round((position.km ?? 0) * rules.perKm.value))
    else if (position.no === 7005) {
      const { steps, abroadPercent } = rules.absence.value
      const day = steps.find((x) => x.hours === null || (position.hours ?? 0) <= x.hours)!.amount
      add(position.abroad ? round((day * (100 + abroadPercent)) / 100) : day)
    } else add(position.amount ?? 0)
  }

  const net = sum(lines.map((x) => x.amount))
  const wantsVat = input.vatPercent !== undefined || input.positions.some((x) => x.no === 7008)
  const vatPercent = input.vatPercent ?? 19
  const vat = wantsVat ? round((net * vatPercent) / 100) : 0
  if (wantsVat) lines.push({ no: 7008, label: `Umsatzsteuer ${vatPercent} %`, law: 'Nr. 7008 VV RVG', amount: vat })
  return { lines, fees, expenses: net - fees, net, vat, total: net + vat, warnings }
}

export interface CourtFee {
  no: number
  label: string
  rate: number
  value: Cents
  fee: Cents
  law: string
}

/** Court fee by number of the Kostenverzeichnis, e.g. 1210 (civil court) or 6110 (finance court). `childBenefit`: no minimum value before finance courts. */
export function courtFee(value: Cents, no: number, options: { childBenefit?: boolean } = {}): CourtFee {
  const entry = raw.gkg.positions.value.find((x) => x.no === no)
  if (!entry) throw new RangeError(`Nr. ${no} KV GKG ist nicht erfasst`)
  const used = no >= 6000 && !options.childBenefit ? Math.max(value, raw.gkg.financeCourtMinimumValue.value) : value
  const minimum = no === 1100 ? raw.gkg.orderForPaymentMinimum.value : raw.gkg.minimum.value
  return { no, label: entry.label, rate: entry.rate, value: used, fee: Math.max(round(gkgFee(used) * entry.rate), minimum), law: `Nr. ${no} KV GKG, § 34 GKG` }
}
