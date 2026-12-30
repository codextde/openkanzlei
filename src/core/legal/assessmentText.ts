import { formatDate, type IsoDate } from '../dates.ts'
import { type Cents, formatEuro } from '../money.ts'
import { type Assessment, type AssessmentInput, assessmentLaw } from './assessment.ts'
import { type MatterArea, type TitleKind, titleKinds } from './labels.ts'

export interface AssessmentBasis {
  kind: TitleKind
  date: IsoDate
  /** Own reference when the decision has another one than the case. */
  ref: string | null
}
export interface AssessmentFacts {
  client: string
  opponent: string
  court: string | null
  courtRef: string | null
  area: MatterArea
}
const postage = (a: Assessment): Cents => a.lines.find((l) => l.no === 7001)?.amount ?? 0

export const assessmentSubject = (i: AssessmentInput): string => (i.kind === 'opponent' ? 'Antrag auf Festsetzung der Kosten' : i.kind === 'client' ? 'Antrag auf Festsetzung der Vergütung gegen den eigenen Auftraggeber' : 'Antrag auf Festsetzung der Vergütung aus der Staatskasse')

/** The application as text, ready for the letter to the court or the beA. */
export function assessmentText(i: AssessmentInput, a: Assessment, basis: AssessmentBasis | null, f: AssessmentFacts): string {
  const { law, interest } = assessmentLaw(f.area, i.kind)
  const title = basis ? ` (Grundlage: ${titleKinds[basis.kind]} vom ${formatDate(basis.date)}${basis.ref ? `, ${basis.ref}` : ''})` : ''
  const hadBusiness = i.source.kind === 'rvg' && i.source.input.positions.some((p) => p.no >= 2300 && p.no < 2400)
  const requests: string[] = []
  const notes: string[] = []
  const opponent = f.opponent || 'der Gegenseite'
  if (i.kind === 'opponent') {
    const balanced = i.quota < 100 && i.others > 0
    if (i.quota === 100) requests.push(`die von ${opponent} an ${f.client} zu erstattenden Kosten auf ${formatEuro(a.claim)} festzusetzen,`)
    else if (balanced) requests.push(`die beiderseitigen Kosten nach § 106 ZPO auszugleichen und die von ${opponent} an ${f.client} zu erstattenden Kosten auf ${formatEuro(Math.max(0, a.claim))} festzusetzen,`)
    else requests.push(`die beiderseitigen Kosten nach § 106 ZPO auszugleichen, unsere Kosten dabei mit ${formatEuro(a.total)} anzusetzen und die Gegenseite zur Einreichung ihrer Berechnung aufzufordern,`)
    if (i.quota < 100) notes.push(`Nach der Kostenentscheidung trägt die Gegenseite ${i.quota.toLocaleString('de-DE')} % der Kosten.${balanced ? ` Ihre Kosten sind mit ${formatEuro(i.others)} angesetzt.` : ''}`)
    notes.push(i.vatRate === 0 ? 'Umsatzsteuer berechnen wir nicht (§ 19 Abs. 1 UStG).' : i.vat ? `${f.client} kann die Umsatzsteuer nicht als Vorsteuer abziehen (§ 104 Abs. 2 S. 3 ZPO).` : `${f.client} ist zum Vorsteuerabzug berechtigt. Umsatzsteuer ist deshalb nicht angesetzt.`)
    if (hadBusiness) notes.push(i.credit ? 'Die vorgerichtliche Geschäftsgebühr ist zur Hälfte auf die Verfahrensgebühr angerechnet (§ 15a Abs. 3 RVG).' : 'Eine vorgerichtliche Geschäftsgebühr hat die Gegenseite weder bezahlt, noch besteht darüber ein Titel. Sie ist deshalb nicht angerechnet (§ 15a Abs. 3 RVG).')
    if (i.court.length) notes.push('Weitere gezahlte Gerichtskosten bitten wir hinzuzusetzen.')
  } else if (i.kind === 'client') {
    requests.push(`die Vergütung, die uns ${f.client} als Auftraggeber schuldet, auf ${formatEuro(a.claim)} festzusetzen,`)
    notes.push('Die Vergütung ist fällig (§ 8 RVG) und berechnet (§ 10 RVG). Eine Abschrift der Rechnung liegt bei.')
    notes.push(i.paid ? `Gezahlte ${formatEuro(i.paid)} sind abgesetzt.` : 'Zahlungen hat der Auftraggeber bisher nicht geleistet.')
    if (i.source.kind === 'frame') notes.push(i.consent ? 'Der Auftraggeber hat der Höhe der Rahmengebühren ausdrücklich zugestimmt. Die Erklärung liegt bei (§ 11 Abs. 8 RVG).' : 'Von den Rahmengebühren sind nur die Mindestbeträge angesetzt (§ 11 Abs. 8 RVG).')
  } else {
    requests.push(`unsere Vergütung aus der Staatskasse auf ${formatEuro(a.claim)} festzusetzen und auf unser Geschäftskonto zu zahlen.`)
    notes.push(i.paid ? `Wir haben bis heute ${formatEuro(i.paid)} ohne Umsatzsteuer vom Auftraggeber oder von Dritten erhalten; anzurechnen sind davon ${formatEuro(a.deducted)} (§ 58 RVG).` : 'Zahlungen des Auftraggebers oder Dritter haben wir bis heute nicht erhalten.', 'Spätere Zahlungen zeigen wir unverzüglich an (§ 55 Abs. 5 RVG).')
  }
  if (interest) requests.push(`auszusprechen, dass dieser Betrag vom Eingang des Antrags an mit fünf Prozentpunkten über dem Basiszinssatz nach § 247 BGB zu verzinsen ist (${interest}),`, 'uns eine vollstreckbare Ausfertigung des Beschlusses mit Zustellungsvermerk zu erteilen.')
  if (postage(a)) notes.push('Wir versichern, dass die angesetzten Auslagen für Post und Telekommunikation entstanden sind (§ 104 Abs. 2 S. 2 ZPO).')
  const numbered = requests.length > 1 ? requests.map((r, n) => `${n + 1}. ${r}`).join('\n') : requests[0]!
  return [
    `In der Sache ${f.client}${f.opponent ? ` gegen ${f.opponent}` : ''}${f.courtRef ? `, Aktenzeichen ${f.courtRef},` : ''} beantragen wir nach ${law}${title},`,
    numbered,
    notes.join('\n\n'),
    i.kind === 'treasury' ? 'Die Berechnung liegt bei.' : 'Die Berechnung und eine Abschrift für die andere Seite liegen bei, ebenso die Belege zu den Auslagen.',
  ].join('\n\n')
}
