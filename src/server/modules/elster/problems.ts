import { payloadTaxNumber, sendable } from '../../../core/elster/envelope.ts'
import { checkDigitFits, taxOffice } from '../../../core/elster/taxnumber.ts'
import { isVatId } from '../../../core/checks.ts'
import { vatForm } from '../../../core/vat/form.ts'
import type { Filing } from './service.ts'

export interface Problem {
  /** error stops the filing, hint does not. */
  level: 'error' | 'hint'
  text: string
}
const empty = (xml: string, tag: string) => new RegExp(`<${tag}(/>|></${tag}>)`).test(xml)

/** Our own look at a filing, also without ERiC. */
export function ownProblems(filing: Pick<Filing, 'type' | 'xml' | 'version' | 'period'>): Problem[] {
  const list: Problem[] = []
  const add = (level: Problem['level'], text: string) => void list.push({ level, text })
  const { xml, type } = filing
  if (type === 'ZM') {
    const own = xml.match(/<knri>([^<]*)<\/knri>/)?.[1] ?? ''
    if (!own) add('error', 'Die eigene USt-IdNr. fehlt in den Stammdaten des Mandanten.')
    else if (!isVatId(own)) add('error', `Die eigene USt-IdNr. ${own} stimmt nicht.`)
    if (empty(xml, 'strasse') || empty(xml, 'ort')) add('error', 'Die Anschrift des Mandanten ist nicht vollständig.')
  } else if (/<Steuernummer|<StNr/.test(xml)) {
    const number = payloadTaxNumber(xml)
    if (!number) add('error', 'Die Steuernummer fehlt oder passt nicht zum Bundesland. Bitte die Stammdaten des Mandanten prüfen und neu vorbereiten.')
    else {
      const office = taxOffice(number.slice(0, 4))
      if (!office) add('error', `Zur Steuernummer ${number} gibt es kein Finanzamt.`)
      else if (office.elster === false) add('error', `Das Finanzamt ${office.name} nimmt keine elektronischen Steuererklärungen an.`)
      if (office && !checkDigitFits(number)) add('hint', 'Die Prüfziffer der Steuernummer stimmt nicht. Bitte mit dem letzten Bescheid vergleichen.')
    }
  }
  if (['Strasse', 'PLZ', 'Ort', 'AbsStr', 'AbsPlz', 'AbsOrt'].some((tag) => empty(xml, tag))) add('error', 'Die Anschrift der Kanzlei fehlt. Bitte in den Einstellungen ergänzen und neu vorbereiten.')
  if (type === 'UStVA' && !vatForm(Number(filing.version)).confirmed) add('hint', `Der Aufbau der Meldung für ${filing.version} ist noch nicht gegen das amtliche Schema geprüft. ERiC prüft ihn vor dem Senden.`)
  if (type === 'UStVA' && vatForm(Number(filing.version)).year !== Number(filing.version)) add('error', `Für ${filing.version} ist kein amtlicher Vordruck hinterlegt.`)
  if (xml.includes('<NurVonHand')) add('hint', 'Diese Anmeldung kann das Programm noch nicht senden. Bitte die Werte in Mein ELSTER eingeben und danach „Von Hand übermittelt“ wählen.')
  if (!sendable(type)) add('hint', 'Diese Datenart lässt sich hier nicht über ERiC senden. Bitte im Portal abgeben und den Beleg hochladen.')
  return list
}
