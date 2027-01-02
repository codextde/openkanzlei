import spec from '../../data/lohn/dls-fahrtenbuch.json' with { type: 'json' }
import { isDate, type IsoDate, localDay, localTime } from '../dates.ts'
import type { Cell, Column, Table } from '../exchange/gdpdu.ts'
import type { Cents } from '../money.ts'
import type { DriveKind } from './logbook.ts'

/** Digitale LohnSchnittstelle of the tax administration, part "Fahrtenbuch": for what is recorded from 1 January 2027 on. */
export const logbookDls = spec.meta

export const buyKinds = { 1: 'Gekauft', 2: 'Geleast', 3: 'Gemietet', 0: 'Sonstiges' } as const
/** What the registration papers say about a car. */
export interface VehiclePapers {
  vin: string | null
  /** Fields 5 and 10 of the registration certificate. */
  body: string | null
  fuel: string | null
  firstDate: IsoDate | null
  handedDate: IsoDate | null
  bought: '0' | '1' | '2' | '3' | null
  listPrice: Cents | null
  price: Cents | null
  holder: string | null
  battery: string | null
  range: number | null
  co2: number | null
}
export const noPapers: VehiclePapers = { vin: null, body: null, fuel: null, firstDate: null, handedDate: null, bought: null, listPrice: null, price: null, holder: null, battery: null, range: null, co2: null }

const paperKinds: Record<keyof VehiclePapers, 'text' | 'date' | 'number'> = { vin: 'text', body: 'text', fuel: 'text', firstDate: 'date', handedDate: 'date', bought: 'text', listPrice: 'number', price: 'number', holder: 'text', battery: 'text', range: 'number', co2: 'number' }
/** Stored papers; what does not have the right shape counts as missing. */
export function readPapers(text: unknown): VehiclePapers | null {
  let raw: unknown
  try {
    raw = typeof text === 'string' ? JSON.parse(text) : null
  } catch {
    return null
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const fits = (key: string, kind: string, v: unknown) => (kind === 'number' ? typeof v === 'number' && Number.isInteger(v) && v >= 0 : typeof v === 'string' && v.length <= 80 && (kind !== 'date' || isDate(v)) && (key !== 'bought' || v in buyKinds))
  return Object.fromEntries(Object.entries(paperKinds).map(([key, kind]) => [key, fits(key, kind, (raw as Record<string, unknown>)[key]) ? (raw as Record<string, unknown>)[key] : null])) as unknown as VehiclePapers
}

export interface DlsDriver {
  number: number
  taxId: string | null
  title: string | null
  firstName: string
  lastName: string
  birthDate: IsoDate | null
  street: string | null
  zip: string | null
  city: string | null
  country: string
  start: IsoDate
}
export interface DlsBook {
  plate: string
  name: string | null
  papers: VehiclePapers
  driver: DlsDriver | null
  drives: { id: number; date: IsoDate; startKm: number; endKm: number; kind: DriveKind; origin: string | null; destination: string | null; purpose: string | null; partner: string | null; detour: string | null; createdAt: string; before: { createdAt: string }[] }[]
}
export interface DlsFirm {
  taxNumber: string | null
  name: string
  street: string | null
  zip: string | null
  city: string | null
}

type Row = Record<string, Cell>
interface Field { name: string; type: 'text' | 'number' | 'date' | 'time'; about: string; digits?: number }
const kinds: Record<DriveKind, number> = { business: 1, private: 2, commute: 3 }

export function logbookTables(year: number, firm: DlsFirm, books: DlsBook[], version: string): Table[] {
  const who = (b: DlsBook): Row => ({ FB_Fahrer_ID: b.driver && String(b.driver.number), FB_Pers_Nr: b.driver && String(b.driver.number), FB_FIN: b.papers.vin })
  const drivers = [...new Map(books.flatMap((b) => (b.driver ? [[b.driver.number, b.driver] as const] : []))).values()]
  const rows: Record<string, Row[]> = {
    FB_Programminfo: [{ FB_Softwarehersteller: 'OpenKanzlei (freie Software, AGPL-3.0)', FB_Softwarebezeichnung: 'OpenKanzlei', FB_Version: version, FB_FBS_Version: spec.meta.version, DLS_Version: spec.meta.version }],
    FB_Firmenstammdaten: [{ FB_AG_St_Nr: firm.taxNumber, FB_AG_Name: firm.name, FB_AG_Strasse_Nr: firm.street, FB_AG_PLZ: firm.zip, FB_AG_Ort: firm.city, FB_Jahr: year }],
    FB_Fahrerstammdaten: drivers.map((d) => ({
      FB_Fahrer_ID: String(d.number), FB_Pers_Nr: String(d.number), FB_Steuer_ID: d.taxId, FB_Jahr: year, FB_Guelt_Dat: d.start > `${year}-01-01` ? d.start : `${year}-01-01`,
      FB_Fahrer_Vorname: d.firstName, FB_Fahrer_Nachname: d.lastName, FB_Fahrer_Titel: d.title, FB_Geb_Dat: d.birthDate,
      FB_Fahrer_HW_Str_Nr: d.street, FB_Fahrer_HW_PLZ: d.zip, FB_Fahrer_HW_Ort: d.city, FB_Fahrer_HW_Land: d.country, FB_Werk_Fahrer_Str_Nr: firm.street, FB_Werk_Fahrer_PLZ: firm.zip, FB_Werk_Fahrer_Ort: firm.city,
    })),
    FB_Fahrzeugstammdaten: books.map((b) => ({
      ...who(b), FB_Fzg_KZ: b.plate, FB_Fzg_Art: b.papers.body, FB_Antr_Art: b.papers.fuel, FB_Fzg_Mod: b.name, FB_EZ_Dat: b.papers.firstDate, FB_Ansch_Dat: b.papers.handedDate, FB_Ansch_Art: b.papers.bought && Number(b.papers.bought),
      FB_BLP: b.papers.listPrice, FB_Halter_Name: b.papers.holder ?? firm.name, FB_Akku_Kap: b.papers.battery, FB_Akku_RW: b.papers.range, FB_CO2_Emission: b.papers.co2, FB_AK_Fzg: b.papers.price,
    })),
    FB_Bewegungsdaten: books.flatMap((b) => b.drives.map((d): Row => {
      const day = { FB_Jahr_Beg: Number(d.date.slice(0, 4)), FB_Start_Dat: d.date, FB_Jahr_Ende: Number(d.date.slice(0, 4)), FB_End_Dat: d.date }
      const first = d.before.at(-1)?.createdAt ?? d.createdAt
      return {
        ...who(b), FB_Fahrt_ID: String(d.id), ...day, FB_Start_Ort: d.origin, FB_End_Ort: d.destination, FB_Art_Fahrt: kinds[d.kind], FB_Start_km: d.startKm, FB_Ziel_km: d.endKm, FB_Fahrt_km: d.endKm - d.startKm,
        FB_Anlass_Fahrt: d.purpose, FB_GeschP: d.partner, FB_GeschP_Ort: d.partner ? d.destination : null, FB_Erf_Dat: localDay(first), FB_Festschr_Dat: localDay(d.createdAt), FB_Bermerkung: d.detour,
        ...(d.before.length ? { FB_Aend_Dat: localDay(d.createdAt), FB_Aend_Zeit: localTime(d.createdAt).slice(11, 19) } : {}),
      }
    })),
  }
  return (spec.groups as { name: string; file: string; about: string; fields: Field[] }[]).map((g): Table => ({
    file: g.file, name: g.name, about: g.about, keys: 0, rows: rows[g.name] ?? [],
    columns: g.fields.map((f): Column<Row> => ({
      name: f.name, about: f.about, max: 200, digits: f.digits, value: (row) => row[f.name],
      type: f.type === 'number' ? (!f.digits ? 'number' : f.digits === 2 && !/Satz|Proz/i.test(f.name) ? 'money' : 'decimal') : f.type === 'date' ? 'date' : 'text',
    })),
  }))
}
