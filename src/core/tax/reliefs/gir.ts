import data from '../../../data/steuer/meldungen.json'
import { type IsoDate, year as yearOf } from '../../dates.ts'
import { type Cents, sum } from '../../money.ts'
import { el, xml, type XmlNode } from '../../xml.ts'
import { type BlockResult, calculateGlobe, chargedParents, type Correction, effectiveRate, type Globe, type GlobeResult, type GlobeState, type GlobeUnit, inclusion, itemSum, minimumRate, parentOf, shareIn, unitFigures } from './globe.ts'
import { globeItems, needsOther } from './globeItems.ts'
import { type GroupState, type HarbourResult, type MinimumTax, safeHarbour } from './minimumTax.ts'
import { badText, wholeEuro } from './xmlRules.ts'

/** Mindeststeuer-Bericht (§§ 75, 76 MinStG) as the official data set 1.4 of the BZSt wants it: GIR XML schema 1.0, one file for the upload form of the portal. */
export interface GirInput {
  globe: Globe
  result: GlobeResult
  start: IsoDate
  end: IsoDate
  /** Figures of the country report and the tests of § 84 by state. */
  report: { state: GroupState; harbour: HarbourResult }[]
  contact: string
  /** First day the group fell under the law. */
  since: IsoDate
}
/** Parts of the report that were sent, by key: number and content. */
export type GirSent = Record<string, { ref: string; body: XmlNode }>

/** The year of the allowance and the tests is the one the financial year begins in. */
export function girInput(m: MinimumTax, start: IsoDate, end: IsoDate): GirInput {
  const year = yearOf(start)
  const report = m.states.map((state) => ({ state, harbour: safeHarbour(state, year) }))
  return { globe: m.globe, start, end, since: m.since, contact: [m.contact.name, m.contact.email, m.contact.phone].filter(Boolean).join(', '), report, result: calculateGlobe(m.globe, year, Object.fromEntries(report.map((r) => [r.state.country, r.harbour]))) }
}

const forms = { plain: null, main: 'GIR306', branch: 'GIR305', transparent: 'GIR302', reverse: 'GIR303', hybrid: 'GIR304' } as const
const excluded = { state: 'GIR1001', international: 'GIR1002', nonprofit: 'GIR1003', pension: 'GIR1004', fund: 'GIR1005', property: 'GIR1006', held: 'GIR1007', exempt: 'GIR1008' } as const
const laws = { property: 'GIR2601', deferred: 'GIR2602', less: 'GIR2603', unpaid: 'GIR2604', deemed: 'GIR2605', leaving: 'GIR2606' } as const
const text = (tag: string, value: string | number | boolean): XmlNode => el(tag, null, String(value))
const euro = (tag: string, cents: Cents): XmlNode => text(tag, wholeEuro(cents))
/** 0 to 1 with four decimals. */
const share = (tag: string, value: number): XmlNode => text(tag, Math.round(Math.min(1, Math.max(0, value)) * 10_000) / 10_000)
/** Step of a list of codes, the first is for nothing at all. */
const amountStep = (base: number, cents: Cents) => `GIR${base + (cents <= 0 ? 0 : 1 + [1, 5, 25, 50, 75, 100, 250].filter((m) => cents >= m * 1e8).length)}`
const rateStep = (rate: number) => `GIR${1301 + Math.min(12, Math.max(0, Math.floor(Math.round(rate * 1e4) / 250)))}`

export function girProblems({ globe: g, result }: GirInput): string[] {
  const out: string[] = []
  const filer = g.units.find((u) => u.id === g.filing.unit)
  const top = parentOf(g.units)
  if (!g.units.length) return ['Es ist noch keine Einheit eingetragen']
  if (!filer || filer.country !== 'DE') out.push('Welche inländische Einheit den Bericht abgibt')
  else if (!/^\d{13}$/.test(filer.tin)) out.push(`${filer.name}: Steuernummer im Bundesschema mit 13 Ziffern`)
  if (!g.filing.group) out.push('Name der Unternehmensgruppe')
  if (!g.filing.standard) out.push('Rechnungslegungsstandard')
  if (g.units.filter((u) => u.kind !== 'excluded' && !u.holders.length).length > 1) out.push(`Beteiligung fehlt: Nur eine Einheit kann oberste Muttergesellschaft sein`)
  if (!top) out.push('Oberste Muttergesellschaft')
  for (const u of g.units.filter((x) => x.kind !== 'excluded')) {
    if (!u.name) out.push('Eine Einheit hat keinen Namen')
    if (!/^[A-Z][A-Z0-9]$/.test(u.country)) out.push(`${u.name}: Staat`)
    if (!u.tin) out.push(`${u.name}: Steuernummer`)
    if (sum(u.holders.map((h) => h.share)) > 100) out.push(`${u.name}: Die Anteile ergeben mehr als 100 %`)
    for (const c of u.corrections) if (needsOther(c.item) && !g.units.some((x) => x.id === c.other && x !== u)) out.push(`${u.name}: andere Einheit zu „${globeItems[c.item][2]}“`)
  }
  if (g.parentRegime === 'side' && result.total === 0 && !g.filing.info) out.push('Erläuterung zum Side-by-Side-Safe-Harbour: Das Schema 1.0 hat dafür kein eigenes Feld')
  return [...new Set(out), ...badText([g.filing.group, g.filing.info, g.filing.standard, ...g.units.map((u) => u.name)])]
}

/** All parts of the report without their numbers. */
export function girRecords(i: GirInput): Map<string, XmlNode> {
  const { globe: g, result } = i
  const year = yearOf(i.start)
  const top = parentOf(g.units)!
  const unitOf = (id: string) => g.units.find((u) => u.id === id)!
  const place = (u: GlobeUnit) => (u.kind === 'stateless' ? 'X5' : u.country)
  const tin = (u: GlobeUnit | null, tag = 'TIN') => (u ? el(tag, { issuedBy: u.country, unknown: 'false', TypeOfTIN: u.country === 'DE' && !/^\d{13}$/.test(u.tin) ? 'GIR3002' : 'GIR3001' }, u.tin) : el(tag, { unknown: 'true', TypeOfTIN: 'GIR3004' }, 'NOTIN'))
  const stateOf = (country: string) => g.states.find((s) => s.country === country)
  const charged = chargedParents(g)
  const isCharged = (u: GlobeUnit) => charged.includes(u)
  const units = g.units.filter((u) => u.kind !== 'excluded')
  const hasUtpr = (country: string) => year >= 2025 && (country === 'DE' || !!stateOf(country)?.utpr)
  const hasIir = (country: string) => country === 'DE' || !!stateOf(country)?.iir
  const hasNational = (country: string) => country === 'DE' || (stateOf(country)?.nationalRule ?? 'none') !== 'none'
  const rules = (country: string) => { const r = [hasIir(country) && 'GIR202', hasUtpr(country) && 'GIR203', hasNational(country) && 'GIR204'].filter((x) => x !== false); return r.length ? r : ['GIR205'] }
  const countries = [...new Set(units.map((u) => u.country))]
  const central = ['GIR401', 'GIR402'].includes(g.filing.role)
  /** Who gets a part: Germany always, others only when the report is exchanged (handbook 3.5.4). */
  const receivers = (list: string[]) => (central ? [...new Set(['DE', ...list])].toSorted() : ['DE']).map((c) => text('RecJurCode', c))
  const topState = rules(top.country)[0] === 'GIR205' ? [] : [top.country]

  const status = (u: GlobeUnit) => {
    const lead = !u.holders.some((h) => { const p = unitOf(h.unit); return p?.kind === u.kind && p.part === u.part && !!u.part })
    const alone = !u.part || !units.some((x) => x !== u && x.kind === u.kind && x.part === u.part)
    const kind = u.kind === 'minority' ? (alone ? 'GIR309' : lead ? 'GIR307' : 'GIR308') : u.kind === 'venture' ? (lead ? 'GIR313' : 'GIR314') : u.kind === 'investment' ? 'GIR310' : 'GIR301'
    return [kind, forms[u.form as keyof typeof forms] ?? null].filter((x) => x !== null)
  }
  const id = (u: GlobeUnit) => el('ID', null, text('Name', u.name), text('ResCountryCode', place(u)), tin(u), ...rules(u.country).map((r) => text('Rules', r)), ...status(u).map((s) => text('GlobeStatus', s)))
  const isParent = (u: GlobeUnit) => ['company', 'minority'].includes(u.kind) && units.some((x) => x.holders.some((h) => h.unit === u.id))
  const upperParent = (u: GlobeUnit) => charged.filter((p) => p !== u).findLast((p) => shareIn(g.units, p.id, u.id) > 0.5)
  const qiir = (u: GlobeUnit) => {
    if (!isParent(u) || !hasIir(u.country)) return null
    const partial = shareIn(g.units, top.id, u.id) < 0.8 - 1e-9
    const above = isCharged(u) ? undefined : upperParent(u)
    return el('QIIR', null, text('POPE-IPE', partial ? 'GIR901' : 'GIR902'), above && el('Exception', null, el('ExceptionRule', null, text(partial ? 'Art2.1.5' : 'Art2.1.3', true)), tin(above)))
  }
  const holder = (u: GlobeUnit | undefined) => (u === top ? 'GIR801' : u?.kind === 'venture' ? (u.holders.some((h) => unitOf(h.unit)?.kind === 'venture') ? 'GIR804' : 'GIR803') : u?.kind === 'excluded' ? 'GIR805' : 'GIR802')
  const ownership = (u: GlobeUnit) => {
    const rest = 100 - sum(u.holders.map((h) => h.share))
    return [...u.holders.map((h) => el('Ownership', null, text('OwnershipType', holder(unitOf(h.unit))), tin(unitOf(h.unit)), share('OwnershipPercentage', h.share / 100))),
      rest > 0.001 && el('Ownership', null, text('OwnershipType', 'GIR806'), tin(null), share('OwnershipPercentage', rest / 100))]
  }
  const qutpr = (u: GlobeUnit) => {
    if (year < 2025 || isCharged(top) || u.kind === 'investment') return null
    if (g.minor) return el('QUTPR', null, text('Art9.3', true))
    const covered = Math.min(1, sum(charged.map((p) => result.charges.find((c) => c.parent === p && c.unit === u)?.share ?? 0)))
    return el('QUTPR', null, text('Art9.3', false), share('AggOwnership', covered), text('UPEOwnership', covered > 0 && covered >= shareIn(g.units, top.id, u.id) - 1e-9))
  }

  const out = new Map<string, XmlNode>()
  const filer = unitOf(g.filing.unit)
  out.set('filing', el('FilingInfo', null,
    el('FilingCE', null, text('ResCountryCode', 'DE'), text('Name', filer.name), tin(filer), text('Role', g.filing.role)),
    el('AccountingInfo', null, text('CFSofUPE', g.filing.basis), text('FAS', g.filing.standard), text('Currency', 'EUR')),
    el('Period', null, text('Start', i.start), text('End', i.end)), text('NameMNE', g.filing.group), g.filing.info && text('AdditionalInfo', g.filing.info)))
  out.set('general', el('GeneralSection', null, ...receivers(countries.filter((c) => rules(c)[0] !== 'GIR205')),
    el('CorporateStructure', null, el('UPE', null, el('OtherUPE', null, id(top))), ...units.filter((u) => u !== top).map((u) => el('CE', null, id(u), ...ownership(u), qiir(u), qutpr(u))),
      ...g.units.filter((u) => u.kind === 'excluded').map((u) => el('ExcludedEntity', null, text('Name', u.name), text('Type', excluded[u.form as keyof typeof excluded] ?? 'GIR1007'), text('Change', false))), text('UnreportChangeCorpStr', false))))

  const groupTypes = { company: 1, minority: 2, investment: 4, venture: 5, stateless: 6, excluded: 1 } as const
  const lead = (b: BlockResult) => b.units.map((r) => r.unit).find((u) => u === top) ?? b.units.map((r) => r.unit).toSorted((a, z) => shareIn(g.units, z.id, a.id) - shareIn(g.units, a.id, z.id))[0]!
  const kind = (b: BlockResult) => (b.kind === 'minority' && b.units.length === 1 ? 3 : groupTypes[b.kind])
  const subgroup = (tag: string, b: BlockResult, base = 1100) => el(tag, null, tin(lead(b)), text('TypeofSubGroup', `GIR${base === 1600 && b.relief === 'report' ? (b.kind === 'venture' ? 1608 : 1607) : base + kind(b)}`))
  const placeOf = (b: BlockResult) => (b.kind === 'stateless' ? 'X5' : b.country)
  /** States that may tax what is missing in this block: its own, those of the parents, and all with the secondary rule if no parent is charged. */
  const rights = (b: BlockResult) => {
    const own = hasNational(b.country) ? [b.country] : []
    if (b.relief === 'national') return own
    const parents = charged.filter((p) => b.units.some((r) => shareIn(g.units, p.id, r.unit.id) > 0)).map((p) => p.country)
    return [...new Set([...own, ...parents, ...(isCharged(top) ? [] : countries.filter(hasUtpr))])].toSorted()
  }
  const harbourOf = (country: string) => i.report.find((r) => r.state.country === country)
  const harbourCode = (b: BlockResult) => (b.relief === 'national' ? 'GIR1202' : b.relief === 'small' ? 'GIR1201' : b.relief === 'report' ? { small: 'GIR1203', rate: 'GIR1204', routine: 'GIR1205' }[harbourOf(b.country)?.harbour.test ?? 'small'] : null)
  const nationalOf = (b: BlockResult) => (b.country === 'DE' ? b.topUp : (stateOf(b.country)?.national ?? 0))
  const receiversRules = countries.filter((c) => hasIir(c) || hasUtpr(c))
  for (const b of result.blocks) {
    const list = rights(b)
    const code = harbourCode(b)
    const none = b.allowance === 0
    out.set(`summary:${b.key}`, el('Summary', null, ...receivers(receiversRules), el('Jurisdiction', null, text('JurisdictionName', placeOf(b)), subgroup('Subgroup', b)), ...list.map((c) => el('JurWithTaxingRights', null, text('JurisdictionName', c))),
      list.length > 0 && [code && text('SafeHarbour', code), b.rate !== null && b.relief !== 'report' && b.relief !== 'small' && text('ETRRange', rateStep(b.rate)),
        el('SBIE', null, text('NotApplicable', none), text('NoTut', !none && b.topUpRate > 0 && b.excess === 0 && b.topUp === 0)), hasNational(b.country) && text('QDMTTut', amountStep(1401, nationalOf(b))), b.relief !== 'national' && text('GLoBETut', amountStep(1501, b.country === 'DE' ? 0 : b.topUp))]))
  }

  for (const country of [...new Set(result.blocks.map(placeOf))]) {
    const blocks = result.blocks.filter((b) => placeOf(b) === country)
    const list = [...new Set(blocks.flatMap(rights))].toSorted()
    const low = blocks.filter((b) => b.country !== 'DE' && b.topUp > 0)
    out.set(`state:${country}`, el('JurisdictionSection', null, ...receivers([...list, ...topState]), text('Jurisdiction', country),
      ...list.map((c) => el('JurWithTaxingRights', null, text('JurisdictionName', c), ...blocks.filter((b) => rights(b).includes(c)).map((b) => subgroup('Subgroup', b)))),
      el('GLoBETax', null, ...blocks.map((b) => etr(i, b, stateOf(b.country), subgroup('SubGroup', b, 1600), tin, unitOf, nationalOf(b), harbourOf(b.country), b.country === top.country)), g.minor && country === 'DE' && initial(i)),
      low.length > 0 && el('LowTaxJurisdiction', null, euro('TopUpTaxAmount', sum(low.map((b) => b.topUp))),
        ...low.flatMap((b) => b.units.filter((r) => r.topUp > 0).map((r) => el('LTCE', null, tin(r.unit), el('IIR', null, euro('NetGlobeIncome', r.income), euro('TopUpTax', r.topUp), ...charged.flatMap((p) => {
          const all = inclusion(g.units, p.id, r.unit, shareIn(g.units, p.id, r.unit.id))
          if (!all) return []
          const paid = result.charges.find((c) => c.parent === p && c.unit === r.unit)?.amount ?? 0
          return [el('ParentEntity', null, tin(p), text('ResCountryCode', p.country), euro('OtherOwnershipAllocation', Math.round(r.income * (1 - all))), share('InclusionRatio', all), euro('TopUpTaxShare', Math.round(r.topUp * all)), euro('IIROffSet', Math.round(r.topUp * all) - paid), euro('TopUpTax', paid))]
        }))))),
        low.some((b) => result.restBy[b.key]) && el('UTPR', null, el('UTPRCalculation', null, euro('TotalUTPRTopUpTax', sum(low.map((b) => result.restBy[b.key] ?? 0))), euro('Article2.5.1TopUpTax', sum(low.map((b) => result.restBy[b.key] ?? 0))))))))
  }
  if (result.rest > 0) {
    const list = countries.filter(hasUtpr)
    const there = units.filter((u) => list.includes(u.country) && !['investment', 'venture'].includes(u.kind))
    const [people, things] = [sum(there.map((u) => u.employees)), sum(there.map((u) => u.assets))]
    out.set('utpr', el('UTPRAttribution', null, ...receivers([...list, ...topState]), ...list.map((c) => {
      const own = there.filter((u) => u.country === c)
      const [e, a] = [sum(own.map((u) => u.employees)), sum(own.map((u) => u.assets))]
      const part = (people ? e / people : 0) * 0.5 + (things ? a / things : 0) * 0.5
      const tax = Math.round(result.rest * part)
      return el('Attribution', null, text('ResCountryCode', c), text('UTPRTopUpTaxCarryForward', 0), text('Employees', Math.round(e)), euro('TangibleAssetValue', a), share('UTPRPercentage', part), euro('UTPRTopUpTaxAttributed', tax), euro('AddCashTaxExpense', tax), text('UTPRTopUpTaxCarriedForward', 0))
    })))
  }
  return out
}

/** § 83 MinStG, handbook 3.7.11: a group only in Germany names Germany twice. */
function initial(i: GirInput): XmlNode {
  const by = Map.groupBy(i.globe.units.filter((u) => u.kind !== 'excluded'), (u) => u.country)
  const rows = [...by].map(([country, list]) => ({ country, assets: sum(list.map((u) => u.assets)) })).toSorted((a, b) => b.assets - a.assets)
  const others = rows.length > 1 ? rows.slice(1) : rows
  return el('InitialIntActivity', null, text('StartDate', i.since > '2024-12-31' ? i.since : '2024-12-31'), el('ReferenceJurisdiction', null, text('ResCountryCode', rows[0]!.country), euro('TangibleAssetValue', rows[0]!.assets)),
    ...others.map((r) => el('OtherJurisdiction', null, text('ResCountryCode', r.country), euro('TangibleAssetValue', r.assets))), text('RFYNumberOfJurisdictions', rows.length), euro('RFYSumTangibleAssetValue', sum(rows.slice(1).map((r) => r.assets))))
}

type Tin = (u: GlobeUnit | null, tag?: string) => XmlNode
const adjust = (tag: string, amount: Cents, code: string) => el(tag, null, euro('Amount', amount), text('AdjustmentItem', code))
/** One entry for each kind of correction, plus and minus apart (data set 3.2.4.a.1). */
function entries(corrections: Correction[], groups: string[]): [code: string, amounts: Cents[]][] {
  const by = Map.groupBy(corrections.filter((c) => groups.includes(globeItems[c.item][0]) && /^GIR/.test(globeItems[c.item][1])), (c) => globeItems[c.item][1])
  return [...by].map(([code, list]) => [code, [sum(list.filter((c) => c.amount > 0).map((c) => c.amount)), sum(list.filter((c) => c.amount < 0).map((c) => c.amount))].filter((a) => a !== 0)] as [string, Cents[]]).filter(([, a]) => a.length)
}
const both = (tag: string, rows: [string, Cents[]][]) => rows.map(([code, amounts]) => el(tag, null, ...amounts.map((a) => euro('Amount', a)), text('AdjustmentItem', code)))

function etr(i: GirInput, b: BlockResult, s: GlobeState | undefined, sub: XmlNode, tin: Tin, unitOf: (id: string) => GlobeUnit, national: Cents, report: GirInput['report'][number] | undefined, home: boolean): XmlNode {
  const own = b.kind === 'company' ? s : undefined
  const year = yearOf(i.start)
  const exception = b.relief === 'report' && report
    ? el('ETRException', null, el('TransitionalCbCRSafeHarbour', null, report.harbour.test === 'small' && euro('Revenue', report.state.revenue), euro('Profit', report.state.profit), report.harbour.test === 'rate' && euro('IncomeTax', report.state.tax)))
    : b.relief === 'small' && b.average ? small(i, b, own!)
      : home && i.globe.parentRegime === 'parent' && year === 2025 ? el('ETRException', null, el('UTPRSafeHarbour', null, share('CITRate', i.globe.parentRate / 100))) : null
  // Under the routine profit test only the allowance is reported, the other fields are zero (handbook 3.7.7).
  const routine = b.relief === 'report' && report?.harbour.test === 'routine'
  const computed = b.relief !== 'report' && b.relief !== 'small'
  const election = b.kind === 'company' && own ? [b.income <= 0 && b.carryNew > 0 && text('Art4.1.5', true), own.noAllowance && text('Art5.3.1', true), own.lossClaim !== null && el('Art4.5', null, text('Status', true))] : []
  return el('ETR', null, sub, el('ETRStatus', null, exception, computed ? el('ETRComputation', null, ...b.units.map((r) => unitPart(r.unit, tin, unitOf, own?.lossClaim != null)), overall(b, own, i, national, s)) : routine && el('ETRComputation', null, overallRoutine(report, year))),
    el('Election', null, ...election, text('SimplifiedReporting', false)))
}

function small(i: GirInput, b: BlockResult, s: GlobeState): XmlNode {
  const back = (n: number) => `${yearOf(i.end) - n}${i.end.slice(4)}`
  const rows = [{ end: i.end as string, revenue: b.revenue, income: b.income, result: sum(b.units.map((r) => r.unit.income)) }, ...s.before.flatMap((x, n) => (x ? [{ end: back(n + 1), ...x }] : []))]
  const figures = (r: { revenue: Cents; income: Cents; result: Cents }) => [euro('GlobeRevenue', r.revenue), euro('NetGlobeIncome', r.income), euro('FANIL', r.result)]
  const mean = (key: 'revenue' | 'income' | 'result') => Math.round(sum(rows.map((r) => r[key])) / rows.length)
  return el('ETRException', null, el('Deminimis-SimplifiedNMCECalc', null, text('Basis', 'GIR2901'), ...rows.map((r) => el('FinancialData', null, text('Year', r.end), ...figures(r))), el('Average', null, ...figures({ revenue: mean('revenue'), income: mean('income'), result: mean('result') }))))
}

function unitPart(u: GlobeUnit, tin: Tin, unitOf: (id: string) => GlobeUnit, lossElection: boolean): XmlNode {
  const f = unitFigures(u, lossElection)
  const base = itemSum(u.corrections, 'base')
  const moved = itemSum(u.corrections, 'moved')
  const before = lossElection ? 0 : u.deferred + sum(u.corrections.filter((c) => c.item === 'carrying').map((c) => c.amount))
  const lower = sum(u.corrections.filter((c) => c.item === 'lossRaised').map((c) => c.amount))
  const sides = (amount: Cents) => [euro('Additions', Math.max(0, amount)), euro('Reductions', Math.max(0, -amount))]
  const rows = u.corrections.filter((c) => globeItems[c.item][0] === 'base')
  const cross = rows.filter((c) => c.item === 'abroad')
  const main = rows.filter((c) => c.item !== 'abroad')
  const other = (c: Correction, tag: string, basis: string) => { const o = c.other ? unitOf(c.other) : null; return el(tag, null, text('Basis', basis), tin(o, 'OtherTIN'), o && text('ResCountryCode', o.country), ...sides(c.amount)) }
  return el('CEComputation', null,
    el('AdjustedFANIL', null, euro('Total', u.income + base), euro('FANIL', u.income), rows.length > 0 && el('Adjustment', null, ...main.map((c) => other(c, 'MainEntityPEandFTE', globeItems[c.item][1])), ...cross.map((c) => other(c, 'CrossBorderAdjustments', 'GIR1801')))),
    el('NetGlobeIncome', null, euro('Total', f.income), u.taxExpense !== 0 && adjust('Adjustments', u.taxExpense, 'GIR2001'), ...both('Adjustments', entries(u.corrections, ['income']))),
    // 3.7.5: current and deferred taxes together.
    el('AdjustedIncomeTax', null, euro('Total', u.current + u.deferred + moved), euro('IncomeTax', u.current + u.deferred), ...u.corrections.filter((c) => globeItems[c.item][0] === 'moved').map((c) => other(c, 'CrossAllocation', globeItems[c.item][1]))),
    el('AdjustedCoveredTax', null, euro('Total', f.taxes), ...both('Adjustments', entries(u.corrections, ['current'])),
      el('DeferTaxAdjustAmt', null, euro('Total', f.deferred), euro('DeferTaxExpense', before), ...(lossElection ? [] : both('Adjustment', entries(u.corrections, ['before', 'after']))),
        // 3.7.9: the recast needs a correction of zero around it.
        !lossElection && (f.recast !== 0 || lower !== 0) && el('Adjustment', null, text('Amount', 0), text('AdjustmentItem', 'GIR2516'), el('Recast', null, f.recast !== 0 && euro('Higher', -f.recast), lower !== 0 && euro('Lower', lower))))),
    tin(u))
}

const zero = (...tags: string[]) => tags.map((t) => text(t, 0))
const noCarry = () => el('ExcessNegTaxExpense', null, ...zero('PriorYearBalance', 'GeneratedInRFY', 'UtilizedInRFY', 'Remaining'))
const allowanceOf = (allowance: Cents, payroll: Cents, assets: Cents, year: number) => {
  const at = (list: Record<string, number>) => (list[year] ?? 5) / 100
  return el('SubstanceExclusion', null, euro('Total', allowance), euro('PayrollCost', payroll), share('PayrollMarkUp', at(data.minimumTax.payroll)), euro('TangibleAssetValue', assets), share('TangibleAssetMarkup', at(data.minimumTax.assets)))
}
const overallRoutine = (r: GirInput['report'][number], year: number) => el('OverallComputation', null, ...zero('FANIL', 'AdjustedFANIL'), el('NetGlobeIncome', null, text('Total', 0)), ...zero('IncomeTaxExpense', 'ETRRate', 'TopUpTaxPercentage'), allowanceOf(r.harbour.allowance, r.state.payroll, r.state.assets, year), ...zero('ExcessProfits', 'TopUpTax'), noCarry())

function overall(b: BlockResult, own: GlobeState | undefined, i: GirInput, national: Cents, state: GlobeState | undefined): XmlNode {
  const units = b.units.map((r) => r.unit)
  const all = units.flatMap((u) => u.corrections)
  const figures = units.map((u) => unitFigures(u, own?.lossClaim != null))
  const current = sum(units.map((u) => u.current)) + itemSum(all, 'moved')
  const deferred = sum(figures.map((f) => f.deferred))
  const booked = sum(units.map((u) => u.deferred))
  const carrying = sum(all.filter((c) => c.item === 'carrying').map((c) => c.amount))
  const lower = sum(all.filter((c) => c.item === 'lossRaised').map((c) => c.amount))
  const recast = sum(figures.map((f) => f.recast))
  const used = b.lossClaim === null || !own ? 0 : own.lossClaim! - b.lossClaim
  // Codes of the state follow those of the unit: GIR2401 is GIR2701, from GIR2402 on it is 301 more.
  const final = entries(all, ['current']).map(([code, a]) => adjust('Adjustments', sum(a), `GIR${Number(code.slice(3)) + (code === 'GIR2401' ? 300 : 301)}`))
  const shifts = entries(all, ['before', 'after'])
  const shifted = sum(shifts.map(([, a]) => sum(a)))
  const none = () => el('RecaptureDeferred', null, ...zero('DTLRFYMinus5', 'RecapDTLRFYMinus5', 'DTLRFY'), el('AggregateDTL', null, ...['ReportingFiscalYear', 'PriorFiscalYear'].map((t) => el(t, null, ...zero('AmountPreTransition', 'AmountOutBalance', 'AmountUnjustified')))))
  const values = (income: Cents, taxes: Cents, allowance: Cents) => {
    const rate = effectiveRate(income, Math.max(0, taxes))
    const top = income > 0 ? Math.max(0, Math.round((minimumRate / 100 - rate) * 1e4) / 1e4) : 0
    const excess = Math.max(0, income - allowance)
    return { amount: Math.round(top * excess), nodes: [euro('NetGlobeIncome', income), euro('AdjustedCoveredTax', taxes), share('ETRRate', rate), euro('ExcessProfits', excess), share('TopUpTaxPercentage', top), euro('TopUpTax', Math.round(top * excess))] }
  }
  const again = (own?.recalculations ?? []).map((r) => {
    const [old, now] = [values(r.income, r.taxes, r.allowance), values(r.income + r.incomeChange, r.taxes + r.taxChange, r.allowance)]
    return el('NONArt4.1.5', null, text('Articles', laws[r.law]), text('Year', `${r.year}${i.end.slice(4)}`), el('Previous', null, ...old.nodes), el('Recalculated', null, ...now.nodes), euro('AdditionalTopUpTax', Math.max(0, now.amount - old.amount)))
  })
  const expected = Math.round((b.income * minimumRate) / 100)
  const nationalRule = b.country === 'DE' || (state?.nationalRule ?? 'none') !== 'none'
  return el('OverallComputation', null,
    euro('FANIL', sum(units.map((u) => u.income))), euro('AdjustedFANIL', sum(units.map((u) => u.income)) + itemSum(all, 'base')),
    el('NetGlobeIncome', null, euro('Total', b.income), ...[['GIR2001', [sum(units.map((u) => u.taxExpense))]] as [string, Cents[]], ...entries(all, ['income'])].filter(([, a]) => sum(a) !== 0).map(([code, a]) => adjust('Adjustments', sum(a), code))),
    euro('IncomeTaxExpense', sum(units.map((u) => u.taxExpense))), share('ETRRate', b.rate ?? 0), share('TopUpTaxPercentage', b.topUpRate),
    el('AdjustedCoveredTax', null, euro('Total', b.taxes), euro('AggregrateCurrentTax', current), ...final, used > 0 && adjust('Adjustments', used, 'GIR2702'), deferred !== 0 && adjust('Adjustments', deferred, 'GIR2717'), b.carryNew !== 0 && adjust('Adjustments', b.carryNew, 'GIR2719'), b.carryUsed !== 0 && adjust('Adjustments', -b.carryUsed, 'GIR2720'),
      (booked !== 0 || carrying !== 0 || shifted !== 0) && own?.lossClaim == null && el('DeferTaxAdjustAmt', null, euro('Total', deferred), euro('DefTaxAmt', booked), text('DiffCarryValue', 0), euro('GLoBEValue', carrying), euro('BefRecastAdjust', booked + carrying), euro('TotalAdjust', shifted), euro('PreRecast', booked + carrying + shifted),
        (recast !== 0 || lower !== 0) && el('Recast', null, recast !== 0 && euro('Higher', -recast), lower !== 0 && euro('Lower', lower)), ...shifts.map(([code, a]) => el('Adjustments', null, euro('Amount', sum(a)), text('AdjustmentItem', code), none())))),
    !own?.noAllowance && b.income > 0 && b.allowance > 0 && allowanceOf(b.allowance, b.payroll, b.assets, yearOf(i.start)),
    euro('ExcessProfits', b.excess), (again.length > 0 || b.additional > 0) && el('AdditionalTopUpTax', null, ...again, b.additional > 0 && el('Art4.1.5', null, euro('AdjustedCoveredTax', b.taxes), euro('GlobeLoss', b.income), euro('ExpectedAdjustedCoveredTax', expected), euro('AdditionalTopUpTax', b.additional))),
    nationalRule && el('QDMTT', null, text('FAS', state?.standard || i.globe.filing.standard), euro('Amount', national), text('SBIEAvailable', true), text('DeMinAvailable', true), text('Currency', 'EUR')),
    euro('TopUpTax', b.country === 'DE' ? 0 : b.topUp),
    el('ExcessNegTaxExpense', null, euro('PriorYearBalance', own?.carried ?? 0), euro('GeneratedInRFY', b.carryNew), euro('UtilizedInRFY', b.carryUsed), euro('Remaining', b.carry)))
}

/** The next file for the portal. New parts and corrections may not share a file, so a change can take two; a changed head deletes everything first (handbook 2.4, 2.5). `more` tells that another file has to follow. */
export function girFile(i: GirInput, before: GirSent | null, now: string, uuid: () => string): { xml: string; sent: GirSent; more: boolean; kind: 'first' | 'change' | 'delete' } | null {
  const records = girRecords(i)
  const year = yearOf(i.end)
  const old = before && Object.keys(before).length ? before : null
  const same = (a: XmlNode, b: XmlNode) => JSON.stringify(a) === JSON.stringify(b)
  const newRef = () => `DE${year}-${uuid()}`
  const spec = (body: XmlNode, indic: 'OECD0' | 'OECD1' | 'OECD2' | 'OECD3', ref: string, last?: string) => ({ ...body, children: [...body.children, el('DocSpec', null, text('stf:DocTypeIndic', indic), text('stf:DocRefId', ref), last && text('stf:CorrDocRefId', last))] })
  const write = (indic: 'GIR101' | 'GIR102', parts: XmlNode[]) => xml(el('GLOBE_OECD', { xmlns: 'urn:oecd:ties:globe:v2', 'xmlns:stf': 'urn:oecd:ties:globestf:v5', version: '1.0' },
    el('MessageSpec', null, text('SendingEntityIN', i.globe.units.find((u) => u.id === i.globe.filing.unit)!.tin), text('TransmittingCountry', 'DE'), text('ReceivingCountry', 'DE'), text('MessageType', 'GIR'), text('Contact', i.contact), text('MessageRefId', `DE${year}DE-${uuid()}`), text('MessageTypeIndic', indic), text('ReportingPeriod', i.end), text('Timestamp', now)),
    el('GLOBEBody', null, ...parts)))
  const all = (list: Iterable<[string, XmlNode]>) => Object.fromEntries([...list].map(([key, body]) => [key, { ref: newRef(), body }]))
  if (!old) {
    const sent = all(records)
    return { xml: write('GIR101', Object.values(sent).map((r) => spec(r.body, 'OECD1', r.ref))), sent, more: false, kind: 'first' }
  }
  if (!same(old.filing!.body, records.get('filing')!)) return { xml: write('GIR102', Object.values(old).map((r) => spec(r.body, 'OECD3', newRef(), r.ref))), sent: {}, more: true, kind: 'delete' }
  const head = spec(old.filing!.body, 'OECD0', old.filing!.ref)
  const changed = [...records].filter(([key, body]) => old[key] && !same(old[key].body, body))
  const gone = Object.keys(old).filter((key) => !records.has(key))
  const added = [...records].filter(([key]) => !old[key])
  if (changed.length || gone.length) {
    const sent = { ...old }
    const parts = changed.map(([key, body]) => { const ref = newRef(); sent[key] = { ref, body }; return spec(body, 'OECD2', ref, old[key]!.ref) })
    for (const key of gone) { parts.push(spec(old[key]!.body, 'OECD3', newRef(), old[key]!.ref)); delete sent[key] }
    return { xml: write('GIR102', [head, ...parts]), sent, more: added.length > 0, kind: 'change' }
  }
  if (!added.length) return null
  const more = all(added)
  return { xml: write('GIR102', [head, ...Object.values(more).map((r) => spec(r.body, 'OECD1', r.ref))]), sent: { ...old, ...more }, more: false, kind: 'change' }
}
