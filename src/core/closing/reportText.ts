import type { NoteBlock } from './notes.ts'

/** Text of the compilation report and of the management report; own wording, meant to be edited for every client. The words in single braces come from entity.ts. */
const all = ['kleinst', 'klein', 'mittel', 'gross']
const every = ['corporation', 'law264a', 'cooperative', 'merchant', 'voluntary']
const block = (section: 'auftrag' | 'lage', id: string, title: string, text: string, more: Partial<NoteBlock> = {}): NoteBlock => ({ id: `${section}.${id}`, section, title, text, sizes: all, legalForms: every, condition: 'always', ...more })
const legal = (id: string, text: string, legalForms: string[], more: Partial<NoteBlock> = {}) => block('auftrag', id, 'Rechtliche Verhältnisse', text, { legalForms, ...more })

const year = 'Das Geschäftsjahr läuft vom {{gj_beginn}} bis zum {{gj_ende}}.'
const inRegister = '{{firma}}, Sitz {{sitz}}, eingetragen im {register} beim {{registergericht}} unter {{registernummer}}.'

export const reportChapters: Record<string, string> = { auftrag: 'Erstellungsbericht', lage: 'Lagebericht' }
export const reportBlocks: NoteBlock[] = [
  block('auftrag', 'erteilung', 'Auftrag', '{Client} hat uns beauftragt, den Jahresabschluss zum {{stichtag}} aus den vorgelegten Unterlagen und den erteilten Auskünften zu erstellen. Der Auftrag umfasste die Abschlussbuchungen, die Aufstellung von Bilanz und Gewinn- und Verlustrechnung und die dazu nötigen Erläuterungen.', { condition: 'flag(auftrag_liegt_vor)' }),
  block('auftrag', 'grundlage', 'Grundlagen der Erstellung', 'Grundlage der Erstellung ist die {{herkunft_buchfuehrung}}{{unterlagen}}.'),
  block('auftrag', 'vollstaendig', 'Vollständigkeitserklärung', '{{erklaerung_von}} hat am {{erklaerung_datum}} schriftlich erklärt, dass die Unterlagen und Auskünfte vollständig sind.', { condition: 'flag(erklaerung_unterschrieben)' }),
  block('auftrag', 'umfang', 'Art und Umfang der Arbeiten', 'Unsere Arbeiten richteten sich nach den berufsständischen Grundsätzen für die Erstellung von Jahresabschlüssen.{{satz_keine_pruefung}}'),
  legal('rechtlich', `${inRegister} Das {capital} beträgt {{stammkapital}} EUR. ${year}`, ['corporation']),
  legal('rechtlich_eg', `${inRegister} Die {capital} betragen {{stammkapital}} EUR. ${year}`, ['cooperative']),
  legal('rechtlich_register', `${inRegister} ${year}`, ['law264a', 'ohg', 'kg', 'partg']),
  legal('rechtlich_person', `{{firma}}, {{sitz}}. ${year}`, ['einzelunternehmen', 'freiberufler', 'gbr', 'privat', 'kommune']),
  legal('rechtlich_verein', `{{firma}}, Sitz {{sitz}}. Das {capital} beträgt {{vermoegen}} EUR. ${year}`, ['verein']),
  legal('rechtlich_stiftung', `{{firma}}, Sitz {{sitz}}. Die Aufsicht führt: {{stiftungsaufsicht}}. Das {capital} beträgt {{stammkapital}} EUR. ${year}`, ['stiftung']),
  legal('rechtlich_betrieb', `{{firma}} ist ein Betrieb gewerblicher Art mit Sitz in {{sitz}}. Träger ist: {{traeger}}. Das {capital} beträgt {{vermoegen}} EUR. ${year}`, ['bga']),
  legal('rechtlich_eintrag', 'Eingetragen beim {{registergericht}} unter {{registernummer}}.', ['einzelunternehmen', 'freiberufler', 'gbr', 'verein', 'stiftung', 'bga'], { title: 'Register', condition: 'value(registernummer)' }),
  block('auftrag', 'steuerlich', 'Steuerliche Verhältnisse', 'Zuständig ist das Finanzamt {{finanzamt}}, Steuernummer {{steuernummer}}.'),
  block('auftrag', 'vorbehalt', 'Bescheide', 'Unter dem Vorbehalt der Nachprüfung stehen: {{bescheide_vorbehalt}}.', { condition: 'flag(bescheide_vorbehalt)' }),
  block('auftrag', 'ertrag', 'Ertragslage', 'Die Umsatzerlöse betrugen {{umsatz}} EUR (Vorjahr {{umsatz_vj}} EUR). Das Jahresergebnis beträgt {{ergebnis_signiert}} EUR nach {{ergebnis_signiert_vj}} EUR im Vorjahr.'),
  block('auftrag', 'vermoegen', 'Vermögens- und Finanzlage', 'Die Bilanzsumme beträgt {{bilanzsumme}} EUR (Vorjahr {{bilanzsumme_vj}} EUR). Das Eigenkapital beläuft sich auf {{eigenkapital}} EUR, das sind {{ek_quote}} % der Bilanzsumme. Den kurzfristigen Verbindlichkeiten von {{verb_bis_1j}} EUR stehen flüssige Mittel von {{fluessige_mittel}} EUR gegenüber.'),
  block('lage', 'grundlagen', 'Grundlagen {venture.gen}', '{Client.nom} ist tätig im Bereich {{branche}}. Sitz ist {{sitz}}. {{geschaeftsmodell}}'),
  block('lage', 'rahmen', 'Gesamtwirtschaftliche und branchenbezogene Rahmenbedingungen', '{{rahmenbedingungen}}'),
  block('lage', 'verlauf', 'Geschäftsverlauf', 'Die Umsatzerlöse veränderten sich von {{umsatz_vj}} EUR auf {{umsatz}} EUR. {{geschaeftsverlauf}}'),
  block('lage', 'ertragslage', 'Ertragslage', 'Das Geschäftsjahr schließt mit einem {{ergebnis_bezeichnung}} von {{ergebnis}} EUR. Der Materialaufwand betrug {{material}} EUR, der Personalaufwand {{personal}} EUR.'),
  block('lage', 'finanzlage', 'Finanzlage', 'Die flüssigen Mittel betrugen zum Stichtag {{fluessige_mittel}} EUR. Verbindlichkeiten von {{verb_bis_1j}} EUR sind innerhalb eines Jahres fällig. {{zahlungsfaehigkeit}}'),
  block('lage', 'vermoegenslage', 'Vermögenslage', 'Die Bilanzsumme beträgt {{bilanzsumme}} EUR (Vorjahr {{bilanzsumme_vj}} EUR). Die Eigenkapitalquote liegt bei {{ek_quote}} %.'),
  block('lage', 'leistung', 'Leistungsindikatoren', 'Wir steuern {venture.akk} vor allem über {{leistungsindikatoren}}. Im Durchschnitt waren {{mitarbeiter_gesamt}} Arbeitnehmer beschäftigt.'),
  block('lage', 'risiken', 'Chancen und Risiken', '{{chancen_risiken}}'),
  block('lage', 'prognose', 'Prognose', 'Für das kommende Geschäftsjahr erwarten wir {{prognose}}'),
]
