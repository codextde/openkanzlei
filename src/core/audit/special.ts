import data from '../../data/stiftungsrecht.json' with { type: 'json' }
import type { SizeClass } from '../closing/size.ts'
import { addMonths, endOfMonth, formatDate, type IsoDate } from '../dates.ts'
import type { Cents } from '../money.ts'
import type { Position } from './programme.ts'

/** Audits that ask for more than the accounts: cooperatives (§§ 53, 53a GenG), foundations (state law), merchants under the PublG. Read on 29 December 2026. */
export interface CooperativeFacts {
  total: Cents
  revenue: Cents
  size: SizeClass
  /** The articles oblige members to pay in more (Nachschusspflicht). */
  further: boolean
  /** Loans of members after § 21b GenG in the audit period. */
  loans: boolean
  /** The audit before this one; the first audit is always a full one (§ 53a Abs. 3 GenG). */
  last: 'none' | 'full' | 'simple'
  /** Papers are missing or the members decided for a full audit (§ 53a Abs. 3 GenG). */
  complete?: boolean
}
export interface CooperativeScope {
  /** Every year instead of every second one (§ 53 Abs. 1 Satz 2). */
  yearly: boolean
  /** The accounts are part of it (§ 53 Abs. 2). */
  accounts: boolean
  /** Only a look at the papers (§ 53a). */
  simple: boolean
  /** With an opinion after § 322 HGB (§ 58 Abs. 2). */
  opinion: boolean
}
export function cooperativeScope(f: CooperativeFacts): CooperativeScope {
  const yearly = f.total > 2_000_000_00
  const accounts = f.total > 1_500_000_00 && f.revenue > 3_000_000_00
  return { yearly, accounts, simple: f.size === 'kleinst' && !yearly && !accounts && !f.further && !f.loans && f.last === 'full' && !f.complete, opinion: f.size === 'gross' }
}

export interface FoundationRule {
  act: string
  accounts: string
  months: number | null
  monthsWithReport?: number
  prepare?: number
  audit: string | null
  wide: boolean
  effect: 'replaces' | 'beside' | 'may' | null
  demand?: string
  checked?: boolean
  note?: string
}
export const foundationRule = (state: string): FoundationRule | null => (data.states as Record<string, FoundationRule>)[state] ?? null
const law = (r: FoundationRule, section: string) => `${section.replace(/ a\. F\.$/, '')} ${r.act}${section.endsWith('a. F.') ? ' in der Fassung bis 24.04.2025' : ''}`
/** Section that widens the audit, for the opinion. */
export const foundationLaw = (r: FoundationRule | null): string | null => (r?.audit && r.wide ? law(r, r.audit) : null)

const foundationDue = (end: IsoDate) => (months: number) => formatDate(endOfMonth(addMonths(end, months)))
/** The rule in words, as pairs for the page. */
export function foundationFacts(r: FoundationRule, end: IsoDate): [string, string][] {
  const due = foundationDue(end)
  return [
    ['Gesetz', r.act],
    ['Unterlagen für die Aufsicht', `${r.months === null ? 'nur auf Verlangen' : `bis ${due(r.months)}${r.monthsWithReport ? `, mit Prüfungsbericht bis ${due(r.monthsWithReport)}` : ''}`} (${law(r, r.accounts)})`],
    ...(r.prepare ? [['Aufstellen', `bis ${due(r.prepare)}`] as [string, string]] : []),
    ['Prüfung', r.audit ? `${r.wide ? 'auch Grundstockvermögen und Verwendung der Mittel' : 'Umfang nach dem Auftrag'} (${law(r, r.audit)})` : 'im Gesetz nicht näher geregelt'],
    ...(r.demand ? [['Behörde kann prüfen lassen', law(r, r.demand)] as [string, string]] : []),
  ]
}

const whole = (key: string, title: string, aim: string, steps: string[], risk?: Position['risk']): Position => ({ key, title, aim, steps, ...(risk ? { risk } : {}) })
const cooperative = [
  whole('coopPurpose', 'Förderzweck und Mitglieder', 'Die Genossenschaft fördert ihre Mitglieder auf zulässige Weise und weiß, wer ihre Mitglieder sind (§§ 1, 30 GenG).', [
    'Förderzweck der Satzung mit dem vergleichen, was die Genossenschaft im Prüfungszeitraum getan hat. Festhalten, wie die Mitglieder gefördert wurden; der Bericht nimmt dazu Stellung (§ 58 Abs. 1 GenG).',
    'Geschäfte mit Nichtmitgliedern und Beteiligungen ansehen: Lässt die Satzung sie zu, und dienen sie den Mitgliedern (§ 1 Abs. 2, § 8 Abs. 1 Nr. 5 GenG)?',
    'Mitgliederliste mit Beitritten, Kündigungen und Geschäftsanteilen einer Stichprobe abgleichen (§ 30 GenG).',
  ]),
  whole('coopManagement', 'Geschäftsführung', 'Vorstand, Aufsichtsrat und Generalversammlung haben getan, was Gesetz und Satzung von ihnen verlangen.', [
    'Zusammensetzung und Bestellung von Vorstand und Aufsichtsrat mit Satzung und Register vergleichen (§§ 9, 24 GenG).',
    'Niederschriften von Vorstand, Aufsichtsrat und Generalversammlung des Prüfungszeitraums lesen. Wichtige Geschäfte: Gab es den nötigen Beschluss, und wurde er umgesetzt?',
    'Fristen und Beschlüsse der Generalversammlung prüfen: Feststellung, Ergebnisverwendung und Entlastung in den ersten sechs Monaten (§ 48 GenG).',
    'Überwachung durch den Aufsichtsrat nachvollziehen: Berichte des Vorstands, eigene Prüfungen, Bericht an die Generalversammlung (§ 38 GenG).',
    'Geschäfte mit Mitgliedern des Vorstands und des Aufsichtsrats auf übliche Bedingungen und Zustimmung prüfen.',
    'Beanstandungen der letzten Prüfung: Was wurde daraus?',
  ], { title: 'Geschäfte gehen über Satzung oder Beschlüsse hinaus', likelihood: 1, impact: 3, response: 'Wichtige Verträge des Zeitraums mit Satzung und Niederschriften vergleichen' }),
  whole('coopFacilities', 'Einrichtungen', 'Organisation, Rechnungswesen und Kontrollen passen zu Größe und Geschäft.', [
    'Aufbau, Zuständigkeiten und Vertretung aufnehmen: Wer bestellt, wer zahlt, wer kontrolliert?', 'Buchführung, Planung und Berichte an den Aufsichtsrat ansehen: rechtzeitig und verständlich (§ 33 Abs. 1 GenG)?', 'Umgang mit Risiken, Versicherungen und Datensicherung erfragen und an einem Beispiel nachvollziehen.',
  ]),
  whole('coopAssets', 'Vermögenslage', 'Das Vermögen ist geordnet, und die Genossenschaft kann ihre Verpflichtungen erfüllen.', [
    'Eigenkapital, Ergebnis und Zahlungsfähigkeit über mehrere Jahre ansehen und die Veränderung erklären.', 'Verlust, den Rücklagen und die Hälfte der Geschäftsguthaben nicht decken: Wurde die Generalversammlung einberufen (§ 33 Abs. 3 GenG)?',
    'Zuführung zur gesetzlichen Rücklage und Mindestkapital mit der Satzung vergleichen (§ 7 Nr. 2, § 8a GenG).', 'Geschäftsguthaben ausgeschiedener Mitglieder: richtig berechnet und rechtzeitig ausgezahlt (§ 73 GenG)?', 'Darlehen von Mitgliedern: Zweck, Höchstbeträge und Zinssatz eingehalten (§ 21b GenG)?',
  ]),
]
const cooperativeEnd = whole('coopReport', 'Bericht und Verfahren', 'Der Prüfungsverband hat die Regeln für Prüfung und Bericht eingehalten (§§ 55 bis 59 GenG). Ohne Aufsichtsrat steht an der Stelle seines Vorsitzes die Person, die die Generalversammlung bevollmächtigt hat (§ 57 Abs. 6 GenG).', [
  'Ausschlussgründe bei allen prüfen, die das Ergebnis beeinflussen können (§ 55 Abs. 2 GenG).', 'Beginn der Prüfung dem Vorsitz des Aufsichtsrats angezeigt (§ 57 Abs. 2 GenG).', 'Wichtige Feststellungen sofort dem Vorsitz des Aufsichtsrats mitgeteilt, sonst vermerken, dass es keine gab (§ 57 Abs. 3 GenG).',
  'Voraussichtliches Ergebnis in gemeinsamer Sitzung von Vorstand und Aufsichtsrat berichtet (§ 57 Abs. 4 GenG).', 'Namen und Sitz des Prüfungsverbands auf der Internetseite oder den Geschäftsbriefen gefunden (§ 54 GenG).', 'Bericht für Vorstand und Vorsitz des Aufsichtsrats vorbereitet, dazu das zusammengefasste Ergebnis für die Mitglieder (§ 58 Abs. 3, § 59 Abs. 1 GenG).',
])
const cooperativeSimple = [
  whole('coopPapers', 'Unterlagen der vereinfachten Prüfung', 'Alle Unterlagen für den Prüfungszeitraum liegen vor und sind durchgesehen (§ 53a Abs. 2 GenG).', [
    'Aufforderung mit dem Prüfungszeitraum verschickt; die Unterlagen kommen binnen zwei Monaten in Textform.', 'Satzung in der geltenden Fassung oder Erklärung des Vorstands, dass sie sich nicht geändert hat.', 'Festgestellte Jahresabschlüsse des Prüfungszeitraums.', 'Nachweis, dass die Jahresabschlüsse im Unternehmensregister stehen oder dorthin übermittelt wurden.',
    'Mitgliederliste.', 'Niederschriften der Beschlüsse von Generalversammlung, Vorstand und Aufsichtsrat.', 'Erklärung zu Vermögensanlagen, die den Mitgliedern angeboten wurden; sonst entfällt der Schritt.',
  ]),
  whole('coopDoubts', 'Anhaltspunkte', 'Es ist festgestellt, ob etwas an geordnetem Vermögen oder ordnungsmäßiger Geschäftsführung zweifeln lässt (§ 53a Abs. 1 GenG).', [
    'Abschlüsse durchsehen: Verluste, sinkendes Eigenkapital, knappe Zahlungsmittel, große Forderungen gegen Organmitglieder?', 'Niederschriften durchsehen: fehlende Beschlüsse, überschrittene Fristen, Streit über die Geschäftsführung?', 'Förderzweck: Was hat die Genossenschaft im Zeitraum für ihre Mitglieder getan (§ 58 Abs. 1 GenG)?',
    'Fehlen Unterlagen, kann der Prüfungsverband vollständig prüfen. Gibt es Anhaltspunkte, kann die Generalversammlung eine vollständige Prüfung beschließen (§ 53a Abs. 3 GenG).',
  ]),
]

const foundation = (r: FoundationRule | null, end: IsoDate): Position[] => {
  const due = foundationDue(end)
  const effect = { replaces: 'Der Prüfungsbericht tritt an die Stelle der Jahresrechnung.', beside: 'Der Prüfungsbericht geht neben der Jahresrechnung an die Behörde; selbst prüft sie die Jahresrechnung dann in der Regel nicht.', may: 'Mit einem solchen Bericht kann die Behörde auf eine eigene Prüfung verzichten.' }
  return [
    whole('stiftCapital', 'Erhaltung des Grundstockvermögens', 'Das Grundstockvermögen ist ungeschmälert erhalten und getrennt nachgewiesen (§§ 83b, 83c BGB).', [
      'Grundstockvermögen herleiten: gewidmetes Vermögen, Zustiftungen und was die Stiftung selbst dazu bestimmt hat (§ 83b Abs. 2 BGB). Mit Stiftungsgeschäft, Satzung und Vorjahr abstimmen.', 'Maßstab der Erhaltung feststellen, den Satzung oder Anlagerichtlinie vorgeben, und den Vergleich zum Stichtag nachrechnen.',
      'Umschichtungen: Gewinne und Verluste getrennt erfasst? Für den Zweck verwendet werden dürfen Zuwächse nur, wenn die Satzung es nicht ausschließt und das Grundstockvermögen erhalten bleibt (§ 83c Abs. 1 Satz 3 BGB).', 'Verbrauch eines Teils: Erlaubt ihn die Satzung oder eine Ausnahme der Behörde, und steht fest, wie er aufgefüllt wird (§ 83c Abs. 2, 3 BGB)?',
      'Vermögen der Stiftung ist von fremdem Vermögen getrennt (§ 83b Abs. 4 BGB); Depot- und Bankauszüge lauten auf die Stiftung.',
    ], { title: 'Grundstockvermögen ist geschmälert, ohne dass es auffällt', likelihood: 2, impact: 3, response: 'Herleitung über alle Jahre seit der Errichtung mit den Buchwerten und Kurswerten vergleichen' }),
    whole('stiftUse', 'Satzungsgemäße Verwendung der Mittel', 'Nutzungen und Zuwendungen sind für den Stiftungszweck verwendet oder zulässig zurückgelegt.', [
      'Mittel des Jahres zusammenstellen: Nutzungen des Vermögens, Spenden, Zuschüsse, Reste aus Vorjahren.', 'Leistungen in einer Stichprobe prüfen: Satzungszweck, Beschluss des zuständigen Organs, Zahlung, Nachweis der Verwendung.', 'Zuwendungen mit Auflagen einzeln verfolgen.', 'Rücklagen: Grund, Beschluss und Höhe; bei steuerbegünstigten Stiftungen nach § 62 AO.',
      'Verwaltungskosten und Vergütungen der Organmitglieder mit der Satzung vergleichen; ohne Regelung sind sie unentgeltlich tätig (§ 84a Abs. 1 BGB).',
    ]),
    whole('stiftReport', 'Vorlage bei der Stiftungsaufsicht', 'Die Aufsicht bekommt, was das Landesrecht verlangt, und zwar rechtzeitig.', [
      ...(!r ? ['Im Stiftungsgesetz des Landes nachsehen, was bis wann vorzulegen ist und worauf sich die Prüfung erstrecken muss.'] : [
        ...(r.prepare ? [`Jahresrechnung mit Vermögensübersicht und Bericht über die Erfüllung des Stiftungszwecks bis ${due(r.prepare)} aufgestellt (${r.act}).`] : []),
        r.months === null ? `Jahresrechnung, Vermögensübersicht und Bericht über die Erfüllung des Stiftungszwecks liegen für den Fall bereit, dass die Behörde sie verlangt (${law(r, r.accounts)}).` : `Jahresrechnung, Vermögensübersicht und Bericht über die Erfüllung des Stiftungszwecks bis ${due(r.months)} vorlegen${r.monthsWithReport ? `, mit Prüfungsbericht bis ${due(r.monthsWithReport)}` : ''} (${law(r, r.accounts)}).`,
        ...(r.audit ? [`${r.wide ? `Der Auftrag erstreckt sich auch auf die Erhaltung des Grundstockvermögens und die satzungsgemäße Verwendung der Mittel (${law(r, r.audit)}).` : `Umfang des Auftrags mit ${law(r, r.audit)} abgleichen.`}${r.effect ? ` ${effect[r.effect]}` : ''}`] : []),
        ...(r.demand ? [`Hat die Behörde eine Prüfung angeordnet oder Unterlagen verlangt (${law(r, r.demand)})?`] : []), ...(r.note ? [r.note] : []),
      ]),
      'Änderungen bei Organen, Vertretung und Satzung sind der Aufsicht angezeigt oder von ihr genehmigt.',
    ]),
  ]
}
const privateAssets = whole('private', 'Privatvermögen', 'Im Abschluss steht nur, was zum Unternehmen gehört (§ 5 Abs. 4, § 6 Abs. 2 PublG).', [
  'Vermögen und Schulden durchsehen: Gehört etwas privat dem Inhaber oder den Gesellschaftern?', 'Aufwendungen und Erträge auf private Anlässe durchsehen, auch Zinsen, Versicherungen und Steuern der Personen.', 'Bleibt die Gewinn- und Verlustrechnung im Haus: Ist die Anlage zur Bilanz vollständig (§ 5 Abs. 5 Satz 3 PublG)?',
])

export interface SpecialAudit {
  cooperative: (CooperativeScope & { withAccounts: boolean }) | null
  foundation: { rule: FoundationRule | null } | null
  privateAssets: boolean
}
/** The areas of one audit, in the order of the work. */
export function programmeOf(usual: Position[], s: SpecialAudit, end: IsoDate): Position[] {
  if (s.cooperative?.simple) return cooperativeSimple
  if (s.cooperative) return [...(s.cooperative.withAccounts ? usual : usual.filter((p) => p.key === 'later' || p.key === 'concern')), ...cooperative, cooperativeEnd]
  return [...usual, ...(s.foundation ? foundation(s.foundation.rule, end) : []), ...(s.privateAssets ? [privateAssets] : [])]
}
/** Titles and aims for areas already on file. */
export const specialPositions: Position[] = [...cooperativeSimple, ...cooperative, cooperativeEnd, ...foundation(null, '2026-12-31'), privateAssets]
