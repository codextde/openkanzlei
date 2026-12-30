import { XMLParser } from 'fast-xml-parser'
import { strFromU8, unzipSync } from 'fflate'
import { round } from '../money.ts'
import type { ProfessionalFund } from './professionalFunds.ts'
import { type Insurer, LEVY_POOL, type SharesRefund, payrollYears, yearParams } from './params.ts'

/** What the program needs from the Stammdatendatei der Sozialversicherung (§ 98a SGB IV), version 3.0. */
export interface MasterFile {
  /** Day the file was made. */
  created: string
  insurers: Insurer[]
  /** Berufsständische Versorgungseinrichtungen; files stored before they were read have none. */
  funds?: ProfessionalFund[]
  /** Values of the law the program calculates with differently: it is older than the file. */
  older: string[]
}

const lists = new Set(['Einzugsstelle', 'Kibs', 'Ume', 'Umlage', 'DFUE', 'Versorgungswerk', 'Beitragssaetze_Sv', 'Rechengroessen'])
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true, parseTagValue: false, parseAttributeValue: false, trimValues: true, processEntities: false, isArray: (name) => lists.has(name) })
type Node = Record<string, any>
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v)
const number = (v: unknown): number => {
  const n = typeof v === 'string' && /^\d{1,7}(\.\d+)?$/.test(v) ? Number(v) : NaN
  if (Number.isNaN(n)) throw new RangeError('In der Stammdatendatei steht ein Wert, der keine Zahl ist.')
  return n
}
const kinds: Record<string, string> = { '14': 'AOK', '15': 'BKK', '16': 'EK', '17': 'IKK', '18': 'KBS', '20': 'LKK' }
/** Insurers that ended before this day are of no use for the years the program knows. */
const oldest = `${payrollYears[0]! - 1}-12-01`

/** What holds from the first day of a year, and what begins inside it. */
function byYear<T extends { ab: string }>(all: T[]): Record<string, T[]> {
  const sorted = [...all].sort((a, b) => a.ab.localeCompare(b.ab))
  return Object.fromEntries(payrollYears.map((year) => {
    const first = `${year}-01-01`
    const before = sorted.filter((x) => x.ab <= first).at(-1)
    return [String(year), [...(before ? [{ ...before, ab: first }] : []), ...sorted.filter((x) => x.ab > first && x.ab.startsWith(`${year}-`))]]
  }))
}

const refunds: Record<string, SharesRefund['kind']> = { '0': 'real', '1': 'flat', '2': 'capped', '3': 'least' }
/** Null: the contributions are not refunded, or the file does not say. */
function sharesRefund(x: Node | undefined): SharesRefund | null {
  const kind = refunds[String(x?.Erstattung_Beitrag_Tp)]
  return kind && x?.Erstattung_Tat_Pausch !== undefined ? { kind, percent: number(x.Erstattung_Tat_Pausch) } : null
}

function insurer(e: Node, created: string): Insurer | null {
  const [id, art, bis, nachfolge] = [e['@bbnr'], kinds[e['@kassenart']], e['@gueltig_bis'], e['@nachfolge_bn']]
  if (!/^\d{8}$/.test(id) || !art || (isDay(bis) && (bis < oldest || !/^\d{8}$/.test(nachfolge ?? '')))) return null
  const { Adressdaten: address = {}, Abrechnungsdaten: rates = {} } = e as { Adressdaten?: Node; Abrechnungsdaten?: Node }
  const office = ((address.DFUE ?? []) as Node[]).filter((d) => (d['@gueltig_ab'] ?? '') <= created).sort((a, b) => String(a['@gueltig_ab']).localeCompare(String(b['@gueltig_ab']))).at(-1)?.Davbn?.['@bbnr']
  const name = String(address.Kurzbezeichnung ?? address.Name_1 ?? '').slice(0, 80)
  return {
    betriebsnummer: id, name, art, ...(/^\d{8}$/.test(office ?? '') ? { annahmestelle: office } : {}), ...(isDay(bis) ? { bis, nachfolge } : {}),
    zusatzbeitrag: byYear(((rates.Kibs ?? []) as Node[]).filter((k) => isDay(k.Ag_Gueltig_Ab)).map((k) => ({ ab: k.Ag_Gueltig_Ab as string, satz: number(k.Beitragssatz) }))),
    umlagen: byYear(((rates.Ume ?? []) as Node[]).filter((u) => isDay(u['@gueltig_ab'])).map((u) => {
      const of = (test: (id: string) => boolean) => ((u.Umlage ?? []) as Node[]).filter((x) => test(String(x['@id'])))
      const u2 = of((x) => x.startsWith('U2'))[0]
      const ban = sharesRefund(u2)
      const u1 = of((x) => x.startsWith('U1')).map((x) => {
        const shares = sharesRefund(x)
        return { satz: number(x.Umlagesatz), erstattung: number(x.Erstattungssatz), ...(shares ? { shares } : {}), ...(x.Bbg_U1_U2_Mutterschaft === '0' ? { whole: true as const } : {}) }
      })
      return { ab: u['@gueltig_ab'] as string, ...(u['@bbnr_dienstleister'] === LEVY_POOL ? { pool: LEVY_POOL } : {}), u1, u2: u2 ? number(u2.Umlagesatz) : 0, ...(ban ? { ban: { ...ban, ...(u2!.Bbg_U2_Beschaeftigungsverbot === '1' ? { limited: true as const } : {}) } } : {}) }
    })),
  }
}

function professionalFund(f: Node): ProfessionalFund[] {
  const [id, nr, dummy, name] = [f['@bbnr_bv'], f.Bv_Nummer, f.Dummy_Mitgliedsnummer, f.Kurzbezeichnung].map((v) => String(v ?? ''))
  if (!/^\d{8}$/.test(id!) || !/^\d{3}$/.test(nr!) || !dummy!.endsWith(nr! + dummy!.slice(-1))) return []
  const without = String(f.Meldefilter ?? '').split(',').filter((r) => /^\d\d$/.test(r))
  return [{ id: id!, nr: nr!, name: name!.replace(/^VW /, '').replaceAll(',', ', ').replaceAll('/', ': ').slice(0, 80), dummy: dummy!, ...(without.length ? { without } : {}), ...(f['@bv_aktiv'] === 'true' ? {} : { off: true as const }) }]
}

/** Rates and limits of the law beside those of the program, for the years both know. */
function olderValues(root: Node): string[] {
  const at = (list: Node[], year: number) => list.filter((x) => isDay(x['@gueltig_ab']) && x['@gueltig_ab'] <= `${year}-01-01`).sort((a, b) => a['@gueltig_ab'].localeCompare(b['@gueltig_ab'])).at(-1)
  return payrollYears.flatMap((year) => {
    const [rates, sizes] = [at(root.Beitragssaetze_Sv ?? [], year), at(root.Rechengroessen ?? [], year)]
    if (!rates || !sizes || rates['@gueltig_ab'].slice(0, 4) !== String(year)) return []
    const { sv, grenzen: g, minijob, midijob } = yearParams(year)
    const euro = (v: unknown) => round(number(v) * 100)
    const pairs: [string, number, number][] = [
      ['Beitragssatz der Krankenversicherung', number(rates.Kv_Allgemein), sv.kv.allgemein], ['durchschnittlicher Zusatzbeitrag', number(rates.Kv_Dzban), sv.kv.zusatzbeitragDurchschnitt],
      ['Beitragssatz der Pflegeversicherung', number(rates.Pv_Basisbeitragssatz), sv.pv.satz], ['Zuschlag für Kinderlose', number(rates.Pv_Zuschlag), sv.pv.zuschlagKinderlos],
      ['Beitragssatz der Rentenversicherung', number(rates.Rv_Allgemein), sv.rv.allgemein], ['Beitragssatz der Arbeitslosenversicherung', number(rates.Alv), sv.alv],
      ['Insolvenzgeldumlage', number(rates.Insolvenzgeldumlage), sv.insolvenzgeldumlage],
      ['Beitragsbemessungsgrenze der Krankenversicherung', euro(sizes.Beitragsbemessungsgrenzen?.Kv_Pv), g.kvMonat], ['Beitragsbemessungsgrenze der Rentenversicherung', euro(sizes.Beitragsbemessungsgrenzen?.Rv_Alv), g.rvAlvMonat],
      ['Bezugsgröße', euro(sizes.Bezugsgroesse), g.bezugsgroesseMonat], ['Minijob-Grenze', euro(sizes.Mini_Midi_Jobs?.Geringfuegigkeitsgrenze), minijob.grenzeMonat],
      ['Faktor F', number(sizes.Mini_Midi_Jobs?.Faktor_F), midijob.faktorF],
    ]
    return pairs.filter(([, official, own]) => official !== own).map(([name]) => `${name} ${year}`)
  })
}

/** Reads the file as it is published; throws with a sentence when it is something else. */
export function readMasterFile(xml: string): MasterFile {
  let root: Node | undefined
  try {
    root = parser.parse(xml).Stammdatendatei
  } catch {
    root = undefined
  }
  const created = String(root?.Steuerungsdaten?.Datum_Erstellung ?? '').slice(0, 10)
  if (!root || !isDay(created) || !String(root['@versionsnummer']).startsWith('3.')) throw new RangeError('Das ist nicht die Stammdatendatei der Sozialversicherung in Version 3.')
  const insurers = ((root.Einzugsstelle ?? []) as Node[]).flatMap((e) => insurer(e, created) ?? [])
  if (new Set(insurers.map((k) => k.betriebsnummer)).size !== insurers.length) throw new RangeError('In der Stammdatendatei steht eine Krankenkasse mehrmals.')
  if (insurers.filter((k) => !k.bis).length < 20) throw new RangeError('In der Stammdatendatei fehlen die Krankenkassen.')
  return { created, insurers, funds: ((root.Berufsstaendische_Versorgungseinrichtungen?.Versorgungswerk ?? []) as Node[]).flatMap(professionalFund), older: olderValues(root) }
}

/** The published file has 2.6 MB and 100,000 elements, and what is kept of it 90 kB (December 2026). */
const [mostBytes, mostElements, mostKept] = [15_000_000, 1_000_000, 2_000_000]
/** Opens the ZIP file as it is published. Runs in the thread for files of strangers. */
export function openMasterFile(zip: Uint8Array): MasterFile {
  const tooBig = () => new Error('Die Datei ist zu groß für die Stammdatendatei der Sozialversicherung.')
  let bytes: Uint8Array | undefined
  let large = false
  try {
    bytes = Object.values(unzipSync(zip, { filter: (f) => { const fits = f.originalSize <= mostBytes; const xml = /\.xml$/i.test(f.name); large ||= xml && !fits; return xml && fits } }))[0]
  } catch {
    bytes = undefined
  }
  if (large) throw tooBig()
  if (!bytes) throw new Error('Diese Datei lässt sich nicht öffnen. Bitte die ZIP-Datei unverändert laden.')
  if (bytes.reduce((n, b) => n + (b === 0x3c ? 1 : 0), 0) > mostElements) throw tooBig()
  let file: MasterFile
  try {
    // ISO 8859-1, as its first line says.
    file = readMasterFile(strFromU8(bytes, true))
  } catch (error) {
    throw new Error(error instanceof RangeError ? error.message : 'Diese Datei ist nicht die Stammdatendatei der Sozialversicherung.')
  }
  if (JSON.stringify(file).length > mostKept) throw tooBig()
  return file
}
