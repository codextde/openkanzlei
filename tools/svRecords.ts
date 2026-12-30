// bun tools/svRecords.ts <folder> [bea|uv|zmv|firm|fund|answers]: field rules of the records employers send to the social security bodies, from the published
// descriptions (PDF) on https://www.gkv-datenaustausch.de/arbeitgeber. The folder holds the files named in `sources`; `bea`: the certificates for the Bundesagentur für Arbeit, `uv`: the pay proof for the accident insurance, `zmv`: the notices of a payer of pensions, `firm`: the employer's account with an insurer, `answers`: what the health insurers send back instead. Only the rules are taken over.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { RecordField } from '../src/core/payroll/recordFormat.ts'

const base = 'https://www.gkv-datenaustausch.de/media/dokumente/arbeitgeber'
interface Source {
  file: string
  url: string
  title: string
  records: string[]
  /** Checks from here for records whose layout comes from another file. */
  checks?: string[]
}
const agency = 'https://www.arbeitsagentur.de/datei'
const accident = 'https://www.dguv.de/medien/inhalt/versicherung/uv-meldeverfahren/verfahrensbeschreibung_neu/verfahrensbeschreibung_2-4'
const pensions = 'https://www.gkv-datenaustausch.de/media/dokumente/zahlstellenverfahren'
const sets: Record<'sv' | 'bea' | 'uv' | 'zmv' | 'firm' | 'fund' | 'answers', Source[]> = {
sv: [
  { file: 'kommunikation.pdf', title: 'Kommunikationsdaten, Anlage 1, Stand 24.06.2021', url: `${base}/kommunikationsdaten/GG_KD_01.2022_Anlage_1.pdf`, records: ['VOSZ', 'DSKO', 'NCSZ'] },
  { file: 'dsme-anlage4.pdf', title: 'Gemeinsame Grundsätze § 28b SGB IV, Anlage 4, gültig ab 01.01.2027', url: `${base}/deuev/gg/GG_28b_01.2027_Anlage_4_DSME.pdf`, records: ['DSME', 'DBME', 'DBNA', 'DBGB', 'DBAN', 'DBUV', 'DBKS', 'DBSO', 'DBKV', 'DBST', 'DBGE', 'DSVV'] },
  { file: 'dsme-fehler.pdf', title: 'DSME, Datensatz und Fehlerkatalog, Stand 30.06.2026', url: `${base}/deuev/fehlerpruefungsverfahren_1/datensatzbeschreibungen/Datensatz_DSME_Stand_30062026.pdf`, records: [], checks: ['DSME', 'DBME', 'DBNA', 'DBGB', 'DBAN', 'DBUV', 'DBKS', 'DBSO', 'DBKV', 'DBST'] },
  { file: 'dsvv-fehler.pdf', title: 'DSVV, Datensatz und Fehlerkatalog, Stand 09.08.2023', url: `${base}/deuev/fehlerpruefungsverfahren_1/datensatzbeschreibungen/DSVV_Stand_2023_08_09.pdf`, records: [], checks: ['DSVV'] },
  { file: 'dsfz-anlage10.pdf', title: 'Gemeinsame Grundsätze § 28b SGB IV, Anlage 10, gültig ab 01.01.2024', url: `${base}/deuev/gg/GG_28b_01.2024_Anlage_10_DSFZ.pdf`, records: ['DSFZ'] },
  { file: 'bw02.pdf', title: 'Beitragsnachweis BW02, Version 3.0.1, gültig ab 01.01.2026', url: `${base}/beitragsnachweise/Beitragsnachweis_BW02_012026.pdf`, records: ['BW02'] },
  { file: 'bw03.pdf', title: 'Beitragsnachweis der Zahlstellen BW03, gültig ab 01.07.2024', url: `${base}/beitragsnachweise/BNZ_20240701.pdf`, records: ['BW03'] },
  { file: 'aag.pdf', title: 'Erstattungen AAG, Anlage 1, Version 2.4', url: `${base}/aag/VB_AAG_Anlage_1_Vers._2.4.pdf`, records: ['DSER', 'DBAU', 'DBBT', 'DBZU', 'DBBV', 'DBAA'] },
  { file: 'eel.pdf', title: 'Entgeltersatzleistungen, Anlage 1, Version 13.1.4, gültig ab 01.01.2027', url: `${base}/eel/verfahrensbeschreibung_1/28.09.2026_VB_EEL_V13.1.4_Anlage_1_Final.pdf`, records: ['DSLW', 'DBAL', 'DBAE', 'DBZA', 'DBEE', 'DBAW', 'DBFR', 'DBUN', 'DBMU', 'DBVO', 'DBHE', 'DBBE', 'DBLT', 'DBSF', 'DBTK', 'DBAP', 'DBID', 'DBSD'] },
],
bea: [
  { file: 'dsab.pdf', title: 'BA-BEA, Datensatz Arbeitsbescheinigung DSAB, Version 4.6, gültig ab 01.01.2025', url: `${agency}/arbeitsbescheinigung-datensatz-ab-01-01-2025_ba050271.pdf`, records: ['VOSZ', 'DSKO', 'NCSZ', 'DSAB', 'DBNA', 'DBAN', 'DBAG', 'DBAB', 'DBSE', 'DBSA', 'DBSB', 'DBAZ', 'DBEN', 'DBFZ', 'DBKE'] },
  { file: 'dsne.pdf', title: 'BA-BEA, Datensatz Nebeneinkommen DSNE, Version 4.6, gültig ab 01.01.2025', url: `${agency}/nebeneinkommensbescheinigung-ab-01-01-2025_ba050281.pdf`, records: ['DSNE', 'DBNE', 'DBNB'] },
  { file: 'dseu.pdf', title: 'BA-BEA, Datensatz Arbeitsbescheinigung für Zwecke des zwischen- und überstaatlichen Rechts DSEU, Version 4.6, gültig ab 01.01.2025', url: `${agency}/arbeitsbescheinigung-fuer-zwecke-des-zwischen-und-ueberstaatlichen-rechts-ab-01-01-2025_ba050276.pdf`, records: ['DSEU', 'DBEZ', 'DBEE', 'DBKU'] },
],
uv: [
  { file: 'dsln.pdf', title: 'Elektronischer Lohnnachweis, Anlage 2, DSLN, Version 2.4', url: `${accident}/vb-ln_anlage2_dsln_2_4.pdf`, records: ['DSLN', 'DBAP'] },
  { file: 'dsas.pdf', title: 'Elektronischer Lohnnachweis, Anlage 3, DSAS, Version 2.4', url: `${accident}/vb-ln_anlage3_dsas_2_4.pdf`, records: ['DSAS'] },
  { file: 'dssd.pdf', title: 'Elektronischer Lohnnachweis, Anlage 4, DSSD, Version 2.4', url: `${accident}/vb-ln_anlage4_dssd_2_4.pdf`, records: ['DSSD'] },
],
zmv: [
  { file: 'dsvz.pdf', title: 'Zahlstellen-Meldeverfahren, DSVZ, Version 5.03, gültig ab 01.07.2024', url: `${pensions}/ZMV_Datensatzbeschreibung_20240701.pdf`, records: ['DSVZ', 'DBZK', 'DBGA', 'DBKZ'] },
  { file: 'dszk.pdf', title: 'Zahlstellenkonto, DSZK, Stand 18.08.2026, gültig ab 01.01.2027', url: `${pensions}/20270101_DSZK.pdf`, records: ['DSZK', 'DBGD', 'DBKO', 'DBDL', 'DBSL'] },
],
firm: [
  { file: 'dsak.pdf', title: 'Arbeitgeberkonto, DSAK, Datensatz und Fehlerkatalog, Stand 08.04.2025', url: `${base}/deuev/fehlerpruefungsverfahren_1/datensatzbeschreibungen/DSAK_20250408.pdf`, records: ['DSAK', 'DBGD', 'DBKO', 'DBDL', 'DBWU', 'DBSL'] },
],
fund: [
  { file: 'dsbe.pdf', title: 'Gemeinsame Grundsätze § 28b SGB IV, Anlage 5, Beitragserhebung der Versorgungseinrichtungen, gültig ab 01.01.2022', url: `${base}/deuev/gg/GG_28b_01.2022_Anlage_5.pdf`, records: ['DSBE', 'DBMI', 'DBHB'] },
],
answers: [
  { file: 'dskk.pdf', title: 'Krankenkassenmeldung, Anlage 6, DSKK, gültig ab 01.01.2026', url: `${base}/deuev/gg/GG_28b_01.2026_Anlage_6.pdf`, records: ['DSKK', 'DBMM', 'DBMB', 'DBAM', 'DBBG', 'DBKB'] },
  { file: 'dsra.pdf', title: 'Rückmeldungen AAG, Anlage 4, DSRA, Version 1.8', url: `${base}/aag/VB_AAG_Vers.1.8_Anlage_4.pdf`, records: ['DSRA', 'DBRA', 'DBAP'] },
],
}
const set = (process.argv[3] ?? 'sv') as keyof typeof sets
const outFile = { sv: 'meldesaetze', bea: 'bea', uv: 'lohnnachweis', zmv: 'zahlstellen', firm: 'arbeitgeberkonto', fund: 'versorgungswerk', answers: 'antworten' }[set]
/** Blocks these records share with the DSME. */
const shared = set === 'zmv' ? ['DBNA', 'DBAN'] : set === 'answers' ? ['DBNA'] : []
const sources = sets[set]
/** Blocks of a record in the order of its flags; the address of the person looks the same everywhere. */
const flags: Record<string, Record<string, string>> = {
  DSAK: { mmgd: 'DBGD', mmko: 'DBKO', mmdl: 'DBDL', mmwa: 'DBWU', mmsl: 'DBSL' },
  DSME: { mmme: 'DBME', mmna: 'DBNA', mmgb: 'DBGB', mman: 'DBAN', mmuv: 'DBUV', mmks: 'DBKS', mmso: 'DBSO', mmkv: 'DBKV', mmst: 'DBST', mmge: 'DBGE' },
}

/** Fields whose name runs into the line below. */
const renamed: Record<string, string> = { 'DSBE vernrds': 'vernr', 'DSBE kennzeichen-für-zusätzliche-datenbausteine': 'pb', 'DSBE zusätzliche-datenbausteine': 'reserve', 'DSZK erhalt': 'reserve', 'DSAK erhalt': 'reserve', rueckmeldungentgeltersatzleistung: 'rueckmeldung', 'mm-sdermittlungdatenbausteine': 'mm-sd', rhalt: 'mman', 'daten-der-beitragsgrundlage': 'mdgrund', 'wiederholung-der-daten-pro-anzahl-uv': 'anuv', 'datenbaustein-ansprechpartner-(dbap)': 'afgrund', 'DSLN datenbaustein-ansprechpartner-(dbap)': 'anzversgtst', bbnrgtnn: 'bbnrgt', gtstnn: 'gtst', uvegsummnn: 'uvegsumm', nn: 'arbstdsumm', 'empfaengernummer-epnr': 'epnr', 'beitragsmassstab-beitrag': 'beitrag', gtstnamenn: 'gtstname', 'gtst-gueltigvon-nn-gtstvonnn': 'gtstvon', 'gtst-gueltigbis-nn-gtstbisnn': 'gtstbis', 'zusatzleistungen-bei-beendigung-des-arbeitsverhältnisses': 'avkueal' }
/** Marked as needed, though the text allows them to stay empty. */
const optional = new Set(['DBME ttsc', 'BW02 vamm', 'BW03 vamm', 'DSME vernrkp', 'DBAN plz', 'DSFZ ee', 'DBME zren', 'DBUV uvgd', 'DBEN kennzrk', 'DBBG kennzrk', 'DSLN vernrdsln', 'DSAS vernrdsas', 'DSAS lfdnr', 'DSLN uvgrund', 'DSSD mnrgvon', 'DSSD mnrgbis', 'DBWU esatz'])

interface Raw { record: string; from: number; to: number; type: string; art: string; name: string[]; text: string[]; checks: string[] }
interface Cell { x: number; s: string; end: number }

/** Reads the tables by their columns. */
async function rowsOf(path: string): Promise<Raw[]> {
  const doc = await getDocument({ data: new Uint8Array(readFileSync(path)), verbosity: 0 }).promise
  const fields: Raw[] = []
  let cols: { name: number; text: number; checks: number } | null = null
  let now: Raw | null = null
  for (let p = 1; p <= doc.numPages; p++) {
    const { items } = await (await doc.getPage(p)).getTextContent()
    const rows = new Map<number, Cell[]>()
    for (const i of items) {
      if (!('str' in i) || !i.str.trim()) continue
      const y = Math.round(i.transform[5])
      const key = [...rows.keys()].find((k) => Math.abs(k - y) <= 2) ?? y
      rows.set(key, [...(rows.get(key) ?? []), { x: i.transform[4], s: i.str, end: i.transform[4] + i.width }])
    }
    for (const y of [...rows.keys()].sort((a, b) => b - a)) {
      const cells: Cell[] = []
      for (const c of rows.get(y)!.sort((a, b) => a.x - b.x)) {
        const last = cells.at(-1)
        if (last && c.x - last.end < 4 && !(last.s === 'Art' && /^Name/.test(c.s))) Object.assign(last, { s: last.s + (c.x - last.end > 1 && !last.s.endsWith(' ') ? ' ' : '') + c.s, end: c.end })
        else cells.push({ ...c })
      }
      const line = cells.map((c) => c.s.trim()).join(' ')
      const head = (t: RegExp) => cells.find((c) => t.test(c.s.trim()))
      if (/Stellen/.test(line) && /Lg/.test(line) && /Typ/.test(line)) {
        const [n, t, k] = [head(/^Name/), head(/^Inhalt/), head(/^Pr.fung/)]
        // The accident insurance centres its headings: the columns begin where most cells do.
        const usual = (from: number, to: number) => {
          const starts = Map.groupBy(items.flatMap((i) => ('str' in i && i.str.trim() && i.transform[4] > from && i.transform[4] <= to ? [Math.round(i.transform[4])] : [])), (x) => x)
          return [...starts].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? to
        }
        if (n && t) cols = set === 'uv' && k ? { name: usual(head(/^Art/)!.x + 10, n.x), text: usual(n.x, t.x), checks: usual(t.x, k.x) } : { name: n.x, text: t.x, checks: k?.x ?? 9999 }
        continue
      }
      if (!cols || /^(Stand|Gültig ab|Version|Seite)\b/.test(line) || /Seite \d+ von/.test(line)) continue
      const c = cols
      const at = (from: number, to: number) => cells.filter((x) => x.x >= from - 7 && x.x < to - 7).map((x) => x.s.trim()).join(' ').trim()
      const [name, text, checks] = [at(c.name, c.text), at(c.text, c.checks), at(c.checks, 99999)]
      const start = cells[0]!.x < c.name - 60 ? /^(\d{3,4})\s*[-–]\s*(\d{3,4})\s+(\d{1,4})\s*(an|n)?\s*([MmKk])?\b/.exec(line) : null
      if (start) {
        now = { record: '', from: Number(start[1]), to: Number(start[2]), type: start[4] ?? '', art: start[5] ?? '', name: name ? [name] : [], text: text ? [text] : [], checks: checks ? [checks] : [] }
        fields.push(now)
      } else if (/^\d+(\.\d+)*\.?\s+(Datensatz|Datenbaustein|VOSZ|NCSZ|DS|DB)/.test(line) || /^\d{3}\s*[-–]\s*x+/.test(line) || /^Daten zu[mr] /.test(line)) now = null
      else if (now) {
        if (name) now.name.push(name)
        if (text) now.text.push(text)
        if (checks) now.checks.push(checks)
      }
    }
  }
  // The key of a record stands in its first field.
  let record = ''
  for (const f of fields) {
    if (f.from === 1 && /KENNUNG/.test(f.name.join(''))) record = [...f.text, ...f.name, ...f.checks].join(' ').match(/\b(VOSZ|NCSZ|BW0\d|D[SB][A-Z]{2})\b/)?.[1] ?? '?'
    f.record = record
  }
  return fields
}

/** Lines of a cell as one text, words put together again. */
const joined = (lines: string[]) => lines.reduce((s, p) => (s.endsWith('-') && /^[a-zäöü]/.test(p) && !/ -$/.test(s) ? s.slice(0, -1) + p : s.endsWith('-') ? s + p : `${s} ${p}`), '').replace(/\s+/g, ' ').trim()
const quoted = `[„"“”‚']`
const list = new RegExp(`^Zulässig (?:ist|sind)(?: im Feld \\S+)?(?: nur)?(?: die Werte| der Wert| die Angaben?| ein| die)? *((?:die Grundstellung(?: \\([^)]*\\))?[, ]*(?:oder |und )?)?(?:${quoted}[^„“”"]*${quoted}[, ]*(?:oder |und )?)+)$`)

function rulesOf(f: Raw): Partial<RecordField> {
  const codes: NonNullable<RecordField['codes']> = {}
  let pattern: string | undefined
  for (const [, sentence, code] of joined(f.checks).matchAll(/(.*?)Fehlernummer:?\s*([A-Z0-9]{4}[A-Za-z0-9]{3})/g)) {
    const s = sentence!.trim().replace(/\.$/, '').trim()
    if (/^Zulässig sind nur numerische\s+Zeichen( oder die Grundstellung.*)?$/.test(s) || /^Zulässig ist (nur )?((die )?Grundstellung( \([^)]*\))? oder )?(nur )?ein (numerischer )?Wert( (größer( gleich)?|>|<|kleiner) *[„“”"(]*\d+[„“”")]*)?\.?( oder (die )?Grundstellung( \([^)]*\))?)?$/.test(s)) codes.number ??= code!
    else if (/logisch richtig( sein)?$/.test(s) || /^Zulässig sind logisch richtige Datumsangaben$/.test(s) || /^(Zulässig|Es) ist (nur )?((die )?Grundstellung(, | oder ))?(nur )?ein logisch richtiges Datum( zulässig| oder (die )?Grundstellung|( oder|,).*99999999.*| < .*)?$/.test(s)) codes.date ??= code!
    else if (/(nicht leer sein|Grundstellung \(Leerzeichen\) ist unzulässig)$/.test(s) && s.length < 90) codes.must ??= code!
    else if (/^Zulässig ist nur die Grundstellung( \([^)]*\))?$/.test(s)) codes.blank ??= code!
    else {
      const m = list.exec(s)
      if (!m || pattern) continue
      const values = [...m[1]!.matchAll(new RegExp(`${quoted}([^„“”"']*)${quoted}`, 'g'))].map((x) => x[1]!.trim())
      if (/ - | bis /.test(m[1]!)) continue
      if (/Grundstellung/.test(m[1]!)) values.push(f.type === 'n' ? '0'.repeat(f.to - f.from + 1) : '')
      codes.value = code!
      pattern = values.map((v) => v.padEnd(f.type === 'an' ? f.to - f.from + 1 : 0).replace(/[.+*?()[\]{}|\\]/g, '\\$&')).join('|')
    }
  }
  return { ...(pattern ? { pattern } : {}), ...(Object.keys(codes).length ? { codes } : {}) }
}

/** Short name of a field: its abbreviation where the description has one, otherwise the name itself. */
function keyOf(f: Raw, short: boolean): string {
  const parts = f.name.filter((n) => !/^\(|DATEN ZUM|FEHLERSACH|HALT\)|DBFE|[Kk]ennzeichen, (ob|welche)|^Sonstige Kennzeichen/.test(n))
  const name = short && parts.length > 1 ? parts.at(-1)! : parts.reduce((s, p) => s + p, '')
  if (/^(VORNAMEVONA|FAMILIENNAMEFMNA)$/.test(name)) return name.slice(-4).toLowerCase()
  return name.replace(/„NN["“]|[„“"]/g, '').replace(/(?<=[A-Z])n$/, '').toLowerCase().replace(/\s+/g, '-').replace(/^-+|-+$/g, '')
}

const plain = (name: string) => renamed[name] ?? name
/** The BA names a few fields of the head and the tail differently. */
const beaNames: Record<string, string> = set === 'bea' ? { vernnr: 'vernr', absner: 'bbnrer', 'zl-sz': 'zlsz', 'anwenderspezifischen-prüfung.': 'vernr' } : {}
function fieldOf(f: Raw, short: boolean, taken: Map<string, number>): RecordField {
  const length = f.to - f.from + 1
  const text = joined(f.text)
  const own = renamed[`${f.record} ${keyOf(f, short)}`] ?? plain(keyOf(f, short))
  let name = beaNames[own] ?? own
  if (name === 'reserve' || name === 'intern' || taken.has(name)) {
    const n = (taken.get(name) ?? 0) + 1
    taken.set(name, n)
    name = `${name}${n}`
  } else taken.set(name, 1)
  const reserve = /^(reserve|intern)/.test(name)
  const rules = rulesOf(f)
  if (name === 'ke' || name === 'kennung') return { name, kind: 'fixed', length, must: true, value: f.record.padEnd(length), ...(rules.codes?.value ? { error: rules.codes.value } : {}) }
  const date = f.type === 'n' && length === 8 && (/jhjjmmtt/.test(text) || Boolean(rules.codes?.date) || /beginn|ende$/.test(name))
  const sign = f.type === 'an' && length === 1 && /VORZEICHEN/.test(f.name.join(''))
  return {
    name, kind: date ? 'date' : f.type === 'n' ? 'number' : 'text', length,
    // The payers of pensions and the professional schemes mark every number as needed, even where zero is allowed.
    ...(f.art === 'M' && !reserve && !((set === 'zmv' || set === 'fund') && f.type === 'n') && !optional.has(`${f.record} ${name}`) ? { must: true as const } : {}), ...(name === 'ed' && length === 20 ? { check: 'stamp' as const } : {}),
    ...rules, ...(sign ? { pattern: '[\\+\\-]' } : {}), ...(reserve ? { blank: true as const } : {}),
    // The insurer's own sign for a pension keeps its blanks (Zahlstellen-Meldeverfahren).
    ...(f.record === 'DSVZ' && name === 'azkk' ? { asis: true as const } : {}),
  }
}

const folder = process.argv[2]
if (!folder) throw new Error('bun tools/svRecords.ts <folder> [bea|uv|zmv|firm|fund|answers]')
const raw = new Map<string, Raw[]>()
for (const s of sources) {
  const path = `${folder}/${s.file}`
  if (!existsSync(path)) throw new Error(`${s.file} is missing: ${s.url}`)
  for (const f of await rowsOf(path)) {
    if (s.records.includes(f.record)) raw.set(f.record, [...(raw.get(f.record) ?? []), f])
    // The catalogue has the same positions as the layout; its checks belong to them.
    if (s.checks?.includes(f.record)) {
      const target = raw.get(f.record)?.find((x) => x.from === f.from && x.to === f.to && x.checks.length === 0)
      if (target) target.checks = f.checks
    }
  }
}

const problems: string[] = []
const blocks = new Map<string, RecordField[]>()
for (const [record, all] of raw) {
  const short = set !== 'sv' || !['DSLW', ...sources.at(-1)!.records.filter((r) => r !== 'DBAP')].includes(record)
  // The miners' form of DBKS follows the seafarers' form and is left out.
  const again = all.findIndex((f, n) => n > 0 && f.from === 1 && /KENNUNG/.test(f.name.join('')))
  const list = again > 0 ? all.slice(0, again) : all
  const taken = new Map<string, number>()
  const fields: RecordField[] = []
  let at = 1
  let repeated: RecordField[] | null = null
  for (const f of list) {
    const target = repeated ?? fields
    if (f.from !== at) {
      if (f.from !== 1) problems.push(`${record}: ${f.from} follows ${at - 1}`)
      repeated = []
      fields.push({ name: 'list', kind: 'block', length: 0, count: fields.at(-1)!.name, fields: repeated })
      repeated.push(fieldOf(f, short, taken))
    } else if (!repeated && /„NN/.test(f.name.join(''))) {
      repeated = [fieldOf(f, short, taken)]
      fields.push({ name: 'list', kind: 'block', length: 0, count: 'anzahl-au', fields: repeated })
    } else target.push(fieldOf(f, short, taken))
    at = f.to + 1
  }
  blocks.set(record, fields)
}
// The person's name and address look the same in all procedures.
const nested = (record: string): RecordField[] => {
  const fields = blocks.get(record)!
  const of: Record<string, string> = flags[record] ?? Object.fromEntries(raw.get(record)!.flatMap((f, n) => {
    const block = /^MM/.test(f.name[0] ?? '') ? /\b(DB[A-Z]{2})\b/.exec([...f.text, ...f.name].join(' '))?.[1] : undefined
    return block && (blocks.has(block) || shared.includes(block)) ? [[fields[n]!.name, block]] : []
  }))
  return [...fields, ...fields.flatMap((f): RecordField[] => (of[f.name] ? [{ name: of[f.name]!, kind: 'block', length: 0, count: f.name, fields: blocks.get(of[f.name]!) ?? [] }] : []))]
}
const records = [...raw.keys()].filter((r) => !r.startsWith('DB'))
for (const p of problems) console.log('CHECK', p)
const json = (f: RecordField): string => JSON.stringify(f)
const line = (r: string) => `    ${JSON.stringify(r)}: [\n${nested(r).map((f) => `      ${f.kind === 'block' && (blocks.has(f.name) || shared.includes(f.name)) ? JSON.stringify({ ...f, fields: undefined, use: f.name }) : json(f)}`).join(',\n')}\n    ]`
const used = [...raw.keys()].filter((r) => r.startsWith('DB'))
writeFileSync(new URL(`../src/data/lohn/${outFile}.json`, import.meta.url), `{\n  "sources": ${JSON.stringify(sources.map(({ title, url }) => ({ title, url })), null, 2).replaceAll('\n', '\n  ')},\n  "records": {\n${records.map(line).join(',\n')}\n  },\n  "blocks": {\n${used.map((r) => `    ${JSON.stringify(r)}: [\n${blocks.get(r)!.map((f) => `      ${json(f)}`).join(',\n')}\n    ]`).join(',\n')}\n  }\n}\n`)
console.log(records.map((r) => `${r} ${nested(r).length}`).join(', '), '|', used.join(' '))
