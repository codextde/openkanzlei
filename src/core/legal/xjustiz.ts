import lists from '../../data/recht/xjustiz.json'
import type { IsoDate } from '../dates.ts'
import { el, xml, type XmlNode, type XmlValue } from '../xml.ts'

/**
 * Record of a message to a court, `xjustiz_nachricht.xml` (§ 2 Abs. 3 ERVV), after the standard the BLK-AG IT-Standards publishes on
 * https://xjustiz.justiz.de: message nachricht.gds.uebermittlungSchriftgutobjekte.0005005. Each version has its days.
 */
export const recordName = 'xjustiz_nachricht.xml'
const versions = [{ version: '4.0.0', from: '2027-04-30' }, { version: '3.6.2', from: '2026-04-30' }] as const
export const standardOn = (day: IsoDate): string => (versions.find((v) => day >= v.from) ?? versions.at(-1)!).version

const { courts, areas, kinds } = lists as Record<'courts' | 'areas' | 'kinds', Record<string, string>>
export { areas as courtAreas, courts, kinds as documentKinds }

/** What the two sides are called: the client on the claiming side takes the first one. */
export const rolePairs = {
  claim: ['101', '028'], application: ['016', '015'], injunction: ['175', '174'], appeal: ['030', '029'], revision: ['140', '139'], complaint: ['032', '033'], enforcement: ['089', '143'], criminal: ['031', '153'],
} as const
export type RolePair = keyof typeof rolePairs
const lawyerRole = '132'
const otherRole = '151'

export interface RecordParty {
  company: boolean
  name: string
  firstName?: string
  street?: string
  houseNumber?: string
  zip?: string
  city?: string
  /** Their own file number. */
  ref?: string
}
export interface FilingRecord {
  version: string
  /** UUID; the answer of the court names it. */
  id: string
  at: string
  sender: string
  ownRef: string
  court: string
  reference: { number: string } | 'new' | 'unknown'
  area: string
  /** Short names of the parties, e.g. "Muster ./. Beispiel GmbH" */
  title: string
  subject: string
  urgent: boolean
  roles: RolePair
  /** The client stands on the second side. */
  answering: boolean
  lawyer: RecordParty & { person: string }
  clients: RecordParty[]
  opponents: RecordParty[]
  opponentLawyers: RecordParty[]
  others: RecordParty[]
  /** The brief first, then what is attached to it. */
  documents: { id: string; file: string; title: string; kind: string; date: IsoDate }[]
  program: { name: string; version: string }
}

const usual: Record<string, string> = { '„': '"', '“': '"', '”': '"', '‚': "'", '‘': "'", '`': "'", '–': '-', '—': '-', '−': '-', '…': '...', '•': '-', '\u202f': ' ', '\u2009': ' ' }
const known = /[\u0020-\u007e\u00a0-\u00ac\u00ae-\u017e\u0218-\u021b\u1e9e\u2019\u20ac]/
/** Only signs of DIN 91379, the character set of the courts; others become their plain letter or go. */
export const official = (text: string, most = 500): string =>
  [...text.normalize('NFC')].map((sign) => usual[sign] ?? (known.test(sign) ? sign : /\s/.test(sign) ? ' ' : [...sign.normalize('NFKD')].filter((s) => known.test(s)).join(''))).join('').replace(/\s+/g, ' ').trim().slice(0, most).trim()
/** Names of people know neither digits nor brackets. */
const letters = (text: string) => official(text).replace(/[^\p{L} ',.-]/gu, '').trim()

const t = (name: string, ...children: XmlValue[]): XmlNode => el(`tns:${name}`, null, ...children)
const text = (name: string, value: string | undefined): XmlNode | null => {
  const clean = official(value ?? '')
  return clean ? t(name, clean) : null
}
/** The element with the code stands in no namespace. */
const coded = (name: string, list: string, version: string, code: string) => el(`tns:${name}`, { listURI: `urn:xoev-de:xjustiz:codeliste:gds.${list}`, listVersionID: version }, el('code', null, code))
const court = (code: string) => coded('gericht', 'gerichte', lists.versions.courts, code)

const address = (p: RecordParty) => (p.street || p.zip || p.city ? t('anschrift', text('strasse', p.street), text('hausnummer', p.houseNumber), text('postleitzahl', p.zip), text('ort', p.city)) : null)
const human = (p: Pick<RecordParty, 'name' | 'firstName'>) => {
  const [, title, first] = /^((?:(?:Prof|Dr|Dipl)\.(?:[- ]?[A-Za-z]+\.)*\s*)*)(.*)$/.exec(p.firstName?.trim() ?? '')!
  const given = letters(first!)
  return t('vollerName', given && t('vorname', given), text('titel', title), t('nachname', letters(p.name)))
}
const party = (p: RecordParty) => (p.company || !letters(p.name) ? t('organisation', t('bezeichnung', t('bezeichnung.aktuell', official(p.name))), address(p)) : t('natuerlichePerson', human(p), address(p)))
const office = (p: RecordParty, person = '') => {
  const words = person.trim().split(/\s+/)
  const name = words.pop() ?? ''
  // 002: several lawyers, or a company of lawyers
  return t('ra.kanzlei', t('bezeichnung', t('bezeichnung.aktuell', official(p.name))), t('kanzleiform', el('code', null, letters(name) && official(p.name).includes(name) && !/[&+]| und |mbB|mbH|PartG|GbR/.test(p.name) ? '001' : '002')), address(p), letters(name) && t('raImVerfahren', human({ name, firstName: words.join(' ') })))
}

function parties(r: FilingRecord): XmlNode[] {
  const pair = rolePairs[r.roles]
  const [ours, theirs] = r.answering ? [pair[1], pair[0]] : [pair[0], pair[1]]
  let last = 0
  const row = (role: string, no: number, who: XmlNode, ref = '', acts: number[] = []): [number, XmlNode] => {
    const id = ++last
    return [id, t('beteiligung', t('rolle', t('rollennummer', id), coded('rollenbezeichnung', 'rollenbezeichnung', lists.versions.roles, role), t('nr', no), text('geschaeftszeichen', ref), acts.map((n) => t('referenz', t('ref.rollennummer', n)))), t('beteiligter', t('auswahl_beteiligter', who)))]
  }
  const side = (list: RecordParty[], role: string) => list.map((p, n) => row(role, n + 1, party(p), p.ref))
  const clients = side(r.clients, ours)
  const opponents = side(r.opponents, theirs)
  return [
    ...clients, ...opponents, row(lawyerRole, 1, office(r.lawyer, r.lawyer.person), r.ownRef, clients.map(([id]) => id)),
    ...r.opponentLawyers.map((p, n) => row(lawyerRole, n + 2, office(p), p.ref, opponents.map(([id]) => id))), ...side(r.others, otherRole),
  ].map(([, node]) => node)
}

export function filingRecord(r: FilingRecord): string {
  if (!courts[r.court]) throw new RangeError('Dieses Gericht steht nicht im Verzeichnis der Justiz.')
  if (!areas[r.area]) throw new RangeError('Bitte ein Sachgebiet wählen.')
  if (!r.documents.length || r.documents.some((d) => !kinds[d.kind])) throw new RangeError('Jedes Dokument braucht eine Art.')
  const number = typeof r.reference === 'object' ? official(r.reference.number) : ''
  const [brief] = r.documents
  return xml(el('tns:nachricht.gds.uebermittlungSchriftgutobjekte.0005005', { 'xmlns:tns': 'http://www.xjustiz.de' },
    el('tns:nachrichtenkopf', { xjustizVersion: r.version },
      t('erstellungszeitpunkt', r.at),
      t('absender', t('informationen', t('auswahl_kommunikationspartner', t('sonstige', official(r.sender)))), text('aktenzeichen', r.ownRef), t('eigeneNachrichtenID', r.id)),
      t('empfaenger', t('informationen', t('auswahl_kommunikationspartner', court(r.court))), t('auswahl_aktenzeichen', number ? t('aktenzeichen.freitext', number) : t(r.reference === 'new' ? 'aktenzeichen.neu' : 'aktenzeichen.unbekannt', 'true'))),
      t('herstellerinformation', t('nameDesProdukts', r.program.name), t('herstellerDesProdukts', `${r.program.name}, freie Software`), t('version', r.program.version)),
      r.urgent && coded('sendungsprioritaet', 'sendungsprioritaet', '1.2', '001'),
    ),
    t('grunddaten', t('verfahrensdaten',
      t('instanzdaten', t('instanznummer', 1), coded('sachgebiet', 'sachgebiet', lists.versions.areas, r.area), t('auswahl_instanzbehoerde', court(r.court)), number && t('aktenzeichen', t('auswahl_aktenzeichen', t('aktenzeichen.freitext', number))), text('kurzrubrum', r.title), t('verfahrensgegenstand', t('gegenstand', official(r.subject)))),
      parties(r),
    )),
    t('schriftgutobjekte', r.documents.map((d, n) => t('dokument',
      t('identifikation', t('id', d.id), t('nummerImUebergeordnetenContainer', n + 1)),
      t('datumDesSchreibens', d.date),
      t('xjustiz.fachspezifischeDaten',
        coded('dokumentklasse', 'dokumentklasse', lists.versions.kinds, d.kind), t('anzeigename', official(d.title, 200)),
        // 002: attached to the brief
        n > 0 && t('verweis', t('verweistyp', el('code', null, '002')), t('bezugsdokument', t('ref.sgo', brief!.id))),
        t('datei', t('dateiname', d.file), t('bestandteil', el('code', null, '001')))),
    ))),
  ))
}

const short: [RegExp, string][] = [[/^AG\b/, 'Amtsgericht'], [/^LG\b/, 'Landgericht'], [/^OLG\b/, 'Oberlandesgericht'], [/^BGH$/, 'Bundesgerichtshof'], [/^BFH$/, 'Bundesfinanzhof'], [/^ArbG\b/, 'Arbeitsgericht'], [/^LAG\b/, 'Landesarbeitsgericht'], [/^SG\b/, 'Sozialgericht'], [/^LSG\b/, 'Landessozialgericht'], [/^VG\b/, 'Verwaltungsgericht'], [/^OVG\b/, 'Oberverwaltungsgericht'], [/^FG\b/, 'Finanzgericht']]
/** The list writes Frankfurt with and without the river. */
const simple = (name: string) =>
  short.reduce((text, [pattern, long]) => text.replace(pattern, long), name.trim()).toLowerCase().replace(/[^a-zäöüß0-9]+/g, ' ').replace(/frankfurt (am main|a m|main)(?= |$)/, 'frankfurt').trim()
/** The one court with this name, "AG Stuttgart" as well as "Amtsgericht Stuttgart"; a federal court also without its seat. */
export function courtOf(name: string | null): { code: string; name: string } | null {
  const wanted = simple(name ?? '')
  const seat = /^bundes\S+$/.test(wanted) ? new RegExp(`^${wanted}( [a-zäöüß]+)?$`) : null
  const hits = Object.entries(courts).filter(([, own]) => (seat ? seat.test(simple(own)) : simple(own) === wanted))
  return hits.length === 1 ? { code: hits[0]![0], name: hits[0]![1] } : null
}
