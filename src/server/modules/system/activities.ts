import { formatDate, today } from '../../../core/dates.ts'
import { fileResponse, type RouteCtx } from '../../module.ts'
import { ink, plainTable, renderPdf } from '../../pdf.ts'
import { backupSettings } from './backup.ts'
import { requireAdmin } from './firm.ts'
import { securitySettings } from './security.ts'
import { type FirmProfile, getSetting } from './settings.ts'

interface Activity {
  name: string
  purpose: string
  basis: string
  people: string
  data: string
  recipients: string
  deletion: string
}

const books = 'Bücher und Abschlüsse 10 Jahre, Belege 8 Jahre, Geschäftsbriefe 6 Jahre ab Jahresende (§ 147 Abs. 3 AO)'
const activities: Activity[] = [
  { name: 'Finanzbuchführung', purpose: 'Führen der Bücher, Umsatzsteuer-Voranmeldungen, Auswertungen', basis: 'Vertrag (Art. 6 Abs. 1 b DSGVO), gesetzliche Pflicht (Art. 6 Abs. 1 c, §§ 140, 147 AO)', people: 'Mandanten, deren Kunden, Lieferanten und Beschäftigte', data: 'Namen, Anschriften, Bankverbindungen, Rechnungen, Zahlungen, Umsatzsteuer-Nummern', recipients: 'Finanzverwaltung, Banken auf Weisung des Mandanten', deletion: books },
  { name: 'Lohn- und Gehaltsabrechnung', purpose: 'Abrechnung, Meldungen an Finanzamt und Sozialversicherung, Bescheinigungen', basis: 'Vertrag, gesetzliche Pflicht (§ 41 EStG, § 28a SGB IV), § 11 StBerG', people: 'Beschäftigte der Mandanten', data: 'Stammdaten, Steuer- und Sozialversicherungsdaten, Bankverbindung, Arbeitszeiten, Fehlzeiten, Konfession für die Kirchensteuer, Pfändungen', recipients: 'Finanzverwaltung, Krankenkassen, Rentenversicherung, Berufsgenossenschaft, Bank', deletion: 'Lohnkonten 6 Jahre (§ 41 Abs. 1 EStG), Entgeltunterlagen bis zum Ablauf des Jahres nach der letzten Prüfung (§ 28f SGB IV), Buchungsbelege 8 Jahre' },
  { name: 'Steuererklärungen und Bescheide', purpose: 'Erstellen und Übermitteln von Steuererklärungen, Prüfen von Bescheiden, Rechtsbehelfe', basis: 'Vertrag, gesetzliche Pflicht (§ 149 AO), Art. 9 Abs. 2 f DSGVO für besondere Daten', people: 'Mandanten, Ehegatten, Kinder, Unterhaltsempfänger', data: 'Einkünfte, Vermögen, Familienstand, Konfession, Gesundheitskosten, Spenden, Bankverbindung', recipients: 'Finanzverwaltung, Finanzgerichte', deletion: 'Handakte 10 Jahre ab Ende des Auftrags (§ 66 StBerG)' },
  { name: 'Jahresabschluss und Offenlegung', purpose: 'Erstellen von Abschlüssen, E-Bilanz, Offenlegung', basis: 'Vertrag, gesetzliche Pflicht (§§ 242, 325 HGB, § 5b EStG)', people: 'Mandanten, Gesellschafter, Organe', data: 'Beteiligungen, Bezüge von Organen, Darlehen', recipients: 'Finanzverwaltung, Unternehmensregister, Banken auf Weisung', deletion: '10 Jahre ab Jahresende (§ 257 HGB, § 147 AO)' },
  { name: 'Mandantenportal', purpose: 'Nachrichten, Austausch von Unterlagen, Freigabe von Erklärungen', basis: 'Vertrag', people: 'Ansprechpersonen und Beschäftigte der Mandanten', data: 'Name, E-Mail-Adresse, Nachrichten, Dokumente, Zeitpunkt von Freigaben und Anmeldungen', recipients: 'keine', deletion: 'Mit der Handakte; Freigaben zusammen mit der Erklärung' },
  { name: 'Kanzleiorganisation', purpose: 'Fristen, Aufträge, Zeiterfassung, Honorar', basis: 'Vertrag, berechtigtes Interesse (Art. 6 Abs. 1 f DSGVO)', people: 'Mandanten, Beschäftigte der Kanzlei', data: 'Kontaktdaten, Aufträge, Arbeitszeiten, Rechnungen', recipients: 'keine', deletion: 'Rechnungen 8 Jahre, Handakte 10 Jahre' },
  { name: 'Geldwäscheprüfung', purpose: 'Identifizierung von Mandanten und wirtschaftlich Berechtigten, Risikobewertung', basis: 'Gesetzliche Pflicht (§§ 10 bis 12 GwG)', people: 'Mandanten, Vertreter, wirtschaftlich Berechtigte', data: 'Ausweisdaten, Beteiligungsverhältnisse', recipients: 'Aufsichtsbehörde und FIU im gesetzlichen Rahmen', deletion: '5 Jahre ab Ende der Geschäftsbeziehung (§ 8 Abs. 4 GwG)' },
  { name: 'Zugänge und Protokoll', purpose: 'Anmeldung, Rechte, Nachvollziehbarkeit von Änderungen', basis: 'Berechtigtes Interesse, Art. 32 DSGVO, GoBD', people: 'Alle Personen mit Zugang', data: 'Name, E-Mail-Adresse, Anmeldezeiten, Browser, Änderungen', recipients: 'keine', deletion: 'Sitzungen 30 Tage, Protokoll mit den Daten, auf die es sich bezieht' },
]

/** GET /system/activities.pdf: list of processing activities (Art. 30 DSGVO), prefilled from the settings. */
export async function activitiesPdf(c: RouteCtx): Promise<Response> {
  requireAdmin(c)
  const firm = getSetting<FirmProfile & { privacyContact?: string }>(c.db, 'firm', { name: '' })
  const backup = backupSettings(c.db)
  const { force } = securitySettings(c.db)
  const measures = [
    'Zugang nur mit persönlicher Kennung; Passwörter gespeichert mit Argon2id',
    force === 'none' ? 'Zwei-Faktor-Anmeldung möglich, nicht vorgeschrieben' : `Zwei-Faktor-Anmeldung vorgeschrieben für ${force === 'staff' ? 'die Kanzlei' : 'alle'}`,
    'Rechte je Bereich, Stufe und Mandant; Sperre nach mehreren Fehlversuchen',
    'Unveränderliches Protokoll, Prüfsummen für Belege, Hash-Kette für festgeschriebene Buchungen',
    'Verschlüsselte Speicherung von Zugangsdaten zu Banken und Behörden (AES-256-GCM)',
    backup?.enabled ? `Tägliche verschlüsselte Sicherung, aufbewahrt: ${backup.daily} Tage und ${backup.monthly} Monate, wöchentlicher Test der Rücksicherung` : 'Sicherung: bitte ergänzen, in OpenKanzlei ist keine eingerichtet',
    'Bitte ergänzen: Zutritt zu den Räumen, Verschlüsselung der Geräte, Verpflichtung der Beschäftigten auf Verschwiegenheit (§ 62 StBerG)',
  ]
  const fact = (label: string, value: string | undefined) => [{ text: label, style: 'muted' }, { text: value || 'bitte ergänzen', color: value ? ink.text : ink.muted }]
  const pdf = await renderPdf({
    info: { title: 'Verzeichnis von Verarbeitungstätigkeiten' },
    pageMargins: [48, 48, 40, 48],
    footer: (page, pages) => ({ margin: [48, 14, 40, 0], columns: [{ width: '*', text: `${firm.name}  ·  Stand ${formatDate(today())}  ·  Vorlage, bitte prüfen und ergänzen`, style: 'muted', fontSize: 7.5 }, { width: 70, text: `Seite ${page} von ${pages}`, alignment: 'right', style: 'muted', fontSize: 7.5 }] }),
    content: [
      { text: 'Verzeichnis von Verarbeitungstätigkeiten', style: 'title' },
      { text: 'nach Art. 30 Abs. 1 DSGVO', style: 'muted', margin: [0, 2, 0, 12] },
      {
        layout: 'noBorders',
        table: { widths: [150, '*'], body: [fact('Verantwortlicher', [firm.name, firm.street, [firm.zip, firm.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')), fact('Vertreten durch', firm.owner), fact('Telefon, E-Mail', [firm.phone, firm.email].filter(Boolean).join(', ')), fact('Datenschutzbeauftragte Person', firm.privacyContact), fact('Übermittlung in Drittländer', 'keine, die Daten liegen auf dem eigenen Server')] },
      },
      ...activities.map((a, i) => ({
        unbreakable: true,
        stack: [
          { text: `${i + 1}. ${a.name}`, style: 'h2' },
          { layout: plainTable, table: { widths: [120, '*'], body: ([['Zweck', a.purpose], ['Rechtsgrundlage', a.basis], ['Betroffene Personen', a.people], ['Daten', a.data], ['Empfänger', a.recipients], ['Löschung', a.deletion]] as const).map(([k, v]) => [{ text: k, style: 'muted' }, { text: v }]) } },
        ],
      })),
      { unbreakable: true, stack: [{ text: 'Technische und organisatorische Maßnahmen (Art. 32 DSGVO)', style: 'h2' }, { ul: measures }] },
    ],
  })
  return fileResponse(pdf, 'Verarbeitungsverzeichnis.pdf', 'application/pdf', true)
}
