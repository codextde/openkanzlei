import { addMonths, formatDate, formatMonth, monthsBetween, today } from '../../../core/dates.ts'
import { type Cents, formatEuro as euro } from '../../../core/money.ts'
import { insurerName } from '../../../core/payroll/params.ts'
import { hindrances, usualValues, usualVersion, useNames } from '../../../core/payroll/payDataRequest.ts'
import type { Answers } from '../../../core/payroll/requestKinds.ts'
import { type Slip, sumLines } from '../../../core/payroll/slip.ts'
import { inBranch, type SvBranch } from '../../../core/payroll/sv.ts'
import { nil, type XmlFields, type XmlInput } from '../../../core/payroll/xmlSchema.ts'
import { lateFor, wantedOf } from './payDataAnswers.ts'
import type { Fields, Part, SheetInput } from './requestParts.ts'
import { monthTables, yes } from './requestParts.ts'
import { payrollSettings } from './settings.ts'

/** One value of a month: its label, its element in the record DXEB, and where it comes from. */
interface PayValue {
  label: string
  name: string | null
  text: (month: string) => string
  /** What the record says instead of the text. */
  raw: (month: string) => XmlInput
}
const eastern = ['BB', 'BE', 'MV', 'SN', 'ST', 'TH']
const plain = (cents: Cents) => (cents / 100).toFixed(2)

/** Figures of the pay slip in the order of the data set, regular and one-time apart. */
function valuesOf(i: SheetInput, months: string[], asked: Set<string>): PayValue[] {
  const slips = new Map(months.map((m) => [m, i.person.known.get(m)!.slip] as const))
  // What the contributions would be without the one-time pay; the rest belongs to it.
  const steady = new Map(months.map((m) => [m, slips.get(m)!.sv.once.total ? i.person.slip(m, 0, { lines: (l) => l.sv !== 'einmal' }) : slips.get(m)!] as const))
  const share = (s: Slip, branches: SvBranch[]): Cents => s.sv.lines.reduce((n, l) => (branches.includes(l.branch) ? n + l.arbeitnehmer : n), 0)
  const row = (label: string, name: string | null, text: (s: Slip, m: string) => string, raw = text as (s: Slip, m: string) => XmlInput): PayValue => ({ label, name, text: (m) => text(slips.get(m)!, m), raw: (m) => raw(slips.get(m)!, m) })
  const money = (label: string, name: string | null, pick: (s: Slip, m: string) => Cents) => row(label, name, (s, m) => euro(pick(s, m)), (s, m) => plain(pick(s, m)))
  const flag = (label: string, name: string, pick: (s: Slip, m: string) => boolean) => row(label, name, (s, m) => yes(pick(s, m)), (s, m) => (pick(s, m) ? 'J' : 'N'))
  const free = (m: string) => i.person.record(m).contributionGroup[0] === '9'
  /** Members by choice have elements of their own for health and care. */
  const parts = (label: string, branches: SvBranch[], regular: string, once: string, voluntary: string | null = null): PayValue[] => [
    { ...money(`${label} laufend, Anteil Mitarbeiter`, regular, (_, m) => share(steady.get(m)!, branches)), ...(voluntary ? { raw: (m) => plain(free(m) ? 0 : share(steady.get(m)!, branches)) } : {}) },
    money(`${label} einmalig, Anteil Mitarbeiter`, once, (s, m) => share(s, branches) - share(steady.get(m)!, branches)),
    ...(voluntary ? [{ label: '', name: voluntary, text: () => '', raw: (m: string) => plain(free(m) ? share(slips.get(m)!, branches) : 0) }] : []),
  ]
  const apart = [...slips.values()].some((s) => s.sv.once.alv !== undefined)
  const without = (s: Slip, key: 'kv' | 'rvAlv' | 'alv' | 'pv') => inBranch(s.sv.counted, key) - (s.sv.marchRule ? 0 : inBranch(s.sv.once, key))
  /** Shown in the sheet only when somebody asks for it. */
  const said = (name: string, label: string) => (asked.has(name) ? label : '')
  const flat = (s: Slip, rates: number[]) => sumLines(s.lines, (l) => rates.some((r) => l.tax === `pauschal${r}`))
  const own = (m: string) => i.person.record(m).taxMode === 'elstam'
  return [
    row('Beginn', null, (s) => formatDate(s.days.from)), row('', 'Eb_Bbegtag', () => '', (_, m) => i.person.record(m).start), row('', 'Eb_Bendtag', () => '', (_, m) => (i.person.record(m).end?.startsWith(m) ? i.person.record(m).end : nil)),
    row('Personengruppe', 'Persgr', (_, m) => i.person.record(m).personGroup), row('Beitragsgruppe', 'Bygr', (_, m) => i.person.record(m).contributionGroup), flag('Zuschlag für Kinderlose', 'Ebv_Kipv', (s) => s.sv.childless), row('Übergangsbereich', 'Kennzmidi', (s) => yes(s.sv.midijob), (s) => (s.sv.midijob ? 'J' : 'N')),
    row('Einzugsstelle', 'Nbbnrkk', (s) => (s.sv.insurer ? insurerName(s.sv.insurer) : ''), (s, m) => s.sv.insurer ?? i.person.record(m).insurer), row(said('Kennzrk', 'Rechtskreis'), 'Kennzrk', (_, m) => (eastern.includes(i.person.record(m).workState ?? i.client.state) ? 'O' : 'W')), row('Steuerklasse', 'Stkl', (s) => String(s.person.taxClass ?? ''), (s) => String(s.person.taxClass ?? 0)), row('Faktor', 'Fkt', (s) => (s.person.factor ? String(s.person.factor).replace('.', ',') : ''), (s) => (s.person.factor ?? 0).toFixed(3)),
    row('Kinderfreibeträge', 'Kinfrb', (s) => String(s.person.childAllowance).replace('.', ','), (s) => (s.sv.childless && asked.has('Ebv_Kipv') ? 0 : s.person.childAllowance).toFixed(1)), flag('Kirchensteuerabzug', 'Kzkist', (s) => Boolean(s.person.church)),
    money(said('Stfbja', 'Freibetrag im Jahr'), 'Stfbja', (_, m) => 12 * (i.person.record(m).allowance - i.person.record(m).addition)), money('Freibetrag im Monat', 'Stfbmo', (_, m) => i.person.record(m).allowance - i.person.record(m).addition), row('Steuertage', 'Sttg', (s) => String(s.days.tax)), row('SV-Tage', 'Svtg', (s) => String(s.days.sv)),
    money('Gesamtbrutto', 'Ebv_Brutto', (s) => s.gross), money('Steuerbrutto laufend', 'Ebv_Stbrlf', (s) => s.taxable.regular), money('Steuerbrutto einmalig', 'Ebv_Stbrso', (s) => s.taxable.once), money('SV-Brutto laufend', 'Ebv_Svbrlf', (s) => s.sv.regular), money('SV-Brutto einmalig', 'Ebv_Svbre', (s) => s.sv.once.total),
    money('Pauschal versteuert nach § 37b EStG', 'Pst37b', (s) => flat(s, [30])), money('', 'Pst40_1', () => 0), money('Pauschal versteuert nach § 40 Abs. 2 EStG', 'Pst40_2', (s, m) => (own(m) ? flat(s, [15, 25]) : 0)), money('Pauschal versteuert nach § 40a Abs. 2 EStG', 'Pst40a', (s) => flat(s, [2])), money('Pauschal versteuert nach § 40b EStG', 'Pst40b', (s, m) => (own(m) ? flat(s, [20]) : 0)), money('Sonst pauschal versteuert', 'Pst_Sonst', (s, m) => (own(m) ? 0 : flat(s, [5, 15, 20, 25]))),
    money('Lohnsteuer laufend', 'Lstlf', (s) => s.tax.regular.wage - s.tax.settled.wage), money('Lohnsteuer einmalig', 'Lstso', (s) => s.tax.once.wage), money('Solidaritätszuschlag laufend', 'Solilf', (s) => s.tax.regular.soli - s.tax.settled.soli), money('Solidaritätszuschlag einmalig', 'Soliso', (s) => s.tax.once.soli), money('Kirchensteuer laufend', 'Kistlf', (s) => s.tax.regular.church - s.tax.settled.church), money('Kirchensteuer einmalig', 'Kistso', (s) => s.tax.once.church),
    money('Beitragspflichtig KV laufend', 'Kv_Bruttolf', (s) => without(s, 'kv')), money('Beitragspflichtig KV einmalig', 'Kv_Bruttoe', (s) => s.sv.once.kv), money('Beitragspflichtig RV und AV laufend', 'Rv_Bruttolf', (s) => without(s, 'rvAlv')), money(`Beitragspflichtig ${apart ? 'RV' : 'RV und AV'} einmalig`, 'Rv_Bruttoe', (s) => s.sv.once.rvAlv), money(said('Av_Bruttolf', 'Beitragspflichtig AV laufend'), 'Av_Bruttolf', (s) => without(s, 'alv')), money(apart ? 'Beitragspflichtig AV einmalig' : said('Av_Bruttoe', 'Beitragspflichtig AV einmalig'), 'Av_Bruttoe', (s) => inBranch(s.sv.once, 'alv')),
    money(said('Pv_Bruttolf', 'Beitragspflichtig PV laufend'), 'Pv_Bruttolf', (s) => without(s, 'pv')), money(said('Pv_Bruttoe', 'Beitragspflichtig PV einmalig'), 'Pv_Bruttoe', (s) => s.sv.once.pv),
    ...parts('Krankenversicherung', ['kv', 'kvZusatz'], 'Kvlf', 'Kve', 'Anbfkv'), ...parts('Rentenversicherung', ['rv'], 'Rvlf', 'Rve'), ...parts('Arbeitslosenversicherung', ['alv'], 'Avlf', 'Ave'), ...parts('Pflegeversicherung', ['pv'], 'Pvlf', 'Pve', 'Anbfpv'),
    money('Netto', 'Ebv_Netto', (s) => s.net), money('Zuschuss zur privaten Krankenversicherung', 'Agzfkv', (s) => s.subsidy.kv), money('Zuschuss zur privaten Pflegeversicherung', 'Agzfpv', (s) => s.subsidy.pv), money('Zuschuss zum Versorgungswerk', 'Agzbv', (s) => s.subsidy.fund), money(said('Sonett', 'Sonstige Bezüge und Abzüge nach dem Netto'), 'Sonett', (s) => s.payout - s.net), money('Auszahlung', 'Austrag', (s) => s.payout),
    money(said('Meldbru', 'Meldebrutto'), 'Meldbru', (s) => s.sv.counted.rvAlv || s.sv.counted.kv),
  ]
}

/** Pay data of single months for somebody who asks through the pension insurance (§ 108 Abs. 2, § 108a SGB IV). A month has values or a reason why there are none. */
function payData(i: SheetInput, use: string): Part {
  const { person, answers: a } = i
  const reference = a.reference ? String(a.reference) : null
  const request = reference ? wantedOf(person.shared.db, i.client, reference, i.kind) : null
  const asked = new Set(request?.values ?? usualValues[use])
  const wanted = request?.months ?? Array.from({ length: monthsBetween(i.start, i.end) + 1 }, (_, n) => addMonths(`${i.start.slice(0, 7)}-01`, n).slice(0, 7))
  const given = new Map(((a.reasons ?? []) as Answers[]).map((r) => [String(r.month).slice(0, 7), String(r.reason)]))
  const begun = [...person.known.keys()].sort()[0] ?? payrollSettings(i.client).since
  const reasonOf = (m: string): string | null => {
    const e = person.record(m)
    if (given.has(m)) return given.get(m)!
    if (m < e.start.slice(0, 7) || (e.end && m > e.end.slice(0, 7))) return '11'
    const known = person.known.get(m)
    // Settled with another program.
    return known ? (known.slip.gross === 0 ? '15' : null) : m < begun ? '18' : null
  }
  const reasons = new Map(wanted.map((m) => [m, reasonOf(m)]))
  const open = wanted.filter((m) => !reasons.get(m))
  const months = open.filter((m) => person.known.has(m))
  const all = valuesOf(i, months, asked)
  // Rows that are empty in every month say nothing.
  const shown = all.filter((v) => v.label && ((use === 'BEEG' && !request) || (v.name ? asked.has(v.name) : asked.has('Eb_Bbegtag')))).filter((v) => months.some((m) => !['', euro(0)].includes(v.text(m))))
  const values = all.filter((v) => v.name && asked.has(v.name))
  const names = new Set(values.map((v) => v.name))
  const record = person.record(i.end.slice(0, 7))
  const refuse = a.refuse ? String(a.refuse) : null
  const late = request && lateFor(request, today())
  const xml: XmlFields = {
    Bezugs_Id: reference, Vsnr: request?.svNumber ?? record.svNumber, ...(request?.company ? { Bbnrvu: request.company } : {}), Anfgr: request?.use ?? use, Anfgr_Vers: request?.version ?? (a.version ? String(a.version) : usualVersion[use]),
    Entgeltbescheinigungen: refuse ? { Hinderungsgrund: refuse } : { Ebdaten_Kalendermonat: wanted.map((m) => ({ Eb_Jahr: m.slice(0, 4), Eb_Monat: m.slice(5), ...(reasons.get(m) ? { Hinderungsgrund: reasons.get(m) } : months.includes(m) ? { Eb_Werte: Object.fromEntries(values.map((v) => [v.name!, v.raw(m)])) } : {}) })) },
  }
  const none = refuse ? [] : [...reasons].filter(([, r]) => r)
  const fields: Fields = [
    ['Gebraucht für', useNames[request?.use ?? use] ?? request?.use], ['Kennung der Anforderung', reference], ['Antwort auf die ganze Anforderung', refuse && hindrances[refuse]],
    ['Ohne Werte', none.map(([m, r]) => `${formatMonth(m)}: ${hindrances[r!]}`).join('; ')],
  ]
  return {
    until: request ? `${request.use === 'BEEG' ? 'Mit der nächsten Abrechnung' : `Bis ${formatDate(request.due)}`}, elektronisch höchstens bis ${formatDate(request.until)}` : 'Einen Arbeitstag nach der Anforderung', fields, tables: refuse ? [] : monthTables(months, shown.map((v) => [v.label, v.text])), xml,
    gaps: [
      ...(late ? [late] : []),
      ...(refuse ? [] : [...open.filter((m) => !months.includes(m)).map((m) => `Abrechnung ${formatMonth(m)} oder ein Grund, warum es sie nicht gibt`), ...(months.length ? [...asked].filter((n) => !names.has(n)).map((n) => `Angabe „${n}“, das Programm kennt sie noch nicht`) : [])]),
    ],
  }
}
export const parentalData = (i: SheetInput): Part => payData(i, 'BEEG')
export const copayData = (i: SheetInput): Part => payData(i, 'ZUZA')
export const otherData = (i: SheetInput): Part => payData(i, 'LAKRV')
