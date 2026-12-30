import type { HearingKind } from './labels.ts'
import { elements, inner, plain } from './library/markup.ts'
import { courts, documentKinds } from './xjustiz.ts'

/** What a message from the courts says about itself: XJustiz 3.5 to 4.x, also the returned Empfangsbekenntnis. */
export interface ReceivedRecord {
  version: string
  id: string
  /** Message of ours that this one answers. */
  answers: string
  at: string | null
  sender: string
  /** Code of the court. */
  court: string | null
  theirRef: string
  ourRef: string
  area: string
  title: string
  urgent: boolean
  documents: { files: string[]; title: string; kind: string; date: string | null; /** The court wants an Empfangsbekenntnis. */ receipt: boolean }[]
  hearings: { at: string; kind: HearingKind; label: string; place: string }[]
  /** Only in a returned Empfangsbekenntnis. */
  receipt: { day: string | null; refused: string } | null
}
const sizes = { letters: 8_000_000, documents: 1000, hearings: 50 }

const settlement = ['014', '015', '016']
const evidence = ['006', '007', '008', '010', '037']
/** Hearings as the list GDS.Terminsart calls them; what is missing here is called a hearing. */
const hearingNames: Record<string, string> = { '002': 'Anhörung', '006': 'Beweisaufnahme', '009': 'Erörterung des Sach- und Streitstandes', '014': 'Güteverhandlung', '015': 'Güteverhandlung und mündliche Verhandlung', '016': 'Güteverhandlung und früher erster Termin', '019': 'Hauptverhandlung', '021': 'Früher erster Termin', '022': 'Haupttermin', '031': 'Verkündung einer Entscheidung', '036': 'Videoverhandlung' }
/** 1 to 3 of the list EEB.StoerungsID */
const refusals: Record<string, string> = { 1: 'Zustellungsempfänger nicht am Verfahren beteiligt', 2: 'Inhalt der Sendung unklar oder unvollständig', 3: 'Zertifikatsprüfung fehlgeschlagen' }

const day = (text: string) => (/^\d{4}-\d\d-\d\d/.test(text) ? text.slice(0, 10) : null)
export function readRecord(source: string): ReceivedRecord {
  if (source.length > sizes.letters) throw new RangeError('Der Strukturdatensatz ist zu groß für diese Datei.')
  // Every program picks its own prefix for the namespace.
  const xml = source.replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(/<(\/?)[A-Za-z][\w-]*:(?=[A-Za-z])/g, '<$1')
  const head = inner(xml, 'nachrichtenkopf')
  const version = /<nachrichtenkopf\s[^<>]*?xjustizVersion\s*=\s*["']([\d.]{1,20})["']/.exec(xml)?.[1]
  if (!head || !version) throw new RangeError('Die Datei ist kein Strukturdatensatz im Format XJustiz.')
  const field = (from: string, name: string, most = 300) => plain(inner(from, name)).slice(0, most)
  const code = (from: string, name: string) => /^[\w.-]{1,20}$/.exec(field(inner(from, name), 'code'))?.[0] ?? ''

  const [from, to] = [inner(head, 'absender'), inner(head, 'empfaenger')]
  const court = code(from, 'gericht') || code(head, 'absender.gericht')
  const basics = inner(xml, 'verfahrensdaten')
  const instance = inner(basics, 'instanzdaten')
  const receipt = /<nachricht\.eeb\.zuruecklaufend\.\d+[\s>]/.test(xml) ? inner(xml, 'fachdaten') : ''
  const documents: ReceivedRecord['documents'] = []
  for (const doc of elements(inner(xml, 'schriftgutobjekte'), 'dokument')) {
    if (documents.length === sizes.documents) break
    const facts = inner(doc, 'xjustiz.fachspezifischeDaten')
    documents.push({
      files: [...elements(facts, 'dateiname')].slice(0, 20).map((f) => baseName(plain(f))).filter(Boolean),
      title: field(facts, 'anzeigename', 160), kind: documentKinds[code(facts, 'dokumentklasse')] ? code(facts, 'dokumentklasse') : '001', date: day(field(doc, 'datumDesSchreibens')), receipt: field(facts, 'ruecksendungEEB.erforderlich') === 'true',
    })
  }
  const hearings: ReceivedRecord['hearings'] = []
  for (const h of elements(basics, 'terminsdaten')) {
    const kind = code(h, 'terminsart')
    const place = inner(h, 'auswahl_terminsort')
    const where = [field(place, 'beschreibung'), field(place, 'gebaeude'), [field(place, 'strasse'), field(place, 'hausnummer')].filter(Boolean).join(' '), [field(place, 'postleitzahl'), field(place, 'ort')].filter(Boolean).join(' '), field(place, 'raum') && `Raum ${field(place, 'raum')}`].filter(Boolean).join(', ')
    for (const time of elements(h, 'terminszeit')) {
      const [date, clock] = [day(field(time, 'terminsdatum')), /^([01]\d|2[0-3]):[0-5]\d/.exec(field(time, 'terminsuhrzeit'))?.[0]]
      if (!date || !clock || hearings.length === sizes.hearings) continue
      hearings.push({ at: `${date}T${clock}`, kind: settlement.includes(kind) ? 'settlement' : evidence.includes(kind) ? 'evidence' : kind === '031' ? 'verdict' : 'hearing', label: hearingNames[kind] ?? 'Mündliche Verhandlung', place: where.slice(0, 200) })
    }
  }
  const refused = field(receipt, 'stoerungsID')
  return {
    version, id: uuid(field(head, 'eigeneNachrichtenID')), answers: uuid(field(head, 'fremdeNachrichtenID')), at: day(field(head, 'erstellungszeitpunkt')),
    sender: courts[court] ?? (field(from, 'sonstige') || field(head, 'absender.sonstige') || (court && `Gericht ${court}`)), court: courts[court] ? court : null,
    theirRef: field(from, 'aktenzeichen', 80) || field(head, 'aktenzeichen.absender', 80), ourRef: field(to, 'aktenzeichen.freitext', 80) || field(head, 'aktenzeichen.empfaenger', 80),
    area: code(instance, 'sachgebiet'), title: field(instance, 'kurzrubrum'), urgent: code(head, 'sendungsprioritaet') === '001', documents, hearings,
    receipt: receipt ? { day: day(field(receipt, 'empfangsbestaetigung')), refused: refused ? [refusals[refused] ?? 'Zustellung gestört', field(receipt, 'stoerungsGrund')].filter(Boolean).join(': ') : '' } : null,
  }
}
export const baseName = (path: string): string => path.split(/[/\\]/).at(-1)!.trim().slice(0, 160)
const uuid = (text: string) => (/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(text) ? text.toLowerCase() : '')

const higher = /^(Oberlandes|Kammergericht|Bayerisches Oberstes|Brandenburgisches Oberlandes|Hanseatisches Oberlandes|Thüringer Oberlandes)/
const supreme = /^Bundes/
/** Periods that a paper from a court usually starts, the likeliest first. Keys of src/data/recht/fristen.json; the lawyer decides. */
export function periodsAfter(d: { kind: string; title: string }, area: string, sender: string): string[] {
  const is = (pattern: RegExp) => pattern.test(d.title)
  if (area === '023' || is(/Mahnbescheid|Vollstreckungsbescheid/)) return is(/Vollstreckungsbescheid/) ? ['einspruchVb'] : ['widerspruchMb', 'antragVb']
  if (area === '037') return is(/Strafbefehl/) ? ['strafbefehl'] : d.kind === '006' ? ['berufungStpo'] : []
  if (area === '026') return ['bussgeld']
  if (area === '010') return d.kind === '007' ? ['beschwerdeFam', 'beschwerdeEa'] : []
  if (area === '054') return ['006', '021'].includes(d.kind) && !supreme.test(sender) ? ['revisionFgo'] : []
  if (area === '056') return ['006', '021'].includes(d.kind) ? ['zulassungVwgo'] : []
  if (area === '055') return []
  if (d.kind === '006') {
    if (supreme.test(sender)) return []
    if (area === '053') return is(/Versäumnis/) ? ['einspruchArbg'] : ['berufungArbg']
    return is(/Versäumnis/) ? ['einspruchVu'] : higher.test(sender) ? ['revision', 'nzb'] : ['berufung', 'revision', 'nzb']
  }
  if (d.kind === '007') return ['sofortigeBeschwerde', 'rechtsbeschwerde']
  if (d.kind === '003' && area !== '053') return is(/Berufung/) ? ['anschlussberufung'] : ['verteidigung', 'klageerwiderung']
  return []
}
