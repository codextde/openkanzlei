import { formatDate } from '../../../core/dates.ts'
import { type Cents, formatEuro as euro } from '../../../core/money.ts'
import { insurerName } from '../../../core/payroll/params.ts'
import { type Slip, sumLines } from '../../../core/payroll/slip.ts'
import { inBranch, type SvBranch } from '../../../core/payroll/sv.ts'
import type { XmlFields } from '../../../core/payroll/xmlSchema.ts'
import type { Fields, Part, SheetInput } from './requestParts.ts'
import { monthsOf, monthTables, yes } from './requestParts.ts'

/** One value of a month: its label, its element in the record DXEB, and where it comes from. */
interface PayValue {
  label: string
  name: string | null
  text: (month: string) => string
  /** What the record says instead of the text. */
  raw: (month: string) => string | null
}
/** What the two uses of the procedure ask for (Grundsätze rvBEA; BEEG annex 4.0.0, ZUZA 1.0.0). */
const asked = {
  BEEG: new Set('Eb_Bbegtag Eb_Bendtag Bygr Kennzmidi Stkl Fkt Kinfrb Kzkist Svtg Ebv_Brutto Ebv_Stbrlf Ebv_Stbrso Pst37b Pst40_1 Pst40_2 Pst40a Pst40b Pst_Sonst'.split(' ')),
  ZUZA: new Set('Eb_Bbegtag Svtg Ebv_Svbrlf Lstlf Solilf Kistlf Kvlf Rvlf Avlf Pvlf Anbfkv Agzbv Anbfpv'.split(' ')),
}
const plain = (cents: Cents) => (cents / 100).toFixed(2)

/** Figures of the pay slip in the order of the data set, regular and one-time apart. */
function valuesOf(i: SheetInput, months: string[]): PayValue[] {
  const slips = new Map(months.map((m) => [m, i.person.known.get(m)!.slip] as const))
  // What the contributions would be without the one-time pay; the rest belongs to it.
  const steady = new Map(months.map((m) => [m, slips.get(m)!.sv.once.total ? i.person.slip(m, 0, { lines: (l) => l.sv !== 'einmal' }) : slips.get(m)!] as const))
  const share = (s: Slip, branches: SvBranch[]): Cents => s.sv.lines.reduce((n, l) => (branches.includes(l.branch) ? n + l.arbeitnehmer : n), 0)
  const row = (label: string, name: string | null, text: (s: Slip, m: string) => string, raw = text as (s: Slip, m: string) => string | null): PayValue => ({ label, name, text: (m) => text(slips.get(m)!, m), raw: (m) => raw(slips.get(m)!, m) })
  const money = (label: string, name: string | null, pick: (s: Slip, m: string) => Cents) => row(label, name, (s, m) => euro(pick(s, m)), (s, m) => plain(pick(s, m)))
  const flag = (label: string, name: string, pick: (s: Slip, m: string) => boolean) => row(label, name, (s, m) => yes(pick(s, m)), (s, m) => (pick(s, m) ? 'J' : 'N'))
  const free = (m: string) => i.person.record(m).contributionGroup[0] === '9'
  /** Members by choice have elements of their own for health and care. */
  const parts = (label: string, branches: SvBranch[], regular: string, once: string, voluntary: string | null = null): PayValue[] => [
    { ...money(`${label} laufend, Anteil Mitarbeiter`, regular, (_, m) => share(steady.get(m)!, branches)), ...(voluntary ? { raw: (m) => (free(m) ? null : plain(share(steady.get(m)!, branches))) } : {}) },
    money(`${label} einmalig, Anteil Mitarbeiter`, once, (s, m) => share(s, branches) - share(steady.get(m)!, branches)),
    ...(voluntary ? [{ label: '', name: voluntary, text: () => '', raw: (m: string) => (free(m) ? plain(share(slips.get(m)!, branches)) : null) }] : []),
  ]
  const apart = [...slips.values()].some((s) => s.sv.once.alv !== undefined)
  const without = (s: Slip, key: 'kv' | 'rvAlv') => s.sv.counted[key] - (s.sv.marchRule ? 0 : s.sv.once[key])
  const flat = (s: Slip, rates: number[]) => sumLines(s.lines, (l) => rates.some((r) => l.tax === `pauschal${r}`))
  const own = (m: string) => i.person.record(m).taxMode === 'elstam'
  return [
    row('Beginn', null, (s) => formatDate(s.days.from)), row('', 'Eb_Bbegtag', () => '', (_, m) => i.person.record(m).start), row('', 'Eb_Bendtag', () => '', (_, m) => i.person.record(m).end),
    row('Personengruppe', 'Persgr', (_, m) => i.person.record(m).personGroup), row('Beitragsgruppe', 'Bygr', (_, m) => i.person.record(m).contributionGroup), flag('Zuschlag für Kinderlose', 'Ebv_Kipv', (s) => s.sv.childless), row('Übergangsbereich', 'Kennzmidi', (s) => yes(s.sv.midijob), (s) => (s.sv.midijob ? 'J' : 'N')),
    row('Einzugsstelle', 'Nbbnrkk', (s) => (s.sv.insurer ? insurerName(s.sv.insurer) : ''), (s) => s.sv.insurer), row('Steuerklasse', 'Stkl', (s) => String(s.person.taxClass ?? '')), row('Faktor', 'Fkt', (s) => (s.person.factor ? String(s.person.factor).replace('.', ',') : ''), (s) => (s.person.factor ? s.person.factor.toFixed(3) : null)),
    row('Kinderfreibeträge', 'Kinfrb', (s) => String(s.person.childAllowance).replace('.', ','), (s) => s.person.childAllowance.toFixed(1)), flag('Kirchensteuerabzug', 'Kzkist', (s) => Boolean(s.person.church)),
    money('Freibetrag im Monat', 'Stfbmo', (_, m) => i.person.record(m).allowance - i.person.record(m).addition), row('Steuertage', 'Sttg', (s) => String(s.days.tax)), row('SV-Tage', 'Svtg', (s) => String(s.days.sv)),
    money('Gesamtbrutto', 'Ebv_Brutto', (s) => s.gross), money('Steuerbrutto laufend', 'Ebv_Stbrlf', (s) => s.taxable.regular), money('Steuerbrutto einmalig', 'Ebv_Stbrso', (s) => s.taxable.once), money('SV-Brutto laufend', 'Ebv_Svbrlf', (s) => s.sv.regular), money('SV-Brutto einmalig', 'Ebv_Svbre', (s) => s.sv.once.total),
    money('Pauschal versteuert nach § 37b EStG', 'Pst37b', (s) => flat(s, [30])), money('Pauschal versteuert nach § 40 Abs. 2 EStG', 'Pst40_2', (s, m) => (own(m) ? flat(s, [15, 25]) : 0)), money('Pauschal versteuert nach § 40a Abs. 2 EStG', 'Pst40a', (s) => flat(s, [2])), money('Pauschal versteuert nach § 40b EStG', 'Pst40b', (s, m) => (own(m) ? flat(s, [20]) : 0)), money('Sonst pauschal versteuert', 'Pst_Sonst', (s, m) => (own(m) ? 0 : flat(s, [5, 15, 20, 25]))),
    money('Lohnsteuer laufend', 'Lstlf', (s) => s.tax.regular.wage - s.tax.settled.wage), money('Lohnsteuer einmalig', 'Lstso', (s) => s.tax.once.wage), money('Solidaritätszuschlag laufend', 'Solilf', (s) => s.tax.regular.soli - s.tax.settled.soli), money('Solidaritätszuschlag einmalig', 'Soliso', (s) => s.tax.once.soli), money('Kirchensteuer laufend', 'Kistlf', (s) => s.tax.regular.church - s.tax.settled.church), money('Kirchensteuer einmalig', 'Kistso', (s) => s.tax.once.church),
    money('Beitragspflichtig KV laufend', 'Kv_Bruttolf', (s) => without(s, 'kv')), money('Beitragspflichtig KV einmalig', 'Kv_Bruttoe', (s) => s.sv.once.kv), money('Beitragspflichtig RV und AV laufend', 'Rv_Bruttolf', (s) => without(s, 'rvAlv')), money(`Beitragspflichtig ${apart ? 'RV' : 'RV und AV'} einmalig`, 'Rv_Bruttoe', (s) => s.sv.once.rvAlv), ...(apart ? [money('Beitragspflichtig AV einmalig', 'Av_Bruttoe', (s) => inBranch(s.sv.once, 'alv'))] : []),
    ...parts('Krankenversicherung', ['kv', 'kvZusatz'], 'Kvlf', 'Kve', 'Anbfkv'), ...parts('Rentenversicherung', ['rv'], 'Rvlf', 'Rve'), ...parts('Arbeitslosenversicherung', ['alv'], 'Avlf', 'Ave'), ...parts('Pflegeversicherung', ['pv'], 'Pvlf', 'Pve', 'Anbfpv'),
    money('Netto', 'Ebv_Netto', (s) => s.net), money('Zuschuss zur privaten Krankenversicherung', 'Agzfkv', (s) => s.subsidy.kv), money('Zuschuss zur privaten Pflegeversicherung', 'Agzfpv', (s) => s.subsidy.pv), money('Zuschuss zum Versorgungswerk', 'Agzbv', (s) => s.subsidy.fund), money('Auszahlung', 'Austrag', (s) => s.payout),
  ]
}

/** Pay data of single months for the Elterngeld (§ 108a SGB IV) or the pension insurance (§ 108 Abs. 2 SGB IV). */
function payData(i: SheetInput, use: keyof typeof asked): Part {
  const { months, gaps } = monthsOf(i)
  const all = valuesOf(i, months)
  // Rows that are empty in every month say nothing.
  const said = all.filter((v) => v.label && (use === 'BEEG' || (v.name && asked[use].has(v.name)))).filter((v) => months.some((m) => !['', euro(0)].includes(v.text(m))))
  const wanted = Array.from({ length: (Number(i.end.slice(0, 4)) - Number(i.start.slice(0, 4))) * 12 + Number(i.end.slice(5, 7)) - Number(i.start.slice(5, 7)) + 1 }, (_, n) => {
    const at = Number(i.start.slice(0, 4)) * 12 + Number(i.start.slice(5, 7)) - 1 + n
    return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, '0')}`
  })
  const values = all.filter((v) => v.name && asked[use].has(v.name))
  // 18: the month was settled with another program; 99: anything else, like a month before the job.
  const why = (m: string) => (m >= i.person.record(m).start.slice(0, 7) && m < (months[0] ?? '') ? '18' : '99')
  const xml: XmlFields = { DXEB: { Entgeltbescheinigungen: { Ebdaten_Kalendermonat: wanted.map((m) => ({ Eb_Jahr: m.slice(0, 4), Eb_Monat: m.slice(5), ...(months.includes(m) ? { Eb_Werte: Object.fromEntries(values.map((v) => [v.name!, v.raw(m)])) } : { Hinderungsgrund: why(m) }) })) } } }
  const fields: Fields = [['Kennung der Anforderung', i.answers.reference ? String(i.answers.reference) : null]]
  return { until: 'Zeitnah nach der Anforderung', fields, tables: monthTables(months, said.map((v) => [v.label, v.text])), gaps, xml }
}
export const parentalData = (i: SheetInput): Part => payData(i, 'BEEG')
export const copayData = (i: SheetInput): Part => payData(i, 'ZUZA')
