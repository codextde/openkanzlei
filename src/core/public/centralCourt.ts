import type { IsoDate } from '../dates.ts'
import { elements, inner, plain } from '../legal/library/markup.ts'
import { courts, official } from '../legal/xjustiz.ts'
import { el, xml, type XmlNode, type XmlValue } from '../xml.ts'
import type { EntryReason } from './measures.ts'

/**
 * Messages of an enforcement authority to the central enforcement court of its state: the order to enter somebody in the list of debtors
 * and the list of assets that comes with it as a PDF. Fields and rules follow the part VSTR of XJustiz 3.6.2 and 4.0.0 with its Schematron
 * rules (https://xjustiz.justiz.de) and the "Dokumentation Einlieferung Schuldnereinträge und Vermögensauskünfte", version 1.24.0, of the
 * courts (https://ordentliche-gerichtsbarkeit.brandenburg.de).
 */
export const centralCourts: Record<string, string> = {
  BW: 'B1404R', BY: 'D4501R', BE: 'F1112R', BB: 'G1308R', HB: 'H1102V', HH: 'K1101V', HE: 'M1307R', MV: 'N1105R', NI: 'P1104R', NW: 'R2602R', RP: 'T3201R', SN: 'U1222R', SL: 'V1109R', ST: 'W1104R', SH: 'X1119R', TH: 'Y1304R',
}
export const centralCourtName = (state: string): string | null => courts[centralCourts[state] ?? ''] ?? null

export const genders = { 1: 'Männlich', 2: 'Weiblich', 3: 'Divers', 0: 'Unbekannt' } as const
/** Legal forms of the list XUnternehmen.Rechtsformen 2.4 that a debtor of a town usually has. */
export const legalForms = {
  '221110': 'GmbH', '221200': 'UG (haftungsbeschränkt)', '112211': 'GmbH & Co. KG', '112212': 'UG & Co. KG', '112100': 'KG', '111100': 'OHG', '123000': 'eGbR', '121000': 'GbR', '131000': 'PartG', '222110': 'AG', '222200': 'SE', '251000': 'eG', '211000': 'e. V.',
  '360000': 'Nicht eingetragener Verein', '231000': 'Stiftung', '330000': 'Gemeinschaft, etwa von Erben oder Eigentümern', '293100': 'Limited', '381000': 'Sonstige Personenvereinigung', '690000': 'Ausländische Rechtsform',
} as const
export const registerKinds = { HRB: 'HRB', HRA: 'HRA', GnR: 'Genossenschaftsregister', VR: 'Vereinsregister', PR: 'Partnerschaftsregister', GsR: 'Gesellschaftsregister', SR: 'Stiftungsregister' } as const

/** Who the debtor is, § 284 Abs. 1 AO and § 882b Abs. 2 ZPO. */
export interface Identity {
  person: boolean
  firstName: string
  lastName: string
  birthName: string
  birthDate: IsoDate | null
  birthPlace: string
  gender: keyof typeof genders
  /** Firm of a merchant, or addition to the name of an organisation. */
  trade: string
  street: string
  house: string
  zip: string
  city: string
  legalForm: string
  seat: string
  registerCourt: string
  registerKind: string
  registerNr: string
  /** Address must not be given out, §§ 51 and 52 BMG. */
  guarded: boolean
}
/** What the courts would send back. */
export function identityProblems(i: Identity): string[] {
  const missing = i.person
    ? [[i.firstName, 'der Vorname'], [i.lastName, 'der Nachname'], [i.birthDate, 'das Geburtsdatum'], [i.birthPlace, 'der Geburtsort']]
    : [[i.lastName, 'der Name'], [i.legalForm in legalForms, 'die Rechtsform'], [i.seat, 'der Sitz'], ...(i.registerNr || i.registerCourt || i.registerKind ? [[i.registerNr, 'die Registernummer'], [courts[i.registerCourt], 'das Registergericht'], [i.registerKind in registerKinds, 'das Register']] : [])]
  return [...missing, [i.street, 'die Straße'], [i.house, 'die Hausnummer'], [i.zip, 'die Postleitzahl'], [i.city, 'der Ort']].flatMap(([value, label]) => (value ? [] : [label as string]))
}

export const fileKinds = { assets: 'Vermögensverzeichnis', entry: 'Eintragung in das Schuldnerverzeichnis' } as const
export type FileKind = keyof typeof fileKinds
/** What happens to an entry the court already has. */
export const changes = { correct: 'Korrektur, weil sich etwas geändert hat', correctWrong: 'Korrektur, weil die Angaben von Anfang an falsch waren', remove: 'Löschung, weil der Grund weggefallen ist', removeWrong: 'Löschung, weil die Einlieferung von Anfang an falsch war' } as const
export type Change = keyof typeof changes
const changeCodes: Record<Change, string> = { correct: 'Korrektur', correctWrong: 'Korrektur irriger Eintrag', remove: 'Löschung', removeWrong: 'Löschung irriger Eintrag' }
const reasonCodes: Record<EntryReason, string> = { absent: 'Nichtabgabe der Vermögensauskunft', hopeless: 'Gläubigerbefriedigung ausgeschlossen', unpaid: 'Gläubigerbefriedigung nicht nachgewiesen' }
const messages = {
  entry: { tag: 'nachricht.vstr.schuldnerverzeichnis.eintragung.korrektur.0900003', event: '100', area: '032', answer: '0900004' },
  assets: { tag: 'nachricht.vstr.vermoegensverzeichnis.uebermittlung.korrektur.0900006', event: '103', area: '042', answer: '0900007' },
} as const
/** Lists that stand outside of the schema, with the versions of 30 December 2026. */
const lists = { gerichte: '3.7', sachgebiet: '2.6', rollenbezeichnung: '3.7', ereignis: '1.14' } as const

export interface CourtFile {
  kind: FileKind
  version: string
  /** UUID, version 4; the answer names it. */
  id: string
  /** Date and time without a zone. */
  at: string
  court: string
  sender: { name: string; place: string }
  ref: string
  /** Number the court gave; null for something new. */
  number: string | null
  change: Change | null
  /** Day of the order, or of the list of assets. */
  day: IsoDate
  reason: EntryReason | null
  /** Name of the PDF with the list of assets. */
  paper: string
  /** A new disclosure although there is one of the last two years. */
  again: boolean
  debtor: Identity
  program: { name: string; version: string }
}

const t = (name: string, ...children: XmlValue[]): XmlNode => el(`tns:${name}`, null, ...children)
/** The courts take 120 signs in a field. */
const text = (name: string, value: string, most = 120) => { const clean = official(value, most); return clean ? t(name, clean) : null }
const code = (name: string, value: string) => t(name, el('code', null, value))
const listed = (name: string, list: keyof typeof lists, value: string) => el(`tns:${name}`, { listURI: `urn:xoev-de:xjustiz:codeliste:gds.${list}`, listVersionID: lists[list] }, el('code', null, value))
const letters = (value: string) => official(value, 120).replace(/[^\p{L} ',.-]/gu, '').trim()

function debtorNode(d: Identity): XmlNode {
  const address = t('anschrift', code('anschriftstyp', d.person ? '017' : '003'), text('strasse', d.street), text('hausnummer', d.house), text('postleitzahl', d.zip), text('ort', d.city))
  if (d.person) return t('natuerlichePerson',
    t('vollerName', t('vorname', letters(d.firstName)), t('nachname', letters(d.lastName)), letters(d.birthName) && t('geburtsname', letters(d.birthName))),
    t('geburt', d.birthDate && t('geburtsdatum', d.birthDate), d.birthPlace && t('geburtsort', text('ort', d.birthPlace))),
    code('geschlecht', String(d.gender)), address, d.guarded && t('auswahl_auskunftssperre', t('auskunftssperre.vorhanden', 'true')),
  )
  return t('organisation',
    t('bezeichnung', text('bezeichnung.aktuell', d.lastName)),
    t('angabenZurRechtsform', el('tns:rechtsform', { listURI: 'urn:xoev-de:xunternehmen:codeliste:rechtsformen', listVersionID: '2.4' }, el('code', null, d.legalForm))),
    t('sitz', text('ort', d.seat)),
    d.registerNr && t('registereintragung', t('auswahl_registerbehoerde', t('inlaendischesRegistergericht', listed('gericht', 'gerichte', d.registerCourt), code('registerart', d.registerKind))), text('registernummer', d.registerNr)),
    address,
  )
}
/** 002, 003, 001: Herr, Frau, both; 005: GmbH & Co. KG; 006: other companies. */
const salutation = (d: Identity) => (d.person ? ({ 1: '002', 2: '003', 3: '001', 0: '001' } as const)[d.gender] : /^112[24]/.test(d.legalForm) ? '005' : '006')

export function courtFile(f: CourtFile): string {
  const m = messages[f.kind]
  const problems = identityProblems(f.debtor)
  if (problems.length) throw new RangeError(`Es fehlen: ${problems.join(', ')}.`)
  if (!f.number !== !f.change) throw new RangeError('Zu einer Korrektur oder Löschung gehört die Verfahrensnummer des Gerichts.')
  const number = f.number ?? 'neu'
  const ref = (name: string, value: string) => t(name, t('auswahl_aktenzeichen', text('aktenzeichen.freitext', value)))
  const instance = (nr: 1 | 2, who: XmlNode, value: string) => t('instanzdaten', t('instanznummer', nr), listed('sachgebiet', 'sachgebiet', m.area), t('auswahl_instanzbehoerde', who), ref('aktenzeichen', value))
  const authority = t('vollstreckungsbehoerde', text('name', f.sender.name), text('ort', f.sender.place))
  const change = f.change && code('korrekturLoeschung', changeCodes[f.change])
  return xml(el(`tns:${m.tag}`, { 'xmlns:tns': 'http://www.xjustiz.de' },
    el('tns:nachrichtenkopf', { xjustizVersion: f.version },
      t('erstellungszeitpunkt', f.at),
      t('absender', t('informationen', t('auswahl_kommunikationspartner', text('sonstige', f.sender.name))), text('aktenzeichen', f.ref), t('eigeneNachrichtenID', f.id)),
      t('empfaenger', t('informationen', t('auswahl_kommunikationspartner', listed('gericht', 'gerichte', f.court))), t('auswahl_aktenzeichen', f.number ? text('aktenzeichen.freitext', f.number) : t('aktenzeichen.neu', 'true'))),
      listed('ereignis', 'ereignis', m.event),
      t('herstellerinformation', t('nameDesProdukts', f.program.name), t('herstellerDesProdukts', `${f.program.name}, freie Software`), t('version', f.program.version)),
    ),
    t('grunddaten', t('verfahrensdaten', t('verfahrensnummer', number),
      instance(1, text('sonstige', f.sender.name)!, f.ref), instance(2, listed('gericht', 'gerichte', f.court), number),
      t('beteiligung', t('rolle', t('rollennummer', 1), listed('rollenbezeichnung', 'rollenbezeichnung', '143')), t('beteiligter', t('beteiligtennummer', 1), t('auswahl_beteiligter', debtorNode(f.debtor)))),
    )),
    t('fachdaten',
      f.kind === 'entry'
        ? t('eintragungsanordnung', t('auswahl_anordnungsbehoerde.eintragungsgrund', t('anordnung.gerichtsvollzieherVollstreckungsbehoerde', t('auswahl_gerichtsvollzieherVollstreckungsbehoerde', authority), code('eintragungsgrund.gerichtsvollzieherVollstreckungsbehoerde', reasonCodes[f.reason!]))), ref('aktenzeichen.eintragungsanordnung', f.ref), t('datumDerEintragungsanordnung', f.day), change)
        : t('uebermittlung.vermoegensverzeichnis', t('auswahl_anordnendeStelle', authority), ref('aktenzeichen.anordnendeStelle', f.ref), t('datumDesVermoegensverzeichnisses', f.day), code('artDesVermoegensverzeichnisses', f.number && f.again ? 'Erneute Vermögensauskunft' : 'Neue Vermögensauskunft'), change, t('dokumentenname', f.paper)),
      t('beteiligter.zusatz', t('beteiligter.referenz', t('ref.beteiligtennummer', 1)), code('anrede', salutation(f.debtor)), f.debtor.trade && text(f.debtor.person ? 'person.handelndUnter' : 'organisation.namenszusatz', f.debtor.trade, f.debtor.person ? 360 : 120)),
    ),
  ))
}

export interface CourtAnswer {
  kind: FileKind | null
  /** Message of ours it answers. */
  answers: string
  at: IsoDate | null
  /** The court has the entry; `held`: it waits for the decision on an objection of the debtor. */
  state: 'entered' | 'held' | 'refused'
  code: string
  text: string
  number: string
}
/** Reads what the court sends back; 001 is entered, 008 waits, everything else has to be sent again. */
export function readAnswer(source: string): CourtAnswer {
  if (source.length > 2_000_000) throw new RangeError('Die Datei ist zu groß für eine Antwort des Gerichts.')
  const body = source.replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(/<(\/?)[A-Za-z][\w-]*:(?=[A-Za-z])/g, '<$1')
  const tag = /<nachricht\.vstr\.[\w.]*?\.(09000\d\d)[\s>]/.exec(body)?.[1]
  if (!tag) throw new RangeError('Die Datei ist keine Antwort eines zentralen Vollstreckungsgerichts. Bitte wählen Sie die xjustiz_nachricht.xml aus seiner Nachricht.')
  const head = inner(body, 'nachrichtenkopf')
  const field = (from: string, name: string, most = 500) => plain(inner(from, name)).slice(0, most)
  const at = /^\d{4}-\d\d-\d\d/.exec(field(head, 'erstellungszeitpunkt'))?.[0] ?? null
  const answers = field(inner(head, 'empfaenger'), 'fremdeNachrichtenID', 60).toLowerCase()
  const facts = inner(body, 'fachdaten')
  if (tag === '0900008') return { kind: null, answers, at, state: 'refused', code: '', text: field(facts, 'fehlertext', 2000), number: '' }
  const kind = (Object.keys(messages) as FileKind[]).find((k) => messages[k].answer === tag)
  if (!kind) throw new RangeError('Das ist die Nachricht an das Gericht oder eine andere, nicht seine Antwort.')
  const result = inner(facts, 'ergebnisDerVerarbeitung')
  const [, nr = '', words = ''] = /^(\d{3})\s*(.*)$/s.exec(field(inner(result, 'ergebnis.code'), 'code')) ?? []
  const more = field(result, 'ergebnis.ergaenzenderFehlertext', 2000)
  const number = field([...elements(body, 'verfahrensdaten')][0] ?? '', 'verfahrensnummer', 30)
  return { kind, answers, at, state: nr === '001' ? 'entered' : nr === '008' ? 'held' : 'refused', code: nr, text: [words, more].filter(Boolean).join('. '), number: validNumber(number) ? number : '' }
}
/** Six signs of the court, ten digits and a check digit. The digit is left to the court: the example in its own documentation breaks the rule given there. */
export const validNumber = (number: string): boolean => /^[A-Z]\d{4}[A-Z]\d{11}$/.test(number) && Object.values(centralCourts).includes(number.slice(0, 6))
