import spec from '../../data/formats/dls.json' with { type: 'json' }
import countries from '../../data/formats/staaten.json' with { type: 'json' }
import { bankOf } from '../bank/iban.ts'
import { insurerName, insurerRates, MINIJOB_CENTER } from '../payroll/params.ts'
import { type EmployeeRecord, weekHours } from '../payroll/record.ts'
import { certificate } from '../payroll/reports.ts'
import { type Slip, sumLines, taxOf } from '../payroll/slip.ts'
import { type DlsEntry, difference, entriesOf, flags, taxKeyOf } from './dlsLines.ts'
import type { Cell, Column, Table } from './gdpdu.ts'

/** Digitale LohnSchnittstelle of the tax administration, part "Lohn" (§ 41 Abs. 1 Satz 7 EStG, § 4 Abs. 2a LStDV). */

export const dlsVersion = spec.meta.version

/** One locked pay slip with the run it was paid in. */
export interface PaidSlip {
  employeeId: number
  number: number
  /** Month the pay is for, and month of the run: the tax falls due there. */
  month: string
  payMonth: string
  payDate: string
  slip: Slip
  before: Slip | null
  /** Master data as they were known when the slip was locked. */
  record: EmployeeRecord
}
export interface DlsEmployer {
  taxNumber: string | null
  name: string
  street: string | null
  zip: string | null
  city: string | null
  state: string
  office: { name: string; nr: string } | null
  companyNumber: string
}
export interface DlsInput {
  year: number
  /** All slips of the client in the order they were paid, also those of the years around: the counters need them. */
  rows: PaidSlip[]
  rhythm: 'month' | 'quarter' | 'year'
  employer: DlsEmployer
  version: string
}

interface FieldSpec {
  name: string
  type: 'text' | 'number' | 'date'
  about: string
  digits?: number
  from: number
  to?: number
}
type Row = Record<string, Cell>
/** Two decimals, but not an amount of money. */
const plainNumbers = new Set(['Woech_Arbz', 'ZB_ges_vH', 'Z_Menge', 'Z_Prozent', 'PSt_Satz'])

function column(f: FieldSpec, year: number): Column<Row> {
  const here = f.from <= year && (f.to ?? 9999) >= year
  const type = f.type === 'number' ? (!f.digits ? 'number' : f.digits === 2 && !plainNumbers.has(f.name) ? 'money' : 'decimal') : f.type
  return { name: f.name, about: f.name in hints ? `${f.about} ${hints[f.name]}` : f.about, type, digits: f.digits, max: 200, value: (row) => (here ? row[f.name] : null), blank: here && f.type === 'date' ? '00.00.0000' : '' }
}
/** What the program does not know in the asked form, said where the auditor reads it. */
const hints: Record<string, string> = { JFB: '(Monatsbetrag mal 12)', HZB: '(Monatsbetrag mal 12)' }

const yes = (v: boolean) => (v ? 'ja' : 'nein')
const period = (month: string, rhythm: DlsInput['rhythm']) => (rhythm === 'year' ? 19 : rhythm === 'quarter' ? 40 + Math.ceil(Number(month.slice(5)) / 3) : Number(month.slice(5)))

/** Tables of one calendar year: everything whose pay month, tax period or payday falls into it (FAQ 11). */
export function dlsTables(i: DlsInput): Table[] {
  const year = String(i.year)
  const sorted = i.rows.map((r, n) => ({ r, n })).sort((a, b) => a.r.payMonth.localeCompare(b.r.payMonth) || a.n - b.n).map(({ r }) => r)
  const people: Row[] = []
  const accounts: Row[] = []
  const entries: Row[] = []
  const social = new Map<string, Row>()
  const types = new Map<string, DlsEntry>()
  const passedOn = new Set<string>()
  const churches = new Set<string>()
  const count = new Map<string, number>()
  const states = new States()

  for (const r of sorted) {
    const master = masterData(r, i.employer)
    const version = states.number(r, JSON.stringify(master))
    const nth = (count.get(`${r.employeeId}|${r.month}`) ?? 0) + 1
    count.set(`${r.employeeId}|${r.month}`, nth)
    if (![r.month, r.payMonth, r.payDate].some((d) => d.startsWith(year))) continue

    const when = { Abr_Jahr: Number(r.month.slice(0, 4)), Abr_Mon: Number(r.month.slice(5)), Anm_Jahr: Number(r.payMonth.slice(0, 4)), Anm_Ztr: period(r.payMonth, i.rhythm) }
    const who = { Pers_Nr: String(r.number), ID_Nr: r.slip.person.taxIdNumber }
    people.push({ ...when, Aend_Zahl: version, ...who, ...master })
    const booked = { ...when, Zahl_Datum: r.payDate, Aend_Zahl: version, Abr_Zahl: nth, ...who }
    accounts.push({ ...booked, ...accountData(r) })
    const now = entriesOf(r.slip)
    for (const e of r.before ? difference(now, entriesOf(r.before)) : now) {
      if (!types.has(e.key)) types.set(e.key, e)
      entries.push({
        ...booked, LA_Nr: e.key, LA_Bez: e.name, St_Schl: taxKeyOf(e), Z_Einheit: e.calc?.unit, Z_Menge: e.calc?.quantity, Z_Basis: e.calc?.rate, Z_Prozent: e.calc?.percent, Betrag: e.amount, PSt_Satz: e.flatRate,
      })
    }
    for (const f of r.slip.tax.flat) if (f.passedOn) passedOn.add(f.nr)
    for (const c of r.slip.tax.churches) churches.add(c.church)
    social.set(`${r.employeeId}|${r.month}`, { ...when, ...who, ...socialData(r, i.employer) })
  }

  const wageTypes = [...types.values()].sort((a, b) => a.key.localeCompare(b.key)).map((e): Row => ({ LA_Nr: e.key, LA_Beginn: `${year}-01-01`, LA_Bez: e.name, Abwaelz_PLSt: yes(passedOn.has(e.nr)), ...flags(e, churches) }))
  const rows: Record<string, Row[]> = {
    Programminfo: people.length ? [{ Softwarehersteller: 'OpenKanzlei (freie Software, AGPL-3.0)', Softwarebezeichnung: 'OpenKanzlei', Version: i.version, DLS_Version: dlsVersion }] : [],
    Arbeitgeberstammdaten: [{ AG_ST_Nr: i.employer.taxNumber, AG_Name: i.employer.name, AG_Strasse_Nr: i.employer.street, AG_Plz: i.employer.zip, AG_Ort: i.employer.city, Betr_FA_Name: i.employer.office?.name, BUFA_Nr_BFA: i.employer.office?.nr }],
    Arbeitnehmerstammdaten: people, Lohnartenstammdaten: wageTypes, Lohnartenabrechnungsdaten: entries, Lohnkontendaten: accounts, Sozialversicherungsdaten: [...social.values()],
  }
  return (spec.groups as { name: string; file: string; about: string; fields: FieldSpec[] }[]).map((g) => ({ file: g.file, name: g.name, about: g.about, keys: 0, columns: g.fields.map((f) => column(f, i.year)), rows: rows[g.name]! }))
}

/** Counts the versions of the master data of a person within one pay year (FAQ 16). */
class States {
  #months = new Map<string, Map<string, { state: string; version: number }>>()
  #last = new Map<string, number>()

  number(r: PaidSlip, state: string): number {
    const key = `${r.employeeId}|${r.month.slice(0, 4)}`
    const months = this.#months.get(key) ?? new Map<string, { state: string; version: number }>()
    this.#months.set(key, months)
    const earlier = [...months.keys()].filter((m) => m < r.month).sort().at(-1)
    const known = [months.get(r.month), earlier === undefined ? undefined : months.get(earlier)].find((s) => s?.state === state)
    const version = known?.version ?? (this.#last.get(key) ?? 0) + 1
    this.#last.set(key, Math.max(version, this.#last.get(key) ?? 0))
    months.set(r.month, { state, version })
    return version
  }
}

/** The person as the slip saw them; what the slip does not keep comes from the master data of that time. */
function masterData(r: PaidSlip, employer: DlsEmployer): Row {
  const { record: e } = r
  const p = { ...e, ...r.slip.person }
  const care = r.slip.sv.lines.some((l) => l.branch === 'pv')
  const insurer = insurerRates(p.insurer, `${r.month}-28`)
  const elstam = p.taxMode === 'elstam'
  const { abroad } = r.slip
  return {
    AN_Vorname: p.firstName, AN_Nachname: p.lastName, AN_Geb_Name: e.birthName, AN_Titel: p.title, AN_Strasse_Nr_HW: p.street, AN_PLZ_HW: p.zip, AN_Ort_HW: p.city, AN_Land_HW: p.country, Geb_Dat: p.birthDate,
    AN_Bank: bankOf(p.iban)?.name, IBAN: p.iban, BIC: p.bic ?? bankOf(p.iban)?.bic, Eintritt: p.start, Austritt: p.end, EKM_FWA: e.car?.km ?? null,
    St_Kl: elstam ? p.taxClass : null, AN_Konf: elstam ? p.church : null, EG_Konf: elstam ? p.spouseChurch : null, KFB: elstam ? p.childAllowance : null, Stpfl: p.country === 'DE' ? 'ub' : null, DBA: yes(Boolean(abroad?.treaty.regular || abroad?.treaty.once)), ATE: yes(Boolean(abroad?.decree.regular || abroad?.decree.once)), Grenzg: 'nein',
    JFB: p.allowance * 12, MFB: p.allowance, HZB: p.addition * 12, StKl_Faktor: elstam ? p.factor : null, Berufs_Bez: e.jobTitle, Gerf_Besch_2vH: yes(p.taxMode === 'flat2'), Heuer_KZ: 'nein', Woech_Arbz: weekHours(e), V_Empf_KZ: 'nein',
    Werk_AN_Strasse_Nr: employer.street, Werk_AN_PLZ: employer.zip, Werk_AN_Ort: employer.city, Zuschl_PV_Ort: yes(care && (e.workState ?? employer.state) === 'SN'), Zuschl_PV_Kind: yes(care && r.slip.sv.childless), PV_Kind_Anzahl: care ? r.slip.sv.children : null,
    ZB_ges_vH: r.slip.sv.lines.some((l) => l.branch === 'kvZusatz') ? insurer?.supplement : null, ELSTAM_Abruf: elstam ? yes(e.elstamDate !== null) : null, ELSTAM_Abruf_Dat: elstam ? e.elstamDate : null, Werk_AN_Org: e.department,
  }
}

const socialData = (r: PaidSlip, employer: DlsEmployer): Row => {
  const p = r.slip.person
  const payTo = p.personGroup === '109' || p.personGroup === '110' ? MINIJOB_CENTER : p.insurer
  return {
    SV_Nr: p.svNumber, PGRS: p.personGroup || null, BGRS: p.personGroup ? p.contributionGroup : null, TaetS: r.record.activityKey, Kassenbez: p.insurer ? insurerName(p.insurer) : null, Betr_Nr_KK: p.personGroup ? payTo : null, Betr_Nr_AG: employer.companyNumber,
    StaatAngSchl: (countries.codes as Record<string, string>)[r.record.nationality],
  }
}

/** Figures of the Lohnkonto; a correction shows what it adds. */
function accountData(r: PaidSlip): Row {
  const now = figures(r.slip)
  const then = r.before && figures(r.before)
  const health = r.record.privateHealth + r.record.privateCare
  const { gaps, letters } = certificate([r.slip])
  return {
    ...Object.fromEntries(Object.entries(now).map(([k, v]) => [k, v - (then?.[k] ?? 0)])),
    Anz_U: String(gaps), GB: letters.join(', '), priv_KV_PV_Pflicht: health && !then ? health : 0, priv_KV_PV_Basis: health && !then ? health : 0,
  }
}
function figures(s: Slip): Record<string, number> {
  const { lines } = certificate([s])
  const of = (nr: string) => lines[nr] ?? 0
  const flat = (rate: (r: number) => boolean, pick: 'base' | 'wage') => s.tax.flat.filter((f) => rate(f.rate)).reduce((n, f) => n + f[pick], 0)
  const all = (pick: 'soli' | 'church') => s.tax.flat.reduce((n, f) => n + f[pick], 0)
  return {
    St_Brutto: of('3'), LSt_nach_JA: of('4'), SolZ: of('5'), KiSt_AN: of('6'), KiSt_EG: of('7'), AL_mKj_Ent: of('10'), LoEL: of('15'), LoEL_KUG: of('15a'), stfr_AL_DBA: of('16a'), stfr_AL_ATE: of('16b'), stfr_AL_AR: of('SteuerfreibetragAktivrente'), stfr_AGL_FWA: of('17'), p_AGL_FWA: of('18'), stfr_VerpflZ_AuswT: of('20'), stfr_AGL_dHH: of('21'),
    RV_AG_ges: of('22a'), RV_AG_bst: of('22b'), RV_AN_ges: of('23a'), RV_AN_bst: of('23b'), gKV_AG: of('24a'), pKV_AG: of('24b'), gPV_AG: of('24c'), KV_AN: of('25'), PV_AN: of('26'), AV_AN: of('27'),
    BMG_p_St: flat((r) => r !== 30, 'base'), P_LSt: flat((r) => r !== 30, 'wage'), P_SolZ: all('soli'), P_KiSt: all('church'), BMG_p_St37b: flat((r) => r === 30, 'base'), P_LSt_37b: flat((r) => r === 30, 'wage'),
    BMG_Knapp: s.sv.flatTax ? sumLines(s.lines, (l) => l.tax === 'pauschal2') : 0, P_LSt_Knapp: s.sv.flatTax, St_Tage: s.days.tax, LSt_vor_JA: taxOf(s).wage + s.tax.settled.wage, Ausz_Betr: s.payout, BAV_Foerd: Math.round(sumLines(s.lines, (l) => l.nr === '5131') * 0.3),
  }
}
