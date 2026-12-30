import { formatDate, type IsoDate } from '../dates.ts'
import type { CooperativeScope } from './special.ts'

/** The report on the audit of a cooperative (§§ 53, 53a, 58, 59 GenG, read on 29 December 2026), in our own words. */

export type Finding = 'good' | 'remarks'
export interface AssociationResult {
  association: string
  from: IsoDate
  until: IsoDate
  /** Did it pursue a permissible purpose, and how (§ 58 Abs. 1 Satz 3)? */
  purpose: 'met' | 'not'
  how: string
  management: Finding
  managementText: string
  facilities: Finding
  facilitiesText: string
  assets: Finding
  assetsText: string
  accounts: Finding
  accountsText: string
  /** Simplified audit: the papers give reason to doubt (§ 53a Abs. 1 Satz 2). */
  doubts: boolean
  doubtsText: string
  place: string
}
export interface AssociationInput {
  result: AssociationResult
  scope: CooperativeScope & { withAccounts: boolean }
  client: string
  city: string
  /** Balance sheet date. */
  end: IsoDate
  /** The accounts have a management report. */
  management: boolean
  /** Without a supervisory board somebody the members chose takes the place of its head (§ 57 Abs. 6, § 58 Abs. 3). */
  noBoard: boolean
}
export interface AssociationReport {
  title: string
  to: string
  sections: { title: string; text: string[] }[]
  /** What the members may read (§ 59 Abs. 1 Satz 2). */
  summary: string[]
  missing: string[]
}

export function associationReport({ result: r, scope, client, city, end, management, noBoard }: AssociationInput): AssociationReport {
  const act = scope.simple ? '§ 53a GenG' : '§ 53 GenG'
  const span = `vom ${formatDate(r.from)} bis zum ${formatDate(r.until)}`
  const accounts = `${management ? 'Jahresabschluss und Lagebericht' : 'Jahresabschluss'} zum ${formatDate(end)}`
  const parts: { title: string; short: string; finding: Finding; text: string; good: string }[] = scope.simple ? [
    { title: 'Ergebnis der Durchsicht', short: 'Anhaltspunkte', finding: r.doubts ? 'remarks' : 'good', text: r.doubtsText, good: 'Aus den Unterlagen ergibt sich kein Anhaltspunkt, an einer geordneten Vermögenslage oder an der Ordnungsmäßigkeit der Geschäftsführung zu zweifeln.' },
  ] : [
    { title: 'Geschäftsführung', short: 'Geschäftsführung', finding: r.management, text: r.managementText, good: 'Die Geschäftsführung war ordnungsgemäß. Verstöße gegen Gesetz oder Satzung haben wir nicht festgestellt.' },
    { title: 'Einrichtungen', short: 'Einrichtungen', finding: r.facilities, text: r.facilitiesText, good: 'Organisation, Rechnungswesen und Kontrollen sind für Art und Größe des Geschäfts angemessen.' },
    { title: 'Vermögenslage', short: 'Vermögenslage', finding: r.assets, text: r.assetsText, good: 'Die Vermögenslage ist geordnet.' },
    ...(scope.withAccounts ? [{ title: 'Rechnungslegung', short: 'Jahresabschluss', finding: r.accounts, text: r.accountsText, good: `Die Prüfung von ${accounts} hat unter Einbeziehung der Buchführung zu keinen Einwendungen geführt.` }] : []),
  ]
  const lead = scope.simple ? 'Aus den Unterlagen ergeben sich folgende Anhaltspunkte, an einer geordneten Vermögenslage oder an der Ordnungsmäßigkeit der Geschäftsführung zu zweifeln:' : 'Dazu haben wir festgestellt:'
  const judged = (p: (typeof parts)[number]) => (p.finding === 'good' ? [p.good] : [lead, p.text.trim()])
  const purpose = [`Die Genossenschaft hat im Prüfungszeitraum ${r.purpose === 'met' ? 'einen' : 'keinen'} zulässigen Förderzweck verfolgt.`, r.how.trim()]
  const scopeText = scope.simple
    ? ['Die vereinfachte Prüfung ist eine Durchsicht der Unterlagen, die der Vorstand eingereicht hat (§ 53a Abs. 2 GenG). Sie stellt fest, ob es Anhaltspunkte gibt, an einer geordneten Vermögenslage oder an der Ordnungsmäßigkeit der Geschäftsführung zu zweifeln. Eine vollständige Prüfung ist sie nicht; die nächste Prüfung ist wieder eine vollständige.']
    : [
      'Festzustellen waren die wirtschaftlichen Verhältnisse und die Ordnungsmäßigkeit der Geschäftsführung. Dazu haben wir die Einrichtungen, die Vermögenslage und die Geschäftsführung geprüft, einschließlich der Führung der Mitgliederliste.',
      ...(scope.accounts ? [`Zur Prüfung gehörten ${accounts} unter Einbeziehung der Buchführung (§ 53 Abs. 2 GenG).`] : scope.withAccounts ? [`Freiwillig einbezogen waren ${accounts} mit der Buchführung.`] : []),
      scope.yearly ? 'Weil die Bilanzsumme 2 Mio. Euro übersteigt, wird die Genossenschaft in jedem Geschäftsjahr geprüft.' : 'Die Genossenschaft wird mindestens in jedem zweiten Geschäftsjahr geprüft.',
    ]
  const audited = `${client}${city ? `, ${city},` : ''} nach ${act}${scope.simple ? ' vereinfacht' : ''} geprüft. Der Prüfungszeitraum reicht ${span}.`
  return {
    title: `Bericht über die ${scope.simple ? 'vereinfachte Prüfung' : 'Prüfung'} nach\u00a0${act.replaceAll(' ', '\u00a0')}`,
    to: `An den Vorstand und ${noBoard ? 'die von der Generalversammlung bevollmächtigte Person' : 'den Vorsitz des Aufsichtsrats'} der ${client}`,
    sections: [
      { title: 'Auftrag und Umfang', text: [`Wir haben als zuständiger Prüfungsverband die ${audited}`, ...scopeText] },
      { title: 'Förderzweck', text: purpose.filter(Boolean) },
      ...parts.map((p) => ({ title: p.title, text: judged(p).filter(Boolean) })),
      ...(scope.opinion && scope.withAccounts ? [{ title: 'Bestätigungsvermerk', text: ['Der Bestätigungsvermerk nach § 58 Abs. 2 GenG und § 322 HGB liegt diesem Bericht als eigenes Blatt bei.'] }] : []),
    ],
    summary: [`${r.association.trim() || 'Der Prüfungsverband'} hat die ${audited}`, ...purpose.filter(Boolean), ...parts.map((p) => (p.finding === 'good' ? p.good : `${p.short}: ${p.text.trim()}`))],
    missing: [
      ...(r.association.trim() ? [] : ['Name und Sitz des Prüfungsverbands']),
      ...(r.how.trim() ? [] : ['Förderzweck: wie die Mitglieder gefördert wurden (§ 58 Abs. 1 GenG)']),
      ...parts.filter((p) => p.finding === 'remarks' && !p.text.trim()).map((p) => `${p.short}: was festgestellt wurde`),
    ],
  }
}
