import { formatDate } from '../../../core/dates.ts'
import { type Cents, formatEuro } from '../../../core/money.ts'
import type { Client } from '../../module.ts'
import type { Difference } from './compare.ts'

export interface LetterDraft {
  subject: string
  body: string
}
interface Facts {
  client: Pick<Client, 'name' | 'taxNumber' | 'taxId'>
  name: string
  date: string
  points: Difference[]
  /** Tax in dispute. */
  amount: Cents
}
const reference = (c: Facts['client']) => `${c.name}${c.taxNumber ? `, Steuernummer ${c.taxNumber}` : ''}`
const signature = 'Mit freundlichen Grüßen'
const greeting = 'Sehr geehrte Damen und Herren,'

/** § 347, § 355, § 357 AO */
export function objectionDraft(f: Facts): LetterDraft {
  const points = f.points.map((p) => `- ${p.label.replace(/^[^:]{1,30}: /, '')}: ${p.text}`)
  return {
    subject: `Einspruch gegen den Bescheid ${f.name} vom ${formatDate(f.date)}\n${reference(f.client)}`,
    body: [
      greeting,
      `im Namen und mit Vollmacht unserer Mandantschaft legen wir gegen den Bescheid ${f.name} vom ${formatDate(f.date)} Einspruch ein.`,
      points.length ? 'Der Bescheid weicht in diesen Punkten von der Erklärung ab:' : 'Eine Begründung reichen wir nach. Bitte teilen Sie uns mit, bis wann Sie sie erwarten.',
      ...(points.length ? [points.join('\n'), 'Wir beantragen, den Bescheid zu ändern und die Beträge wie erklärt anzusetzen. Die Nachweise fügen wir bei oder reichen sie auf Anforderung nach.'] : []),
      'Bitte bestätigen Sie den Eingang dieses Schreibens.',
      signature,
    ].join('\n\n'),
  }
}

/** § 361 AO */
export function suspensionDraft(f: Facts): LetterDraft {
  return {
    subject: `Antrag auf Aussetzung der Vollziehung, Bescheid ${f.name} vom ${formatDate(f.date)}\n${reference(f.client)}`,
    body: [
      greeting,
      `gegen den Bescheid ${f.name} vom ${formatDate(f.date)} haben wir Einspruch eingelegt. Wir beantragen, die Vollziehung${f.amount ? ` in Höhe von ${formatEuro(f.amount)}` : ''} auszusetzen, bis über den Einspruch entschieden ist (§ 361 Abs. 2 AO).`,
      'An der Rechtmäßigkeit des Bescheids bestehen ernstliche Zweifel. Die Gründe stehen in unserem Einspruch. Den nicht streitigen Teil zahlt unsere Mandantschaft fristgerecht.',
      'Bitte sehen Sie bis zur Entscheidung über diesen Antrag von einer Vollstreckung ab.',
      signature,
    ].join('\n\n'),
  }
}

export interface PrepaymentFacts {
  client: Facts['client']
  tax: 'Einkommensteuer' | 'Körperschaftsteuer' | 'Gewerbesteuer'
  year: number
  /** Set by the office for the whole year, and what we expect. */
  set: Cents
  expected: Cents
  base: [label: string, amount: Cents][]
  quarters: { due: string; amount: Cents }[]
}
/** § 37 Abs. 3 EStG, § 31 KStG, § 19 Abs. 3 GewStG */
export function prepaymentDraft(f: PrepaymentFacts): LetterDraft {
  const lower = f.expected < f.set
  return {
    subject: `Antrag auf ${lower ? 'Herabsetzung' : 'Anpassung'} der Vorauszahlungen zur ${f.tax} ${f.year}\n${reference(f.client)}`,
    body: [
      greeting,
      `wir beantragen, die Vorauszahlungen zur ${f.tax} für ${f.year} von ${formatEuro(f.set)} auf ${formatEuro(f.expected)} ${lower ? 'herabzusetzen' : 'heraufzusetzen'}.`,
      'Der Antrag stützt sich auf die Buchführung des laufenden Jahres und eine Hochrechnung bis Jahresende:',
      f.base.map(([label, amount]) => `- ${label}: ${formatEuro(amount)}`).join('\n'),
      ...(f.quarters.length ? ['Wir bitten um folgende Verteilung:', f.quarters.map((q) => `- zum ${formatDate(q.due)}: ${formatEuro(q.amount)}`).join('\n')] : []),
      'Die aktuelle betriebswirtschaftliche Auswertung legen wir auf Wunsch vor. Bitte erlassen Sie einen geänderten Vorauszahlungsbescheid.',
      signature,
    ].join('\n\n'),
  }
}

interface Applicant {
  name: string
  taxNumber: string | null
  address: string
}
const applicantRows = (a: Applicant) => [`- Name: ${a.name}`, a.address && `- Anschrift: ${a.address}`, a.taxNumber && `- Steuernummer: ${a.taxNumber}`].filter(Boolean)
const titled = (title: string, a: Applicant) => `${title}\n${a.name}${a.taxNumber ? `, Steuernummer ${a.taxNumber}` : ''}`

/** § 48b EStG; the application needs no form. */
export function exemptionDraft(f: { applicant: Applicant; activity: string; from: string | null; until: string | null; old: string | null; agent: string; orders: string[] }): LetterDraft {
  const period = f.from && f.until ? ` für die Zeit vom ${f.from} bis zum ${f.until}` : f.from ? ` ab dem ${f.from}` : ' für den längstmöglichen Zeitraum'
  return {
    subject: titled('Antrag auf Freistellungsbescheinigung nach § 48b EStG', f.applicant),
    body: [
      greeting,
      `für unsere Mandantschaft beantragen wir eine Bescheinigung über die Freistellung vom Steuerabzug bei Bauleistungen (§ 48b EStG)${f.orders.length ? ' für diese Aufträge:' : `${period}.`}`,
      ...(f.orders.length ? [f.orders.map((o) => `- ${o}`).join('\n')] : []),
      ...(f.old ? [`Die bisherige Bescheinigung gilt bis zum ${f.old}. Wir bitten um einen Anschluss ohne Lücke.`] : []),
      [...applicantRows(f.applicant), f.activity && `- Art der Leistungen: ${f.activity}`, f.agent && `- Empfangsbevollmächtigt im Inland: ${f.agent}`].filter(Boolean).join('\n'),
      'Nach unserer Kenntnis erfüllt unsere Mandantschaft ihre steuerlichen Pflichten. Steueransprüche sind nicht gefährdet.',
      signature,
    ].join('\n\n'),
  }
}

/** The former Unbedenklichkeitsbescheinigung; no form is prescribed (AEAO zu § 1, Nr. 4). */
export function clearanceDraft(f: { applicant: Applicant; recipient: string; reason: string; copies: number }): LetterDraft {
  return {
    subject: titled('Antrag auf Bescheinigung in Steuersachen', f.applicant),
    body: [
      greeting,
      `für unsere Mandantschaft beantragen wir eine Bescheinigung in Steuersachen${f.copies > 1 ? ` in ${f.copies} Ausfertigungen` : ''}.`,
      applicantRows(f.applicant).join('\n'),
      ...(f.recipient || f.reason ? [[f.recipient && `Sie wird benötigt zur Vorlage bei: ${f.recipient}`, f.reason && `Grund: ${f.reason}`].filter(Boolean).join('\n')] : []),
      'Bitte senden Sie die Bescheinigung an uns. Fällt eine Gebühr an, teilen Sie uns bitte Betrag und Bankverbindung mit.',
      signature,
    ].join('\n\n'),
  }
}
