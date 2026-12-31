import type { Cents } from '../money.ts'
import { exemptPay } from './abroad.ts'
import { type CertificatePension, certificatePensions, statementKey } from './pension.ts'
import type { Church } from './record.ts'
import type { SvBranch } from './sv.ts'
import { keptTax, type PayLine, type Slip, sumLines, type SvLineYear, type SvPart, svParts, taxOf, voluntaryLine } from './slip.ts'

/** A slip, and the one it replaces; sums count the difference. */
export interface Counted {
  slip: Slip
  before: Slip | null
}
const signed = function* (list: Counted[]): Generator<[Slip, 1 | -1]> {
  for (const { slip, before } of list) {
    yield [slip, 1]
    if (before) yield [before, -1]
  }
}

/** Groups of the Beitragsnachweis in the order of the form. */
export const statementGroups: Record<string, string> = {
  '1000': 'Krankenversicherung, allgemeiner Beitrag', '3000': 'Krankenversicherung, ermäßigter Beitrag', ZBP: 'Zusatzbeitrag, Pflichtversicherte', '6000': 'Krankenversicherung, Pauschale für geringfügig Beschäftigte',
  '0100': 'Rentenversicherung, voller Beitrag', '0300': 'Rentenversicherung, halber Beitrag', '0500': 'Rentenversicherung, Pauschale für geringfügig Beschäftigte',
  '0010': 'Arbeitsförderung, voller Beitrag', '0020': 'Arbeitsförderung, halber Beitrag', '0001': 'Pflegeversicherung',
  U1: 'Umlage U1 (Krankheit)', U2: 'Umlage U2 (Mutterschaft)', '0050': 'Insolvenzgeldumlage', St: 'Einheitliche Pauschsteuer', '9000': 'Freiwillige Krankenversicherung (Firmenzahler)', PVF: 'Pflegeversicherung, freiwillig Versicherte', ZBF: 'Zusatzbeitrag, freiwillig Versicherte',
}
/** Contributions per insurer and group. */
export function contributions(list: Counted[]): Map<string, Record<string, Cents>> {
  const result = new Map<string, Record<string, Cents>>()
  for (const [s, sign] of signed(list)) {
    // A month without pay still needs a statement, with zeros.
    if (!s.sv.lines.length && !s.pension?.reported && (!s.person.personGroup || s.person.contributionGroup === '0000')) continue
    const insurer = statementKey(s)
    for (const part of s.sv.parts ?? []) if (part.insurer) result.set(part.insurer, result.get(part.insurer) ?? {})
    result.set(insurer, result.get(insurer) ?? {})
    for (const l of s.sv.lines) {
      if (!l.gesamt) continue
      const groups = result.get(l.insurer ?? insurer) ?? {}
      groups[l.gruppe] = (groups[l.gruppe] ?? 0) + sign * l.gesamt
      result.set(l.insurer ?? insurer, groups)
    }
  }
  return result
}
/** One line of the Beitragsabrechnung (§ 9 BVV): what an employee adds to the statement of an insurer. */
export interface ContributionRow {
  insurer: string
  slip: Slip
  correction: boolean
  /** Beitragsgruppe the contributions were worked out with. */
  group: string
  days: number
  pay: Cents
  /** Behind it, for the bases and the shares: the lines, the contributable one-time pay, and what is special about the period. */
  lines: SvLineYear[]
  sign: 1 | -1
  regular: Cents
  once: SvPart['once']
  midijob: boolean
  lowPay: boolean
  /** Health with the additional rate, care, pension, unemployment, levies, flat tax. */
  branches: Cents[]
  employee: Cents
  employer: Cents
  total: Cents
}
const branchColumns: SvBranch[][] = [['kv', 'kvZusatz'], ['pv'], ['rv'], ['alv'], ['u1', 'u2', 'insolvenzgeld'], ['pauschsteuer']]
export function contributionRows(list: Counted[]): ContributionRow[] {
  // Recipients of a pension stand in it without contributions as well: below the limit, or when the insurer collects them.
  return [...signed(list)].filter(([s]) => s.sv.lines.length || (s.pension && s.sv.insurer)).flatMap(([s, sign]) => {
    const row = (insurer: string, lines: SvLineYear[], part: Pick<ContributionRow, 'group' | 'days' | 'pay' | 'regular' | 'once' | 'midijob' | 'lowPay'>): ContributionRow => {
      const sum = (pick: (l: SvLineYear) => Cents) => sign * lines.reduce((n, l) => n + pick(l), 0)
      return {
        insurer, slip: s, correction: sign < 0, lines, sign, ...part,
        branches: branchColumns.map((names) => sum((l) => (names.includes(l.branch) ? l.gesamt : 0))), employee: sum((l) => l.arbeitnehmer), employer: sum((l) => l.arbeitgeber), total: sum((l) => l.gesamt),
      }
    }
    // Each period of a month stands with its insurer, and one-time pay that went to December with the insurer of that month.
    return svParts(s).flatMap((p) => {
      const insurer = s.sv.parts ? (p.insurer ?? '') : statementKey(s)
      const moved = p.lines.filter((l) => l.insurer && l.insurer !== insurer)
      const { midijob, lowPay } = p
      const march = moved.some((l) => l.year < Number(s.month.slice(0, 4)))
      const nothing = { ...p.once, kv: 0, pv: 0, rvAlv: 0, total: 0 }
      const place = (at: number) => moved.map((l) => (/^\d{4}$/.test(l.gruppe) && l.gruppe !== '0050' ? l.gruppe[at]! : '0')).find((d) => d !== '0') ?? '0'
      return [
        ...(p.lines.length || s.pension ? [row(insurer, p.lines.filter((l) => !moved.includes(l)), { group: p.contributionGroup, days: sign * p.days, pay: sign * (p.regular + (march ? 0 : p.once.total)), regular: sign * p.regular, once: march ? nothing : p.once, midijob, lowPay })] : []),
        // Levies of farm workers and a flat rate go elsewhere for the same days.
        ...(moved.length && !march ? [row(moved[0]!.insurer!, moved, { group: [0, 1, 2, 3].map(place).join(''), days: sign * p.days, pay: sign * (p.regular + p.once.total), regular: sign * p.regular, once: p.once, midijob, lowPay })] : []),
        ...(march ? [row(moved[0]!.insurer!, moved, { group: [0, 1, 2, 3].map(place).join(''), days: 0, pay: sign * p.once.total, regular: 0, once: p.once, midijob: false, lowPay: false })] : []),
      ]
    })
  })
}
export const groupSum = (groups: Record<string, Cents>): Cents => Object.values(groups).reduce((n, v) => n + v, 0)

export const churchFields: Record<Church, string> = { ev: '61', rk: '62', ak: '63', is: '64', fb: '67', fm: '65', fs: '66', fg: '68', fa: '72', ib: '78', iw: '73' }
export interface WageTaxFigures {
  /** Kennzahlen of the Lohnsteuer-Anmeldung in cents; 86 is a number of people. */
  values: Record<string, number>
  total: Cents
}
/** Figures of the Lohnsteuer-Anmeldung; `split` years are those of the pay. */
export function wageTaxFigures(list: Counted[], people: number, year: number): WageTaxFigures {
  const v: Record<string, number> = { '86': people }
  const supported = new Set<string>()
  const add = (kz: string, amount: Cents) => void (amount && (v[kz] = (v[kz] ?? 0) + amount))
  const split = (kz: string, amount: Cents, y: number) => {
    add(kz, amount)
    add(`${kz}_${y < year ? 'Vorjahr' : y > year ? 'Folgejahr' : 'lfdJahr'}`, amount)
  }
  for (const [s, sign] of signed(list)) {
    const y = Number(s.month.slice(0, 4))
    const t = taxOf(s)
    split('42', sign * t.wage, y)
    split('49', sign * (t.soli + s.tax.flat.reduce((n, f) => n + f.soli, 0)), y)
    // What the yearly settlement gives back comes off the first church.
    let back = s.tax.settled.church
    for (const c of s.tax.churches) {
      const less = Math.min(back, c.amount)
      back -= less
      split(churchFields[c.church], sign * (c.amount - less), y)
    }
    for (const f of s.tax.flat) {
      add(f.rate === 30 ? '44' : '41', sign * f.wage)
      add('47', sign * f.church)
    }
    const { support, ship } = keptTax(s)
    add('33', sign * ship)
    if (support) {
      add('45', sign * support)
      supported.add(`${s.person.svNumber ?? ''}${s.person.lastName}${s.person.firstName}`)
    }
  }
  if (supported.size) v['90'] = supported.size
  v['49'] ??= 0
  v['48'] = (v['42'] ?? 0) + (v['41'] ?? 0) + (v['44'] ?? 0) - (v['33'] ?? 0) - (v['45'] ?? 0)
  const churches = [...new Set(Object.values(churchFields))].reduce((n, kz) => n + (v[kz] ?? 0), 0)
  v['83'] = v['48'] + v['49'] + (v['47'] ?? 0) + churches
  return { values: v, total: v['83'] }
}

/** Lines of the Lohnsteuerbescheinigung 2026 (BMF 29.08.2025). */
export const certificateLines: [line: string, text: string][] = [
  ['3', 'Bruttoarbeitslohn einschl. Sachbezüge'], ['4', 'Einbehaltene Lohnsteuer von 3.'], ['5', 'Einbehaltener Solidaritätszuschlag von 3.'], ['6', 'Einbehaltene Kirchensteuer des Arbeitnehmers von 3.'], ['7', 'Einbehaltene Kirchensteuer des Ehegatten/Lebenspartners von 3. (nur bei Konfessionsverschiedenheit)'],
  ['8', 'In 3. enthaltene Versorgungsbezüge'], ['9', 'Versorgungsbezüge für mehrere Kalenderjahre (in 3. enthalten)'], ['10', 'Arbeitslohn für mehrere Kalenderjahre, Entschädigungen, z. B. Abfindungen (in 3. enthalten, ohne 9.)'],
  ['15', 'Leistungen, die dem Progressionsvorbehalt unterliegen (z. B. Lohnersatzleistungen)'], ['15a', '(Saison-)Kurzarbeitergeld in 15. enthalten'], ['16a', 'Steuerfreier Arbeitslohn nach Doppelbesteuerungsabkommen'], ['16b', 'Steuerfreier Arbeitslohn nach Auslandstätigkeitserlass'], ['17', 'Steuerfreie Arbeitgeberleistungen, die auf die Entfernungspauschale anzurechnen sind'],
  ['18', 'Pauschal mit 15 % besteuerte Arbeitgeberleistungen für Fahrten zwischen Wohnung und erster Tätigkeitsstätte'], ['20', 'Steuerfreie Verpflegungszuschüsse bei Auswärtstätigkeit'], ['21', 'Steuerfreie Arbeitgeberleistungen bei doppelter Haushaltsführung'],
  ['22a', 'Arbeitgeberanteil zur gesetzlichen Rentenversicherung'], ['22b', 'Arbeitgeberzuschuss an berufsständische Versorgungseinrichtungen'], ['23a', 'Arbeitnehmeranteil zur gesetzlichen Rentenversicherung'], ['23b', 'Arbeitnehmeranteil an berufsständische Versorgungseinrichtungen'],
  ['24a', 'Steuerfreie Arbeitgeberzuschüsse zur gesetzlichen Krankenversicherung'], ['24b', 'Steuerfreie Arbeitgeberzuschüsse zur privaten Krankenversicherung'], ['24c', 'Steuerfreie Arbeitgeberzuschüsse zur gesetzlichen Pflegeversicherung'],
  ['25', 'Arbeitnehmerbeiträge zur gesetzlichen Krankenversicherung'], ['26', 'Arbeitnehmerbeiträge zur sozialen Pflegeversicherung'], ['27', 'Arbeitnehmerbeiträge zur Arbeitslosenversicherung'],
  ['SteuerfreibetragAktivrente', 'SteuerfreibetragAktivrente (frei belegbare Zeile)'],
]
export interface Certificate {
  lines: Record<string, Cents>
  /** Times without pay (Anzahl U) and letters of line 2. */
  gaps: number
  letters: string[]
  /** Lines 29 to 32, separate for every first year. */
  pensions: CertificatePension[]
}
/** Sums of a year for the Lohnsteuerbescheinigung. */
export function certificate(slips: Slip[], carried: Record<string, Cents> = {}): Certificate {
  const lines: Record<string, Cents> = { ...carried }
  const letters = new Set<string>()
  let gaps = 0
  const add = (nr: string, amount: Cents) => void (amount && (lines[nr] = (lines[nr] ?? 0) + amount))
  for (const s of slips) {
    const t = taxOf(s)
    add('3', s.taxable.regular + s.taxable.once)
    add('4', t.wage)
    add('5', t.soli)
    const own = s.tax.churches.find((c) => c.church === s.person.church)?.amount ?? 0
    add('6', own - s.tax.settled.church)
    add('7', s.tax.churches.filter((c) => c.church !== s.person.church).reduce((n, c) => n + c.amount, 0))
    add('SteuerfreibetragAktivrente', s.taxable.free)
    if (s.abroad) {
      add('16a', s.abroad.treaty.regular + s.abroad.treaty.once)
      add('16b', s.abroad.decree.regular + s.abroad.decree.once)
    }
    gaps += s.days.gapU
    // One-time pay taxed without the wages of an earlier employer in the same year.
    if (s.taxable.once && s.person.start.slice(0, 4) === s.month.slice(0, 4) && !s.person.start.endsWith('-01-01') && !carried['3']) letters.add('S')
    // Nothing of a Minijob with a flat tax of 2 or 20 percent is certified (§ 41b Abs. 6 EStG).
    const flat = s.tax.flat.some((f) => f.nr === '1052')
    const certified = svParts(s).filter((p) => !(p.personGroup === '109' && (flat || p.lines.some((l) => l.branch === 'pauschsteuer')))).flatMap((p) => p.lines)
    const part = (pick: (l: Slip['sv']['lines'][number]) => boolean, side: 'arbeitnehmer' | 'arbeitgeber' | 'gesamt') => certified.filter(pick).reduce((n, l) => n + l[side], 0)
    // Not certified: contributions the employer bears alone for people with a full pension (group 3), and free of tax for partial retirement and short-time work.
    add('22a', part((l) => l.branch === 'rv' && l.gruppe !== '0300' && !l.alone, 'arbeitgeber'))
    add('23a', part((l) => l.branch === 'rv', 'arbeitnehmer'))
    // Voluntary members: the whole contribution in 25 and 26, the subsidy in 24.
    const health = (l: Slip['sv']['lines'][number]) => l.branch === 'kv' || l.branch === 'kvZusatz'
    const care = (l: Slip['sv']['lines'][number]) => l.branch === 'pv'
    const paid = (branch: typeof health) => part((l) => branch(l) && voluntaryLine(l), 'gesamt') + part((l) => branch(l) && !voluntaryLine(l), 'arbeitnehmer')
    add('25', paid(health))
    add('26', paid(care))
    add('24a', part((l) => health(l) && voluntaryLine(l), 'arbeitgeber'))
    add('24c', part((l) => care(l) && voluntaryLine(l), 'arbeitgeber'))
    add('27', part((l) => l.branch === 'alv', 'arbeitnehmer'))
    add('22b', s.subsidy.fund)
    const premium = sumLines(s.lines, (l) => l.nr === '9010')
    add('24b', premium)
    add(s.lines.find((l) => l.nr === '9035' || l.nr === '9020')?.lstb ?? '24b', s.subsidy.kv - premium)
    if (s.subsidy.pv) add('24c', s.subsidy.pv)
    add(s.person.contributionGroup[0] === '9' || s.lines.some((l) => l.nr === '9020') ? '24a' : '24b', sumLines(s.lines, (l) => l.nr === '9012'))
    for (const l of s.lines) {
      if (!l.lstb || ['3', '4', '5', '6', '16c', '22a', '22b', '23a', '23b', '24a', '24b', '24c', '25', '26', '27'].includes(l.lstb)) continue
      if (l.lstb === '15a') add('15', l.amount)
      add(l.lstb, l.amount)
    }
  }
  // Contributions on exempt pay are not certified: the share follows the pay of the year, without months insured abroad.
  const insured = slips.filter((s) => (s.abroad?.foreign ?? 0) < 1)
  const exempt = insured.reduce((n, s) => n + exemptPay(s.abroad), 0)
  if (exempt) {
    const taxed = insured.reduce((n, s) => n + s.taxable.regular + s.taxable.once, 0)
    // Voluntary members: lines 24 to 26 in full.
    const shared = ['22a', '22b', '23a', '23b', ...(lines['24a'] ? [] : ['25', '26']), '27']
    for (const nr of shared) if (lines[nr]) lines[nr] = (carried[nr] ?? 0) + Math.round(((lines[nr] - (carried[nr] ?? 0)) * taxed) / (taxed + exempt))
  }
  const pensions = certificatePensions(slips)
  add('8', pensions.reduce((n, p) => n + p.amount, 0))
  return { lines, gaps, letters: [...letters], pensions }
}

export interface WageAccountRow {
  key: string
  label: string
  /** One amount for every month, then the sum. */
  months: (number | null)[]
  total: number
  kind?: 'sum' | 'days'
}
/** Lohnkonto (§ 41 EStG, § 8 BVV): one column for each month. */
export function wageAccount(slips: Map<string, Slip>, year: number): WageAccountRow[] {
  const months = Array.from({ length: 12 }, (_, i) => slips.get(`${year}-${String(i + 1).padStart(2, '0')}`))
  const row = (key: string, label: string, pick: (s: Slip) => number, kind?: WageAccountRow['kind']): WageAccountRow => {
    const values = months.map((s) => (s ? pick(s) : null))
    return { key, label, months: values, total: values.reduce<number>((n, v) => n + (v ?? 0), 0), kind }
  }
  const types = new Map<string, PayLine>()
  for (const s of slips.values()) for (const l of s.lines) if (!types.has(l.nr)) types.set(l.nr, l)
  const entries = (test: (l: PayLine) => boolean) => [...types.values()].filter(test).sort((a, b) => a.nr.localeCompare(b.nr)).map((l) => row(`l${l.nr}`, `${l.nr} ${l.name}`, (s) => sumLines(s.lines, (x) => x.nr === l.nr)))
  const branch = (name: string, side: 'arbeitnehmer' | 'arbeitgeber') => (s: Slip) => s.sv.lines.filter((l) => l.branch === name).reduce((n, l) => n + l[side], 0)
  // Lost pay of short-time work, a quarantine or partial retirement: the employer bears its contributions alone.
  const alone = (s: Slip) => svParts(s).flatMap((p) => p.lines).reduce((n, l) => (l.branch === 'rv' && l.alone && !l.credit ? n + l.basis : n), 0)
  const gross = (l: PayLine) => l.kind === 'earning' || l.kind === 'benefit' || l.nr === '6020' || l.nr === '6050'
  const all = [
    row('taxDays', 'Steuertage', (s) => s.days.tax, 'days'), row('svDays', 'SV-Tage', (s) => s.days.sv, 'days'),
    ...entries(gross), row('gross', 'Gesamtbrutto', (s) => s.gross, 'sum'),
    row('taxable', 'Steuerbrutto laufend', (s) => s.taxable.regular), row('taxableOnce', 'Steuerbrutto sonstige Bezüge', (s) => s.taxable.once), row('free', 'Steuerfrei nach § 3 Nr. 21 EStG', (s) => s.taxable.free),
    row('treaty', 'Steuerfrei nach Doppelbesteuerungsabkommen', (s) => (s.abroad ? s.abroad.treaty.regular + s.abroad.treaty.once : 0)), row('decree', 'Steuerfrei nach Auslandstätigkeitserlass', (s) => (s.abroad ? s.abroad.decree.regular + s.abroad.decree.once : 0)),
    row('wage', 'Lohnsteuer', (s) => taxOf(s).wage), row('soli', 'Solidaritätszuschlag', (s) => taxOf(s).soli), row('church', 'Kirchensteuer', (s) => taxOf(s).church),
    row('svGross', 'SV-Brutto RV/ALV', (s) => s.sv.counted.rvAlv), row('svUnemployment', 'SV-Brutto ALV, wenn anders', (s) => s.sv.counted.alv ?? 0), row('svHealth', 'SV-Brutto KV/PV', (s) => s.sv.counted.kv),
    row('onceRv', 'Darin Einmalzahlung RV/ALV', (s) => s.sv.once.rvAlv), row('onceKv', 'Darin Einmalzahlung KV/PV', (s) => s.sv.once.kv), row('alone', 'Betrieb zahlt RV allein aus', alone), row('charged', 'Beitragspflichtig neben einer Leistung (§ 23c SGB IV)', (s) => s.replacement?.charged ?? 0),
    row('elsewhereRv', 'Andere Arbeitgeber, RV/ALV', (s) => s.sv.elsewhere?.rvAlv ?? 0), row('elsewhereKv', 'Andere Arbeitgeber, KV/PV', (s) => s.sv.elsewhere?.kv ?? 0),
    // Room below the ceilings in months with a credit: it decides about contributions when the credit is paid out (§ 23b Abs. 2 SGB IV).
    ...([['health', 'KV/PV'], ['pension', 'RV'], ['unemployment', 'ALV']] as const).map(([key, label]) => row(`room${key}`, `Wertguthaben, SV-Luft ${label}`, (s) => (s.partialRetirement ?? s.timeCredit)?.room[key] ?? 0)),
    row('kv', 'Krankenversicherung', branch('kv', 'arbeitnehmer')), row('kvZusatz', 'Zusatzbeitrag', branch('kvZusatz', 'arbeitnehmer')), row('pv', 'Pflegeversicherung', branch('pv', 'arbeitnehmer')), row('rv', 'Rentenversicherung', branch('rv', 'arbeitnehmer')), row('alv', 'Arbeitslosenversicherung', branch('alv', 'arbeitnehmer')),
    row('net', 'Nettoentgelt', (s) => s.net, 'sum'),
    ...entries((l) => !gross(l) && (l.kind === 'net' || l.kind === 'deduction')), row('payout', 'Auszahlung', (s) => s.payout, 'sum'),
    ...([['kv', 'Krankenversicherung'], ['kvZusatz', 'Zusatzbeitrag'], ['pv', 'Pflegeversicherung'], ['rv', 'Rentenversicherung'], ['alv', 'Arbeitslosenversicherung'], ['u1', 'Umlage U1'], ['u2', 'Umlage U2'], ['insolvenzgeld', 'Insolvenzgeldumlage']] as const).map(([key, label]) => row(`${key}Employer`, `Betrieb: ${label}`, branch(key, 'arbeitgeber'))),
    row('employer', 'Arbeitgeberanteil SV', (s) => s.sv.employer), row('levies', 'Umlagen', (s) => s.sv.levies), row('flat', 'Pauschale Steuern', (s) => s.sv.flatTax + s.tax.flat.reduce((n, f) => n + f.wage + f.soli + f.church, 0)), row('cost', 'Gesamtkosten', (s) => s.cost, 'sum'),
  ]
  return all.filter((r) => r.kind || r.total !== 0 || r.months.some((m) => m))
}
