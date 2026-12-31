import countries from '../../data/formats/staaten.json' with { type: 'json' }
import { splitCsv } from '../bank/csv.ts'
import { formatMonth, isDate, parseDate, today } from '../dates.ts'
import { formatCents, parseCents } from '../money.ts'
import { countryName } from './abroadKinds.ts'
import { churches, employmentKinds, type EmploymentKind, evenWeek, kindKeys, weekHours } from './kinds.ts'
import type { EmployeeRecord, RecordInput } from './record.ts'

/** One row of a file with movement data; `value` is hours or an amount, depending on the wage type. */
export interface ImportedMovement {
  line: number
  person: string
  nr: string
  quantity: number | null
  rate: number | null
  amount: number | null
  value: number | null
  cost: string | null
  text: string | null
}
export interface MovementFile {
  format: 'LODAS' | 'Lohn und Gehalt' | 'CSV'
  rows: ImportedMovement[]
  /** Rows that were left out, and why. */
  skipped: string[]
}
export class ImportError extends Error {}

const plain = (text: string) => text.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]/g, '')
const decimal = (text: string | undefined): number | null => {
  const t = (text ?? '').trim().replace(/\s/g, '')
  if (!/^-?[\d.]*,?\d*$/.test(t) || !/\d/.test(t)) return null
  return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t)
}
const cents = (value: number | null) => (value === null ? null : Math.round(value * 100))
const empty = { quantity: null, rate: null, amount: null, value: null, cost: null, text: null }
const cell = (text: string | undefined) => text?.replace(/^["']|["']$/g, '').trim() || null

/** Column of a header row for each field, by the names in common use. */
function columnsOf<K extends string>(header: string[], names: Record<K, string[]>): Partial<Record<K, number>> {
  const cells = header.map(plain)
  const found: Partial<Record<K, number>> = {}
  for (const key of Object.keys(names) as K[]) {
    const index = names[key].map((n) => cells.indexOf(plain(n))).find((i) => i >= 0)
    if (index !== undefined) found[key] = index
  }
  return found
}

function lodas(text: string, month: string): MovementFile {
  const rows: ImportedMovement[] = []
  const skipped: string[] = []
  const records = new Map<string, { table: string; fields: string[] }>()
  let section = ''
  let separator = ';'
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim()
    if (!line || line.startsWith('*')) return
    const head = /^\[(.+)\]$/.exec(line)
    if (head) return void (section = head[1]!.toLowerCase())
    if (section === 'allgemein') {
      const [key, value] = line.split('=')
      if (key?.trim() === 'Feldtrennzeichen' && value) separator = value.trim()
    } else if (section === 'satzbeschreibung') {
      const [id, table, ...fields] = line.split(separator)
      records.set(id!, { table: table!, fields: fields.filter(Boolean).map((f) => f.split('#')[0]!) })
    } else if (section === 'bewegungsdaten') {
      const [cells = []] = splitCsv(line, separator)
      const record = records.get(cells[0]!)
      const get = (field: string) => cell(record && cells[record.fields.indexOf(field) + 1 || -1])
      if (!record || !/buchung_(standard|brutto)$/.test(record.table)) return void skipped.push(`Zeile ${index + 1}: Die Satzart ${record?.table ?? cells[0]} wird nicht übernommen.`)
      const day = parseDate(get('abrechnung_zeitraum') ?? '', today())
      if (day && day.slice(0, 7) !== month) throw new ImportError(`Die Datei ist für ${formatMonth(day.slice(0, 7))}, geöffnet ist ${formatMonth(month)}.`)
      const value = decimal(get('bs_wert_butab') ?? get('brutto_fest_bez') ?? undefined)
      const money = record.table.endsWith('brutto') || ['2', '3'].includes(get('bs_nr') ?? '')
      if (!money && !['1', '10', '11', '16'].includes(get('bs_nr') ?? '1')) return void skipped.push(`Zeile ${index + 1}: Der Bearbeitungsschlüssel ${get('bs_nr')} wird nicht übernommen.`)
      rows.push({ ...empty, line: index + 1, person: get('pnr') ?? get('pnr_betriebliche') ?? '', nr: get('la_eigene') ?? '', quantity: money ? null : value, amount: money ? cents(value) : null, cost: get('kostenstelle'), text: get('bemerkung') })
    }
  })
  return { format: 'LODAS', rows, skipped }
}

function lohnUndGehalt(text: string, month: string): MovementFile {
  const rows: ImportedMovement[] = []
  const skipped: string[] = []
  const hours = new Map<string, ImportedMovement>()
  const absent = new Set<string>()
  splitCsv(text, ';').forEach((c, index) => {
    if (index === 0) {
      const [mm, yyyy] = c[2]!.split('/')
      if (`${yyyy}-${mm}` !== month) throw new ImportError(`Die Datei ist für ${formatMonth(`${yyyy}-${mm}`)}, geöffnet ist ${formatMonth(month)}.`)
      return
    }
    const [person = '', , key, nr = '', worked, , value, , , cost, , note] = c
    if (!key) return void rows.push({ ...empty, line: index + 1, person, nr, value: decimal(value), cost: cell(cost), text: cell(note) })
    // Days: hours at work add up; absences belong into the absence calendar.
    if (key !== '1' && key !== 'ME') return void absent.add(person)
    const id = [person, nr, cost].join('|')
    const row = hours.get(id) ?? { ...empty, line: index + 1, person, nr, quantity: 0, cost: cell(cost) }
    row.quantity! += decimal(worked) ?? 0
    hours.set(id, row)
  })
  if (absent.size) skipped.push(`Fehltage von Personalnummer ${[...absent].join(', ')} bitte unter Fehlzeiten eintragen.`)
  return { format: 'Lohn und Gehalt', rows: [...rows, ...hours.values()], skipped }
}

const movementNames = {
  person: ['Personalnummer', 'Personal-Nr.', 'Pers.-Nr.', 'PersNr', 'PNR', 'Mitarbeiternummer', 'Nr.'], nr: ['Lohnart', 'Lohnartennummer', 'LA', 'Lohnart-Nr.'], quantity: ['Menge', 'Stunden', 'Anzahl', 'Tage'], rate: ['Satz', 'Faktor', 'Stundensatz'],
  amount: ['Betrag', 'Betrag (€)', 'Summe'], value: ['Wert'], cost: ['Kostenstelle', 'KST', 'KOST1'], text: ['Text', 'Bemerkung', 'Notiz'],
}
function movementCsv(text: string): MovementFile {
  const all = tableOf(text)
  const at = columnsOf(all[0] ?? [], movementNames)
  if (at.person === undefined || at.nr === undefined) throw new ImportError('In der ersten Zeile fehlen die Spalten „Personalnummer“ und „Lohnart“.')
  if (at.quantity === undefined && at.amount === undefined && at.value === undefined) throw new ImportError('Es fehlt eine Spalte „Menge“, „Betrag“ oder „Wert“.')
  const get = (row: string[], key: keyof typeof movementNames) => (at[key] === undefined ? undefined : row[at[key]])
  return {
    format: 'CSV', skipped: [],
    rows: all.slice(1).map((row, i) => ({ line: i + 2, person: get(row, 'person') ?? '', nr: get(row, 'nr') ?? '', quantity: decimal(get(row, 'quantity')), rate: cents(decimal(get(row, 'rate'))), amount: cents(decimal(get(row, 'amount'))), value: decimal(get(row, 'value')), cost: cell(get(row, 'cost')), text: cell(get(row, 'text')) })),
  }
}

/** A list of people has some hundred columns at most; every one of them is compared with all names. */
const mostColumns = 2000
function tableOf(text: string): string[][] {
  const all = splitCsv(text, text.split('\n', 1)[0]!.includes('\t') ? '\t' : ';')
  if ((all[0]?.length ?? 0) > mostColumns) throw new ImportError(`Die erste Zeile hat mehr als ${mostColumns.toLocaleString('de-DE')} Spalten. Bitte prüfen Sie, ob das die richtige Datei ist.`)
  return all
}

/** Movement data as LODAS ASCII, as the time file of Lohn und Gehalt, or as CSV with a header row. */
export function readMovements(text: string, month: string): MovementFile {
  if (/^[ \t]*\[Allgemein\]/im.test(text) || /\[Satzbeschreibung\]/i.test(text)) return lodas(text, month)
  if (/^\uFEFF?\d+;\d+;\d\d\/\d{4}/.test(text)) return lohnUndGehalt(text, month)
  return movementCsv(text)
}

// ── Employees ──────────────────────────────────────────────────────────────────────────────────────────────────────

const churchKeys: Record<string, keyof typeof churches> = { ev: 'ev', evangelisch: 'ev', rk: 'rk', katholisch: 'rk', roemischkatholisch: 'rk', roemkatholisch: 'rk' }
const yes = (v: string) => /^(ja|j|x|1|wahr|true)$/i.test(v.trim())
/** "DE", "deutsch" or "Deutschland". */
const countryOf = (text: string): string | null => {
  const t = text.trim()
  if (/^[a-z]{2}$/i.test(t)) return t.toUpperCase() in countries.codes ? t.toUpperCase() : null
  return /^deutsch/i.test(t) ? 'DE' : (Object.keys(countries.codes).find((c) => plain(countryName(c)) === plain(t)) ?? null)
}
interface PeopleColumn {
  label: string
  key: keyof EmployeeRecord
  other?: string[]
  /** Writes the text into the record; false when it cannot be read. */
  read: (text: string, r: Partial<RecordInput>, insurers: { id: string; name: string }[]) => boolean | void
  write: (e: EmployeeRecord) => string
}
const field = (label: string, key: keyof EmployeeRecord, other: string[] = []): PeopleColumn => ({ label, key, other, read: (t, r) => void Object.assign(r, { [key]: t }), write: (e) => String(e[key] ?? '') })
const dateField = (label: string, key: keyof EmployeeRecord, other: string[] = []): PeopleColumn => ({
  label, key, other, write: (e) => (e[key] ? String(e[key]).split('-').reverse().join('.') : ''),
  read: (t, r) => {
    const d = isDate(t) ? t : parseDate(t, today())
    if (d) Object.assign(r, { [key]: d })
    return d !== null
  },
})
const moneyField = (label: string, key: keyof EmployeeRecord, other: string[] = [], also: Partial<RecordInput> = {}): PeopleColumn => ({
  label, key, other, write: (e) => (Object.entries(also).every(([k, v]) => e[k as keyof EmployeeRecord] === v) && e[key] ? formatCents(e[key] as number) : ''),
  read: (t, r) => {
    const c = parseCents(t)
    if (c !== null) Object.assign(r, { [key]: c }, also)
    return c !== null
  },
})
/** Columns of the employee list, for reading and writing. */
export const peopleColumns: PeopleColumn[] = [
  field('Nachname', 'lastName', ['Name', 'Familienname']), field('Vorname', 'firstName'), field('Titel', 'title'), field('Geburtsname', 'birthName'), dateField('Geburtsdatum', 'birthDate', ['geboren']), field('Geburtsort', 'birthPlace'),
  { label: 'Staatsangehörigkeit', key: 'nationality', other: ['Nationalität', 'Staatsang.'], read: (t, r) => { const c = countryOf(t); if (c) r.nationality = c; return Boolean(c) }, write: (e) => e.nationality },
  { label: 'Geschlecht', key: 'sex', read: (t, r) => { const s = ({ m: 'm', w: 'w', f: 'w', d: 'd' } as const)[t[0]!.toLowerCase() as 'm']; if (s) r.sex = s; return Boolean(s) }, write: (e) => (e.sex === 'x' ? '' : e.sex) },
  field('Straße', 'street', ['Anschrift', 'Straße und Hausnummer']), field('PLZ', 'zip', ['Postleitzahl']), field('Ort', 'city', ['Wohnort']), field('E-Mail', 'email', ['Mail']), field('Telefon', 'phone', ['Handy']),
  { label: 'Beschäftigung', key: 'kind', other: ['Art der Beschäftigung'], read: (t, r) => { const k = (Object.keys(employmentKinds) as EmploymentKind[]).find((key) => plain(employmentKinds[key]).startsWith(plain(t))); if (k) Object.assign(r, { kind: k, ...kindKeys[k], ...(k === 'minijob' ? { taxMode: 'flat2' } : {}) }); return Boolean(k) }, write: (e) => employmentKinds[e.kind] },
  dateField('Eintritt', 'start', ['Eintrittsdatum', 'Beginn']), dateField('Austritt', 'end', ['Austrittsdatum', 'Ende']), dateField('Befristet bis', 'limitedUntil'), field('Tätigkeit', 'jobTitle', ['Beruf', 'Position']), field('Abteilung', 'department'),
  moneyField('Gehalt', 'salary', ['Monatsgehalt', 'Festbezug'], { payKind: 'salary' }), moneyField('Stundenlohn', 'salary', [], { payKind: 'hourly' }),
  { label: 'Wochenstunden', key: 'week', other: ['Stunden pro Woche', 'Arbeitszeit'], read: (t, r) => { const n = decimal(t); if (n !== null) r.week = evenWeek(n); return n !== null }, write: (e) => String(weekHours(e)).replace('.', ',') },
  { label: 'Urlaubstage', key: 'vacationDays', other: ['Urlaub'], read: (t, r) => { const n = decimal(t); if (n !== null) r.vacationDays = n; return n !== null }, write: (e) => String(e.vacationDays) },
  { label: 'Kostenstelle', key: 'costs', other: ['KST'], read: (t, r) => void (r.costs = [{ nr: t, percent: 100 }]), write: (e) => e.costs[0]?.nr ?? '' },
  field('Steuer-ID', 'taxIdNumber', ['Identifikationsnummer', 'IdNr', 'Steueridentifikationsnummer']),
  { label: 'Steuerklasse', key: 'taxClass', read: (t, r) => { const n = ['I', 'II', 'III', 'IV', 'V', 'VI'].indexOf(t.trim().toUpperCase()) + 1 || Number(t); if (n >= 1 && n <= 6) r.taxClass = n; return n >= 1 && n <= 6 }, write: (e) => String(e.taxClass ?? '') },
  { label: 'Faktor', key: 'factor', read: (t, r) => { const n = decimal(t); if (n && n < 1) r.factor = n; return Boolean(n && n < 1) }, write: (e) => (e.factor ? String(e.factor).replace('.', ',') : '') },
  { label: 'Kinderfreibeträge', key: 'childAllowance', other: ['Kinderfreibetrag', 'ZKF'], read: (t, r) => { const n = decimal(t); if (n !== null) r.childAllowance = n; return n !== null }, write: (e) => String(e.childAllowance).replace('.', ',') },
  { label: 'Konfession', key: 'church', other: ['Kirche', 'Kirchensteuer'], read: (t, r) => { const c = churchKeys[plain(t)]; if (c) r.church = c; return Boolean(c) || /^(keine|--|-|vd|nein)$/i.test(t.trim()) }, write: (e) => (e.church ? churches[e.church] : '') },
  field('SV-Nummer', 'svNumber', ['Versicherungsnummer', 'Rentenversicherungsnummer', 'Sozialversicherungsnummer']),
  { label: 'Krankenkasse', key: 'insurer', other: ['Betriebsnummer Krankenkasse', 'Kasse'], read: (t, r, insurers) => { const k = insurers.find((x) => x.id === t.trim()) ?? insurers.find((x) => plain(x.name) === plain(t)) ?? (insurers.filter((x) => plain(x.name).includes(plain(t))).length === 1 ? insurers.find((x) => plain(x.name).includes(plain(t))) : undefined); if (k) r.insurer = k.id; return Boolean(k) }, write: (e) => e.insurer ?? '' },
  field('Personengruppe', 'personGroup'), { ...field('Beitragsgruppe', 'contributionGroup', ['Beitragsgruppen', 'Beitragsgruppenschlüssel', 'BGR']), read: (t, r) => { const g = t.replace(/\D/g, ''); if (g.length === 4) r.contributionGroup = g; return g.length === 4 } },
  field('Tätigkeitsschlüssel', 'activityKey'), field('Gefahrtarifstelle', 'hazardClass'),
  { label: 'Elterneigenschaft', key: 'parent', other: ['Kinder nachgewiesen'], read: (t, r) => void (r.parent = yes(t)), write: (e) => (e.parent ? 'ja' : 'nein') },
  { ...field('IBAN', 'iban'), read: (t, r) => void (r.iban = t.replace(/\s/g, '').toUpperCase()) },
]

/** Sums of a year from the program used before, one column a year: "SV-Tage 2025". */
const yearNames = {
  svDays: ['SV-Tage'], kv: ['KV-Brutto', 'SV-Brutto KV/PV', 'Beitragspflichtig Kranken und Pflege'], rvAlv: ['RV-Brutto', 'SV-Brutto RV/ALV', 'Beitragspflichtig Rente und Arbeitslosen'],
  alv: ['ALV-Brutto', 'AV-Brutto', 'Beitragspflichtig Arbeitslosen'], taxRegular: ['Steuerbrutto', 'Steuerbrutto laufend'], taxOnce: ['Sonstige Bezüge', 'Steuerbrutto sonstige Bezüge'],
}
type YearKey = keyof typeof yearNames
/** `alv` only where it is not the pay of the pension insurance. */
export type YearFigures = Record<Exclude<YearKey, 'alv'>, number> & { year: number; alv?: number }
function yearColumns(header: string[]): { index: number; year: number; key: YearKey; label: string }[] {
  return header.flatMap((label, index) => {
    const [, name, year] = /^(.+?)(20\d\d)$/.exec(plain(label)) ?? []
    const key = (Object.keys(yearNames) as YearKey[]).find((k) => yearNames[k].some((n) => plain(n) === name))
    return key && year ? [{ index, year: Number(year), key, label }] : []
  })
}
function yearsOf(row: string[], columns: ReturnType<typeof yearColumns>, problems: string[]): YearFigures[] {
  return [...new Set(columns.map((c) => c.year))].flatMap((year) => {
    const given = columns.filter((c) => c.year === year && row[c.index]?.trim())
    if (!given.length) return []
    const sums: YearFigures = { year, svDays: 0, kv: 0, rvAlv: 0, taxRegular: 0, taxOnce: 0 }
    for (const c of given) {
      const n = c.key === 'svDays' ? decimal(row[c.index]) : parseCents(row[c.index]!)
      if (n === null || n < 0 || (c.key === 'svDays' && (n > 360 || !Number.isInteger(n)))) problems.push(`${c.label} „${row[c.index]}“ ist nicht lesbar`)
      else sums[c.key] = n
    }
    const absent = (['svDays', 'kv', 'rvAlv'] as const).filter((k) => !given.some((c) => c.key === k))
    if (absent.length) problems.push(`Zu den Jahreswerten fehlt ${absent.map((k) => `„${yearNames[k][0]} ${year}“`).join(', ')}`)
    return [sums]
  })
}

export interface ImportedPerson {
  line: number
  number: number | null
  record: Partial<RecordInput>
  problems: string[]
  years: YearFigures[]
}
/** Employee list with a header row. */
export function readPeople(text: string, insurers: { id: string; name: string }[]): { rows: ImportedPerson[]; unknown: string[] } {
  const all = tableOf(text)
  const header = all[0] ?? []
  const names = Object.fromEntries([['Personalnummer', movementNames.person], ...peopleColumns.map((c) => [c.label, [c.label, ...(c.other ?? [])]])]) as Record<string, string[]>
  const at = columnsOf(header, names)
  if (at.Nachname === undefined || at.Vorname === undefined || at.Eintritt === undefined) throw new ImportError('In der ersten Zeile fehlen die Spalten „Nachname“, „Vorname“ und „Eintritt“.')
  const sums = yearColumns(header)
  const used = new Set([...Object.values(at), ...sums.map((c) => c.index)])
  return {
    unknown: header.filter((h, i) => h && !used.has(i)),
    rows: all.slice(1).map((row, i) => {
      const record: Partial<RecordInput> = { nationality: '' }
      const problems: string[] = []
      for (const c of peopleColumns) {
        // Our own export puts an apostrophe before text that Excel would take for a formula.
        const value = at[c.label] === undefined ? '' : (row[at[c.label]!] ?? '').replace(/^'(?=[=+\-@\t\r])/, '')
        if (value && c.read(value, record, insurers) === false) problems.push(`${c.label} „${value}“ ist nicht lesbar`)
      }
      const number = at.Personalnummer === undefined ? null : Number(row[at.Personalnummer]) || null
      return { line: i + 2, number, record, problems, years: yearsOf(row, sums, problems) }
    }),
  }
}
