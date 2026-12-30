import { type Facts, holds } from '../closing/conditions.ts'
import { fillText, type Part } from '../closing/notes.ts'
import { groupNoteBlocks } from './groupNoteBlocks.ts'
import { groupReportBlocks } from './groupReportBlocks.ts'

export interface GroupBlock {
  id: string
  section: string
  law: string
  title: string
  /** Gaps as {{name}}, tables as {{table.name}}. */
  text: string
  /** Syntax of core/closing/conditions.ts; always when missing. */
  condition?: string
  /** Only the first fitting block of a group is used. */
  group?: string
  note?: string
}
export type GroupPaper = 'anhang' | 'lage'
export const groupPapers: Record<GroupPaper, { title: string; blocks: GroupBlock[]; sections: Record<string, string> }> = {
  anhang: {
    title: 'Konzernanhang', blocks: groupNoteBlocks,
    sections: {
      allgemein: 'Allgemeine Angaben', kreis: 'Konsolidierungskreis', konsolidierung: 'Konsolidierungsgrundsätze', methoden: 'Bilanzierungs- und Bewertungsmethoden', bilanz: 'Erläuterungen zur Konzernbilanz',
      guv: 'Erläuterungen zur Konzern-Gewinn- und Verlustrechnung', kapitalfluss: 'Erläuterungen zur Kapitalflussrechnung', sonstiges: 'Sonstige Angaben',
    },
  },
  lage: { title: 'Konzernlagebericht', blocks: groupReportBlocks, sections: { grundlagen: 'Grundlagen des Konzerns', wirtschaft: 'Wirtschaftsbericht', ausblick: 'Prognose, Chancen und Risiken' } },
}

/** Questions the books cannot answer. */
export const groupQuestions: Record<string, string> = {
  freiwillig: 'Stellt das Mutterunternehmen den Konzernabschluss freiwillig auf?', abwicklung: 'Ist das Mutterunternehmen in Liquidation?', ohne_mehrheit: 'Ist ein Unternehmen einbezogen, ohne dass die Mehrheit der Stimmrechte besteht?',
  nicht_einbezogen: 'Gibt es weitere Tochterunternehmen, die nicht einbezogen sind (§ 296 HGB)?', assoziiert: 'Gibt es assoziierte Unternehmen, die nicht unter „Unternehmen“ stehen?', gemeinschaft: 'Gibt es Gemeinschaftsunternehmen, die nicht unter „Unternehmen“ stehen?', beteiligungen: 'Gibt es weitere Beteiligungen?',
  einheitlich: 'Folgen die Abschlüsse aller einbezogenen Unternehmen den Methoden des Mutterunternehmens (§ 308 HGB)?', ungesichert: 'Sind alle Verbindlichkeiten des Konzerns ohne Sicherheiten?',
  schutzklausel: 'Lassen Sie Angaben zum Anteilsbesitz weg, weil sie erheblich schaden könnten?', uebergeordnet: 'Gehört das Mutterunternehmen selbst zu einem größeren Konzern?', zwischen_unwesentlich: 'Sind Zwischengewinne vorhanden, aber unwesentlich und deshalb nicht herausgerechnet?',
  methodenwechsel: 'Wurden Methoden gegenüber dem Vorjahr geändert?', fk_zinsen: 'Sind Zinsen in den Herstellungskosten enthalten?', sicherung: 'Gibt es Bewertungseinheiten (§ 254 HGB)?', eigene_anteile: 'Hält der Konzern eigene Anteile des Mutterunternehmens?',
  ausschuettungssperre: 'Unterliegt Eigenkapital einer Ausschüttungssperre (§ 268 Abs. 8 HGB)?', haftung: 'Haftet der Konzern für fremde Schulden, etwa aus Bürgschaften?', ausserbilanziell: 'Gibt es wesentliche Geschäfte außerhalb der Bilanz?',
  aussergewoehnlich: 'Gibt es Erträge oder Aufwendungen von außergewöhnlicher Größe oder Bedeutung?', periodenfremd: 'Gibt es wesentliche Posten, die in ein anderes Jahr gehören?', mindeststeuer: 'Unterliegt der Konzern der Mindeststeuer (Umsatz ab 750 Millionen Euro)?',
  verfuegung: 'Ist über Teile der flüssigen Mittel nicht frei zu verfügen?', unbar: 'Gab es wesentliche Investitionen oder Finanzierungen ohne Zahlung?', bezuege_schutz: 'Lassen Sie die Bezüge der Geschäftsführung weg, weil sie auf eine Person schließen lassen (§ 286 Abs. 4 HGB)?',
  organkredite: 'Haben Mitglieder der Geschäftsführung Vorschüsse oder Kredite erhalten?', geprueft: 'Wird der Konzernabschluss geprüft?', nahestehende: 'Gab es wesentliche marktunübliche Geschäfte mit nahestehenden Personen?', entwicklung: 'Betreibt der Konzern Forschung und Entwicklung?',
  finanzinstrumente: 'Sind Angaben zu Finanzinstrumenten nötig, etwa zu Derivaten?', investment: 'Hält der Konzern mehr als ein Zehntel an einem Investmentvermögen?', nachtrag: 'Ist nach dem Stichtag etwas von besonderer Bedeutung geschehen?',
  zweigstellen: 'Gibt es wesentliche Zweigniederlassungen?', nichtfinanziell: 'Sind nichtfinanzielle Leistungsindikatoren wichtig für das Verständnis?', kapitalmarkt: 'Ist ein Unternehmen des Konzerns kapitalmarktorientiert (§ 264d HGB)?',
}

/** A sentence that says nothing happened needs somebody who has said so; without an answer the block waits. */
export const decisiveQuestions = ['einheitlich', 'ungesichert', 'nachtrag', 'freiwillig'] as const

/** Tables a person fills in: heading and columns. */
export const ownTables: Record<string, { title: string; columns: string[] }> = {
  nicht_einbezogen: { title: 'Nicht einbezogene Tochterunternehmen', columns: ['Name', 'Sitz', 'Anteil in %', 'Grund nach § 296 HGB'] },
  assoziierte: { title: 'Assoziierte Unternehmen', columns: ['Name', 'Sitz', 'Anteil in %', 'Bewertung'] },
  gemeinschaft: { title: 'Gemeinschaftsunternehmen', columns: ['Name', 'Sitz', 'Anteil in %', 'Grund der Einbeziehung'] },
  beteiligungen: { title: 'Weitere Beteiligungen', columns: ['Name', 'Sitz', 'Anteil in %', 'Eigenkapital EUR', 'Letztes Ergebnis EUR'] },
  taetigkeiten: { title: 'Umsatz nach Tätigkeitsbereichen', columns: ['Tätigkeitsbereich', 'Umsatz EUR'] },
  maerkte: { title: 'Umsatz nach Märkten', columns: ['Markt', 'Umsatz EUR'] },
  arbeitnehmer: { title: 'Arbeitnehmer nach Gruppen', columns: ['Gruppe', 'Durchschnitt'] },
}

const labels: Record<string, string> = {
  mutter: 'Name des Mutterunternehmens', registergericht: 'Registergericht', registernummer: 'Registernummer', abwicklung_seit: 'Beginn der Liquidation', grund_beherrschung: 'Grund der Beherrschung', neue_toechter: 'Neu einbezogene Unternehmen', erworbene_mittel: 'Erworbene flüssige Mittel', wirkung_zugang: 'Wirkung des Zugangs auf Bilanz und Ergebnis', wirkung_abgang: 'Wirkung des Abgangs auf Bilanz und Ergebnis', abgegangene_mittel: 'Abgegangene flüssige Mittel',
  uebergeordneter_konzern: 'Name und Sitz des übergeordneten Mutterunternehmens', uebergeordneter_ort: 'Ort, an dem dessen Abschluss erhältlich ist', andere_stichtage: 'Unternehmen mit anderem Stichtag', firmenwert_jahre: 'Nutzungsdauer des Firmenwerts', firmenwert_grund: 'Begründung der Nutzungsdauer des Firmenwerts', unterschied_grund: 'Grund des Unterschiedsbetrags',
  offene_unterschiede: 'Offene Unterschiede im Konzern', unterschiede_grund: 'Grund und Bedeutung der offenen Unterschiede', minderheiten: 'Anteil anderer am Eigenkapital', minderheiten_ergebnis: 'Anteil anderer am Ergebnis', kurse: 'Umrechnungskurse', methodenwechsel_text: 'Geänderte Methoden', methodenwechsel_wirkung: 'Wirkung der Änderung', fk_zinsen_betrag: 'Zinsen in den Herstellungskosten',
  pension_verfahren: 'Verfahren der Pensionsbewertung', pension_zins: 'Rechnungszins', pension_lohn: 'Lohnsteigerung', pension_tafeln: 'Sterbetafeln', sicherung_text: 'Grund- und Sicherungsgeschäfte', sicherung_betrag: 'Abgesichertes Volumen', eigene_anteile_text: 'Zahl, Nennbetrag und Anteil der eigenen Anteile', gesperrt: 'Gesperrter Betrag',
  verb_ueber_5j: 'Verbindlichkeiten über fünf Jahre', verb_gesichert: 'Gesicherte Verbindlichkeiten', haftung_betrag: 'Haftungsbetrag', haftung_art: 'Art der Haftung', haftung_risiko: 'Einschätzung des Risikos', ausserbilanziell_text: 'Art, Zweck, Risiken und Vorteile der Geschäfte', verpflichtungen: 'Sonstige finanzielle Verpflichtungen', verpflichtungen_pension: 'davon Altersversorgung', verpflichtungen_verbunden: 'davon verbundene und assoziierte Unternehmen',
  loehne: 'Löhne und Gehälter', aussergewoehnlich_text: 'Außergewöhnliche Posten', periodenfremd_text: 'Periodenfremde Posten', mindeststeuer_betrag: 'Mindeststeuer', verfuegung_betrag: 'Gebundene Mittel', verfuegung_grund: 'Grund der Bindung', unbar_text: 'Vorgänge ohne Zahlung', mitarbeiter: 'Arbeitnehmer im Durchschnitt',
  bezuege: 'Bezüge der Geschäftsführung', bezuege_frueher: 'Bezüge früherer Mitglieder', organkredite_text: 'Vorschüsse und Kredite', organkredite_bedingungen: 'Bedingungen der Kredite', honorar_pruefung: 'Honorar Abschlussprüfung', honorar_bestaetigung: 'Honorar andere Bestätigungen', honorar_steuer: 'Honorar Steuerberatung', honorar_sonstige: 'Honorar sonstige Leistungen',
  nahestehende_text: 'Art und Wert der Geschäfte', entwicklung_betrag: 'Aufwand für Forschung und Entwicklung', entwicklung_aktiviert: 'davon aktiviert', entwicklung_text: 'Gegenstand der Entwicklung', finanzinstrumente_text: 'Angaben zu Finanzinstrumenten', investment_text: 'Angaben zum Investmentvermögen', nachtrag_text: 'Ereignis nach dem Stichtag', nachtrag_wirkung: 'Finanzielle Auswirkung',
  ergebnis_mutter: 'Jahresergebnis des Mutterunternehmens', ergebnisverwendung: 'Vorschlag oder Beschluss zur Verwendung', umfang_konzern: 'Zahl der Unternehmen', abweichende_methoden: 'Abweichende Methoden und Gründe', sicherheiten_text: 'Gesicherte Verbindlichkeiten, Betrag und Art der Sicherheiten', mitarbeiter_quote: 'Arbeitnehmer der gemeinsam geführten Unternehmen', geschaeftsmodell: 'Geschäftsmodell, Standorte und Märkte', zweigstellen_text: 'Orte der Zweigniederlassungen', branche_entwicklung: 'Entwicklung von Branche und Markt', verlauf_gruende: 'Gründe für den Verlauf', verlauf_urteil: 'Urteil über den Verlauf',
  zahlungsfaehigkeit: 'Kreditlinien und Zahlungsfähigkeit', indikatoren: 'Wichtigste Leistungsindikatoren', prognose_alt: 'Prognose des Vorjahres', nichtfinanziell_text: 'Nichtfinanzielle Indikatoren', prognose: 'Erwartung für das nächste Jahr', prognose_annahmen: 'Annahmen der Prognose', risiken: 'Wesentliche Risiken', bestand: 'Risiken für den Bestand (bestehen nicht / bestehen aus …)', chancen: 'Wesentliche Chancen', finanzrisiken: 'Umgang mit Finanzrisiken', kontrollsystem: 'Merkmale des Kontrollsystems',
  steuersatz: 'Steuersatz für latente Steuern', sicherheiten: 'Art der Sicherheiten', kaufpreise: 'Anschaffungskosten der Anteile',
}
export const gapLabel = (name: string): string => labels[name] ?? ownTables[name.replace(/^table\./, '')]?.title ?? name[0]!.toUpperCase() + name.slice(1).replace(/_/g, ' ')

const flagsIn = (condition = '') => [...condition.matchAll(/flag\((\w+)\)/g)].map((m) => m[1]!)
/** Blocks that apply, and the questions whose answer could change that. */
export function pickGroupBlocks(paper: GroupPaper, facts: Facts, open: readonly string[] = []): { blocks: GroupBlock[]; questions: string[]; waiting: string[] } {
  const { blocks } = groupPapers[paper]
  const used = new Set<string>()
  const waiting = new Set<string>()
  const chosen = blocks.filter((b) => {
    if (!holds(b.condition ?? 'always', facts) || (b.group && used.has(b.group))) return false
    if (b.group) used.add(b.group)
    const unanswered = flagsIn(b.condition).filter((f) => open.includes(f))
    unanswered.forEach((f) => waiting.add(f))
    return unanswered.length === 0
  })
  return {
    blocks: chosen, waiting: [...waiting],
    questions: [...new Set(blocks.flatMap((b) => flagsIn(b.condition)))].filter((f) => f in groupQuestions),
  }
}

/** Fills the gaps; a gap without a value stays visible under a name people understand. */
export function fillGroupText(text: string, values: Record<string, string>): { parts: Part[]; missing: string[] } {
  return fillText(text, values, gapLabel)
}
