import type { IsoDate } from '../dates.ts'
import { office, type SvFrame } from './svBuild.ts'
import { fieldsOf, textBelow, type XmlFields, type XmlRead } from './xmlSchema.ts'

/** Records of the DaBPV: the number of children from the Bundeszentralamt für Steuern (§ 55a SGB XI, § 28a Abs. 13 SGB IV, § 202 Abs. 1a SGB V; Verfahrensbeschreibung DaBPV 01.00.00). */

/** The Datenstelle der Rentenversicherung, and its number with the central office that passes everything on. */
export const childReceiver = '66667777'
const customer = '0321404469'
export const childrenPerFile = 100

export interface ChildQuery {
  id: string
  number: number
  taxId: string | null
  birthDate: IsoDate | null
  /** Zahlstellennummer, for recipients of a pension. */
  payer: string | null
}
/** Sender, office that does the payroll, employer or payer (Zuordnungsmerkmal). */
const markOf = (x: SvFrame, payer: string | null): string => [x.sender, office(x) ?? payer ?? x.company, payer ?? x.company].join('-')
const head = (x: SvFrame, q: ChildQuery): XmlFields => ({ MessageId: q.id, DatumAnfrage: `${x.created.slice(0, 19)}.000`, Kunde: { Kundennummer: customer, Zuordnungsmerkmal: markOf(x, q.payer), Ordnungsbegriff: String(q.number) }, IdNr: q.taxId, Geburtsdatum: q.birthDate })
/** With `to` a past period, without it a subscription: every change is told from then on. */
export const childQuery = (x: SvFrame, q: ChildQuery & { from: IsoDate; to: IsoDate | null }): XmlFields => ({ Anfrage: { ...head(x, q), AbDatum: q.from, BisDatum: q.to, Abo: q.to ? 'false' : 'true' } })
/** What a subscription belongs to: with another number or birth date it has to be a new one (Grundsätze 2.7). */
export const childFacts = (x: SvFrame, q: ChildQuery): string => [q.taxId, q.birthDate, markOf(x, q.payer)].join(' ')
export const factsIn = (sent: XmlRead): string => ['IdNr', 'Geburtsdatum', 'Zuordnungsmerkmal'].map((name) => textBelow(sent, name)).join(' ')
/** Ends a subscription, with the very data it was made with. */
export const childCancellation = (x: SvFrame, id: string, sent: XmlRead): XmlFields => {
  const { Kunde, IdNr, Geburtsdatum } = fieldsOf(sent)
  return { AboKuendigung: { MessageId: id, DatumAnfrage: `${x.created.slice(0, 19)}.000`, Kunde: Kunde!, IdNr: IdNr!, Geburtsdatum: Geburtsdatum! } }
}

/** Fehlerkatalog DaBPV, in our words. */
const problems: Record<string, string> = {
  '0009': 'Dieselbe Abfrage wurde in den letzten 30 Tagen schon beantwortet.', '0501': 'Der Zeitpunkt der Abfrage liegt in der Zukunft. Bitte die Uhr des Rechners prüfen.', '1001': 'Die Kennung der Abfrage war schon vergeben.',
  '1002': 'Der Beginn liegt nach dem Tag der Abfrage.', '1003': 'Das Ende liegt nach dem Tag der Abfrage.', '1004': 'Das Ende liegt vor dem Beginn.', '1005': 'Für einen Zeitraum fehlt das Ende.', '1006': 'Ein Abo hat kein Ende.', '1007': 'Der Beginn liegt mehr als vier Kalenderjahre zurück.',
  '1008': 'Für diese Person gibt es das Abo schon.', '1009': 'Für diese Person gibt es kein Abo mehr.', '3001': 'Die Steuer-Identifikationsnummer stimmt nicht.', '3005': 'Die Steuer-Identifikationsnummer stimmt nicht.',
  '3006': 'Steuer-Identifikationsnummer und Geburtsdatum passen nicht zusammen. Es zählt das Geburtsdatum aus dem Ausweis.', '3007': 'Die Person ist nach den Daten des Bundeszentralamts verstorben.', '3008': 'Der Zeitraum reicht über den Todestag hinaus, den das Bundeszentralamt kennt.', '3051': 'Das Geburtsdatum liegt nach dem Tag der Abfrage.',
}
export const childProblem = (code: string): string => problems[code.slice(5, 9)] ?? `Schlüssel ${code}`
/** The office says no, but the query has done its work: nothing has to go out again. */
export const settledProblem = (code: string): boolean => ['0009', '1008', '1009'].includes(code.slice(5, 9))
