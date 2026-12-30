import { formatDate } from '../../dates.ts'
import { type Cents, formatEuro, sum } from '../../money.ts'
import type { ClaimBlock, InterestRow, MeasureFee, TitleStatement } from '../enforcement.ts'
import { type FieldValues, FormWriter } from './fields.ts'

/** Points box and number, percent box and number, amount, from, to, interest. */
type ClosedMap = [string, string, string, string, string, string, string, string]
type RunningMap = [string, string, string, string, string, string]
interface BlockMap {
  full: string
  rest: string
  restOf: string
  amount: string
  fixed: string
  closed: [ClosedMap, ClosedMap]
  running: [RunningMap, RunningMap]
}
type OtherMap = [box: string, text: string, amount: string]
interface FormMap {
  no: string
  title: string
  main: [BlockMap, BlockMap]
  other: OtherMap
  order: BlockMap
  pre: BlockMap
  assessed: BlockMap
  otherCosts: OtherMap
  earlier: string
  /** Name of the measure, value, 3309, 7001/7002, VAT, sum. */
  lawyer: [name: string | null, value: string, fee: string, post: string, vat: string, total: string][]
  court: string | null
  total: string
}
const row = <T>(text: string) => text.split(' ') as T
const block = (head: string, closed1: string, closed2: string, running1: string, running2: string): BlockMap => {
  const [full, rest, restOf, amount, fixed] = head.split(' ') as [string, string, string, string, string]
  return { full, rest, restOf, amount, fixed, closed: [row(closed1), row(closed2)], running: [row(running1), row(running2)] }
}

/** Anlage 6 ZVFV: for orders to the bailiff. */
const bailiffMap: FormMap = {
  no: 'T1', title: 'T637',
  main: [
    block('K1 K2 T4 T6 T7', 'K4 T8 K5 T9 T10 T11 T12 T13', 'K6 T14 K7 T15 T16 T17 T18 T19', 'K8 T20 K9 T21 T22 T23', 'K10 T25 K11 T26 T27 T28'),
    block('K12 K13 T30 T32 T33', 'K15 T34 K16 T35 T36 T37 T38 T39', 'K17 T40 K18 T41 T42 T43 T44 T45', 'K19 T46 K20 T47 T48 T49', 'K21 T51 K22 T52 T53 T54'),
  ],
  other: ['K26', 'T65', 'T66'],
  order: block('K35 K36 T96 T98 T99', 'K38 T100 K39 T101 T102 T103 T104 T105', 'K40 T106 K41 T107 T108 T109 T110 T111', 'K42 T112 K43 T113 T114 T115', 'K44 T117 K45 T118 T119 T120'),
  pre: block('K46 K47 T122 T124 T125', 'K49 T126 K50 T127 T128 T129 T130 T131', 'K51 T132 K52 T133 T134 T135 T136 T137', 'K53 T138 K54 T139 T140 T141', 'K55 T143 K56 T144 T145 T146'),
  assessed: block('K57 K58 T148 T150 T151', 'K60 T152 K61 T153 T154 T155 T156 T157', 'K62 T158 K63 T159 T160 T161 T162 T163', 'K64 T164 K65 T165 T166 T167', 'K66 T169 K67 T170 T171 T172'),
  otherCosts: ['K68', 'T174', 'T175'], earlier: 'T176', lawyer: [['T177', 'T177a', 'T178', 'T179', 'T182', 'T193'], ['T183', 'T184', 'T185', 'T186', 'T189', 'T194']], court: null, total: 'T198',
}
/** Anlage 7 ZVFV: for the attachment of claims. */
const attachmentMap: FormMap = {
  no: 'T1', title: 'T343',
  main: [
    block('K1010 K102 T342 T340 T339', 'K133 T338 K132 T337 T336 T335 T334 T333', 'K131 T332 K130 T331 T330 T329 T328 T327', 'K129 T326 K128 T325 T324 T323', 'K127 T322 K126 T321 T320 T319'),
    block('K125 K124 T318 T316 T315', 'K122 T314 K121 T313 T312 T311 T310 T309', 'K120 T308 K119 T307 T306 T305 T304 T303', 'K118 T302 K117 T301 T300 T299', 'K116 T298 K115 T297 T296 T295'),
  ],
  other: ['K111', 'T286', 'T2010'],
  order: block('K2010 K208 T564 T562 T561', 'K206 T1021 K205 T1020 T1019 T1018 T1017 T1016', 'K204 T1015 K203 T1014 T1013 T1012 T560 T559', 'K202 T558 K201 T557 T556 T555', 'K233 T554 K232 T553 T552 T551'),
  pre: block('K231 K230 T550 T548 T4011', 'K228 T4010 K227 T409 T408 T407 T406 T405', 'K226 T404 K225 T403 T402 T547 T546 T545', 'K224 T544 K223 T543 T542 T541', 'K222 T540 K221 T539 T538 T537'),
  assessed: block('K220 K219 T536 T534 T533', 'K217 T532 K216 T531 T530 T529 T528 T527', 'K215 T526 K214 T525 T524 T523 T522 T521', 'K213 T520 K212 T519 T518 T517', 'K211 T516 K210 T515 T514 T513'),
  otherCosts: ['K209', 'T512', 'T511'], earlier: 'T573', lawyer: [[null, 'T571', 'T570', 'T569', 'T566', 'T583']], court: 'T572', total: 'T584',
}

const number = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })
const interestText = (r: InterestRow) => `${number(r.rate)} ${r.points ? 'Prozentpunkte über Basiszins' : 'Prozent'} aus ${formatEuro(r.base)} ${r.to ? `vom ${formatDate(r.from)} bis ${formatDate(r.to)}` : `seit ${formatDate(r.from)}`}`

/** Fills one block and returns the interest it has no line for. */
function writeBlock(w: FormWriter, map: BlockMap, b: ClaimBlock): InterestRow[] {
  if (b.open === b.amount) w.tick(map.full)
  else {
    w.tick(map.rest)
    w.money(map.restOf, b.amount)
  }
  w.money(map.amount, b.open)
  if (b.fixedInterest) w.money(map.fixed, b.fixedInterest)
  const rate = (m: ClosedMap | RunningMap, r: InterestRow) => {
    w.tick(m[r.points ? 0 : 2])
    w.text(m[r.points ? 1 : 3], number(r.rate))
    w.money(m[4], r.base)
    w.date(m[5], r.from)
  }
  map.closed.forEach((m, n) => {
    const r = b.closed[n]
    if (!r) return
    rate(m, r)
    w.date(m[6], r.to)
    w.money(m[7], r.amount!)
  })
  map.running.forEach((m, n) => b.running[n] && rate(m, b.running[n]))
  return [...b.closed.slice(2), ...b.running.slice(2)]
}
function writeOther(w: FormWriter, [box, text, amount]: OtherMap, rows: InterestRow[]): void {
  if (!rows.length) return
  w.tick(box)
  w.text(text, rows.length === 1 ? interestText(rows[0]!) : `Weitere Zinsen nach Forderungskonto: ${rows.length} Zeiträume`)
  const closed = sum(rows.map((r) => r.amount ?? 0))
  if (closed) w.money(amount, closed)
}

export interface StatementSheet {
  values: FieldValues
  total: Cents
}
/** One sheet for two debts; further debts of the same title go on further sheets. Costs stand on the first. */
export function statementSheets(kind: 'bailiff' | 'attachment', s: TitleStatement, o: { titleNo: number | null; firstNo: number; lawyer: MeasureFee[]; court: Cents }): StatementSheet[] {
  const map = kind === 'bailiff' ? bailiffMap : attachmentMap
  const count = Math.max(1, Math.ceil(s.main.length / 2))
  return Array.from({ length: count }, (_, sheet) => {
    const w = new FormWriter()
    if (count > 1 || o.titleNo) w.text(map.no, String(o.firstNo + sheet))
    if (o.titleNo) w.text(map.title, String(o.titleNo))
    const blocks = s.main.slice(sheet * 2, sheet * 2 + 2)
    writeOther(w, map.other, blocks.flatMap((b, n) => writeBlock(w, map.main[n]!, b)))
    let total = sum(blocks.map(blockSum))
    if (sheet === 0) {
      const costs = ([['order', s.order], ['pre', s.pre], ['assessed', s.assessed]] as const).flatMap(([key, b]) => (b ? [[key, b] as const] : []))
      writeOther(w, map.otherCosts, costs.flatMap(([key, b]) => writeBlock(w, map[key], b)))
      if (s.earlier) w.money(map.earlier, s.earlier)
      if (map.court && o.court) w.money(map.court, o.court)
      o.lawyer.slice(0, map.lawyer.length).forEach((f, n) => {
        const [name, value, fee, post, vat, all] = map.lawyer[n]!
        if (name) w.text(name, f.label)
        w.money(value, f.value)
        w.money(fee, f.fee)
        w.money(post, f.post)
        if (f.vat) w.money(vat, f.vat)
        w.money(all, f.total)
      })
      total += sum(costs.map(([, b]) => blockSum(b))) + s.earlier + (map.court ? o.court : 0) + sum(o.lawyer.map((f) => f.total))
    }
    w.money(map.total, total)
    return { values: w.values, total }
  })
}
const blockSum = (b: ClaimBlock) => b.open + b.fixedInterest + sum(b.closed.map((r) => r.amount!))
